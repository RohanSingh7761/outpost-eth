import pLimit from 'p-limit';
import { getEnv, getPool, logger, withTransaction } from '@outpost/core';
import { runAgentTick } from '@outpost/agent';

export function startScheduler() {
  const env = getEnv();
  const limit = pLimit(env.llmConcurrency);
  let running = false;

  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const ws = await getPool().query<{ paused: boolean }>('SELECT paused FROM world_state WHERE id = 1');
      if (ws.rows[0]?.paused) return;

      const due = await withTransaction(async (client) => {
        const res = await client.query<{ id: string; wake_reason: string | null }>(
          `SELECT id, wake_reason FROM agents
           WHERE state IN ('ACTIVE','STRAINED') AND NOT is_scripted
             AND next_tick_at <= now()
             AND (tick_lock_until IS NULL OR tick_lock_until < now())
           ORDER BY next_tick_at ASC
           LIMIT 8
           FOR UPDATE SKIP LOCKED`,
        );
        for (const r of res.rows) {
          await client.query(`UPDATE agents SET tick_lock_until = now() + interval '90 seconds' WHERE id = $1`, [r.id]);
        }
        return res.rows;
      });

      if (due.length > 0) {
        await Promise.allSettled(
          due.map((row) =>
            limit(() =>
              runAgentTick(row.id, row.wake_reason ? 'WAKE' : 'SCHEDULE', row.wake_reason ?? undefined).catch((err) =>
                logger.error({ agentId: row.id, err }, 'Scheduled tick error'),
              ),
            ),
          ),
        );
      }
    } catch (err) {
      logger.error({ err }, 'Scheduler loop error');
    } finally {
      running = false;
    }
  }, 1500);

  return () => clearInterval(timer);
}
