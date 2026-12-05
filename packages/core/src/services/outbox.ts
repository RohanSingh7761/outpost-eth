import type { PoolClient } from 'pg';
import { getEnv } from '../config.js';
import { getPool, withTransaction } from '../db/index.js';
import { logger } from '../logger.js';
import { emitEvent } from './events.js';
import { getMirrorTxStatus, submitHcsMessage, transferHbar } from './hedera.js';
import { getAgentWalletCredentials } from './wallet.js';

export type OutboxKind = 'HBAR_TRANSFER' | 'NFT_TRANSFER' | 'HCS_MESSAGE' | 'ACCOUNT_CREATE' | 'ENS_SUBNAME';

export interface OutboxTxRow {
  id: string;
  idempotency_key: string;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  state: 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
  hedera_tx_id: string | null;
  attempts: number;
  last_error: string | null;
  depends_on: string | null;
}

export async function enqueueOutbox(
  params: {
    kind: OutboxKind;
    payload: Record<string, unknown>;
    idempotencyKey: string;
    dependsOn?: string;
  },
  client?: PoolClient,
): Promise<string | null> {
  const runner = client ?? getPool();
  const res = await runner.query<{ id: string }>(
    `INSERT INTO outbox_tx (idempotency_key, kind, payload, depends_on)
     VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [params.idempotencyKey, params.kind, JSON.stringify(params.payload), params.dependsOn ?? null],
  );
  return res.rows[0]?.id ?? null;
}

function resolvePoolAccount(role: string): { accountId: string; privateKey: string } {
  const env = getEnv();
  switch (role) {
    case 'TREASURY':
      return { accountId: env.hederaTreasuryId, privateKey: env.hederaTreasuryKey };
    case 'EMISSION_POOL':
      return { accountId: env.hederaEmissionPoolId, privateKey: env.hederaEmissionPoolKey };
    case 'ESCROW':
      return { accountId: env.hederaEscrowId, privateKey: env.hederaEscrowKey };
    case 'VAULT_POOL':
      return { accountId: env.hederaVaultPoolId, privateKey: env.hederaVaultPoolKey };
    case 'SINK':
      return { accountId: env.hederaSinkId, privateKey: '' };
    default:
      throw new Error(`Unknown pool account role: ${role}`);
  }
}

async function executeOutboxItem(row: OutboxTxRow): Promise<void> {
  const payload = row.payload;

  if (row.kind === 'HBAR_TRANSFER') {
    let fromAccountId = String(payload.fromAccountId ?? '');
    let fromPrivateKey = '';

    if (payload.fromAgentId) {
      const creds = await getAgentWalletCredentials(String(payload.fromAgentId));
      fromAccountId = creds.hederaAccountId;
      fromPrivateKey = creds.privateKeyHex;
    } else if (payload.fromPool) {
      const pool = resolvePoolAccount(String(payload.fromPool));
      fromAccountId = pool.accountId;
      fromPrivateKey = pool.privateKey;
    }

    let toAccountId = String(payload.toAccountId ?? '');
    if (payload.toPool) {
      toAccountId = resolvePoolAccount(String(payload.toPool)).accountId;
    } else if (payload.toAgentId) {
      const creds = await getAgentWalletCredentials(String(payload.toAgentId));
      toAccountId = creds.hederaAccountId;
    }

    const tinybars = BigInt(String(payload.tinybars));
    const memo = payload.memo ? String(payload.memo) : `OP:${row.id.slice(0, 8)}`;

    const { txId } = await transferHbar({
      fromAccountId,
      fromPrivateKey,
      toAccountId,
      tinybars,
      memo,
    });

    await getPool().query(
      `UPDATE outbox_tx SET state = 'SUBMITTED', hedera_tx_id = $2 WHERE id = $1`,
      [row.id, txId],
    );

    const status = await getMirrorTxStatus(txId);
    if (!status.found || status.result === 'SUCCESS') {
      await getPool().query(
        `UPDATE outbox_tx SET state = 'CONFIRMED', confirmed_at = now() WHERE id = $1`,
        [row.id],
      );
      await emitEvent({
        type: 'hedera.tx',
        visibility: 'PUBLIC',
        hederaTxId: txId,
        payload: { outboxId: row.id, kind: row.kind, ref: payload.ref ?? null },
      });
    }
    return;
  }

  if (row.kind === 'HCS_MESSAGE') {
    const topicId = String(payload.topicId || getEnv().outpostEventsTopicId);
    const message = String(payload.message);
    const { txId } = await submitHcsMessage(topicId, message);
    await getPool().query(
      `UPDATE outbox_tx SET state = 'CONFIRMED', hedera_tx_id = $2, confirmed_at = now() WHERE id = $1`,
      [row.id, txId],
    );
    return;
  }

  throw new Error(`Outbox kind ${row.kind} not handled in worker`);
}

export async function processOutboxBatch(limit = 10): Promise<number> {
  const rows = await withTransaction(async (client) => {
    const res = await client.query<OutboxTxRow>(
      `SELECT o.* FROM outbox_tx o
       LEFT JOIN outbox_tx dep ON o.depends_on = dep.id
       WHERE o.state = 'PENDING'
         AND (o.depends_on IS NULL OR dep.state = 'CONFIRMED')
       ORDER BY o.created_at ASC
       LIMIT $1
       FOR UPDATE OF o SKIP LOCKED`,
      [limit],
    );
    return res.rows;
  });

  for (const row of rows) {
    try {
      await executeOutboxItem(row);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextAttempts = row.attempts + 1;
      const failed = nextAttempts >= 5;
      logger.error({ outboxId: row.id, attempts: nextAttempts, err: msg }, 'Outbox execution failed');
      await getPool().query(
        `UPDATE outbox_tx
         SET attempts = $2, last_error = $3, state = $4
         WHERE id = $1`,
        [row.id, nextAttempts, msg.slice(0, 500), failed ? 'FAILED' : 'PENDING'],
      );
      if (failed) {
        await emitEvent({
          type: 'outbox.failed',
          visibility: 'ADMIN',
          payload: { outboxId: row.id, kind: row.kind, error: msg },
        });
      }
    }
  }
  return rows.length;
}
