import { closePools, logger } from '@outpost/core';
import { startEpochLoop } from './epoch.js';
import { startOutboxLoop } from './outbox.js';
import { startScheduler } from './scheduler.js';

logger.info('Starting OUTPOST runner (scheduler + epoch engine + outbox worker)');

const stopScheduler = startScheduler();
const stopEpoch = startEpochLoop();
const stopOutbox = startOutboxLoop();

async function shutdown() {
  logger.info('Shutting down runner...');
  stopScheduler();
  stopEpoch();
  stopOutbox();
  await closePools();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
