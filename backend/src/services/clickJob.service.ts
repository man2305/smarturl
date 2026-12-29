import mongoose, { Types } from 'mongoose';
import { AnalyticsModel } from '../models/Analytics.model';
import { UrlModel } from '../models/Url.model';
import type { ClickContext } from './analytics.service';
import { cacheService } from './cache.service';
import { parseUserAgent } from '../utils/device';
import { lookupCountry } from '../utils/geo';

export interface ClickJob extends ClickContext {
  eventId: string;
  clickedAt: string;
}

/**
 * Retry-safe worker: one event ID doubles as the MongoDB event document ID.
 * The event and aggregate counters commit together. A concurrent first
 * visitor conflicts on the same URL document and Mongo retries the transaction.
 * Requires a MongoDB replica set (including Atlas).
 */
export async function processClickJob(job: ClickJob): Promise<void> {
  const eventId = new Types.ObjectId(job.eventId);
  const urlId = new Types.ObjectId(job.urlId);
  const userId = new Types.ObjectId(job.userId);
  const urlFilter = { _id: urlId, userId };
  const fields = { ...parseUserAgent(job.userAgent), ...lookupCountry(job.ip) };

  const session = await mongoose.startSession();
  try {
    const deactivated = await session.withTransaction(async () => {
      if (await AnalyticsModel.exists({ _id: eventId }).session(session)) return false;
      // The URL may have been deleted while the job was waiting.
      if (!await UrlModel.exists(urlFilter).session(session)) return false;

      // Lifetime first-visit check, using the existing (urlId, ip) index.
      // Never set a Redis visitor marker before the durable commit.
      const firstVisit = Boolean(job.ip) && !await AnalyticsModel.exists({
        urlId, ip: job.ip,
      }).session(session);

      await AnalyticsModel.create([{
        _id: eventId, urlId, userId, ip: job.ip,
        userAgent: job.userAgent ?? '', referrer: job.referrer ?? null,
        ...fields, clickedAt: new Date(job.clickedAt),
      }], { session });

      // Capped redirects already claimed their click synchronously.
      await UrlModel.updateOne(urlFilter, { $inc: {
        clicks: job.clickClaimed ? 0 : 1,
        uniqueVisitors: firstVisit ? 1 : 0,
      } }, { session });

      const update = await UrlModel.updateOne({
        ...urlFilter, isActive: true, maxClicks: { $ne: null },
        $expr: { $gte: ['$clicks', '$maxClicks'] },
      }, { $set: { isActive: false } }, { session });
      return update.modifiedCount > 0;
    });
    if (deactivated) await cacheService.invalidateShortCode(job.shortCode);
  } finally {
    await session.endSession();
  }
}
