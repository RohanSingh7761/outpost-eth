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
