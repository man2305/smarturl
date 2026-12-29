import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/database';
import { connectRedis, disconnectRedis } from './config/redis';
import { startAnalyticsWorker, stopAnalyticsQueue } from './services/analyticsQueue';

/** Optional standalone worker. API replicas can disable their inline workers. */
async function main(): Promise<void> {
  if (!env.analyticsQueue.enabled) throw new Error('Set ANALYTICS_QUEUE_ENABLED=true');
  await connectDatabase();
  await connectRedis();
  startAnalyticsWorker();
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), 10_000).unref();
    try {
      await stopAnalyticsQueue();
      await disconnectDatabase();
      await disconnectRedis();
    } catch (error) {
      console.error('[worker] shutdown failed', error);
      process.exitCode = 1;
    }
  }
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
main().catch(error => {
  console.error('[worker] startup failed', error);
  process.exit(1);
});
