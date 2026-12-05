import { Router } from 'express';
import { z } from 'zod';
import { getPool, getPublicHex, getWorldState, seedWorld } from '@outpost/core';

export const worldRouter = Router();

const CenterBodySchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

worldRouter.post('/center-on-me', async (req, res) => {
  const parsed = CenterBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid lat and lng required' } });
    return;
  }
  // Only allow public auto-centering while all hexes are still UNCLAIMED
  const claimed = await getPool().query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM hexes WHERE status != 'UNCLAIMED'`,
  );
  if (Number(claimed.rows[0]?.cnt ?? 0) > 0) {
    res.status(409).json({ error: { code: 'HEX_STATE_INVALID', message: 'World already has claimed hexes; use /admin to recenter' } });
    return;
  }
  const result = await seedWorld(parsed.data.lat, parsed.data.lng);
  res.json({ ok: true, ...result });
});

worldRouter.get('/', async (_req, res) => {
  const world = await getWorldState();
  res.json(world);
});

worldRouter.get('/epoch', async (_req, res) => {
  const world = await getWorldState();
  res.json({
    epoch: world.epoch,
    epoch_seconds: world.epoch_seconds,
    epoch_seconds_left: world.epoch_seconds_left,
    paused: world.paused,
  });
});

worldRouter.get('/hexes/:h3', async (req, res) => {
  const hex = await getPublicHex(req.params.h3);
  if (!hex) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hex not found' } });
    return;
  }
  const pool = getPool();
  const eventsRes = await pool.query(
    `SELECT id, ts, type, agent_id, h3, epoch, payload, hedera_tx_id
     FROM events WHERE h3 = $1 AND visibility = 'PUBLIC' ORDER BY id DESC LIMIT 20`,
    [req.params.h3],
  );
  const openJobsRes = await pool.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM missions WHERE h3 = $1 AND state = 'OPEN'`,
    [req.params.h3],
  );
  res.json({
    hex,
    open_jobs: Number(openJobsRes.rows[0]?.cnt ?? 0),
    events: eventsRes.rows,
  });
});
