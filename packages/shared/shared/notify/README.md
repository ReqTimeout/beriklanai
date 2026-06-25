# shared/notify — Phase 2 slice 2

**Version:** `notify-1.0.0-phase2`
**Purpose:** Single source of truth for outbound notifications (Telegram + queue persistence).

## Why a new layer?

`scripts/middleware/alert.js` is a 560-line monolith with tightly-coupled concerns:
HTML escaping, Indonesian labels, sanitization, dedup, retry, queue writes, and Telegram HTTP
all in one file. It works, but it can't be unit-tested without a real DB + real Telegram.

`backend/shared/notify/` keeps the same public behavior but splits concerns into 3 factories:

| File | Role | Testable? |
|------|------|-----------|
| `queue.js` | INSERT/UPDATE/SELECT on `notification_queue` table | Yes — inject `db` |
| `telegram.js` | HTTP POST to `api.telegram.org` with retry+backoff | Yes — inject `httpsRequest`, `sleep` |
| `alert.js` | High-level `alert({level, event, client, summary, ...})` API. Routes to telegram or queue-only. Handles dedup. | Yes — inject `db`, `botToken`, `cooldowns` |
| `index.js` | Barrel + `create({db, botToken, defaultChatId})` convenience | n/a |

## Public API

```js
const { create, MODULE_VERSION } = require('./shared/notify');

const notify = create({
    db: { run, all, get },     // any Promise-based DB executor
    botToken: process.env.TELEGRAM_BOT_TOKEN,
    defaultChatId: process.env.TELEGRAM_OWNER_CHAT_ID,
    cooldowns: { WORKER_ERROR: 10800, CREDENTIAL_EXPIRED: 21600 },
    queueOnlyEvents: new Set(['STRATEGY_EXECUTED', 'BACKLINK_SUBMITTED']),
    skipEvents: new Set(['DEBUG_SPAM']),
});

await notify.alert.alert({
    level: 'CRITICAL',
    event: 'WORKER_ERROR',
    client: 'PT ABC',
    summary: 'Worker analytics-worker error: ECONNREFUSED',
    detail: 'Stack: ...',
    action: 'Cek koneksi Google di Dashboard → Akses Platform.',
});
```

Returns:
```js
{
    ok: true,        // false only if critical+retry-exhausted
    queued: false,   // true → dispatcher cron will deliver
    sent: true,      // true → Telegram returned 200
    deduped: false,  // true → cooldown dedup hit
    id: 1234,        // notification_queue.id
    msg_id: '987',   // telegram msg_id (if sent)
}
```

## Three delivery modes

`alert()` routes events to one of three sinks based on `(level, queueOnlyEvents)`:

1. **Immediate + Telegram** (CRITICAL/URGENT, or non-queue-only events) → `telegram.send()` with retry+backoff, then mark queue row `sent`.
2. **Queue-only** (events in `queueOnlyEvents`, non-critical) → row stays `pending`, dispatcher cron reads + sends batch later.
3. **Deduped** (cooldown active for `event:client`) → row inserted as `archived` (history), no Telegram.

## Cooldowns

Default 1800s (30 min) per `event:client` key. Override per event:
```js
cooldowns: {
    WORKER_ERROR: 10_800,    // 3h
    CREDENTIAL_EXPIRED: 21_600,  // 6h
}
```
Critical events bypass dedup.

## Migration plan (NOT done in this slice)

- **Slice 2 (DONE 2026-06-16)**: build the layer + tests.
- **Slice 5/6**: gradually replace `scripts/middleware/alert.js` `sendAlert` call sites with `notify.alert.alert()`.
- **Backward compat**: existing `scripts/middleware/alert.js` keeps working (caller count high — ads, seo, briefing, watchdog).

## Tests

```bash
node --test backend/shared/notify/tests/notify.test.js
```

Covers: queue insert/mark/count/recent, telegram success/fail/retry, alert dedup/archive/queue-only/critical paths.
