import type { PoolClient } from 'pg';
import { ECON } from '@outpost/shared';
import { getPool } from '../db/index.js';
import { emitEvent } from './events.js';
import { recordLedgerEntries } from './ledger.js';
import { enqueueOutbox } from './outbox.js';

export interface PublicHexRow {
  h3: string;
  name: string;
  centroid_lng: number;
  centroid_lat: number;
  boundary_geojson: string;
  anchor_lng: number;
  anchor_lat: number;
  anchor_note: string | null;
  geofence_radius_m: number;
  status: 'UNCLAIMED' | 'OWNED' | 'CONTESTED';
  owner_agent_id: string | null;
  owner_ens: string | null;
  owner_archetype: string | null;
  last_raided_epoch: number | null;
  captured_epoch: number | null;
  version: number;
}

export async function getWorldState() {
  const pool = getPool();
  const wsRes = await pool.query<{
    current_epoch: number;
    epoch_started_at: Date;
    epoch_seconds: number;
    paused: boolean;
    time_scale: number;
  }>('SELECT current_epoch, epoch_started_at, epoch_seconds, paused, time_scale FROM world_state WHERE id = 1');

  const ws = wsRes.rows[0];
  const hexRes = await pool.query<PublicHexRow>(
    `SELECT h.h3, h.name,
            ST_X(h.centroid::geometry) AS centroid_lng,
            ST_Y(h.centroid::geometry) AS centroid_lat,
            ST_AsGeoJSON(h.boundary::geometry) AS boundary_geojson,
            ST_X(h.anchor::geometry) AS anchor_lng,
            ST_Y(h.anchor::geometry) AS anchor_lat,
            h.anchor_note, h.geofence_radius_m, h.status,
            h.owner_agent_id, a.ens_name AS owner_ens, a.archetype AS owner_archetype,
            h.last_raided_epoch, h.captured_epoch, h.version
     FROM hexes h
     LEFT JOIN agents a ON a.id = h.owner_agent_id
     ORDER BY h.name ASC`,
  );

  const effectiveEpochSeconds = ws ? ws.epoch_seconds / Math.max(0.1, ws.time_scale) : ECON.EPOCH_SECONDS;
  const elapsedS = ws ? (Date.now() - new Date(ws.epoch_started_at).getTime()) / 1000 : 0;
  const secondsLeft = Math.max(0, Math.round(effectiveEpochSeconds - elapsedS));

  return {
    epoch: ws?.current_epoch ?? 0,
    epoch_started_at: ws?.epoch_started_at?.toISOString() ?? new Date().toISOString(),
    epoch_seconds: effectiveEpochSeconds,
    epoch_seconds_left: secondsLeft,
    paused: ws?.paused ?? false,
    time_scale: ws?.time_scale ?? 1,
    hexes: hexRes.rows.map((r) => ({
      h3: r.h3,
      name: r.name,
      centroid: [r.centroid_lng, r.centroid_lat] as [number, number],
      boundary: JSON.parse(r.boundary_geojson),
      anchor: [r.anchor_lng, r.anchor_lat] as [number, number],
      anchor_note: r.anchor_note,
      geofence_radius_m: r.geofence_radius_m,
      status: r.status,
      owner_agent_id: r.owner_agent_id,
      owner_ens: r.owner_ens,
      owner_archetype: r.owner_archetype,
      last_raided_epoch: r.last_raided_epoch,
      captured_epoch: r.captured_epoch,
    })),
  };
}

export async function getPublicHex(h3: string) {
  const world = await getWorldState();
  return world.hexes.find((h) => h.h3 === h3) ?? null;
}

export async function lapseHex(
  h3: string,
  epoch: number,
  client: PoolClient,
): Promise<{ lapsed: boolean; refund: bigint; penalty: bigint }> {
  const res = await client.query<{
    status: string;
    owner_agent_id: string | null;
    vault: string;
  }>('SELECT status, owner_agent_id, vault::text FROM hexes WHERE h3 = $1 FOR UPDATE', [h3]);

  const hex = res.rows[0];
  if (!hex || !hex.owner_agent_id) return { lapsed: false, refund: 0n, penalty: 0n };

  const vault = BigInt(hex.vault);
  const penalty = (vault * BigInt(Math.round(ECON.LAPSE_PENALTY_PCT * 100))) / 100n;
  const refund = vault - penalty;
  const ownerId = hex.owner_agent_id;

  await client.query(
    `UPDATE hexes
     SET status = 'UNCLAIMED', owner_agent_id = NULL, vault = 0, fortify_level = 0,
         version = version + 1, updated_at = now()
     WHERE h3 = $1`,
    [h3],
  );

  await client.query(
    `UPDATE vault_withdrawals SET state = 'CANCELLED' WHERE h3 = $1 AND state = 'QUEUED'`,
    [h3],
  );

  const ledgerEntries = [
    { account: `VAULT:${h3}`, delta: -vault, reason: 'LAPSE', refType: 'hex', refId: h3, epoch },
  ];
  if (penalty > 0n) {
    ledgerEntries.push({ account: 'SINK', delta: penalty, reason: 'LAPSE_PENALTY', refType: 'hex', refId: h3, epoch });
    await enqueueOutbox(
      {
        kind: 'HBAR_TRANSFER',
        idempotencyKey: `lapse:${h3}:e${epoch}:penalty`,
        payload: { fromPool: 'VAULT_POOL', toPool: 'SINK', tinybars: penalty.toString(), memo: `OP:LAPSE:${h3.slice(0, 8)}` },
      },
      client,
    );
  }
  if (refund > 0n) {
    ledgerEntries.push({ account: `AGENT:${ownerId}`, delta: refund, reason: 'LAPSE_REFUND', refType: 'hex', refId: h3, epoch });
    await enqueueOutbox(
      {
        kind: 'HBAR_TRANSFER',
        idempotencyKey: `lapse:${h3}:e${epoch}:refund`,
        payload: { fromPool: 'VAULT_POOL', toAgentId: ownerId, tinybars: refund.toString(), memo: `OP:LAPSE_REF:${h3.slice(0, 8)}` },
      },
      client,
    );
  }
  await recordLedgerEntries(ledgerEntries, client);

  await client.query(
    `UPDATE intel_reports SET invalidated_at = now(), invalidated_reason = 'hex.lapsed'
     WHERE h3 = $1 AND invalidated_at IS NULL`,
    [h3],
  );

  await emitEvent(
    {
      type: 'hex.lapsed',
      visibility: 'PUBLIC',
      agentId: ownerId,
      h3,
      epoch,
      payload: { refund: refund.toString(), penalty: penalty.toString() },
    },
    client,
  );

  return { lapsed: true, refund, penalty };
}
