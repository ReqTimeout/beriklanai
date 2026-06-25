// backend/shared/cron/tests/cron.test.js
// Phase 2 slice 5 — unit tests for shared/cron/runner.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { create, MODULE_VERSION } = require('../index');

function silentLogger() {
    const noop = () => {};
    return { debug: noop, info: noop, warn: noop, error: noop };
}

// ── Fake DB ──
function makeFakeDb() {
    const tables = new Map();
    function ensure(table) { if (!tables.has(table)) tables.set(table, []); }
    return {
        async run(sql, params = []) {
            const s = String(sql).trim();
            if (/CREATE TABLE/i.test(s)) { ensure(s.match(/(\w+)\s*\(/)[1]); return { changes: 0 }; }
            if (/INSERT INTO worker_status/i.test(s)) {
                ensure('worker_status');
                const [key, worker_name, last_run, last_success, _cf, status, error_message, updated_at] = params;
                const arr = tables.get('worker_status');
                const existing = arr.find((r) => r.key === key);
                if (existing) {
                    Object.assign(existing, { last_run, status, error_message, updated_at,
                        last_success: last_success || existing.last_success,
                    });
                } else {
                    arr.push({ key, worker_name, last_run, last_success, status, error_message, updated_at, consecutive_failures: 0 });
                }
                return { changes: 1 };
            }
            return { changes: 0 };
        },
        async all() { return []; },
        async get() { return null; },
        _tables: tables,
    };
}

function makeFakeEvents() {
    const emitted = [];
    return {
        emit(event, payload) { emitted.push({ event, payload }); return 0; },
        on() {}, once() {}, off() {}, listenerCount() { return 0; }, eventNames() { return []; },
        stats() { return {}; },
        _emitted: emitted,
    };
}

function makeFakeNotify() {
    const calls = [];
    return {
        async alert(opts) { calls.push(opts); return { ok: true, sent: true, queued: false, deduped: false, id: 1 }; },
        _calls: calls,
    };
}

test('MODULE_VERSION is set', () => {
    assert.equal(MODULE_VERSION, 'cron-1.0.0-phase2');
});

test('create() throws without name or run', () => {
    assert.throws(() => create({ run: () => {} }), /name is required/);
    assert.throws(() => create({ name: 'x' }), /run must be a function/);
});

test('execute() runs the task and returns ok=true on success', async () => {
    const r = create({
        name: 'test-success',
        run: async () => 'result-value',
    });
    const out = await r.execute({ logger: silentLogger() });
    assert.equal(out.ok, true);
    assert.equal(out.status, 'success');
    assert.equal(out.value, 'result-value');
    assert.equal(typeof out.durationMs, 'number');
    assert.ok(out.durationMs >= 0);
    assert.ok(out.startedAt instanceof Date);
    assert.ok(out.endedAt instanceof Date);
});

test('execute() catches errors and returns ok=false', async () => {
    const r = create({
        name: 'test-fail',
        run: async () => { throw new Error('boom'); },
    });
    const out = await r.execute({ logger: silentLogger() });
    assert.equal(out.ok, false);
    assert.equal(out.status, 'error');
    assert.equal(out.error, 'boom');
});

test('execute() updates worker_status on success', async () => {
    const db = makeFakeDb();
    const r = create({ name: 'cns-watcher', run: async () => 'ok' });
    await r.execute({ logger: silentLogger(), db });
    const rows = db._tables.get('worker_status');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].key, 'cron:cns-watcher');
    assert.equal(rows[0].status, 'success');
    assert.notEqual(rows[0].last_success, null);
});

test('execute() updates worker_status on failure with error_message', async () => {
    const db = makeFakeDb();
    const r = create({ name: 'bad-task', run: async () => { throw new Error('explode'); } });
    await r.execute({ logger: silentLogger(), db });
    const rows = db._tables.get('worker_status');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'error');
    assert.equal(rows[0].error_message, 'explode');
    assert.equal(rows[0].last_success, null);
});

test('execute() emits worker:started + worker:completed on success', async () => {
    const events = makeFakeEvents();
    const r = create({ name: 'x', run: async () => 'ok' });
    await r.execute({ logger: silentLogger(), events });
    const names = events._emitted.map((e) => e.event);
    assert.ok(names.includes('worker:started'));
    assert.ok(names.includes('worker:completed'));
    assert.ok(!names.includes('worker:failed'));
});

test('execute() emits worker:failed on error (no worker:completed)', async () => {
    const events = makeFakeEvents();
    const r = create({ name: 'x', run: async () => { throw new Error('e'); } });
    await r.execute({ logger: silentLogger(), events });
    const names = events._emitted.map((e) => e.event);
    assert.ok(names.includes('worker:started'));
    assert.ok(names.includes('worker:failed'));
    assert.ok(!names.includes('worker:completed'));
});

test('execute() sends notify on failure (when notify injected)', async () => {
    const notify = makeFakeNotify();
    const r = create({ name: 'bad', run: async () => { throw new Error('fail'); } });
    await r.execute({ logger: silentLogger(), notify });
    assert.equal(notify._calls.length, 1);
    assert.equal(notify._calls[0].event, 'WORKER_ERROR');
    assert.match(notify._calls[0].summary, /bad/);
});

test('execute() does NOT send notify on success', async () => {
    const notify = makeFakeNotify();
    const r = create({ name: 'ok', run: async () => 'ok' });
    await r.execute({ logger: silentLogger(), notify });
    assert.equal(notify._calls.length, 0);
});

test('execute() continues even if notify fails', async () => {
    const failingNotify = {
        async alert() { throw new Error('notify-down'); },
    };
    const r = create({ name: 'x', run: async () => { throw new Error('task-fail'); } });
    // Should not throw — the runner catches notify errors
    const out = await r.execute({ logger: silentLogger(), notify: failingNotify });
    assert.equal(out.ok, false);
    assert.equal(out.error, 'task-fail');
});

test('execute() continues even if events.emit throws', async () => {
    const events = {
        emit() { throw new Error('bus-broken'); },
    };
    const r = create({ name: 'x', run: async () => 'ok' });
    const out = await r.execute({ logger: silentLogger(), events });
    assert.equal(out.ok, true);
});

test('execute() continues even if db.run throws on worker_status update', async () => {
    const db = {
        async run() { throw new Error('db-down'); },
    };
    const r = create({ name: 'x', run: async () => 'ok' });
    const out = await r.execute({ logger: silentLogger(), db });
    assert.equal(out.ok, true); // task itself succeeded
});

test('execute() passes ctx with logger, events, db, startedAt', async () => {
    let captured = null;
    const events = makeFakeEvents();
    const db = makeFakeDb();
    const r = create({ name: 'x', run: async (ctx) => { captured = ctx; } });
    await r.execute({ logger: silentLogger(), events, db });
    assert.equal(captured.name, 'x');
    assert.equal(typeof captured.logger.info, 'function');
    assert.equal(typeof captured.events.emit, 'function');
    assert.equal(typeof captured.db.run, 'function');
    assert.ok(captured.startedAt instanceof Date);
});

test('execute() without deps still works (logger fallback)', async () => {
    // If no logger is injected, the runner should use the default structured logger
    const r = create({ name: 'x', run: async () => 'ok' });
    const out = await r.execute();
    assert.equal(out.ok, true);
});

test('module.exports has execute + cliMain + name + description + MODULE_VERSION', () => {
    const r = create({ name: 'x', description: 'test', run: async () => {} });
    assert.equal(r.name, 'x');
    assert.equal(r.description, 'test');
    assert.equal(typeof r.execute, 'function');
    assert.equal(typeof r.cliMain, 'function');
    assert.equal(r.MODULE_VERSION, 'cron-1.0.0-phase2');
});
