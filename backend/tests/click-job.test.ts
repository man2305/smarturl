import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { startTestDb, clearTestDb, stopTestDb } from './helpers/db';
import { processClickJob, type ClickJob } from '../src/services/clickJob.service';
import { UrlModel } from '../src/models/Url.model';
import { AnalyticsModel } from '../src/models/Analytics.model';

describe('retry-safe analytics worker', () => {
  beforeAll(() => startTestDb('clickjobs'));
  beforeEach(clearTestDb);
  afterAll(stopTestDb);

  async function fixture(claimed = false): Promise<ClickJob> {
    const url = await UrlModel.create({
      originalUrl: 'https://example.com', shortCode: 'jobtest', userId: new Types.ObjectId(),
      clicks: claimed ? 1 : 0, maxClicks: claimed ? 5 : null,
    });
    return { eventId: new Types.ObjectId().toHexString(), urlId: url.id,
      userId: url.userId.toHexString(), clickedAt: '2026-01-01T00:00:00.000Z',
      shortCode: url.shortCode, maxClicks: url.maxClicks, clickClaimed: claimed, ip: '127.0.0.1' };
  }

  it('keeps click event and counters idempotent across retry', async () => {
    const job = await fixture();
    await processClickJob(job);
    await processClickJob(job);
    const url = await UrlModel.findById(job.urlId);
    expect(url?.clicks).toBe(1);
    expect(url?.uniqueVisitors).toBe(1);
    expect(await AnalyticsModel.countDocuments({ urlId: job.urlId })).toBe(1);
    expect((await AnalyticsModel.findById(job.eventId))?.clickedAt.toISOString()).toBe(job.clickedAt);
  });

  it('counts concurrent visits from one IP once as a unique visitor', async () => {
    const job = await fixture();
    await Promise.all([processClickJob(job), processClickJob({
      ...job, eventId: new Types.ObjectId().toHexString(),
    })]);
    const url = await UrlModel.findById(job.urlId);
    expect(url?.clicks).toBe(2);
    expect(url?.uniqueVisitors).toBe(1);
  });

  it('does not increment a click already claimed synchronously', async () => {
    const job = await fixture(true);
    await processClickJob(job);
    expect((await UrlModel.findById(job.urlId))?.clicks).toBe(1);
    expect(await AnalyticsModel.countDocuments({urlId: job.urlId})).toBe(1);
  });

  it('skips jobs for deleted links', async () => {
    const job = await fixture();
    await UrlModel.deleteOne({_id: job.urlId});
    await processClickJob(job);
    expect(await AnalyticsModel.countDocuments({urlId: job.urlId})).toBe(0);
  });
});
