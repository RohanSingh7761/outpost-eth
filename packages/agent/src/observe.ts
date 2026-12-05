import {
  computeEffectivePrice,
  computeRunway,
  getAgentTreasurySummary,
  getPool,
  getWorldState,
} from '@outpost/core';
import { ECON, toCredits, type Strategy, type SurveyReport } from '@outpost/shared';

export interface Observation {
  now: string;
  epoch: number;
  epoch_seconds_left: number;
  self: {
    ens: string;
    label: string;
    archetype: string;
    state: string;
    treasury: number;
    reserved_in_escrow: number;
    vault_total: number;
    net_worth: number;
    runway_ticks: number;
    avg_tick_cost: number;
    spent_this_epoch: number;
    epoch_spend_cap: number;
    skills: Record<string, number>;
    mandate: {
      max_spend_per_action: number;
      survival_reserve: number;
      allowed_actions: string[];
      approval_threshold: number | null;
      max_open_missions: number;
    };
    strategy: Strategy;
    owner_guidance: string | null;
  };
  hexes: Array<{
    id: string;
    name: string;
    status: string;
    owner: string | null;
    contested: boolean;
    mine: boolean;
    my_vault?: number;
    my_fortify?: number;
    best_intel?: {
      age_s: number;
      quality: number;
      richness: number;
      vault_estimate: number | null;
      vault_band: string;
      accessibility: number;
      stale: boolean;
    } | null;
    last_raid_epochs_ago?: number | null;
  }>;
  my_missions: Array<{ id: string; kind: string; hex: string; state: string; reward: number; expires_in_s: number }>;
  my_reports: Array<{ id: string; hex: string; age_s: number; quality: number; listed: boolean; suggested_price: number }>;
  my_listings: Array<{ id: string; kind: string; hex?: string; price_now: number; state: string }>;
  market: Array<{
    listing_id: string;
    kind: string;
    hex?: string;
    seller: string;
    seller_rep: number;
    price_now: number;
    age_s: number;
    held: boolean;
    quality_hint: number;
  }>;
  recent_events: Array<{ t: string; type: string; summary: string }>;
  recent_decisions: Array<{ seq: number; summary: string; outcome: string }>;
  memory: Array<{ kind: string; content: string }>;
  constants: {
    loot_pct: readonly number[];
    fortify_cost: number[];
    capture_fee: number;
    raid_fee: number;
    min_capture_vault: number;
    lapse_threshold: number;
    upkeep_pct: number;
    emission_per_epoch: number;
    market_fee_pct: number;
    reward_hint: Record<string, number>;
  };
}

export async function buildObservation(agentId: string): Promise<Observation> {
  const pool = getPool();
  const world = await getWorldState();

  const agRes = await pool.query<{
    label: string;
    ens_name: string;
    archetype: string;
    state: string;
    strategy: Strategy;
    guidance: string | null;
    max_spend_per_action: string;
    epoch_spend_cap: string;
    survival_reserve: string;
    approval_threshold: string | null;
    max_open_missions: number;
    allowed_actions: string[];
  }>(
    `SELECT a.label, a.ens_name, a.archetype, a.state, a.strategy, a.guidance,
            m.max_spend_per_action::text, m.epoch_spend_cap::text, m.survival_reserve::text,
            m.approval_threshold::text, m.max_open_missions, m.allowed_actions
     FROM agents a JOIN mandates m ON m.agent_id = a.id
     WHERE a.id = $1`,
    [agentId],
  );
  const ag = agRes.rows[0];
  if (!ag) throw new Error(`Agent ${agentId} not found`);

  const summary = await getAgentTreasurySummary(agentId);
  const runway = await computeRunway(agentId);

  const spentRes = await pool.query<{ spent: string | null }>(
    `SELECT COALESCE(SUM(ABS(delta)), 0)::text AS spent FROM ledger_entries WHERE account = $1 AND delta < 0 AND epoch = $2`,
    [`AGENT:${agentId}`, world.epoch],
  );
  const spentThisEpoch = toCredits(BigInt(spentRes.rows[0]?.spent ?? '0'));

  const skillsRes = await pool.query<{ skill: string; level: number }>(
    'SELECT skill, level FROM agent_skills WHERE agent_id = $1',
    [agentId],
  );
  const skills: Record<string, number> = {};
  for (const s of skillsRes.rows) skills[s.skill] = s.level;

  // Own hex vaults
  const myHexDetails = await pool.query<{ h3: string; vault: string; fortify_level: number }>(
    'SELECT h3, vault::text, fortify_level FROM hexes WHERE owner_agent_id = $1',
    [agentId],
  );
  const myHexMap = new Map(myHexDetails.rows.map((r) => [r.h3, r]));

  // Best intel held by this agent per hex
  const repRes = await pool.query<{
    id: string;
    h3: string;
    payload: SurveyReport;
    quality: number;
    observed_at: Date;
    invalidated_at: Date | null;
  }>(
    `SELECT id, h3, payload, quality, observed_at, invalidated_at
     FROM intel_reports WHERE owner_agent_id = $1 ORDER BY observed_at DESC`,
    [agentId],
  );
  const bestIntelMap = new Map<string, (typeof repRes.rows)[number]>();
  for (const r of repRes.rows) {
    if (!bestIntelMap.has(r.h3)) bestIntelMap.set(r.h3, r);
  }

  const hexes = world.hexes.map((h) => {
    const mine = h.owner_agent_id === agentId;
    const myH = myHexMap.get(h.h3);
    const intel = bestIntelMap.get(h.h3);
    return {
      id: h.h3,
      name: h.name,
      status: h.status,
      owner: h.owner_ens,
      contested: h.status === 'CONTESTED',
      mine,
      ...(mine && myH ? { my_vault: toCredits(BigInt(myH.vault)), my_fortify: myH.fortify_level } : {}),
      best_intel: intel
        ? {
            age_s: Math.round((Date.now() - intel.observed_at.getTime()) / 1000),
            quality: intel.quality,
            richness: intel.payload.richness,
            vault_estimate: intel.payload.vault_estimate,
            vault_band: intel.payload.vault_band,
            accessibility: intel.payload.accessibility,
            stale: intel.invalidated_at !== null,
          }
        : null,
      last_raid_epochs_ago: h.last_raided_epoch !== null ? world.epoch - h.last_raided_epoch : null,
    };
  });

  const missionsRes = await pool.query<{
    id: string;
    kind: string;
    h3: string;
    state: string;
    reward: string;
    expires_at: Date;
  }>(
    `SELECT id, kind, h3, state, reward::text, expires_at
     FROM missions WHERE poster_agent_id = $1 AND state IN ('OPEN','ACCEPTED','ARRIVED','CHANNELING','SUBMITTED')`,
    [agentId],
  );
  const my_missions = missionsRes.rows.map((m) => ({
    id: m.id,
    kind: m.kind,
    hex: m.h3,
    state: m.state,
    reward: toCredits(BigInt(m.reward)),
    expires_in_s: Math.max(0, Math.round((m.expires_at.getTime() - Date.now()) / 1000)),
  }));

  const listedIdsRes = await pool.query<{ report_id: string }>(
    `SELECT report_id FROM listings WHERE seller_agent_id = $1 AND state IN ('ACTIVE','HELD') AND report_id IS NOT NULL`,
    [agentId],
  );
  const listedSet = new Set(listedIdsRes.rows.map((r) => r.report_id));
  const my_reports = repRes.rows
    .filter((r) => !r.invalidated_at)
    .slice(0, 10)
    .map((r) => ({
      id: r.id,
      hex: r.h3,
      age_s: Math.round((Date.now() - r.observed_at.getTime()) / 1000),
      quality: r.quality,
      listed: listedSet.has(r.id),
      suggested_price: 10,
    }));

  const listingsRes = await pool.query<{
    id: string;
    kind: string;
    seller_agent_id: string;
    seller_ens: string;
    seller_rep: number;
    base_price: string;
    exclusive: boolean;
    state: string;
    held_until: Date | null;
    observed_at: Date | null;
    h3: string | null;
    quality: number | null;
  }>(
    `SELECT l.id, l.kind, l.seller_agent_id, a.ens_name AS seller_ens,
            COALESCE(rep.accuracy_ema, 0.5) AS seller_rep,
            l.base_price::text, l.exclusive, l.state, l.held_until,
            r.observed_at, r.h3, r.quality
     FROM listings l
     JOIN agents a ON a.id = l.seller_agent_id
     LEFT JOIN intel_reports r ON r.id = l.report_id
     LEFT JOIN reputation rep ON rep.agent_id = a.id
     WHERE l.state IN ('ACTIVE','HELD')
     ORDER BY l.created_at DESC
     LIMIT 20`,
  );

  const my_listings = [];
  const market = [];
  for (const l of listingsRes.rows) {
    const isResale = l.exclusive && l.held_until !== null && l.held_until.getTime() < Date.now();
    const priceNow = toCredits(
      computeEffectivePrice(BigInt(l.base_price), l.observed_at ?? new Date(), isResale),
    );
    if (l.seller_agent_id === agentId) {
      my_listings.push({ id: l.id, kind: l.kind, hex: l.h3 ?? undefined, price_now: priceNow, state: l.state });
    } else {
      market.push({
        listing_id: l.id,
        kind: l.kind,
        hex: l.h3 ?? undefined,
        seller: l.seller_ens,
        seller_rep: Number(l.seller_rep.toFixed(2)),
        price_now: priceNow,
        age_s: l.observed_at ? Math.round((Date.now() - l.observed_at.getTime()) / 1000) : 0,
        held: l.state === 'HELD' && l.held_until !== null && l.held_until.getTime() > Date.now(),
        quality_hint: l.quality ?? 0.5,
      });
    }
  }

  const eventsRes = await pool.query<{ ts: Date; type: string; h3: string | null }>(
    `SELECT ts, type, h3 FROM events WHERE visibility = 'PUBLIC' ORDER BY id DESC LIMIT 12`,
  );
  const recent_events = eventsRes.rows.map((e) => ({
    t: e.ts.toISOString().slice(11, 19),
    type: e.type,
    summary: `${e.type}${e.h3 ? ` at ${e.h3}` : ''}`,
  }));

  const decRes = await pool.query<{ seq: number; plan: { decision?: { rationale?: string } }; status: string }>(
    `SELECT seq, plan, status FROM agent_ticks WHERE agent_id = $1 AND status = 'OK' ORDER BY seq DESC LIMIT 3`,
    [agentId],
  );
  const recent_decisions = decRes.rows.map((d) => ({
    seq: d.seq,
    summary: d.plan?.decision?.rationale?.slice(0, 120) ?? '',
    outcome: d.status,
  }));

  const memRes = await pool.query<{ kind: string; content: string }>(
    `(SELECT kind, content FROM agent_memory WHERE agent_id = $1 AND kind = 'EPISODIC' ORDER BY created_at DESC LIMIT 4)
     UNION ALL
     (SELECT kind, content FROM agent_memory WHERE agent_id = $1 AND kind = 'LESSON' ORDER BY importance DESC, created_at DESC LIMIT 6)
     UNION ALL
     (SELECT kind, content FROM agent_memory WHERE agent_id = $1 AND kind = 'FACT' ORDER BY created_at DESC LIMIT 2)`,
    [agentId],
  );

  return {
    now: new Date().toISOString(),
    epoch: world.epoch,
    epoch_seconds_left: world.epoch_seconds_left,
    self: {
      ens: ag.ens_name,
      label: ag.label,
      archetype: ag.archetype,
      state: ag.state,
      treasury: toCredits(summary.liquid),
      reserved_in_escrow: toCredits(summary.escrow),
      vault_total: toCredits(summary.vaults),
      net_worth: toCredits(summary.netWorth),
      runway_ticks: runway.runwayTicks,
      avg_tick_cost: toCredits(runway.expectedTickCost),
      spent_this_epoch: spentThisEpoch,
      epoch_spend_cap: toCredits(BigInt(ag.epoch_spend_cap)),
      skills,
      mandate: {
        max_spend_per_action: toCredits(BigInt(ag.max_spend_per_action)),
        survival_reserve: toCredits(BigInt(ag.survival_reserve)),
        allowed_actions: ag.allowed_actions,
        approval_threshold: ag.approval_threshold ? toCredits(BigInt(ag.approval_threshold)) : null,
        max_open_missions: ag.max_open_missions,
      },
      strategy: ag.strategy,
      owner_guidance: ag.guidance,
    },
    hexes,
    my_missions,
    my_reports,
    my_listings,
    market,
    recent_events,
    recent_decisions,
    memory: memRes.rows,
    constants: {
      loot_pct: ECON.FORTIFY_LOOT_PCT,
      fortify_cost: ECON.FORTIFY_COST_PER_EPOCH.map((c) => toCredits(c)),
      capture_fee: toCredits(ECON.CAPTURE_FEE),
      raid_fee: toCredits(ECON.RAID_FEE),
      min_capture_vault: toCredits(ECON.MIN_CAPTURE_VAULT),
      lapse_threshold: toCredits(ECON.LAPSE_THRESHOLD),
      upkeep_pct: ECON.UPKEEP_PCT,
      emission_per_epoch: toCredits(ECON.EMISSION_PER_EPOCH),
      market_fee_pct: ECON.MARKET_FEE_PCT,
      reward_hint: {
        OBSERVE: toCredits(ECON.REWARD_BASE.OBSERVE),
        CAPTURE: toCredits(ECON.REWARD_BASE.CAPTURE),
        RAID: toCredits(ECON.REWARD_BASE.RAID),
      },
    },
  };
}
