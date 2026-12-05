import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { getEnv, getPool, logger } from '@outpost/core';
import { attachPlayer } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { worldRouter } from './routes/world.js';
import { agentsRouter } from './routes/agents.js';
import { buildX402IntelRouter, judgeRouter, marketRouter } from './routes/market.js';
import { courierRouter } from './routes/courier.js';
import { adminRouter } from './routes/admin.js';
import { streamRouter } from './routes/stream.js';

const env = getEnv();
const app = express();

app.use(helmet());
app.use(cors({ origin: env.publicWebOrigin, credentials: true }));
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());
app.use(attachPlayer);

app.use(
  rateLimit({
    windowMs: 60_000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);

app.get('/api/health', async (_req, res) => {
  try {
    await getPool().query('SELECT 1');
    const outbox = await getPool().query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM outbox_tx WHERE state = 'PENDING'`);
    res.json({ ok: true, db: 'up', outbox_pending: Number(outbox.rows[0]?.cnt ?? 0) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'db error' });
  }
});

app.use('/api/auth', authRouter);
app.get('/api/me', (req, res, next) => {
  req.url = '/me';
  authRouter(req, res, next);
});
app.use('/api/world', worldRouter);
app.use('/api/agents', agentsRouter);
app.use('/api/market', marketRouter);
app.use(buildX402IntelRouter());
app.use('/api/courier', courierRouter);
app.use('/api/judge', judgeRouter);
app.use('/api/admin', adminRouter);
app.use('/api', streamRouter);

app.listen(env.port, () => {
  logger.info({ port: env.port }, 'OUTPOST API listening');
});
