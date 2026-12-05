import { Router } from 'express';
import { getPool, getPublicHex, getWorldState } from '@outpost/core';

export const worldRouter = Router();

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
