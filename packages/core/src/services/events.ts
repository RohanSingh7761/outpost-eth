import type { PoolClient } from 'pg';
import type { EventType, EventVis } from '@outpost/shared';
import { getPool } from '../db/index.js';

export interface EmitEventInput {
  type: EventType;
  visibility?: EventVis;
  agentId?: string | null;
  h3?: string | null;
  missionId?: string | null;
  epoch?: number | null;
  payload?: Record<string, unknown>;
  hederaTxId?: string | null;
  hcsSequence?: number | null;
}

export async function emitEvent(input: EmitEventInput, client?: PoolClient): Promise<number> {
  const runner = client ?? getPool();
  const res = await runner.query<{ id: string }>(
    `INSERT INTO events (type, visibility, agent_id, h3, mission_id, epoch, payload, hedera_tx_id, hcs_sequence)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
     RETURNING id`,
    [
      input.type,
      input.visibility ?? 'PUBLIC',
      input.agentId ?? null,
      input.h3 ?? null,
      input.missionId ?? null,
      input.epoch ?? null,
      JSON.stringify(input.payload ?? {}),
      input.hederaTxId ?? null,
      input.hcsSequence ?? null,
    ],
  );
  const eventId = Number(res.rows[0].id);
  await runner.query(`SELECT pg_notify('outpost_events', $1)`, [String(eventId)]);
  return eventId;
}
