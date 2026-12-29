import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { recordClick, type ClickContext } from './analytics.service';
import { processClickJob, type ClickJob } from './clickJob.service';

const QUEUE_NAME = 'smarturl-clicks';
let producer: Queue<ClickJob> | undefined;
let worker: Worker<ClickJob> | undefined;
let producerRedis: Redis | undefined;
let workerRedis: Redis | undefined;

export function startAnalyticsProducer(): void {
  if (!env.analyticsQueue.enabled || producer) return;
  producerRedis = new Redis(env.redisUrl, {
    maxRetriesPerRequest: 1, enableOfflineQueue: false,
    connectTimeout: 5000, commandTimeout: 1000,
  });
  producerRedis.on('error', err => console.warn('[click-queue] Redis:', err.message));
  producer = new Queue<ClickJob>(QUEUE_NAME, {
    connection: producerRedis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      // Keep a bounded history; Mongo event IDs deduplicate even after removal.
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    },
  });
  producer.on('error', err => console.warn('[click-queue]', err.message));
}

export function startAnalyticsWorker(): void {
  if (!env.analyticsQueue.enabled || worker) return;
  workerRedis = new Redis(env.redisUrl, { maxRetriesPerRequest: null });
  workerRedis.on('error', err => console.warn('[click-worker] Redis:', err.message));
  worker = new Worker<ClickJob>(QUEUE_NAME, async job => processClickJob(job.data), {
    connection: workerRedis, concurrency: 5,
  });
  worker.on('error', err => console.warn('[click-worker]', err.message));
  worker.on('failed', (job, err) => {
    console.warn('[click-worker] job failed', job?.id, job?.attemptsMade, err.message);
  });
}

/** Wait for enqueue acknowledgement, but keep the redirect available on failure. */
export async function dispatchClick(ctx: ClickContext): Promise<void> {
  if (!env.analyticsQueue.enabled) {
    void recordClick(ctx);
    return;
  }

  const job: ClickJob = {
    ...ctx, eventId: new Types.ObjectId().toHexString(), clickedAt: new Date().toISOString(),
  };
  let timeout: NodeJS.Timeout | undefined;
  try {
    if (!producer || producerRedis?.status !== 'ready') throw new Error('Queue not ready');
    await Promise.race([
      producer.add('click', job, { jobId: job.eventId }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Enqueue timeout')), 250);
      }),
    ]);
  } catch (err) {
    console.warn('[click-queue] enqueue failed; using direct best-effort write:',
      err instanceof Error ? err.message : err);
    // A timed-out enqueue might actually have succeeded. Use the SAME event ID
    // and transaction so the queue worker and fallback cannot double-count.
    void processClickJob(job).catch(error => console.error('[click-queue] fallback failed', error));
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function stopAnalyticsQueue(): Promise<void> {
  try {
    await producer?.close();
    await worker?.close();
  } finally {
    producerRedis?.disconnect();
    workerRedis?.disconnect();
    producer = undefined;
    worker = undefined;
    producerRedis = undefined;
    workerRedis = undefined;
  }
}
