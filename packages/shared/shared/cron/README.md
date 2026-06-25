# shared/cron — Phase 2 slice 5

**Version:** `cron-1.0.0-phase2`
**Purpose:** Standardized cron job runner with logging, events, and status tracking.

## What it solves

The existing `scripts/executor.js` is 1233 lines with 118 task cases. Each one is wired by hand. Adding observability (logger, events, worker_status) means editing the dispatcher for every task.

This runner wraps any task function in a standard envelope:
1. Init logger with task name as default context
2. Pre-write `worker_status.status = 'running'`
3. Emit `worker:started` event
4. Call `run(ctx)`
5. On success → `worker:completed` event + `worker_status.status = 'success'`
6. On error → `worker:failed` event + `worker:status = 'error'` + notify (if injected)

## Public API

```js
// scripts/cns-watcher.runner.js
const { create } = require('../backend/shared/cron');

module.exports = create({
    name: 'cns-watcher',
    description: 'CNS Watcher + credential check + worker health',
    run: async (ctx) => {
        // ctx.logger.info('starting CNS check')
        // ctx.events.emit('system:health:changed', {...})
        // ctx.db is the real DB (when injected)
        // ctx.notify is the notify stack (when injected)
    },
});
```

`ctx` shape:
```js
{
    name, description, args: [...],
    startedAt: Date,
    logger, // structured logger
    events, // bus (or null if not injected)
    notify, // notify stack (or null if not injected)
    db,     // {run, all, get} (or null if not injected)
}
```

`execute()` returns:
```js
{
    ok: true,
    status: 'success', // or 'error'
    error: null,
    durationMs: 1234,
    startedAt: Date, endedAt: Date,
}
```

## CLI entry

```js
// scripts/foo.runner.js
if (require.main === module) {
    module.exports.cliMain();
}
```

Cron:
```
*/10 * * * * node /path/to/scripts/foo.runner.js
```

## Migration status

- **Slice 5 (DONE 2026-06-16)**: build the runner + tests + 2 representative tasks (`cns-watcher`, `queue-processor`).
- **Slice 6 (next)**: migrate worker scripts (watchdog, ws-server, telegram-bot).
- **Future**: incremental migration of remaining 116 cron tasks (low-risk: just add `.runner.js` shell that calls existing `runXxx()` function).

The migration is **additive** — `executor.js` keeps working for all 118 tasks. New `.runner.js` files are parallel entries that demonstrate the pattern.

## Tests

```bash
node --test backend/shared/cron/tests/cron.test.js
```
