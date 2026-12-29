import { MemoryStore, type Options, type Store } from 'express-rate-limit';
import { redisClient } from '../config/redis';

// One atomic operation: start a fixed window on the first hit, and never
// extend the expiry on subsequent hits. PTTL supplies the reset header.
const INCREMENT = `
  local hits = redis.call('INCR', KEYS[1])
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
  end
  return {hits, ttl}
`;

const DECREMENT = `
  local hits = tonumber(redis.call('GET', KEYS[1]) or '0')
  if hits > 0 then redis.call('DECR', KEYS[1]) end
`;

/** Shared fixed-window limits, with a per-instance budget during Redis outages. */
export class RedisRateLimitStore implements Store {
  readonly localKeys = false;
  private readonly fallback = new MemoryStore();
  private windowMs = 60_000;

  constructor(private readonly policy: string) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
    this.fallback.init(options);
  }

  private key(key: string): string {
    return `rl:${this.policy}:${key}`;
  }

  async increment(key: string) {
    const client = redisClient();
    if (client) {
      try {
        const [totalHits, ttl] = await client.eval(
          INCREMENT, 1, this.key(key), this.windowMs
        ) as [number, number];
        return { totalHits, resetTime: new Date(Date.now() + ttl) };
      } catch {
        // Availability trade-off: outages temporarily weaken global enforcement.
      }
    }
    return this.fallback.increment(key);
  }

  async decrement(key: string): Promise<void> {
    const client = redisClient();
    if (client) {
      try {
        await client.eval(DECREMENT, 1, this.key(key));
        return;
      } catch { /* use local fallback */ }
    }
    this.fallback.decrement(key);
  }

  async resetKey(key: string): Promise<void> {
    const client = redisClient();
    if (client) await client.del(this.key(key)).catch(() => undefined);
    this.fallback.resetKey(key);
  }

  shutdown(): void {
    this.fallback.shutdown();
  }
}
