import { randomUUID } from 'node:crypto';
import { redisClient } from '../config/redis';
import { NEGATIVE_CACHE_TTL, UNIQUE_VISITOR_TTL } from '../config/constants';
import type { IUrlDoc } from '../models/Url.model';

export interface CachedShortCode {
  id: string;
  userId: string;
  originalUrl: string;
  shortCode: string;
  isActive: boolean;
  isCustom: boolean;
  expiresAt: string | null;
  maxClicks: number | null;
  clicks: number;
}

export type CacheLookup =
  | { status: 'hit'; data: CachedShortCode }
  | { status: 'negative' }
  | { status: 'miss' };

/** Build the compact payload cached under `short:<code>`. */
export function toCachePayload(url: IUrlDoc): CachedShortCode {
  return {
    id: url._id.toString(),
    userId: url.userId.toString(),
    originalUrl: url.originalUrl,
    shortCode: url.shortCode,
    isActive: url.isActive,
    isCustom: url.isCustom,
    expiresAt: url.expiresAt ? url.expiresAt.toISOString() : null,
    maxClicks: url.maxClicks ?? null,
    clicks: url.clicks,
  };
}

/**
 * Cache-aside wrapper around Redis. Every operation is defensive: Redis
 * outages degrade to db-only lookups instead of failing the request.
 */
export const cacheService = {
  /** null = lock busy; undefined = Redis unavailable (fall back immediately). */
  async acquireFillLock(code: string): Promise<string | null | undefined> {
    const client = redisClient();
    if (!client) return undefined;
    const token = randomUUID();
    try {
      const result = await client.set(`lock:short:${code}`, token, 'PX', 5000, 'NX');
      return result === 'OK' ? token : null;
    } catch {
      return undefined;
    }
  },

  async releaseFillLock(code: string, token: string): Promise<void> {
    const client = redisClient();
    if (!client) return;
    try {
      // Only the owner can release a lock, even after expiry/re-acquisition.
      await client.eval(`
        if redis.call('GET', KEYS[1]) == ARGV[1] then
          return redis.call('DEL', KEYS[1])
        end
        return 0
      `, 1, `lock:short:${code}`, token);
    } catch { /* lock TTL guarantees eventual release */ }
  },

  async getShortCode(code: string): Promise<CacheLookup> {
    const client = redisClient();
    if (!client) return { status: 'miss' };
    try {
      const raw = await client.get(`short:${code}`);
      if (!raw) return { status: 'miss' };
      const parsed = JSON.parse(raw);
      if (parsed && parsed._neg) return { status: 'negative' };
      return { status: 'hit', data: parsed as CachedShortCode };
    } catch {
      return { status: 'miss' };
    }
  },

  async setShortCode(code: string, data: CachedShortCode, ttl: number): Promise<void> {
    const client = redisClient();
    if (!client) return;
    try {
      await client.set(`short:${code}`, JSON.stringify(data), 'EX', ttl);
    } catch {
      /* noop */
    }
  },

  /** Cache a "this slug does not exist" marker to shield the DB from hot 404s. */
  async setNotFound(code: string, ttl = NEGATIVE_CACHE_TTL): Promise<void> {
    const client = redisClient();
    if (!client) return;
    try {
      await client.set(`short:${code}`, JSON.stringify({ _neg: true }), 'EX', ttl);
    } catch {
      /* noop */
    }
  },

  async invalidateShortCode(code: string): Promise<void> {
    const client = redisClient();
    if (!client) return;
    try {
      await client.del(`short:${code}`);
    } catch {
      /* noop */
    }
  },

  /**
   * Tracks unique visitors with a Redis set per URL.
   * Returns `true` the first time an IP visits a URL, `false` otherwise.
   * Unlike the cache reads, this THROWS on Redis errors: silently
   * returning false would undercount unique visitors, so the caller
   * falls back to the database check instead.
   */
  async isNewVisitor(urlId: string, ip: string): Promise<boolean> {
    const client = redisClient();
    if (!client) throw new Error('Redis client unavailable');
    const key = `uv:${urlId}`;
    const added = await client.sadd(key, ip);
    if (added === 1) {
      // Self-healing expiry: only set EXPIRE when the key has none, so a
      // failed EXPIRE is retried by the next new visitor instead of
      // leaving the key to grow without a TTL. (This also makes the
      // window fixed at 30 days from the first visitor, rather than
      // sliding with every visit.)
      const ttl = await client.ttl(key);
      if (ttl === -1) await client.expire(key, UNIQUE_VISITOR_TTL);
    }
    return added === 1;
  },
};
