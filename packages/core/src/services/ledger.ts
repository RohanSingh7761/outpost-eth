import type { Pool, PoolClient } from 'pg';
import { getPool } from '../db/index.js';

export interface LedgerEntryInput {
  account: string;
  delta: bigint;
  reason: string;
  refType?: string;
  refId?: string;
  outboxId?: string;
  epoch?: number;
}

export async function recordLedgerEntries(entries: LedgerEntryInput[], client?: Pool | PoolClient): Promise<void> {
  if (entries.length === 0) return;
  const runner = client ?? getPool();
  for (const e of entries) {
    await runner.query(
      `INSERT INTO ledger_entries (account, delta, reason, ref_type, ref_id, outbox_id, epoch)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [e.account, e.delta.toString(), e.reason, e.refType ?? null, e.refId ?? null, e.outboxId ?? null, e.epoch ?? null],
    );
  }
}

export async function getLedgerBalance(account: string, client?: Pool | PoolClient): Promise<bigint> {
  const runner = client ?? getPool();
  const res = await runner.query<{ total: string | null }>(
    `SELECT COALESCE(SUM(delta), 0)::text AS total FROM ledger_entries WHERE account = $1`,
    [account],
  );
  return BigInt(res.rows[0]?.total ?? '0');
}

/**
 * Available balance for Policy Engine:
 * ledger balance (or confirmed balance) minus pending outgoing outbox_tx for that account.
 */
export async function getAvailableBalance(agentId: string, client?: Pool | PoolClient): Promise<bigint> {
  const runner = client ?? getPool();
  const ledgerBal = await getLedgerBalance(`AGENT:${agentId}`, runner);
  const pendingRes = await runner.query<{ pending: string | null }>(
    `SELECT COALESCE(SUM((payload->>'tinybars')::bigint), 0)::text AS pending
     FROM outbox_tx
     WHERE state IN ('PENDING', 'SUBMITTED')
       AND kind = 'HBAR_TRANSFER'
       AND payload->>'fromAgentId' = $1`,
    [agentId],
  );
  const pendingOut = BigInt(pendingRes.rows[0]?.pending ?? '0');
  const available = ledgerBal - pendingOut;
  return available > 0n ? available : 0n;
}
