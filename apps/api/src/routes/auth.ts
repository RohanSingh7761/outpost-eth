import crypto from 'node:crypto';
import { Router } from 'express';
import { SiweMessage, generateNonce } from 'siwe';
import { getEnv, getPool } from '@outpost/core';
import { requireAuth, signSessionToken } from '../middleware/auth.js';

export const authRouter = Router();

authRouter.get('/nonce', async (_req, res) => {
  const nonce = generateNonce();
  await getPool().query(
    `INSERT INTO auth_nonces (nonce, expires_at) VALUES ($1, now() + interval '10 minutes')`,
    [nonce],
  );
  res.json({ nonce });
});

authRouter.post('/verify', async (req, res) => {
  try {
    const { message, signature } = req.body as { message: string; signature: string };
    const siwe = new SiweMessage(message);
    const { data: fields } = await siwe.verify({ signature });

    const nonceRes = await getPool().query<{ nonce: string; used: boolean; expires_at: Date }>(
      'SELECT nonce, used, expires_at FROM auth_nonces WHERE nonce = $1',
      [fields.nonce],
    );
    const nr = nonceRes.rows[0];
    if (!nr || nr.used || nr.expires_at.getTime() < Date.now()) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid or expired nonce' } });
      return;
    }
    await getPool().query('UPDATE auth_nonces SET used = true WHERE nonce = $1', [fields.nonce]);

    const evmAddress = fields.address.toLowerCase();
    const playerRes = await getPool().query<{ id: string }>(
      `INSERT INTO players (evm_address) VALUES ($1)
       ON CONFLICT (evm_address) DO UPDATE SET evm_address = EXCLUDED.evm_address
       RETURNING id`,
      [evmAddress],
    );
    const playerId = playerRes.rows[0].id;
    const token = signSessionToken(playerId);
    const isProd = getEnv().nodeEnv === 'production';
    res.cookie('outpost_session', token, {
      httpOnly: true,
      sameSite: isProd ? 'none' : 'lax',
      secure: isProd,
      maxAge: 7 * 24 * 3600 * 1000,
    });
    res.json({ ok: true, playerId, evmAddress });
  } catch (err) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: err instanceof Error ? err.message : 'SIWE verification failed' } });
  }
});

/** Guest quick-start for couriers or spectators without a wallet */
authRouter.post('/guest', async (_req, res) => {
  const fakeAddr = `0xguest${crypto.randomBytes(17).toString('hex')}`;
  const playerRes = await getPool().query<{ id: string }>(
    `INSERT INTO players (evm_address) VALUES ($1) RETURNING id`,
    [fakeAddr],
  );
  const playerId = playerRes.rows[0].id;
  const token = signSessionToken(playerId);
  const isProd = getEnv().nodeEnv === 'production';
  res.cookie('outpost_session', token, {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    maxAge: 7 * 24 * 3600 * 1000,
  });
  res.json({ ok: true, playerId, evmAddress: fakeAddr, guest: true });
});

authRouter.post('/logout', (_req, res) => {
  const isProd = getEnv().nodeEnv === 'production';
  res.clearCookie('outpost_session', {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
  });
  res.json({ ok: true });
});

authRouter.get('/me', async (req, res) => {
  if (!req.player) {
    res.json({ player: null, agents: [], courier: null });
    return;
  }
  const pool = getPool();
  const agents = await pool.query(
    'SELECT id, label, ens_name, archetype, state FROM agents WHERE owner_player_id = $1 ORDER BY created_at DESC',
    [req.player.id],
  );
  const courier = await pool.query(
    'SELECT display_name, hedera_account_id, rep, completed, rejected FROM couriers WHERE player_id = $1',
    [req.player.id],
  );
  res.json({
    player: req.player,
    agents: agents.rows,
    courier: courier.rows[0] ?? null,
  });
});
