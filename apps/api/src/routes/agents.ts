import { Router } from 'express';
import {
  computeRunway,
  createAgentSaga,
  fundAgentFromTreasury,
  getAgentTreasurySummary,
  getEnv,
  getPool,
} from '@outpost/core';
import { CreateAgentBodySchema, ECON, GuidanceBodySchema, MandateInputSchema, StrategySchema, toCredits } from '@outpost/shared';
import { requireAuth } from '../middleware/auth.js';

export const agentsRouter = Router();

agentsRouter.get('/', async (_req, res) => {
  const rows = await getPool().query(
    `SELECT a.id, a.label, a.ens_name, a.archetype, a.state, a.owner_player_id, a.is_scripted, a.avatar_seed,
            aw.hedera_account_id, aw.evm_address,
            COALESCE(r.accuracy_ema, 0.5) AS accuracy_ema,
            COALESCE(r.sales, 0) AS sales,
            (SELECT COUNT(*)::int FROM hexes h WHERE h.owner_agent_id = a.id) AS owned_hexes
     FROM agents a
     LEFT JOIN agent_wallets aw ON aw.agent_id = a.id
     LEFT JOIN reputation r ON r.agent_id = a.id
     ORDER BY a.created_at ASC`,
  );
  res.json({ agents: rows.rows });
});

agentsRouter.get('/:id', async (req, res) => {
  const agRes = await getPool().query(
    `SELECT a.id, a.label, a.ens_name, a.archetype, a.state, a.owner_player_id, a.strategy, a.guidance, a.created_at,
            aw.hedera_account_id, aw.evm_address,
            COALESCE(r.accuracy_ema, 0.5) AS accuracy_ema, COALESCE(r.sales, 0) AS sales
     FROM agents a
     LEFT JOIN agent_wallets aw ON aw.agent_id = a.id
     LEFT JOIN reputation r ON r.agent_id = a.id
     WHERE a.id = $1`,
    [req.params.id],
  );
  if (agRes.rows.length === 0) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    return;
  }
  const summary = await getAgentTreasurySummary(String(req.params.id));
  const runway = await computeRunway(String(req.params.id));
  res.json({
    agent: agRes.rows[0],
    treasury: {
      liquid_credits: toCredits(summary.liquid),
      vault_credits: toCredits(summary.vaults),
      escrow_credits: toCredits(summary.escrow),
      net_worth_credits: toCredits(summary.netWorth),
      runway_ticks: runway.runwayTicks,
    },
  });
});

agentsRouter.get('/:id/private', requireAuth, async (req, res) => {
  const agRes = await getPool().query('SELECT owner_player_id, strategy, guidance FROM agents WHERE id = $1', [req.params.id]);
  const ag = agRes.rows[0];
  if (!ag) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    return;
  }
  if (ag.owner_player_id !== req.player!.id && !req.player!.isAdmin) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Not agent owner' } });
    return;
  }
  const mandateRes = await getPool().query('SELECT * FROM mandates WHERE agent_id = $1', [req.params.id]);
  const summary = await getAgentTreasurySummary(String(req.params.id));
  const runway = await computeRunway(String(req.params.id));
  res.json({
    mandate: mandateRes.rows[0] ?? null,
    strategy: ag.strategy,
    guidance: ag.guidance,
    treasury: {
      liquid: summary.liquid.toString(),
      vaults: summary.vaults.toString(),
      escrow: summary.escrow.toString(),
      netWorth: summary.netWorth.toString(),
      runwayTicks: runway.runwayTicks,
    },
  });
});

agentsRouter.post('/', requireAuth, async (req, res) => {
  const parsed = CreateAgentBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid agent payload', details: parsed.error.flatten() } });
    return;
  }
  const countRes = await getPool().query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM agents WHERE owner_player_id = $1', [
    req.player!.id,
  ]);
  if (Number(countRes.rows[0]?.cnt ?? 0) >= 2 && !req.player!.isAdmin) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Hackathon limit: 2 agents per player' } });
    return;
  }

  const startCredits = Number(ECON.START[parsed.data.archetype]) / 1_000_000;
  try {
    const created = await createAgentSaga({
      ownerPlayerId: req.player!.id,
      label: parsed.data.label,
      archetype: parsed.data.archetype,
      startCredits,
      strategy: parsed.data.strategy,
      mandate: parsed.data.mandate,
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: err instanceof Error ? err.message : 'Creation failed' } });
  }
});

agentsRouter.patch('/:id/strategy', requireAuth, async (req, res) => {
  const parsed = StrategySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid strategy' } });
    return;
  }
  await getPool().query('UPDATE agents SET strategy = $2::jsonb WHERE id = $1 AND owner_player_id = $3', [
    req.params.id,
    JSON.stringify(parsed.data),
    req.player!.id,
  ]);
  res.json({ ok: true });
});

agentsRouter.patch('/:id/mandate', requireAuth, async (req, res) => {
  const parsed = MandateInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid mandate' } });
    return;
  }
  const ag = await getPool().query('SELECT owner_player_id FROM agents WHERE id = $1', [req.params.id]);
  if (ag.rows[0]?.owner_player_id !== req.player!.id && !req.player!.isAdmin) {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Not owner' } });
    return;
  }
  const m = parsed.data;
  await getPool().query(
    `UPDATE mandates SET max_spend_per_action = $2, epoch_spend_cap = $3, survival_reserve = $4,
       approval_threshold = $5, max_open_missions = $6, max_vault_exposure_pct = $7, allowed_actions = $8
     WHERE agent_id = $1`,
    [
      req.params.id,
      Math.round(m.max_spend_per_action * 1e6).toString(),
      Math.round(m.epoch_spend_cap * 1e6).toString(),
      Math.round(m.survival_reserve * 1e6).toString(),
      m.approval_threshold !== null ? Math.round(m.approval_threshold * 1e6).toString() : null,
      m.max_open_missions,
      m.max_vault_exposure_pct,
      m.allowed_actions,
    ],
  );
  res.json({ ok: true });
});

agentsRouter.post('/:id/guidance', requireAuth, async (req, res) => {
  const parsed = GuidanceBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Guidance must be 1-280 chars' } });
    return;
  }
  await getPool().query('UPDATE agents SET guidance = $2, guidance_at = now() WHERE id = $1 AND owner_player_id = $3', [
    req.params.id,
    parsed.data.text,
    req.player!.id,
  ]);
  res.json({ ok: true });
});

agentsRouter.post('/:id/pause', requireAuth, async (req, res) => {
  await getPool().query(`UPDATE agents SET state = 'PAUSED' WHERE id = $1 AND owner_player_id = $2`, [req.params.id, req.player!.id]);
  res.json({ ok: true });
});

agentsRouter.post('/:id/resume', requireAuth, async (req, res) => {
  await getPool().query(`UPDATE agents SET state = 'ACTIVE', next_tick_at = now() WHERE id = $1 AND owner_player_id = $2`, [req.params.id, req.player!.id]);
  res.json({ ok: true });
});

agentsRouter.post('/:id/freeze', requireAuth, async (req, res) => {
  await getPool().query(`UPDATE mandates SET paused_spending = true WHERE agent_id = $1`, [req.params.id]);
  await getPool().query(`UPDATE agents SET state = 'FROZEN' WHERE id = $1 AND owner_player_id = $2`, [req.params.id, req.player!.id]);
  res.json({ ok: true });
});

agentsRouter.post('/:id/fund', requireAuth, async (req, res) => {
  const amountCredits = Math.min(200, Math.max(1, Number(req.body?.amount_credits ?? 50)));
  const result = await fundAgentFromTreasury(String(req.params.id), amountCredits);
  res.json(result);
});

agentsRouter.get('/:id/decisions', async (req, res) => {
  const env = getEnv();
  if (!env.spectatorFullTrace && !req.player) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in required' } });
    return;
  }
  const rows = await getPool().query(
    `SELECT id, seq, trigger, started_at, finished_at, status, model, tokens_in, tokens_out,
            inference_cost::text, plan, results, reflection, error
     FROM agent_ticks WHERE agent_id = $1 ORDER BY seq DESC LIMIT 20`,
    [req.params.id],
  );
  res.json({ ticks: rows.rows });
});

agentsRouter.get('/:id/ledger', async (req, res) => {
  const rows = await getPool().query(
    `SELECT l.id, l.ts, l.account, l.delta::text, l.reason, l.ref_type, l.ref_id, l.epoch, o.hedera_tx_id
     FROM ledger_entries l
     LEFT JOIN outbox_tx o ON o.id = l.outbox_id
     WHERE l.account = $1
     ORDER BY l.id DESC LIMIT 50`,
    [`AGENT:${req.params.id}`],
  );
  res.json({ entries: rows.rows });
});

agentsRouter.get('/:id/memory', async (req, res) => {
  const rows = await getPool().query(
    'SELECT id, kind, content, importance, tick_seq, created_at FROM agent_memory WHERE agent_id = $1 ORDER BY created_at DESC LIMIT 30',
    [req.params.id],
  );
  res.json({ memory: rows.rows });
});
