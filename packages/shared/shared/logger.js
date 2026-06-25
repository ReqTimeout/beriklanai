// filepath: backend/shared/logger.js
// Phase 2 — Structured JSON logger (Phase 1 of master.md rebuild, observability).
// Minimal: no external dep. Uses AsyncLocalStorage to propagate request_id.
//
// Usage:
//   const { logger } = require('../shared/logger');
//   logger.info('user.login', { userId: 42 });
//   logger.error('db.query.failed', { err: e.message });
//
// Output is always single-line JSON, one record per stdout line:
//   {"ts":"2026-06-16T13:00:00.000Z","level":"info","event":"user.login",
//    "request_id":"abc-123","userId":42}

const { AsyncLocalStorage } = require('node:async_hooks');

const als = new AsyncLocalStorage();

function getContext() {
    return als.getStore() || {};
}

function emit(level, event, meta = {}) {
    const ctx = getContext();
    const record = {
        ts: new Date().toISOString(),
        level,
        event,
        ...(ctx.request_id ? { request_id: ctx.request_id } : {}),
        ...(ctx.user_id ? { user_id: ctx.user_id } : {}),
        ...(ctx.route ? { route: ctx.route } : {}),
        ...meta,
    };
    // Single-line JSON to stdout. Production logs (pm2/journald) parse this cleanly.
    const line = JSON.stringify(record, (_k, v) => (v instanceof Error ? { message: v.message, stack: v.stack } : v));
    if (level === 'error') {
        process.stderr.write(line + '\n');
    } else {
        process.stdout.write(line + '\n');
    }
}

const logger = {
    debug: (event, meta) => emit('debug', event, meta),
    info: (event, meta) => emit('info', event, meta),
    warn: (event, meta) => emit('warn', event, meta),
    error: (event, meta) => emit('error', event, meta),

    // Run a function inside a request context (so all log lines inside
    // pick up the request_id automatically). Returns the function's return value.
    runWithContext(ctx, fn) {
        return als.run({ ...getContext(), ...ctx }, fn);
    },

    // Set context for the current async stack. Useful for middleware that
    // wants to attach request_id without wrapping the whole response cycle.
    setContext(ctx) {
        const store = als.getStore();
        if (store) Object.assign(store, ctx);
    },

    getContext,

    // Test-only helper. Resets the ALS — never call from production code.
    _resetForTests() {
        // ALS is per-async-stack; tests just run their work inside a fresh runWithContext.
    },
};

module.exports = { logger, als };
