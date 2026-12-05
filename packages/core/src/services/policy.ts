import { cr, ECON, type ActionIntent } from '@outpost/shared';
import { getPool } from '../db/index.js';
import { areAgentsLinked, getAgentTreasurySummary, getExpectedTickCost } from './agent.js';
import { emitEvent } from './events.js';
import { getAvailableBalance } from './ledger.js';
import { getListingQuote } from './market.js';

export type PolicyResult = {
  ok: boolean;
  reasons: string[];
  requiresApproval: boolean;
  spendTinybars: bigint;
};

export async function checkPolicy(
  agentId: string,
  intent: ActionIntent,
  opts: { priorSpendTinybars?: bigint; emitOnBlock?: boolean } = {},
): Promise<PolicyResult> {
  const pool = getPool();
  const reasons: string[] = [];
  let spendTinybars = 0n;
  let requiresApproval = false;

  const agRes = await pool.query<{
    state: string;
    max_spend_per_action: string;
    epoch_spend_cap: string;
    survival_reserve: string;
    approval_threshold: string | null;
    max_open_missions: number;
    max_vault_exposure_pct: number;
    allowed_actions: string[];
    paused_spending: boolean;
  }>(
    `SELECT a.state, m.max_spend_per_action::text, m.epoch_spend_cap::text, m.survival_reserve::text,
            m.approval_threshold::text, m.max_open_missions, m.max_vault_exposure_pct,
            m.allowed_actions, m.paused_spending
     FROM agents a
     JOIN mandates m ON m.agent_id = a.id
     WHERE a.id = $1`,
    [agentId],
  );

  const ag = agRes.rows[0];
  if (!ag) {
    return { ok: false, reasons: ['AGENT_NOT_FOUND'], requiresApproval: false, spendTinybars: 0n };
  }

  // 1. State & kill switch
  if (ag.state !== 'ACTIVE' && ag.state !== 'STRAINED') {
    reasons.push(`AGENT_STATE:${ag.state}`);
  }
  if (ag.paused_spending) {
    reasons.push('SPENDING_PAUSED');
  }

  // 2. Allowed action
  const actionKey = intent.tool === 'post_mission' ? `post_mission:${intent.args.kind}` : intent.tool;
  if (!ag.allowed_actions.includes(actionKey) && !ag.allowed_actions.includes(intent.tool)) {
    reasons.push(`ACTION_NOT_ALLOWED:${actionKey}`);
  }

  // Compute spend & tool-specific checks
  let newVaultDeposit = 0n;

  if (intent.tool === 'post_mission') {
    const reward = cr(intent.args.reward);
    const fee = intent.args.kind === 'CAPTURE' ? ECON.CAPTURE_FEE : intent.args.kind === 'RAID' ? ECON.RAID_FEE : 0n;
    const deposit = intent.args.kind === 'CAPTURE' ? cr(intent.args.deposit ?? 100) : 0n;
    spendTinybars = reward + fee + deposit;
    newVaultDeposit = deposit;

    const range = ECON.REWARD_RANGE[intent.args.kind];
    if (reward < range[0] || reward > range[1]) {
      reasons.push(`REWARD_OUT_OF_RANGE`);
    }

    // 9. Open missions limit
    const openRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM missions WHERE poster_agent_id = $1 AND state IN ('OPEN','ACCEPTED','ARRIVED','CHANNELING','SUBMITTED')`,
      [agentId],
    );
    const logRes = await pool.query<{ level: number }>(
      `SELECT level FROM agent_skills WHERE agent_id = $1 AND skill = 'LOGISTICS'`,
      [agentId],
    );
    const maxOpen = Math.min(4, ag.max_open_missions + (logRes.rows[0]?.level ?? 0));
    if (Number(openRes.rows[0]?.cnt ?? 0) >= maxOpen) {
      reasons.push(`MAX_OPEN_MISSIONS:${maxOpen}`);
    }

    // 10. World rules
    const hexRes = await pool.query<{
      status: string;
      owner_agent_id: string | null;
      vault: string;
      last_raided_epoch: number | null;
    }>('SELECT status, owner_agent_id, vault::text, last_raided_epoch FROM hexes WHERE h3 = $1', [intent.args.hex_id]);
    const hex = hexRes.rows[0];
    if (!hex) {
      reasons.push('HEX_NOT_FOUND');
    } else if (intent.args.kind === 'CAPTURE') {
      if (hex.status !== 'UNCLAIMED') reasons.push('HEX_NOT_UNCLAIMED');
      if (deposit < ECON.MIN_CAPTURE_VAULT) reasons.push('DEPOSIT_BELOW_MIN');
    } else if (intent.args.kind === 'RAID') {
      if (hex.status !== 'OWNED' || !hex.owner_agent_id) reasons.push('HEX_NOT_OWNED');
      else if (await areAgentsLinked(agentId, hex.owner_agent_id)) reasons.push('ANTI_WASH_RAID');
      if (BigInt(hex.vault) < ECON.MIN_RAIDABLE_VAULT) reasons.push('VAULT_BELOW_MIN_RAIDABLE');
      const wsRes = await pool.query<{ current_epoch: number }>('SELECT current_epoch FROM world_state WHERE id = 1');
      const epoch = wsRes.rows[0]?.current_epoch ?? 0;
      if (hex.last_raided_epoch !== null && epoch - hex.last_raided_epoch < ECON.RAID_COOLDOWN_EPOCHS) {
        reasons.push('RAID_COOLDOWN_ACTIVE');
      }
    }
  } else if (intent.tool === 'buy_intel') {
    const quote = await getListingQuote(intent.args.listing_id);
    if (!quote) {
      reasons.push('LISTING_NOT_FOUND');
    } else {
      if (quote.state === 'HELD' && quote.held_until && quote.held_until.getTime() > Date.now() && quote.held_by_agent_id !== agentId) {
        reasons.push('LISTING_HELD');
      } else if (quote.state !== 'ACTIVE' && quote.state !== 'HELD') {
        reasons.push('LISTING_INACTIVE');
      }
      if (await areAgentsLinked(agentId, quote.seller_agent_id)) {
        reasons.push('ANTI_WASH_SELF_BUY');
      }
      if (quote.effectivePrice > cr(intent.args.max_price)) {
        reasons.push('PRICE_ABOVE_MAX');
      }
      spendTinybars = quote.effectivePrice;
    }
  } else if (intent.tool === 'topup_vault') {
    spendTinybars = cr(intent.args.amount);
    newVaultDeposit = spendTinybars;
    const hexRes = await pool.query<{ owner_agent_id: string | null }>('SELECT owner_agent_id FROM hexes WHERE h3 = $1', [
      intent.args.hex_id,
    ]);
    if (hexRes.rows[0]?.owner_agent_id !== agentId) {
      reasons.push('HEX_NOT_OWNED_BY_AGENT');
    }
  } else if (intent.tool === 'fortify') {
    const cost = ECON.FORTIFY_COST_PER_EPOCH[intent.args.level] ?? cr(25);
    spendTinybars = cost;
    const hexRes = await pool.query<{ owner_agent_id: string | null; fortify_level: number }>(
      'SELECT owner_agent_id, fortify_level FROM hexes WHERE h3 = $1',
      [intent.args.hex_id],
    );
    if (hexRes.rows[0]?.owner_agent_id !== agentId) reasons.push('HEX_NOT_OWNED_BY_AGENT');
    else if (intent.args.level <= hexRes.rows[0].fortify_level) reasons.push('ALREADY_FORTIFIED');
  }

  // Spend cap checks
  if (spendTinybars > 0n) {
    const maxPerAction = BigInt(ag.max_spend_per_action);
    if (spendTinybars > maxPerAction) {
      reasons.push(`PER_ACTION_CAP:${Number(spendTinybars) / 1e6}>${Number(maxPerAction) / 1e6}`);
    }

    const wsRes = await pool.query<{ current_epoch: number }>('SELECT current_epoch FROM world_state WHERE id = 1');
    const epoch = wsRes.rows[0]?.current_epoch ?? 0;
    const spentRes = await pool.query<{ spent: string | null }>(
      `SELECT COALESCE(SUM(ABS(delta)), 0)::text AS spent
       FROM ledger_entries
       WHERE account = $1 AND delta < 0 AND epoch = $2`,
      [`AGENT:${agentId}`, epoch],
    );
    const spentThisEpoch = BigInt(spentRes.rows[0]?.spent ?? '0') + (opts.priorSpendTinybars ?? 0n);
    const epochCap = BigInt(ag.epoch_spend_cap);
    if (spentThisEpoch + spendTinybars > epochCap) {
      reasons.push(`EPOCH_SPEND_CAP`);
    }

    const available = (await getAvailableBalance(agentId)) - (opts.priorSpendTinybars ?? 0n);
    const reserve = BigInt(ag.survival_reserve);
    const tickCost = await getExpectedTickCost(agentId);
    if (available - spendTinybars < reserve + tickCost) {
      reasons.push('SURVIVAL_RESERVE_BREACH');
    }

    if (newVaultDeposit > 0n && ag.max_vault_exposure_pct < 100) {
      const summary = await getAgentTreasurySummary(agentId);
      const netWorth = summary.netWorth > 0n ? summary.netWorth : 1n;
      const pct = Number(((summary.vaults + newVaultDeposit) * 100n) / netWorth);
      if (pct > ag.max_vault_exposure_pct) {
        reasons.push(`VAULT_EXPOSURE_LIMIT:${Math.round(pct)}%>${ag.max_vault_exposure_pct}%`);
      }
    }

    if (ag.approval_threshold !== null && spendTinybars > BigInt(ag.approval_threshold)) {
      requiresApproval = true;
    }
  }

  const ok = reasons.length === 0;
  if (!ok && opts.emitOnBlock) {
    await emitEvent({
      type: 'policy.blocked',
      visibility: 'PUBLIC',
      agentId,
      payload: { tool: intent.tool, reasons, spend: spendTinybars.toString() },
    });
  }

  return { ok, reasons, requiresApproval, spendTinybars };
}
