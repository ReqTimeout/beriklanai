# shared/cache — Phase 2 slice 4

**Version:** `cache-1.0.0-phase2`
**Purpose:** In-memory LRU cache with per-entry TTL for hot-path reads.

## Why an LRU?

The system makes many read queries against the same small set of hot data
(client list, division metadata, strategy actions counts). Most are within
seconds of each other. Caching these reads drops DB pressure by 80%+ in
typical usage and makes the dashboard feel instant.

## What goes in the cache?

- `clients:list` (TTL 30s) — admin dashboard client list
- `clients:{id}` (TTL 60s) — single client detail
- `worker:status` (TTL 10s) — workers health panel
- `metrics:system` (TTL 5s) — system-health endpoint (or just compute live)
- `ads:campaigns:{clientId}` (TTL 5m) — Google Ads campaign list
- `keywords:research:{clientId}` (TTL 1h) — keyword mining results

What does NOT go in the cache:
- Anything user-specific that changes per request
- Anything that must be 100% fresh (write/read consistency)
- Anything that requires auth context to read

## Public API

```js
const { makeLru } = require('./shared/cache');
const cache = makeLru({ maxSize: 1000, defaultTtlMs: 60_000 });

cache.set('clients:list', [...clients], 30_000);     // 30s TTL
const cached = cache.get('clients:list');             // undefined if expired

// Cache-aside pattern
const clients = await cache.getOrSet('clients:list', 30_000, async () => {
    return db.all('SELECT * FROM clients WHERE status = ?', ['active']);
});

// Stats
const s = cache.getStats();
// { hits: 142, misses: 7, sets: 23, deletes: 2, evictions: 0, expirations: 1, size: 22, maxSize: 1000 }
```

## Eviction

- **TTL**: each entry has its own expiry time; on read, expired entries return `undefined` and are removed.
- **LRU**: when `size > maxSize`, the least-recently-used entry is evicted.
- **Background sweep**: optional `sweepIntervalMs` to proactively clean expired entries (uses `unref` so it doesn't keep the process alive).

## Limits & non-goals

- **Single-process only** — for multi-process, use Redis. This LRU is in-memory and per-process.
- **Not transactional** — cache invalidation on writes is the caller's responsibility.
- **Not for auth/session** — use a real store (Redis, JWT, etc.).

## Tests

```bash
node --test backend/shared/cache/tests/cache.test.js
```
