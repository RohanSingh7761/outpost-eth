import { cr, ECON, type MandateInput, type Strategy } from '@outpost/shared';
import { getEnv } from '../config.js';
import { getPool, withTransaction } from '../db/index.js';
import { logger } from '../logger.js';
import { createEnsSubname } from './ens.js';
import { emitEvent } from './events.js';
import { createHederaAccount, transferHbar } from './hedera.js';
import { getAvailableBalance, getLedgerBalance, recordLedgerEntries } from './ledger.js';
import { encryptSecret, generateAgentKeypair } from './wallet.js';

export async function getExpectedTickCost(agentId: string): Promise<bigint> {
  const res = await getPool().query<{ avg_cost: string | null }>(
    `SELECT AVG(inference_cost)::bigint::text AS avg_cost
     FROM (
       SELECT inference_cost FROM agent_ticks
       WHERE agent_id = $1 AND status = 'OK' AND inference_cost > 0
       ORDER BY seq DESC LIMIT 5
     ) t`,
    [agentId],
  );
  const avg = res.rows[0]?.avg_cost ? BigInt(res.rows[0].avg_cost) : cr(2);
  return avg > ECON.MIN_TICK_COST ? avg : ECON.MIN_TICK_COST;
}

export async function computeRunway(agentId: string): Promise<{
  available: bigint;
  expectedTickCost: bigint;
  runwayTicks: number;
}> {
  const available = await getAvailableBalance(agentId);
  const expectedTickCost = await getExpectedTickCost(agentId);
  const runwayTicks = expectedTickCost > 0n ? Number(available / expectedTickCost) : 0;
  return { available, expectedTickCost, runwayTicks };
}

export async function areAgentsLinked(agentA: string, agentB: string): Promise<boolean> {
  if (agentA === agentB) return true;
  const res = await getPool().query<{ id: string; owner_player_id: string | null }>(
    'SELECT id, owner_player_id FROM agents WHERE id = ANY($1)',
    [[agentA, agentB]],
  );
  if (res.rows.length < 2) return false;
  const [a, b] = res.rows;
  if (a.owner_player_id && b.owner_player_id && a.owner_player_id === b.owner_player_id) {
    return true;
  }
  return false;
}

export async function createAgentSaga(params: {
  ownerPlayerId: string | null;
  label: string;
  archetype: 'SCOUT' | 'COMMANDER' | 'MERCHANT' | 'GUARDIAN' | 'ROGUE' | 'EXTERNAL';
  startCredits: number;
  strategy: Strategy;
  mandate: MandateInput;
  tickIntervalS?: number;
  isScripted?: boolean;
}) {
  const env = getEnv();
  const ensName = `${params.label}.${env.ensParentName}`;
  const startTinybars = cr(params.startCredits);

  const agentId = await withTransaction(async (client) => {
    const existing = await client.query<{ id: string; state: string }>(
      'SELECT id, state FROM agents WHERE label = $1',
      [params.label],
    );
    if (existing.rows.length > 0) {
      return existing.rows[0].id;
    }

    const ins = await client.query<{ id: string }>(
      `INSERT INTO agents (owner_player_id, label, ens_name, archetype, state, creation_step, strategy, tick_interval_s, is_scripted, avatar_seed)
       VALUES ($1, $2, $3, $4, 'CREATING', 'keypair', $5::jsonb, $6, $7, $8)
       RETURNING id`,
      [
        params.ownerPlayerId,
        params.label,
        ensName,
        params.archetype,
        JSON.stringify(params.strategy),
        params.tickIntervalS ?? env.agentTickSeconds,
        params.isScripted ?? false,
        Math.floor(Math.random() * 10000),
      ],
    );
    const id = ins.rows[0].id;

    await client.query(
      `INSERT INTO mandates (agent_id, max_spend_per_action, epoch_spend_cap, survival_reserve, approval_threshold, max_open_missions, max_vault_exposure_pct, allowed_actions)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        cr(params.mandate.max_spend_per_action).toString(),
        cr(params.mandate.epoch_spend_cap).toString(),
        cr(params.mandate.survival_reserve).toString(),
        params.mandate.approval_threshold !== null ? cr(params.mandate.approval_threshold).toString() : null,
        params.mandate.max_open_missions,
        params.mandate.max_vault_exposure_pct,
        params.mandate.allowed_actions,
      ],
    );

    await client.query('INSERT INTO reputation (agent_id) VALUES ($1)', [id]);
    return id;
  });

  // Check if wallet already created
  const walletCheck = await getPool().query<{ hedera_account_id: string; evm_address: string }>(
    'SELECT hedera_account_id, evm_address FROM agent_wallets WHERE agent_id = $1',
    [agentId],
  );

  let evmAddress: string;
  let hederaAccountId: string;

  if (walletCheck.rows.length === 0) {
    const kp = generateAgentKeypair();
    const { enc, nonce } = encryptSecret(kp.privateKeyHex);
    const created = await createHederaAccount(kp.privateKey, startTinybars);
    evmAddress = created.evmAddress;
    hederaAccountId = created.accountId;

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO agent_wallets (agent_id, hedera_account_id, evm_address, public_key, private_key_enc, key_nonce)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [agentId, hederaAccountId, evmAddress, kp.publicKeyHex, enc, nonce],
      );
      await recordLedgerEntries(
        [
          { account: 'TREASURY', delta: -startTinybars, reason: 'AGENT_GRANT', refType: 'agent', refId: agentId },
          { account: `AGENT:${agentId}`, delta: startTinybars, reason: 'AGENT_GRANT', refType: 'agent', refId: agentId },
        ],
        client,
      );
      await client.query(`UPDATE agents SET creation_step = 'ens' WHERE id = $1`, [agentId]);
    });
  } else {
    evmAddress = walletCheck.rows[0].evm_address;
    hederaAccountId = walletCheck.rows[0].hedera_account_id;
  }

  // ENS registration (uses fallback if Sepolia RPC/key not set)
  try {
    await createEnsSubname({
      label: params.label,
      agentEvmAddress: evmAddress as `0x${string}`,
      textRecords: {
        avatar: `${env.publicWebOrigin}/avatars/${params.label}.png`,
        description: `OUTPOST ${params.archetype} agent`,
        url: `${env.publicWebOrigin}/agents/${agentId}`,
        'com.outpost.archetype': params.archetype,
        'com.outpost.hedera': hederaAccountId,
        'com.outpost.endpoint': `${env.publicApiOrigin}/api/market/listings?seller=${agentId}`,
      },
    });
  } catch (err) {
    logger.warn({ agentId, err }, 'ENS registration failed; continuing with DB ENS name');
  }

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE agents SET state = 'ACTIVE', creation_step = 'ready', next_tick_at = now() WHERE id = $1 AND state = 'CREATING'`,
      [agentId],
    );
    if (params.ownerPlayerId) {
      await client.query(`UPDATE players SET ens_name = COALESCE(ens_name, $2) WHERE id = $1`, [
        params.ownerPlayerId,
        ensName,
      ]);
    }
    await emitEvent(
      {
        type: 'agent.created',
        visibility: 'PUBLIC',
        agentId,
        payload: { ens: ensName, archetype: params.archetype, hederaAccountId },
      },
      client,
    );
  });

  return { agentId, ensName, hederaAccountId, evmAddress };
}

export async function fundAgentFromTreasury(agentId: string, amountCredits: number) {
  const env = getEnv();
  const amount = cr(amountCredits);
  const walletRes = await getPool().query<{ hedera_account_id: string }>(
    'SELECT hedera_account_id FROM agent_wallets WHERE agent_id = $1',
    [agentId],
  );
  if (walletRes.rows.length === 0) throw new Error('Agent wallet not found');
  const toAccountId = walletRes.rows[0].hedera_account_id;

  const { txId } = await transferHbar({
    fromAccountId: env.hederaTreasuryId,
    fromPrivateKey: env.hederaTreasuryKey,
    toAccountId,
    tinybars: amount,
    memo: `OP:FUND:${agentId.slice(0, 8)}`,
  });

  await withTransaction(async (client) => {
    await recordLedgerEntries(
      [
        { account: 'TREASURY', delta: -amount, reason: 'OWNER_TOPUP', refType: 'agent', refId: agentId },
        { account: `AGENT:${agentId}`, delta: amount, reason: 'OWNER_TOPUP', refType: 'agent', refId: agentId },
      ],
      client,
    );
    const ag = await client.query<{ state: string }>('SELECT state FROM agents WHERE id = $1 FOR UPDATE', [agentId]);
    if (ag.rows[0]?.state === 'DORMANT') {
      const runway = await computeRunway(agentId);
      if (runway.runwayTicks >= 5) {
        await client.query(`UPDATE agents SET state = 'ACTIVE', next_tick_at = now() WHERE id = $1`, [agentId]);
        await emitEvent({ type: 'agent.revived', visibility: 'PUBLIC', agentId, hederaTxId: txId }, client);
      }
    }
  });

  return { txId, amount: amount.toString() };
}

export async function getAgentTreasurySummary(agentId: string) {
  const liquid = await getLedgerBalance(`AGENT:${agentId}`);
  const vaultRes = await getPool().query<{ total: string | null }>(
    'SELECT COALESCE(SUM(vault), 0)::text AS total FROM hexes WHERE owner_agent_id = $1',
    [agentId],
  );
  const escrowRes = await getPool().query<{ total: string | null }>(
    `SELECT COALESCE(SUM(escrow_total), 0)::text AS total FROM missions
     WHERE poster_agent_id = $1 AND state IN ('OPEN','ACCEPTED','ARRIVED','CHANNELING','SUBMITTED')`,
    [agentId],
  );
  const vaults = BigInt(vaultRes.rows[0]?.total ?? '0');
  const escrow = BigInt(escrowRes.rows[0]?.total ?? '0');
  return {
    liquid,
    vaults,
    escrow,
    netWorth: liquid + vaults + escrow,
  };
}
