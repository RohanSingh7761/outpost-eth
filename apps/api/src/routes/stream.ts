import { Router } from 'express';
import { getDirectPool, getPool, logger } from '@outpost/core';

export const streamRouter = Router();

streamRouter.get('/events', async (req, res) => {
  const cursor = req.query.cursor ? Number(req.query.cursor) : null;
  const rows = await getPool().query(
    `SELECT e.id, e.ts, e.type, e.visibility, e.epoch, e.agent_id, e.h3, e.mission_id, e.hedera_tx_id, e.payload,
            a.ens_name, a.archetype
     FROM events e
     LEFT JOIN agents a ON a.id = e.agent_id
     WHERE (
       e.visibility = 'PUBLIC'
       OR ($2::uuid IS NOT NULL AND e.type = 'agent.error' AND a.owner_player_id = $2)
       OR ($3::boolean = true)
     )
       AND ($1::bigint IS NULL OR e.id < $1)
     ORDER BY e.id DESC
     LIMIT 50`,
    [cursor, req.player?.id ?? null, Boolean(req.player?.isAdmin)],
  );
  res.json({ events: rows.rows });
});

streamRouter.get('/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const lastEventId = req.headers['last-event-id'] ? Number(req.headers['last-event-id']) : null;
  if (lastEventId) {
    const missed = await getPool().query(
      `SELECT id, ts, type, visibility, epoch, agent_id, h3, mission_id, hedera_tx_id, payload
       FROM events WHERE id > $1 AND visibility = 'PUBLIC' ORDER BY id ASC LIMIT 200`,
      [lastEventId],
    );
    for (const row of missed.rows) {
      res.write(`id: ${row.id}\nevent: ${row.type}\ndata: ${JSON.stringify(row)}\n\n`);
    }
  }

  let client: any = null;
  try {
    client = await getDirectPool().connect();
    await client.query('LISTEN outpost_events');

    client.on('notification', async (msg: { channel: string; payload?: string }) => {
      if (msg.channel !== 'outpost_events' || !msg.payload) return;
      try {
        const evRes = await getPool().query(
          `SELECT e.id, e.ts, e.type, e.visibility, e.epoch, e.agent_id, e.h3, e.mission_id, e.hedera_tx_id, e.payload,
                  a.ens_name, a.archetype, a.owner_player_id
           FROM events e LEFT JOIN agents a ON a.id = e.agent_id
           WHERE e.id = $1`,
          [Number(msg.payload)],
        );
        const ev = evRes.rows[0];
        if (!ev) return;
        const isOwnerError = ev.type === 'agent.error' && req.player?.id && ev.owner_player_id === req.player.id;
        if (ev.visibility === 'PUBLIC' || req.player?.isAdmin || isOwnerError) {
          res.write(`id: ${ev.id}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
        }
      } catch (err) {
        logger.warn({ err }, 'SSE broadcast error');
      }
    });
  } catch (err) {
    logger.warn({ err }, 'SSE LISTEN failed');
  }

  const pingTimer = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(pingTimer);
    if (client) {
      client.query('UNLISTEN outpost_events').catch(() => {}).finally(() => client?.release());
    }
  });
});
