import { Router } from 'express';
import multer from 'multer';
import {
  abandonMission,
  acceptMission,
  createHederaAccount,
  emitEvent,
  encryptSecret,
  generateAgentKeypair,
  getPool,
  pingMission,
  startChannel,
  submitMission,
} from '@outpost/core';
import { CourierRegisterBodySchema, cr, MissionPingBodySchema, toCredits } from '@outpost/shared';
import { requireAuth } from '../middleware/auth.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
});

export const courierRouter = Router();

courierRouter.get('/missions', async (req, res) => {
  if (!req.player) {
    res.json({ missions: [] });
    return;
  }
  const near = String(req.query.near ?? '');
  const [latStr, lngStr] = near.split(',');
  const hasCoords = latStr && lngStr && !Number.isNaN(Number(latStr)) && !Number.isNaN(Number(lngStr));

  const rows = await getPool().query<{
    id: string;
    h3: string;
    hex_name: string;
    reward: string;
    expires_at: Date;
    anchor_note: string | null;
    anchor_lat: number;
    anchor_lng: number;
    distance_m: number | null;
  }>(
    `SELECT m.id, m.h3, h.name AS hex_name, m.reward::text, m.expires_at, h.anchor_note,
            ST_Y(h.anchor::geometry) AS anchor_lat, ST_X(h.anchor::geometry) AS anchor_lng,
            ${
              hasCoords
                ? `ST_Distance(h.anchor, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography)`
                : 'NULL::real'
            } AS distance_m
     FROM missions m
     JOIN agents a ON a.id = m.poster_agent_id
     JOIN hexes h ON h.h3 = m.h3
     WHERE m.state = 'OPEN'
       AND m.expires_at > now()
       AND a.owner_player_id = $1
     ORDER BY m.reward DESC, m.expires_at ASC`,
    hasCoords ? [req.player.id, Number(latStr), Number(lngStr)] : [req.player.id],
  );

  res.json({
    missions: rows.rows.map((r) => ({
      id: r.id,
      kind_label: 'FIELD_OP', // hide CAPTURE/RAID/OBSERVE from couriers
      h3: r.h3,
      hex_name: r.hex_name,
      reward_credits: toCredits(BigInt(r.reward)),
      expires_at: r.expires_at.toISOString(),
      anchor_note: r.anchor_note,
      anchor: [r.anchor_lng, r.anchor_lat],
      distance_m: r.distance_m !== null ? Math.round(r.distance_m) : null,
    })),
  });
});

courierRouter.post('/register', requireAuth, async (req, res) => {
  const parsed = CourierRegisterBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid courier registration', details: parsed.error.flatten() } });
    return;
  }

  let hederaAccountId = parsed.data.hedera_account_id ?? null;
  let enc: Buffer | null = null;
  let nonce: Buffer | null = null;

  if (!hederaAccountId) {
    const kp = generateAgentKeypair();
    const created = await createHederaAccount(kp.privateKey, cr(1));
    hederaAccountId = created.accountId;
    const secret = encryptSecret(kp.privateKeyHex);
    enc = secret.enc;
    nonce = secret.nonce;
  }

  await getPool().query(
    `INSERT INTO couriers (player_id, display_name, hedera_account_id, custodial_key_enc, custodial_key_nonce, adult_confirmed)
     VALUES ($1, $2, $3, $4, $5, true)
     ON CONFLICT (player_id) DO UPDATE SET display_name = EXCLUDED.display_name, hedera_account_id = COALESCE(EXCLUDED.hedera_account_id, couriers.hedera_account_id)`,
    [req.player!.id, parsed.data.display_name, hederaAccountId, enc, nonce],
  );

  res.json({ ok: true, hedera_account_id: hederaAccountId });
});

courierRouter.get('/me', requireAuth, async (req, res) => {
  const pool = getPool();
  const profileRes = await pool.query('SELECT display_name, hedera_account_id, rep, completed, rejected FROM couriers WHERE player_id = $1', [
    req.player!.id,
  ]);
  const activeRes = await pool.query(
    `SELECT m.id, m.h3, h.name AS hex_name, m.state, m.reward::text, m.channel_seconds, m.expires_at,
            ST_Y(h.anchor::geometry) AS anchor_lat, ST_X(h.anchor::geometry) AS anchor_lng, h.anchor_note, h.geofence_radius_m
     FROM missions m JOIN hexes h ON h.h3 = m.h3
     WHERE m.courier_id = $1 AND m.state IN ('ACCEPTED','ARRIVED','CHANNELING','SUBMITTED')
     LIMIT 1`,
    [req.player!.id],
  );
  res.json({
    courier: profileRes.rows[0] ?? null,
    active_mission: activeRes.rows[0] ?? null,
  });
});

courierRouter.post('/missions/:id/accept', requireAuth, async (req, res) => {
  try {
    const out = await acceptMission(req.player!.id, String(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: { code: 'MISSION_STATE_INVALID', message: err instanceof Error ? err.message : 'Accept failed' } });
  }
});

courierRouter.post('/missions/:id/abandon', requireAuth, async (req, res) => {
  try {
    const out = await abandonMission(req.player!.id, String(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: { code: 'MISSION_STATE_INVALID', message: err instanceof Error ? err.message : 'Abandon failed' } });
  }
});

courierRouter.post('/missions/:id/ping', requireAuth, async (req, res) => {
  const parsed = MissionPingBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid ping' } });
    return;
  }
  try {
    const out = await pingMission(req.player!.id, String(req.params.id), parsed.data);
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: { code: 'MISSION_STATE_INVALID', message: err instanceof Error ? err.message : 'Ping failed' } });
  }
});

courierRouter.post('/missions/:id/start', requireAuth, async (req, res) => {
  try {
    const out = await startChannel(req.player!.id, String(req.params.id));
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: { code: 'MISSION_STATE_INVALID', message: err instanceof Error ? err.message : 'Start failed' } });
  }
});

courierRouter.post('/missions/:id/submit', requireAuth, upload.single('photo'), async (req, res) => {
  try {
    const code = String(req.body?.challenge_code ?? '');
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Photo is required' } });
      return;
    }
    const out = await submitMission(req.player!.id, String(req.params.id), {
      code,
      photoBuffer: file.buffer,
      mimeType: file.mimetype,
    });
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: { code: 'MISSION_STATE_INVALID', message: err instanceof Error ? err.message : 'Submit failed' } });
  }
});

courierRouter.post('/report-problem', requireAuth, async (req, res) => {
  await emitEvent({
    type: 'agent.error',
    visibility: 'ADMIN',
    missionId: req.body?.mission_id ?? null,
    payload: { courierId: req.player!.id, text: String(req.body?.text ?? '').slice(0, 300) },
  });
  res.json({ ok: true });
});
