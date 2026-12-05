import crypto from 'node:crypto';
import { ECON } from '@outpost/shared';
import { getPool, withTransaction } from '../db/index.js';
import { logger } from '../logger.js';
import { computeRunway } from './agent.js';
import { emitEvent } from './events.js';
import { recordLedgerEntries } from './ledger.js';
import { enqueueOutbox } from './outbox.js';
import { lapseHex } from './world.js';

export async function resolveEpoch(): Promise<{ epoch: number; skipped?: boolean }> {
  return withTransaction(async (client) => {
    const lockRes = await client.query<{ acquired: boolean }>('SELECT pg_try_advisory_xact_lock(424242) AS acquired');
    if (!lockRes.rows[0]?.acquired) {
      return { epoch: -1, skipped: true };
    }

    const wsRes = await client.query<{
      current_epoch: number;
      epoch_started_at: Date;
      paused: boolean;
    }>('SELECT current_epoch, epoch_started_at, paused FROM world_state WHERE id = 1 FOR UPDATE');

    const ws = wsRes.rows[0];
    if (!ws || ws.paused) {
      return { epoch: ws?.current_epoch ?? 0, skipped: true };
    }

    const epoch = ws.current_epoch;

    // 1. Expire missions past expires_at and refund escrow
    const expiredMissions = await client.query<{
      id: string;
      poster_agent_id: string;
      escrow_total: string;
      h3: string;
    }>(
      `SELECT id, poster_agent_id, escrow_total::text, h3 FROM missions
       WHERE state IN ('OPEN','ACCEPTED','ARRIVED') AND expires_at <= now()
       FOR UPDATE`,
    );

    for (const m of expiredMissions.rows) {
      const escrow = BigInt(m.escrow_total);
      await client.query(`UPDATE missions SET state = 'EXPIRED' WHERE id = $1`, [m.id]);
      await recordLedgerEntries(
        [
          { account: 'ESCROW', delta: -escrow, reason: 'MISSION_EXPIRE_REFUND', refType: 'mission', refId: m.id, epoch },
          { account: `AGENT:${m.poster_agent_id}`, delta: escrow, reason: 'MISSION_EXPIRE_REFUND', refType: 'mission', refId: m.id, epoch },
        ],
        client,
      );
      await enqueueOutbox(
        {
          kind: 'HBAR_TRANSFER',
          idempotencyKey: `mission_expire:${m.id}`,
          payload: {
            fromPool: 'ESCROW',
            toAgentId: m.poster_agent_id,
            tinybars: escrow.toString(),
            memo: `OP:EXP:${m.id.slice(0, 8)}`,
          },
        },
        client,
      );
      await emitEvent(
        { type: 'mission.expired', visibility: 'OWNER', agentId: m.poster_agent_id, h3: m.h3, missionId: m.id, epoch },
        client,
      );
    }

    // 2. Mature queued vault withdrawals
    const withdrawals = await client.query<{ id: string; h3: string; agent_id: string; amount: string }>(
      `SELECT id, h3, agent_id, amount::text FROM vault_withdrawals
       WHERE state = 'QUEUED' AND execute_at_epoch <= $1
       FOR UPDATE`,
      [epoch],
    );
    for (const w of withdrawals.rows) {
      const amt = BigInt(w.amount);
      const hexRes = await client.query<{ vault: string; owner_agent_id: string | null }>(
        'SELECT vault::text, owner_agent_id FROM hexes WHERE h3 = $1 FOR UPDATE',
        [w.h3],
      );
      const hex = hexRes.rows[0];
      if (hex && hex.owner_agent_id === w.agent_id && BigInt(hex.vault) >= amt) {
        await client.query('UPDATE hexes SET vault = vault - $2, version = version + 1 WHERE h3 = $1', [w.h3, amt.toString()]);
        await client.query(`UPDATE vault_withdrawals SET state = 'EXECUTED' WHERE id = $1`, [w.id]);
        await recordLedgerEntries(
          [
            { account: `VAULT:${w.h3}`, delta: -amt, reason: 'VAULT_WITHDRAW', refType: 'withdrawal', refId: w.id, epoch },
            { account: `AGENT:${w.agent_id}`, delta: amt, reason: 'VAULT_WITHDRAW', refType: 'withdrawal', refId: w.id, epoch },
          ],
          client,
        );
        await enqueueOutbox(
          {
            kind: 'HBAR_TRANSFER',
            idempotencyKey: `withdraw:${w.id}`,
            payload: { fromPool: 'VAULT_POOL', toAgentId: w.agent_id, tinybars: amt.toString(), memo: `OP:WDR:${w.h3.slice(0, 8)}` },
          },
          client,
        );
        await emitEvent({ type: 'vault.withdrawn', visibility: 'OWNER', agentId: w.agent_id, h3: w.h3, epoch }, client);
      } else {
        await client.query(`UPDATE vault_withdrawals SET state = 'CANCELLED' WHERE id = $1`, [w.id]);
      }
    }

    // 3. Upkeep + 4. Lapse check on owned hexes
    const ownedHexes = await client.query<{
      h3: string;
      owner_agent_id: string;
      vault: string;
      fortify_level: number;
      richness: string;
    }>(
      `SELECT h.h3, h.owner_agent_id, h.vault::text, h.fortify_level, t.richness::text
       FROM hexes h
       JOIN hex_truth t ON t.h3 = h.h3
       WHERE h.status IN ('OWNED','CONTESTED') AND h.owner_agent_id IS NOT NULL
       FOR UPDATE OF h`,
    );

    let totalUpkeep = 0n;
    const activeOwners: Array<{ h3: string; ownerId: string; weight: number }> = [];

    for (const h of ownedHexes.rows) {
      let vault = BigInt(h.vault);
      const pctUpkeep = (vault * BigInt(Math.round(ECON.UPKEEP_PCT * 100))) / 100n;
      const minUpkeep = 1_000_000n; // 1 credit
      const upkeep = pctUpkeep > minUpkeep ? pctUpkeep : minUpkeep;
      const actualUpkeep = upkeep <= vault ? upkeep : vault;

      if (actualUpkeep > 0n) {
        vault -= actualUpkeep;
        totalUpkeep += actualUpkeep;
        await client.query('UPDATE hexes SET vault = $2, version = version + 1 WHERE h3 = $1', [h.h3, vault.toString()]);
        await recordLedgerEntries(
          [
            { account: `VAULT:${h.h3}`, delta: -actualUpkeep, reason: 'UPKEEP', refType: 'hex', refId: h.h3, epoch },
            { account: 'SINK', delta: actualUpkeep, reason: 'UPKEEP', refType: 'hex', refId: h.h3, epoch },
          ],
          client,
        );
        await enqueueOutbox(
          {
            kind: 'HBAR_TRANSFER',
            idempotencyKey: `upkeep:${h.h3}:e${epoch}`,
            payload: { fromPool: 'VAULT_POOL', toPool: 'SINK', tinybars: actualUpkeep.toString(), memo: `OP:UPK:${h.h3.slice(0, 8)}` },
          },
          client,
        );
      }

      if (vault < ECON.LAPSE_THRESHOLD) {
        await lapseHex(h.h3, epoch, client);
      } else {
        const cappedVault = vault < ECON.EMISSION_VAULT_CAP ? vault : ECON.EMISSION_VAULT_CAP;
        const weight = Number(h.richness) * (Number(cappedVault) / 1_000_000);
        if (weight > 0) {
          activeOwners.push({ h3: h.h3, ownerId: h.owner_agent_id, weight });
        }
      }
    }

    // 5. Emission distribution
    let totalEmission = 0n;
    const sumWeight = activeOwners.reduce((acc, o) => acc + o.weight, 0);
    if (sumWeight > 0 && activeOwners.length > 0) {
      let distributed = 0n;
      let maxIdx = 0;
      for (let i = 0; i < activeOwners.length; i++) {
        if (activeOwners[i].weight > activeOwners[maxIdx].weight) maxIdx = i;
      }

      const shares = activeOwners.map((o) => {
        const share = BigInt(Math.floor((Number(ECON.EMISSION_PER_EPOCH) * o.weight) / sumWeight));
        distributed += share;
        return share;
      });
      const remainder = ECON.EMISSION_PER_EPOCH - distributed;
      shares[maxIdx] += remainder;
      totalEmission = ECON.EMISSION_PER_EPOCH;

      for (let i = 0; i < activeOwners.length; i++) {
        const amt = shares[i];
        if (amt <= 0n) continue;
        const { h3, ownerId } = activeOwners[i];
        await recordLedgerEntries(
          [
            { account: 'EMISSION_POOL', delta: -amt, reason: 'EMISSION', refType: 'hex', refId: h3, epoch },
            { account: `AGENT:${ownerId}`, delta: amt, reason: 'EMISSION', refType: 'hex', refId: h3, epoch },
          ],
          client,
        );
        await enqueueOutbox(
          {
            kind: 'HBAR_TRANSFER',
            idempotencyKey: `emission:${h3}:e${epoch}`,
            payload: { fromPool: 'EMISSION_POOL', toAgentId: ownerId, tinybars: amt.toString(), memo: `OP:EMI:${h3.slice(0, 8)}` },
          },
          client,
        );
      }
    }

    // 6. Release expired listing exclusivity holds
    await client.query(
      `UPDATE listings SET state = 'ACTIVE', held_by_agent_id = NULL, held_until = NULL
       WHERE state = 'HELD' AND held_until <= now()`,
    );

    // 7. Update agent states (ACTIVE / STRAINED / DORMANT)
    const agentsRes = await client.query<{ id: string; state: string; is_scripted: boolean }>(
      `SELECT id, state, is_scripted FROM agents WHERE state IN ('ACTIVE','STRAINED')`,
    );
    for (const ag of agentsRes.rows) {
      if (ag.is_scripted) continue;
      const { available, expectedTickCost, runwayTicks } = await computeRunway(ag.id);
      if (available < expectedTickCost) {
        await client.query(`UPDATE agents SET state = 'DORMANT' WHERE id = $1`, [ag.id]);
        await emitEvent({ type: 'agent.dormant', visibility: 'PUBLIC', agentId: ag.id, epoch }, client);
      } else if (ag.state === 'ACTIVE' && runwayTicks < 5) {
        await client.query(`UPDATE agents SET state = 'STRAINED' WHERE id = $1`, [ag.id]);
      } else if (ag.state === 'STRAINED' && runwayTicks >= 8) {
        await client.query(`UPDATE agents SET state = 'ACTIVE' WHERE id = $1`, [ag.id]);
      }
    }

    // 8. Increment epoch, store summary, emit epoch.tick
    const nextEpoch = epoch + 1;
    const summary = {
      emission: totalEmission.toString(),
      upkeep: totalUpkeep.toString(),
      ownedHexes: activeOwners.length,
    };
    const stateHash = crypto.createHash('sha256').update(JSON.stringify(summary)).digest('hex');

    await client.query(
      `INSERT INTO epochs (n, started_at, ended_at, emission, summary, state_hash)
       VALUES ($1, $2, now(), $3, $4::jsonb, $5)
       ON CONFLICT (n) DO UPDATE SET ended_at = now(), emission = $3, summary = $4::jsonb, state_hash = $5`,
      [epoch, ws.epoch_started_at, totalEmission.toString(), JSON.stringify(summary), stateHash],
    );

    await client.query(
      `UPDATE world_state SET current_epoch = $1, epoch_started_at = now() WHERE id = 1`,
      [nextEpoch],
    );

    await emitEvent(
      {
        type: 'epoch.tick',
        visibility: 'PUBLIC',
        epoch,
        payload: summary,
      },
      client,
    );

    logger.info({ epoch, nextEpoch, ownedHexes: activeOwners.length }, 'Epoch resolved');
    return { epoch };
  }, true);
}
