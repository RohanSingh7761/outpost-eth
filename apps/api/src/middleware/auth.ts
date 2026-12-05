import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getEnv, getPool } from '@outpost/core';

declare global {
  namespace Express {
    interface Request {
      player?: { id: string; evmAddress: string; ensName: string | null; isAdmin: boolean };
    }
  }
}

export function signSessionToken(playerId: string): string {
  const secret = getEnv().sessionSecret;
  const sig = crypto.createHmac('sha256', secret).update(playerId).digest('hex');
  return `${playerId}.${sig}`;
}

export function verifySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [playerId, sig] = parts;
  const expected = crypto.createHmac('sha256', getEnv().sessionSecret).update(playerId).digest('hex');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return playerId;
}

export async function attachPlayer(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.outpost_session;
  if (typeof token === 'string') {
    const playerId = verifySessionToken(token);
    if (playerId) {
      const res = await getPool().query<{ id: string; evm_address: string; ens_name: string | null; is_admin: boolean }>(
        'SELECT id, evm_address, ens_name, is_admin FROM players WHERE id = $1',
        [playerId],
      );
      const p = res.rows[0];
      if (p) {
        req.player = { id: p.id, evmAddress: p.evm_address, ensName: p.ens_name, isAdmin: p.is_admin };
      }
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.player) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in required' } });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers.authorization;
  const expected = `Bearer ${getEnv().adminToken}`;
  if (typeof auth === 'string' && auth.length === expected.length && crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
    next();
    return;
  }
  if (req.player?.isAdmin) {
    next();
    return;
  }
  res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Admin token required' } });
}
