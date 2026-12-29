# Minimal scalability upgrades

SmartURL remains a modular monolith. Existing MongoDB atomic click-budget claims,
unique short-code indexes, refresh-token rotation and local single-flight remain
unchanged.

## Distributed rate limiting

Six existing policies keep their original IP/user keys and windows. Redis keys
are isolated as `rl:<policy>:<key>`. Lua atomically increments the shared counter
and sets its TTL on the first hit. All API replicas share the same counter. The
configured windows are fixed, not sliding. If Redis is absent or fails, each API
uses its own existing-style in-memory counter. This preserves availability but
temporarily weakens the global limit; counters do not reconcile after recovery.

## Cache stampede protection

Local single-flight joins concurrent misses within an API process. Across
processes, the first caller acquires `lock:short:<code>` using SET NX PX (5 seconds),
rechecks the cache, reads MongoDB if necessary and fills the positive or
negative cache. A Lua compare-and-delete releases only that owner's token.
Contending callers poll the cache 5 times with 25ms delays, then fall back to the
database; Redis failure also falls back. This is best-effort load reduction,
not correctness locking. Slow fills, lease expiry or Redis outages can result in
duplicate DB reads. Cache invalidation and atomic cap enforcement stay separate.

## Core durable analytics queue

Enabled by default outside tests; requires a BullMQ-compatible Redis (6.2+, noeviction, appropriate
persistence and capacity) and MongoDB replica set (e.g. Atlas). For standalone MongoDB or isolated tests, explicitly set ANALYTICS_QUEUE_ENABLED=false as a compatibility override. No live infrastructure
or secrets are changed in this branch.

```dotenv
ANALYTICS_QUEUE_ENABLED=true
ANALYTICS_INLINE_WORKER=true
```

With queue mode enabled, the redirect waits for queue acceptance for up to 250ms.
If enqueue fails/times out, it still redirects and attempts an asynchronous DB
write using the same event ID. On the existing free single-instance setup,
the API hosts an inline consumer by default. To scale independently, set
`ANALYTICS_INLINE_WORKER=false` on APIs, and deploy a separate process with the
same MongoDB/Redis connection settings and queue-enabled flag:

```bash
npm run build
npm run worker
```

The worker processes five jobs concurrently; BullMQ retries failures up to three
total attempts with exponential backoff. It retains a bounded history of 1000
completed and 1000 failed jobs. The event's stable MongoDB ObjectId is also the
job ID. A transaction records the event and increments counters together;
duplicate IDs are skipped on redelivery. MongoDB transaction conflicts retry.
Capped redirects already claim their click synchronously and are not counted
twice. The event time is captured at the redirect rather than at processing.
Queue mode uses a lifetime first-visit check against the indexed analytics
collection to make unique-visitor counting replay-safe (legacy mode retains
its Redis 30-day approximate behavior; existing aggregates are not backfilled).

The queue is at-least-once, not exactly-once delivery; storage is idempotent for
a successfully committed event. If both queue and fallback fail or a process
dies before enqueue acceptance, analytics can still be lost. Redis durability
depends on server persistence. A slow/stalled worker delays dashboard updates.
Queue-mode readiness and failure alarms should be monitored before relying on
it in production. This is not a transactional outbox.

## Testing and interview

Run `npm ci`, `npm run typecheck`, `npm run typecheck:tests`, `npm test`,
and `npm run build` from backend. The in-memory MongoDB test server uses a
single-node replica set for transaction coverage. Redis counter/lock tests use
the existing Redis mock, not a live multi-node deployment. Real Redis/BullMQ
integration and latency/throughput measurements should be performed against a
local or staging environment, not inferred from mock tests.

Explain the three improvements in terms of shared rate-limit state, best-effort
cross-process cache coordination, and retry-safe asynchronous analytics.
