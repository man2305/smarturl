import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClickContext } from '../src/services/analytics.service';
import type { ClickJob } from '../src/services/clickJob.service';

const mocks = vi.hoisted(() => ({
  config: { redisUrl: 'redis://localhost:6379', analyticsQueue: { enabled: true, inlineWorker: true } },
  add: vi.fn<(name: string, job: ClickJob, options: {jobId: string}) => Promise<unknown>>(),
  process: vi.fn<(job: ClickJob) => Promise<void>>(),
  legacy: vi.fn<(ctx: ClickContext) => Promise<void>>(),
  close: vi.fn(async () => {}),
}));
vi.mock('../src/config/env', () => ({ env: mocks.config }));
vi.mock('../src/services/analytics.service', () => ({ recordClick: mocks.legacy }));
vi.mock('../src/services/clickJob.service', () => ({ processClickJob: mocks.process }));
vi.mock('ioredis', () => ({
  default: class {
    status = 'ready';
    on() {}
    disconnect() {}
  },
}));
vi.mock('bullmq', () => ({
  Queue: class {
    add = mocks.add;
    close = mocks.close;
    on() {}
  },
}));
import { dispatchClick, startAnalyticsProducer, stopAnalyticsQueue } from '../src/services/analyticsQueue';

const ctx: ClickContext = {
  urlId: '640000000000000000000001', userId: '640000000000000000000002',
  shortCode: 'queue1', maxClicks: null, clickClaimed: false, ip: '127.0.0.1',
};

describe('analytics queue dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.config.analyticsQueue.enabled = true;
    mocks.add.mockResolvedValue({});
    mocks.process.mockResolvedValue(undefined);
    mocks.legacy.mockResolvedValue(undefined);
  });
  afterEach(stopAnalyticsQueue);

  it('uses the same stable event ID for queue job and stored event', async () => {
    startAnalyticsProducer();
    await dispatchClick(ctx);
    const [, job, options] = mocks.add.mock.calls[0];
    expect(job.eventId).toBe(options.jobId);
    expect(job.clickedAt).toBeTruthy();
    expect(mocks.process).not.toHaveBeenCalled();
  });

  it('falls back with the same event ID when queue acceptance fails', async () => {
    startAnalyticsProducer();
    mocks.add.mockRejectedValueOnce(new Error('queue unavailable'));
    await dispatchClick(ctx);
    expect(mocks.process).toHaveBeenCalledWith(mocks.add.mock.calls[0][1]);
  });

  it('keeps the legacy path when queue mode is disabled', async () => {
    mocks.config.analyticsQueue.enabled = false;
    await dispatchClick(ctx);
    expect(mocks.legacy).toHaveBeenCalledWith(ctx);
    expect(mocks.add).not.toHaveBeenCalled();
  });
});
