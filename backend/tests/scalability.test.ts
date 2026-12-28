import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Options } from 'express-rate-limit';
import { RedisRateLimitStore } from '../src/middlewares/redisRateLimitStore';
import { cacheService } from '../src/services/cache.service';
import { mockRedis } from './helpers/redis-mock';

vi.mock('../src/config/redis', async () => (await import('./helpers/redis-mock')).mockRedisModule());

beforeEach(async () => { await mockRedis.flushall(); });

describe('distributed rate limiting', () => {
  it('shares a counter across API instances without sharing policy budgets', async () => {
    const a = new RedisRateLimitStore('api');
    const b = new RedisRateLimitStore('api');
    const auth = new RedisRateLimitStore('login');
    expect((await a.increment('viewer')).totalHits).toBe(1);
    expect((await b.increment('viewer')).totalHits).toBe(2);
    expect((await auth.increment('viewer')).totalHits).toBe(1);
    expect(await mockRedis.pttl('rl:api:viewer')).toBeGreaterThan(0);
  });

  it('increments atomically under contention', async () => {
    const a = new RedisRateLimitStore('redirect');
    const b = new RedisRateLimitStore('redirect');
    const results = await Promise.all(Array.from({ length: 20 },
      (_, i) => (i % 2 ? a : b).increment('viewer')));
    expect(results.map(r => r.totalHits).sort((x,y) => x-y)).toEqual(
      Array.from({length: 20}, (_, i) => i+1));
  });

  it('uses a local budget when the shared store fails', async () => {
    const store = new RedisRateLimitStore('api');
    store.init({ windowMs: 60000 } as Options);
    const failure = vi.spyOn(mockRedis, 'eval').mockRejectedValue(new Error('offline'));
    try {
      expect((await store.increment('viewer')).totalHits).toBe(1);
      expect((await store.increment('viewer')).totalHits).toBe(2);
    } finally {
      failure.mockRestore();
      store.shutdown();
    }
  });
});

describe('distributed cache fill lock', () => {
  it('allows one owner and protects a replacement owner from stale unlocks', async () => {
    const owner = await cacheService.acquireFillLock('shared');
    expect(typeof owner).toBe('string');
    expect(await cacheService.acquireFillLock('shared')).toBeNull();
    expect(await mockRedis.pttl('lock:short:shared')).toBeGreaterThan(0);
    await mockRedis.del('lock:short:shared'); // simulate lease expiry
    const replacement = await cacheService.acquireFillLock('shared');
    await cacheService.releaseFillLock('shared', owner!);
    expect(await mockRedis.get('lock:short:shared')).toBe(replacement);
    await cacheService.releaseFillLock('shared', replacement!);
    expect(await mockRedis.get('lock:short:shared')).toBeNull();
  });

  it('falls back when Redis is unavailable', async () => {
    const fail = vi.spyOn(mockRedis, 'set').mockRejectedValueOnce(new Error('offline'));
    try { expect(await cacheService.acquireFillLock('shared')).toBeUndefined(); }
    finally { fail.mockRestore(); }
  });
});
