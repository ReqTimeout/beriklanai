// backend/shared/cron/runner.js
// Phase 2 — Standardized cron job runner.
// Wraps a task function with: structured logger + worker_status write +
// events bus emit + notify on failure.
//
// Usage:
//   // scripts/<task>.runner.js
//   const { create } = require('../backend/shared/cron');
//   module.exports = create({
//       name: 'cns-watcher',
//       description: 'CNS Watcher',
//       run: async (ctx) => {
//           // your task body. ctx = { logger, events, startedAt, args }
//           await doWork();
//       },
//   });
//
//   // direct invocation: node scripts/<task>.runner.js
//   // cron entry: * * * * * node scripts/<task>.runner.js
//
// The runner:
//   1. Initializes logger with task name as default context
//   2. Records start (worker_status.status = 'running')
//   3. Emits WORKER_STARTED event
//   4. Calls run(ctx)
//   5. On success: worker_status.status = 'success', emits WORKER_COMPLETED
//   6. On error: worker_status.status = 'error', emits WORKER_FAILED, sends notify (if configured)
//
// Migration plan (NOT done in this slice for all 118 tasks):
//   - Slice 5 (DONE 2026-06-16): build runner + migrate 2 representative tasks
//   - Slice 6: migrate worker scripts (watchdog, ws-server, telegram-bot)
//   - Future: incremental migration of remaining cron tasks

'use strict';

const path = require('node:path');

// We require lazily inside create() so this module can be loaded in tests
// without a real DB.

const MODULE_VERSION = 'cron-1.0.0-phase2';

function create({ name, description = '', run, db = null, notify = null, events = null, logger = null, taskArgs = [] } = {}) {
    if (!name) throw new Error('[cron.runner] name is required');
    if (typeof run !== 'function') throw new Error('[cron.runner] run must be a function');

    const _logger = logger; // resolved at execute time so tests can inject late

    /**
     * Execute the task. Returns {ok, status, error?, durationMs, startedAt, endedAt}.
     */
    async function execute(opts = {}) {
        // Lazy-load heavy deps so test can mock them.
        const loggerRef = _logger || (opts.logger) || require('../logger').logger;
        const dbRef = db || opts.db;
        const eventsRef = events || opts.events;
        const notifyRef = notify || opts.notify;

        const startedAt = new Date();
        const ctx = {
            name,
            description,
            args: taskArgs,
            startedAt,
            logger: loggerRef,
            events: eventsRef,
            notify: notifyRef,
            db: dbRef,
        };

        loggerRef.info('cron.task.started', { name, description, args: taskArgs });

        // Pre-write worker_status: status='running'. Best-effort — never block the task.
        if (dbRef) {
            try {
                await _updateWorkerStatus(dbRef, name, 'running', null);
            } catch (e) {
                loggerRef.warn('cron.runner.workerStatusPreWriteFailed', { name, error: e.message });
            }
        }

        if (eventsRef) {
            try {
                eventsRef.emit('worker:started', { name, description, startedAt: startedAt.toISOString() });
            } catch (_) { /* don't let event bus errors break the task */ }
        }

        let result;
        try {
            const ret = await run(ctx);
            result = { ok: true, status: 'success', value: ret, error: null };
        } catch (err) {
            result = { ok: false, status: 'error', value: null, error: err };
            loggerRef.error('cron.task.failed', { name, error: err.message, stack: err.stack });
        }

        const endedAt = new Date();
        const durationMs = endedAt - startedAt;

        // Post-write worker_status
        if (dbRef) {
            try {
                await _updateWorkerStatus(dbRef, name, result.status, result.error ? result.error.message : null);
            } catch (e) {
                loggerRef.warn('cron.runner.workerStatusUpdateFailed', { name, error: e.message });
            }
        }

        if (eventsRef) {
            try {
                if (result.ok) {
                    eventsRef.emit('worker:completed', {
                        name, startedAt: startedAt.toISOString(),
                        endedAt: endedAt.toISOString(), durationMs, status: 'success',
                    });
                } else {
                    eventsRef.emit('worker:failed', {
                        name, startedAt: startedAt.toISOString(),
                        endedAt: endedAt.toISOString(), durationMs,
                        error: result.error.message, stack: result.error.stack,
                    });
                }
            } catch (_) { /* don't let event bus errors break the task */ }
        }

        loggerRef.info('cron.task.finished', {
            name, status: result.status, durationMs, ok: result.ok,
        });

        // Notify on error (only if notify was injected)
        if (!result.ok && notifyRef) {
            try {
                await notifyRef.alert({
                    level: 'ERROR',
                    event: 'WORKER_ERROR',
                    client: 'System',
                    summary: `Task ${name} failed`,
                    detail: result.error.message,
                    action: 'Check worker logs. Will be retried on next cron tick.',
                });
            } catch (e) {
                loggerRef.warn('cron.runner.notifyFailed', { name, error: e.message });
            }
        }

        return {
            ok: result.ok,
            status: result.status,
            error: result.error ? result.error.message : null,
            value: result.value,
            durationMs,
            startedAt,
            endedAt,
        };
    }

    // Expose a CLI entry. `node scripts/foo.runner.js` runs once and exits.
    async function cliMain() {
        try {
            const r = await execute();
            process.exit(r.ok ? 0 : 1);
        } catch (e) {
            // Should not happen (execute() catches internally), but defensive
            // eslint-disable-next-line no-console
            console.error(`[${name}] Fatal:`, e.message);
            process.exit(2);
        }
    }

    return { name, description, execute, cliMain, MODULE_VERSION };
}

/**
 * Update worker_status row. Creates row if missing.
 * Uses the same schema as scripts/executor.js for compatibility.
 */
async function _updateWorkerStatus(db, workerName, status, errorMessage) {
    if (!db || !db.run) return;
    const key = `cron:${workerName}`;
    const nowIso = new Date().toISOString();
    const normalized = status === 'running' ? 'unknown' : (status === 'success' || status === 'warning' ? 'success' : 'error');
    const nonFailure = normalized === 'success' || normalized === 'warning';

    // Ensure table (idempotent)
    await db.run(
        `CREATE TABLE IF NOT EXISTS worker_status (
            key TEXT PRIMARY KEY,
            worker_name TEXT NOT NULL,
            last_run DATETIME,
            last_success DATETIME,
            consecutive_failures INTEGER DEFAULT 0,
            status TEXT DEFAULT 'unknown',
            error_message TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
    );

    await db.run(
        `INSERT INTO worker_status
            (key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
            worker_name = excluded.worker_name,
            last_run = excluded.last_run,
            last_success = CASE
                WHEN excluded.last_success IS NOT NULL THEN excluded.last_success
                ELSE worker_status.last_success
            END,
            consecutive_failures = CASE
                WHEN excluded.status IN ('success','warning') THEN 0
                ELSE COALESCE(worker_status.consecutive_failures, 0) + 1
            END,
            status = excluded.status,
            error_message = excluded.error_message,
            updated_at = excluded.updated_at`,
        [
            key, workerName, nowIso,
            nonFailure ? nowIso : null,
            0, // computed by CASE
            normalized,
            errorMessage,
            nowIso,
        ]
    );
}

module.exports = { create, MODULE_VERSION };
