import { getPool, logger, resolveEpoch } from '@outpost/core';

export function startEpochLoop() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const res = await getPool().query<{
        epoch_started_at: Date;
        epoch_seconds: number;
        time_scale: number;
        paused: boolean;
      }>('SELECT epoch_started_at, epoch_seconds, time_scale, paused FROM world_state WHERE id = 1');
      const ws = res.rows[0];
      if (!ws || ws.paused) return;

      // Do not advance epochs until at least 1 active/strained agent exists (e.g. during initial onboarding)
      const agRes = await getPool().query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM agents WHERE state IN ('ACTIVE','STRAINED')`,
      );
      if ((agRes.rows[0]?.cnt ?? 0) === 0) {
        await getPool().query('UPDATE world_state SET epoch_started_at = now() WHERE id = 1');
        return;
      }

      const effectiveMs = (ws.epoch_seconds * 1000) / Math.max(0.1, ws.time_scale);
      const elapsedMs = Date.now() - new Date(ws.epoch_started_at).getTime();
      if (elapsedMs >= effectiveMs) {
        await resolveEpoch();
      }
    } catch (err) {
      logger.error({ err }, 'Epoch loop error');
    } finally {
      busy = false;
    }
  }, 2000);

  return () => clearInterval(timer);
}
