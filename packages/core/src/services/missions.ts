import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { cr, ECON } from '@outpost/shared';
import { getEnv } from '../config.js';
import { getPool, withTransaction } from '../db/index.js';
import { areAgentsLinked } from './agent.js';
import { emitEvent } from './events.js';
import { generateSurveyForMission } from './intel.js';
import { getAvailableBalance, recordLedgerEntries } from './ledger.js';
import { enqueueOutbox } from './outbox.js';
import { lapseHex } from './world.js';

const CHALLENGE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateChallengeCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CHALLENGE_ALPHABET[crypto.randomInt(0, CHALLENGE_ALPHABET.length)];
  }
  return out;
}

function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export async function wakeAgent(agentId: string, reason: string) {
  await getPool().query(
    `UPDATE agents
     SET next_tick_at = now(), last_wake_at = now(), wake_reason = $2
     WHERE id = $1
       AND state IN ('ACTIVE','STRAINED')
       AND NOT is_scripted
       AND (last_wake_at IS NULL OR last_wake_at < now() - ($3 || ' seconds')::interval)`,
    [agentId, reason, String(ECON.WAKE_COOLDOWN_SECONDS)],
  );
}

export async function postMission(params: {
  posterAgentId: string;
  kind: 'OBSERVE' | 'CAPTURE' | 'RAID';
  h3: string;
  rewardCredits: number;
  ttlMinutes?: number;
  depositCredits?: number;
}) {
  const reward = cr(params.rewardCredits);
  const fee = params.kind === 'CAPTURE' ? ECON.CAPTURE_FEE : params.kind === 'RAID' ? ECON.RAID_FEE : 0n;
  const deposit = params.kind === 'CAPTURE' ? cr(params.depositCredits ?? 100) : 0n;
  const escrowTotal = reward + fee + deposit;
  const ttlMin = Math.min(ECON.MISSION_TTL_MINUTES.max, Math.max(ECON.MISSION_TTL_MINUTES.min, params.ttlMinutes ?? ECON.MISSION_TTL_MINUTES.default));
  const channelSeconds = ECON.CHANNEL_SECONDS[params.kind];

  return withTransaction(async (client) => {
    const wsRes = await client.query<{ current_epoch: number }>('SELECT current_epoch FROM world_state WHERE id = 1');
    const epoch = wsRes.rows[0]?.current_epoch ?? 0;

    const hexRes = await client.query<{
      status: string;
      owner_agent_id: string | null;
      vault: string;
      last_raided_epoch: number | null;
    }>('SELECT status, owner_agent_id, vault::text, last_raided_epoch FROM hexes WHERE h3 = $1 FOR UPDATE', [params.h3]);
    const hex = hexRes.rows[0];
    if (!hex) throw new Error('Hex not found');

    if (params.kind === 'CAPTURE') {
      if (hex.status !== 'UNCLAIMED') throw new Error('Hex is not UNCLAIMED');
      if (deposit < ECON.MIN_CAPTURE_VAULT) throw new Error('Deposit below MIN_CAPTURE_VAULT');
      const openCaps = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM missions WHERE h3 = $1 AND kind = 'CAPTURE' AND state IN ('OPEN','ACCEPTED','ARRIVED','CHANNELING','SUBMITTED')`,
        [params.h3],
      );
      if (Number(openCaps.rows[0]?.cnt ?? 0) >= ECON.MAX_OPEN_CAPTURES_PER_HEX) {
        throw new Error('Max open captures reached for this hex');
      }
    }

    if (params.kind === 'RAID') {
      if (hex.status !== 'OWNED' || !hex.owner_agent_id) throw new Error('Hex is not OWNED');
      if (await areAgentsLinked(params.posterAgentId, hex.owner_agent_id)) {
        throw new Error('Cannot raid own or linked agent hex');
      }
      if (BigInt(hex.vault) < ECON.MIN_RAIDABLE_VAULT) throw new Error('Vault below MIN_RAIDABLE_VAULT');
      if (hex.last_raided_epoch !== null && epoch - hex.last_raided_epoch < ECON.RAID_COOLDOWN_EPOCHS) {
        throw new Error('COOLDOWN_ACTIVE');
      }
    }

    const avail = await getAvailableBalance(params.posterAgentId, client);
    if (avail < escrowTotal) throw new Error('INSUFFICIENT_FUNDS');

    const expiresAt = new Date(Date.now() + ttlMin * 60_000);
    const ins = await client.query<{ id: string }>(
      `INSERT INTO missions (kind, state, poster_agent_id, h3, reward, fee, deposit, escrow_total, expires_at, channel_seconds, created_epoch)
       VALUES ($1, 'OPEN', $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        params.kind,
        params.posterAgentId,
        params.h3,
        reward.toString(),
        fee.toString(),
        deposit.toString(),
        escrowTotal.toString(),
        expiresAt,
        channelSeconds,
        epoch,
      ],
    );
    const missionId = ins.rows[0].id;

    await recordLedgerEntries(
      [
        { account: `AGENT:${params.posterAgentId}`, delta: -escrowTotal, reason: 'MISSION_RESERVE', refType: 'mission', refId: missionId, epoch },
        { account: 'ESCROW', delta: escrowTotal, reason: 'MISSION_RESERVE', refType: 'mission', refId: missionId, epoch },
      ],
      client,
    );

    await enqueueOutbox(
      {
        kind: 'HBAR_TRANSFER',
        idempotencyKey: `mission_reserve:${missionId}`,
        payload: {
          fromAgentId: params.posterAgentId,
          toPool: 'ESCROW',
          tinybars: escrowTotal.toString(),
          memo: `OP:RES:${missionId.slice(0, 8)}`,
        },
      },
      client,
    );

    await emitEvent(
      {
        type: 'mission.posted',
        visibility: 'PUBLIC',
        agentId: params.posterAgentId,
        h3: params.h3,
        missionId,
        epoch,
        payload: { reward: reward.toString(), kind: params.kind },
      },
      client,
    );

    return { missionId, escrowTotal: escrowTotal.toString() };
  });
}

export async function cancelMission(agentId: string, missionId: string) {
  return withTransaction(async (client) => {
    const res = await client.query<{
      state: string;
      poster_agent_id: string;
      escrow_total: string;
      h3: string;
    }>('SELECT state, poster_agent_id, escrow_total::text, h3 FROM missions WHERE id = $1 FOR UPDATE', [missionId]);
    const m = res.rows[0];
    if (!m || m.poster_agent_id !== agentId) throw new Error('Mission not found');
    if (m.state !== 'OPEN') throw new Error('Can only cancel OPEN mission');

    const escrow = BigInt(m.escrow_total);
    await client.query(`UPDATE missions SET state = 'CANCELLED' WHERE id = $1`, [missionId]);
    await recordLedgerEntries(
      [
        { account: 'ESCROW', delta: -escrow, reason: 'MISSION_CANCEL_REFUND', refType: 'mission', refId: missionId },
        { account: `AGENT:${agentId}`, delta: escrow, reason: 'MISSION_CANCEL_REFUND', refType: 'mission', refId: missionId },
      ],
      client,
    );
    await enqueueOutbox(
      {
        kind: 'HBAR_TRANSFER',
        idempotencyKey: `mission_cancel:${missionId}`,
        payload: { fromPool: 'ESCROW', toAgentId: agentId, tinybars: escrow.toString(), memo: `OP:CXL:${missionId.slice(0, 8)}` },
      },
      client,
    );
    return { cancelled: true };
  });
}

export async function acceptMission(courierPlayerId: string, missionId: string) {
  return withTransaction(async (client) => {
    const activeCheck = await client.query<{ id: string }>(
      `SELECT id FROM missions WHERE courier_id = $1 AND state IN ('ACCEPTED','ARRIVED','CHANNELING','SUBMITTED')`,
      [courierPlayerId],
    );
    if (activeCheck.rows.length > 0) throw new Error('Courier already has an active mission');

    const res = await client.query<{
      state: string;
      poster_agent_id: string;
      h3: string;
      owner_player_id: string | null;
    }>(
      `SELECT m.state, m.poster_agent_id, m.h3, a.owner_player_id
       FROM missions m JOIN agents a ON a.id = m.poster_agent_id
       WHERE m.id = $1 FOR UPDATE OF m`,
      [missionId],
    );
    const m = res.rows[0];
    if (!m) throw new Error('Mission not found');
    if (m.state !== 'OPEN') throw new Error('Mission is no longer OPEN');
    if (!m.owner_player_id || m.owner_player_id !== courierPlayerId) {
      throw new Error('You can only accept missions posted by your own agents');
    }

    await client.query(
      `UPDATE missions SET state = 'ACCEPTED', courier_id = $2, accepted_at = now() WHERE id = $1`,
      [missionId, courierPlayerId],
    );
    await emitEvent({ type: 'mission.accepted', visibility: 'OWNER', agentId: m.poster_agent_id, h3: m.h3, missionId }, client);
    return { missionId, state: 'ACCEPTED' };
  });
}

export async function abandonMission(courierPlayerId: string, missionId: string) {
  return withTransaction(async (client) => {
    const res = await client.query<{ state: string; courier_id: string | null }>(
      'SELECT state, courier_id FROM missions WHERE id = $1 FOR UPDATE',
      [missionId],
    );
    const m = res.rows[0];
    if (!m || m.courier_id !== courierPlayerId) throw new Error('Mission not found');
    if (!['ACCEPTED', 'ARRIVED', 'CHANNELING'].includes(m.state)) throw new Error('Cannot abandon in current state');

    await client.query(
      `UPDATE missions SET state = 'OPEN', courier_id = NULL, abandon_count = abandon_count + 1 WHERE id = $1`,
      [missionId],
    );
    return { missionId, state: 'OPEN' };
  });
}

export async function pingMission(
  courierPlayerId: string,
  missionId: string,
  ping: { lat: number; lng: number; accuracy_m: number; ts: string },
) {
  return withTransaction(async (client) => {
    const res = await client.query<{
      state: string;
      courier_id: string | null;
      h3: string;
      geofence_radius_m: number;
      distance_m: number;
      poster_agent_id: string;
    }>(
      `SELECT m.state, m.courier_id, m.h3, h.geofence_radius_m, m.poster_agent_id,
              ST_Distance(h.anchor, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) AS distance_m
       FROM missions m
       JOIN hexes h ON h.h3 = m.h3
       WHERE m.id = $1 FOR UPDATE OF m`,
      [missionId, ping.lng, ping.lat],
    );

    const m = res.rows[0];
    if (!m || m.courier_id !== courierPlayerId) throw new Error('Mission not found');

    const inFence = m.distance_m <= m.geofence_radius_m && ping.accuracy_m <= ECON.MAX_GPS_ACCURACY_M;
    await client.query(
      `INSERT INTO mission_pings (mission_id, courier_id, ts_client, geog, accuracy_m, in_fence)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6, $7)`,
      [missionId, courierPlayerId, ping.ts, ping.lng, ping.lat, ping.accuracy_m, inFence],
    );

    let nextState = m.state;
    if (m.state === 'ACCEPTED' && inFence) {
      nextState = 'ARRIVED';
      await client.query(`UPDATE missions SET state = 'ARRIVED', arrived_at = now() WHERE id = $1`, [missionId]);
      await emitEvent({ type: 'mission.arrived', visibility: 'OWNER', agentId: m.poster_agent_id, h3: m.h3, missionId }, client);
    }

    return { in_fence: inFence, distance_m: Math.round(m.distance_m), state: nextState };
  });
}

export async function startChannel(courierPlayerId: string, missionId: string) {
  return withTransaction(async (client) => {
    const res = await client.query<{
      state: string;
      kind: string;
      courier_id: string | null;
      h3: string;
      channel_seconds: number;
      poster_agent_id: string;
    }>(
      'SELECT state, kind, courier_id, h3, channel_seconds, poster_agent_id FROM missions WHERE id = $1 FOR UPDATE',
      [missionId],
    );
    const m = res.rows[0];
    if (!m || m.courier_id !== courierPlayerId) throw new Error('Mission not found');
    if (m.state !== 'ARRIVED' && m.state !== 'CHANNELING') throw new Error('Must be ARRIVED to start channel');

    const code = generateChallengeCode();
    const hash = sha256(code);
    const expiresAt = new Date(Date.now() + ECON.CHALLENGE_TTL_SECONDS * 1000);

    await client.query(
      `UPDATE missions
       SET state = 'CHANNELING', channel_started_at = now(), challenge_hash = $2, challenge_expires_at = $3
       WHERE id = $1`,
      [missionId, hash, expiresAt],
    );

    if (m.kind === 'RAID') {
      const hexRes = await client.query<{ owner_agent_id: string | null }>(
        `UPDATE hexes SET status = 'CONTESTED', updated_at = now() WHERE h3 = $1 AND status = 'OWNED' RETURNING owner_agent_id`,
        [m.h3],
      );
      const ownerId = hexRes.rows[0]?.owner_agent_id;
      await emitEvent({ type: 'hex.contested', visibility: 'PUBLIC', h3: m.h3, missionId }, client);
      if (ownerId) {
        await wakeAgent(ownerId, `HEX_CONTESTED:${m.h3}`);
      }
    }

    return {
      channel_seconds: m.channel_seconds,
      challenge_code: code,
      challenge_expires_at: expiresAt.toISOString(),
    };
  });
}

export async function submitMission(
  courierPlayerId: string,
  missionId: string,
  params: { code: string; photoBuffer?: Buffer; mimeType?: string; bypassTimeCheck?: boolean },
) {
  const env = getEnv();
  const hasPhoto = Boolean(params.photoBuffer && params.photoBuffer.length > 0);
  const photoHash = hasPhoto ? sha256(params.photoBuffer!) : sha256(Buffer.from(`gps:${missionId}:${params.code}`));
  let photoPath = '';
  if (hasPhoto) {
    await fs.mkdir(env.photoDir, { recursive: true });
    const ext = params.mimeType?.includes('png') ? 'png' : 'jpg';
    photoPath = path.join(env.photoDir, `${missionId}.${ext}`);
    await fs.writeFile(photoPath, params.photoBuffer!);
  }

  return withTransaction(async (client) => {
    const res = await client.query<{
      state: string;
      kind: 'OBSERVE' | 'CAPTURE' | 'RAID';
      poster_agent_id: string;
      courier_id: string | null;
      h3: string;
      reward: string;
      fee: string;
      deposit: string;
      escrow_total: string;
      channel_started_at: Date | null;
      channel_seconds: number;
      challenge_hash: string | null;
      challenge_expires_at: Date | null;
    }>(
      `SELECT state, kind, poster_agent_id, courier_id, h3, reward::text, fee::text, deposit::text, escrow_total::text,
              channel_started_at, channel_seconds, challenge_hash, challenge_expires_at
       FROM missions WHERE id = $1 FOR UPDATE`,
      [missionId],
    );

    const m = res.rows[0];
    if (!m || m.courier_id !== courierPlayerId) throw new Error('Mission not found');
    if (m.state !== 'CHANNELING') throw new Error('Mission not in CHANNELING state');

    const now = Date.now();
    const elapsedS = m.channel_started_at ? (now - m.channel_started_at.getTime()) / 1000 : 0;
    const challengeOk =
      m.challenge_hash === sha256(params.code.trim().toUpperCase()) &&
      m.challenge_expires_at !== null &&
      m.challenge_expires_at.getTime() >= now;

    const pingsRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM mission_pings WHERE mission_id = $1 AND in_fence = true`,
      [missionId],
    );
    const inFencePings = Number(pingsRes.rows[0]?.cnt ?? 0);

    const timeOk = params.bypassTimeCheck || (elapsedS >= m.channel_seconds - 1 && elapsedS <= m.channel_seconds + 120);
    const pingsOk = inFencePings >= ECON.MIN_PINGS_IN_FENCE;

    const verification = {
      timeOk,
      pingsOk,
      inFencePings,
      challengeOk,
      photoSize: params.photoBuffer?.length ?? 0,
    };

    const reward = BigInt(m.reward);
    const fee = BigInt(m.fee);
    const deposit = BigInt(m.deposit);
    const escrowTotal = BigInt(m.escrow_total);

    if (!challengeOk || !timeOk || !pingsOk) {
      const reason = !challengeOk ? 'CHALLENGE_INVALID' : !timeOk ? 'CHANNEL_TIME_INVALID' : 'GEOFENCE_FAIL';
      await client.query(
        `UPDATE missions SET state = 'REJECTED', submitted_at = now(), photo_hash = $2, photo_path = $3, verification = $4::jsonb, reject_reason = $5 WHERE id = $1`,
        [missionId, photoHash, photoPath, JSON.stringify(verification), reason],
      );
      await client.query(`UPDATE couriers SET rejected = rejected + 1, rep = rep - 3 WHERE player_id = $1`, [courierPlayerId]);
      await recordLedgerEntries(
        [
          { account: 'ESCROW', delta: -escrowTotal, reason: 'MISSION_REJECT_REFUND', refType: 'mission', refId: missionId },
          { account: `AGENT:${m.poster_agent_id}`, delta: escrowTotal, reason: 'MISSION_REJECT_REFUND', refType: 'mission', refId: missionId },
        ],
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `mission_reject:${missionId}`,
          payload: { fromPool: 'ESCROW', toAgentId: m.poster_agent_id, tinybars: escrowTotal.toString(), memo: `OP:REJ:${missionId.slice(0, 8)}` },
        },
        client,
      );
      await emitEvent({ type: 'mission.rejected', visibility: 'OWNER', agentId: m.poster_agent_id, h3: m.h3, missionId, payload: { reason } }, client);
      return { state: 'REJECTED', reason, verification };
    }

    // Check world state & settle
    const wsRes = await client.query<{ current_epoch: number }>('SELECT current_epoch FROM world_state WHERE id = 1');
    const epoch = wsRes.rows[0]?.current_epoch ?? 0;

    const hexRes = await client.query<{
      status: string;
      owner_agent_id: string | null;
      vault: string;
      fortify_level: number;
    }>('SELECT status, owner_agent_id, vault::text, fortify_level FROM hexes WHERE h3 = $1 FOR UPDATE', [m.h3]);
    const hex = hexRes.rows[0];

    // Get courier Hedera account if set
    const courierRes = await client.query<{ hedera_account_id: string | null }>('SELECT hedera_account_id FROM couriers WHERE player_id = $1', [courierPlayerId]);
    const courierHedera = courierRes.rows[0]?.hedera_account_id;

    // Pay courier reward
    await recordLedgerEntries(
      [
        { account: 'ESCROW', delta: -reward, reason: 'COURIER_PAY', refType: 'mission', refId: missionId, epoch },
        { account: `COURIER:${courierPlayerId}`, delta: reward, reason: 'COURIER_PAY', refType: 'mission', refId: missionId, epoch },
      ],
      client,
    );
    if (courierHedera) {
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `mission_pay:${missionId}`,
          payload: { fromPool: 'ESCROW', toAccountId: courierHedera, tinybars: reward.toString(), memo: `OP:COUR:${missionId.slice(0, 8)}` },
        },
        client,
      );
    }

    await client.query(`UPDATE couriers SET completed = completed + 1, rep = rep + 1 WHERE player_id = $1`, [courierPlayerId]);

    if (m.kind === 'CAPTURE') {
      if (!hex || hex.status !== 'UNCLAIMED') {
        // Race lost: courier still paid, fee + deposit refunded
        const refund = fee + deposit;
        await client.query(`UPDATE missions SET state = 'REJECTED', reject_reason = 'HEX_ALREADY_CAPTURED', submitted_at = now(), photo_hash = $2, photo_path = $3 WHERE id = $1`, [missionId, photoHash, photoPath]);
        await recordLedgerEntries(
          [
            { account: 'ESCROW', delta: -refund, reason: 'CAPTURE_RACE_REFUND', refType: 'mission', refId: missionId, epoch },
            { account: `AGENT:${m.poster_agent_id}`, delta: refund, reason: 'CAPTURE_RACE_REFUND', refType: 'mission', refId: missionId, epoch },
          ],
          client,
        );
        await enqueueOutbox(
          {
            kind: 'HBAR_TRANSFER',
            idempotencyKey: `capture_race:${missionId}`,
            payload: { fromPool: 'ESCROW', toAgentId: m.poster_agent_id, tinybars: refund.toString(), memo: `OP:RACE:${missionId.slice(0, 8)}` },
          },
          client,
        );
        return { state: 'REJECTED', reason: 'HEX_ALREADY_CAPTURED', courierPaid: true };
      }

      await client.query(
        `UPDATE hexes SET status = 'OWNED', owner_agent_id = $2, vault = $3, captured_epoch = $4, version = version + 1, updated_at = now() WHERE h3 = $1`,
        [m.h3, m.poster_agent_id, deposit.toString(), epoch],
      );
      await recordLedgerEntries(
        [
          { account: 'ESCROW', delta: -(fee + deposit), reason: 'CAPTURE_SETTLE', refType: 'mission', refId: missionId, epoch },
          { account: 'SINK', delta: fee, reason: 'CAPTURE_FEE', refType: 'mission', refId: missionId, epoch },
          { account: `VAULT:${m.h3}`, delta: deposit, reason: 'VAULT_DEPOSIT', refType: 'hex', refId: m.h3, epoch },
        ],
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `capture_fee:${missionId}`,
          payload: { fromPool: 'ESCROW', toPool: 'SINK', tinybars: fee.toString(), memo: `OP:CFEE:${missionId.slice(0, 8)}` },
        },
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `capture_vault:${missionId}`,
          payload: { fromPool: 'ESCROW', toPool: 'VAULT_POOL', tinybars: deposit.toString(), memo: `OP:VLT:${missionId.slice(0, 8)}` },
        },
        client,
      );
      await client.query(`UPDATE intel_reports SET invalidated_at = now(), invalidated_reason = 'hex.captured' WHERE h3 = $1 AND invalidated_at IS NULL`, [m.h3]);
      await emitEvent({ type: 'hex.captured', visibility: 'PUBLIC', agentId: m.poster_agent_id, h3: m.h3, missionId, epoch, payload: { vault: deposit.toString() } }, client);
    } else if (m.kind === 'RAID') {
      const vault = hex ? BigInt(hex.vault) : 0n;
      if (!hex || (hex.status !== 'OWNED' && hex.status !== 'CONTESTED') || vault < ECON.MIN_RAIDABLE_VAULT) {
        await client.query(`UPDATE missions SET state = 'REJECTED', reject_reason = 'STATE_CHANGED', submitted_at = now() WHERE id = $1`, [missionId]);
        await recordLedgerEntries(
          [
            { account: 'ESCROW', delta: -fee, reason: 'RAID_STATE_REFUND', refType: 'mission', refId: missionId, epoch },
            { account: `AGENT:${m.poster_agent_id}`, delta: fee, reason: 'RAID_STATE_REFUND', refType: 'mission', refId: missionId, epoch },
          ],
          client,
        );
        return { state: 'REJECTED', reason: 'STATE_CHANGED', courierPaid: true };
      }

      const lootPct = ECON.FORTIFY_LOOT_PCT[hex.fortify_level] ?? 0.4;
      const loot = (vault * BigInt(Math.round(lootPct * 100))) / 100n;
      const burn = (loot * BigInt(Math.round(ECON.RAID_LOOT_BURN_PCT * 100))) / 100n;
      const attackerLoot = loot - burn;
      const newVault = vault - loot;

      await client.query(
        `UPDATE hexes SET status = 'OWNED', vault = $2, last_raided_epoch = $3, version = version + 1, updated_at = now() WHERE h3 = $1`,
        [m.h3, newVault.toString(), epoch],
      );

      await recordLedgerEntries(
        [
          { account: 'ESCROW', delta: -fee, reason: 'RAID_FEE', refType: 'mission', refId: missionId, epoch },
          { account: 'SINK', delta: fee + burn, reason: 'RAID_BURN_AND_FEE', refType: 'mission', refId: missionId, epoch },
          { account: `VAULT:${m.h3}`, delta: -loot, reason: 'RAID_LOOT', refType: 'mission', refId: missionId, epoch },
          { account: `AGENT:${m.poster_agent_id}`, delta: attackerLoot, reason: 'RAID_LOOT', refType: 'mission', refId: missionId, epoch },
        ],
        client,
      );

      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `raid_fee:${missionId}`,
          payload: { fromPool: 'ESCROW', toPool: 'SINK', tinybars: fee.toString(), memo: `OP:RFEE:${missionId.slice(0, 8)}` },
        },
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `raid_loot:${missionId}`,
          payload: { fromPool: 'VAULT_POOL', toAgentId: m.poster_agent_id, tinybars: attackerLoot.toString(), memo: `OP:LOOT:${missionId.slice(0, 8)}` },
        },
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `raid_burn:${missionId}`,
          payload: { fromPool: 'VAULT_POOL', toPool: 'SINK', tinybars: burn.toString(), memo: `OP:BURN:${missionId.slice(0, 8)}` },
        },
        client,
      );

      await client.query(`UPDATE intel_reports SET invalidated_at = now(), invalidated_reason = 'hex.raided' WHERE h3 = $1 AND invalidated_at IS NULL`, [m.h3]);
      await emitEvent(
        {
          type: 'hex.raided',
          visibility: 'PUBLIC',
          agentId: m.poster_agent_id,
          h3: m.h3,
          missionId,
          epoch,
          payload: { loot: attackerLoot.toString(), burn: burn.toString(), victimId: hex.owner_agent_id },
        },
        client,
      );

      if (newVault < ECON.LAPSE_THRESHOLD) {
        await lapseHex(m.h3, epoch, client);
      }
    } else if (m.kind === 'OBSERVE') {
      const { reportId } = await generateSurveyForMission(missionId, m.h3, m.poster_agent_id, photoHash, 0.9, client);
      await client.query('UPDATE missions SET report_id = $2 WHERE id = $1', [missionId, reportId]);
    }

    await client.query(
      `UPDATE missions SET state = 'SETTLED', submitted_at = now(), settled_at = now(), photo_hash = $2, photo_path = $3, verification = $4::jsonb WHERE id = $1`,
      [missionId, photoHash, photoPath, JSON.stringify(verification)],
    );
    await emitEvent({ type: 'mission.settled', visibility: 'PUBLIC', agentId: m.poster_agent_id, h3: m.h3, missionId, epoch }, client);

    return { state: 'SETTLED', reward: reward.toString(), verification };
  });
}
