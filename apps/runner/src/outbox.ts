import { logger, processOutboxBatch } from '@outpost/core';

export function startOutboxLoop() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await processOutboxBatch(10);
    } catch (err) {
      logger.error({ err }, 'Outbox loop error');
    } finally {
      busy = false;
    }
  }, 2000);

  return () => clearInterval(timer);
}
