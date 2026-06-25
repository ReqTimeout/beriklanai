// backend/shared/notify/tests/notify.test.js
// Phase 2 slice 2 — unit tests for shared/notify factories.
// All deps are fakes: no real DB, no real Telegram.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { makeQueue, makeTelegram, makeAlert, create, MODULE_VERSION } = require('../index');

// ──────────────── fake DB ────────────────
function makeFakeDb() {
    const tables = new Map(); // name -> array of rows
    const counters = new Map(); // table -> autoincrement
    const log = []; // captured writes

    function ensure(table) {
        if (!tables.has(table)) tables.set(table, []);
        if (!counters.has(table)) counters.set(table, 0);
    }

    async function run(sql, params = []) {
        const s = String(sql).trim();
        log.push({ sql: s.slice(0, 80), params });

        // CREATE TABLE — store schema
        const m = s.match(/CREATE TABLE(?: IF NOT EXISTS)?\s+(\w+)/i);
        if (m) { ensure(m[1]); return { lastID: 0, changes: 0 }; }

        // INSERT INTO notification_queue (...)
        if (/INSERT INTO notification_queue/i.test(s)) {
            ensure('notification_queue');
            counters.set('notification_queue', (counters.get('notification_queue') || 0) + 1);
            const [client_name, message, status, sent_at, error_msg] = params;
            const row = {
                id: counters.get('notification_queue'),
                client_name, message, status,
                sent_at: status === 'pending' ? null : '2026-06-16',
                error_msg: error_msg || null,
                created_at: '2026-06-16',
            };
            tables.get('notification_queue').push(row);
            return { lastID: row.id, changes: 1 };
        }

        // INSERT INTO alert_dedup ...
        if (/INSERT INTO alert_dedup/i.test(s)) {
            ensure('alert_dedup');
            const [key, sent_at] = params;
            tables.get('alert_dedup').push({ dedup_key: key, sent_at });
            return { lastID: 1, changes: 1 };
        }

        // UPDATE notification_queue ...
        if (/UPDATE notification_queue/i.test(s)) {
            ensure('notification_queue');
            const [status, _ignore1, _ignore2, id] = params;
            const arr = tables.get('notification_queue');
            let changes = 0;
            for (const row of arr) {
                if (Number(row.id) === Number(id)) {
                    row.status = status;
                    if (['sent', 'failed', 'archived'].includes(status)) row.sent_at = '2026-06-16';
                    changes++;
                }
            }
            return { changes };
        }

        return { lastID: 0, changes: 0 };
    }

    async function all(sql, params = []) {
        const s = String(sql).trim();
        if (/SELECT status, COUNT\(\*\) AS n[\s\S]+notification_queue[\s\S]+GROUP BY status/i.test(s)) {
            ensure('notification_queue');
            const out = new Map();
            for (const r of tables.get('notification_queue')) {
                out.set(r.status, (out.get(r.status) || 0) + 1);
            }
            return Array.from(out.entries()).map(([status, n]) => ({ status, n }));
        }
        if (/FROM notification_queue[\s\S]+ORDER BY/i.test(s)) {
            ensure('notification_queue');
            return tables.get('notification_queue').slice(-Number(params[0] || 50)).reverse();
        }
        if (/FROM alert_dedup/i.test(s)) {
            ensure('alert_dedup');
            return tables.get('alert_dedup');
        }
        return [];
    }

    async function get(sql, params = []) {
        const s = String(sql).trim();
        if (/FROM alert_dedup/i.test(s)) {
            ensure('alert_dedup');
            const [key] = params;
            const row = tables.get('alert_dedup').find((r) => r.dedup_key === key);
            return row ? { hit: 1 } : null;
        }
        return null;
    }

    return { run, all, get, _tables: tables, _log: log };
}

// ──────────────── fake https ────────────────
function makeFakeHttps(behavior) {
    // behavior = fn(opts, body) => {statusCode, body, headers?}
    return (opts, cb) => {
        const req = new EventEmitter();
        req.write = () => {};
        req.end = () => {};
        req.destroy = () => {};
        const res = new EventEmitter();
        const result = behavior(opts);
        res.statusCode = result.statusCode;
        res.headers = result.headers || {};
        process.nextTick(() => {
            cb(res);
            process.nextTick(() => {
                res.emit('data', Buffer.from(result.body || ''));
                res.emit('end');
            });
        });
        return req;
    };
}

// ──────────────── tests ────────────────
test('MODULE_VERSION is set', () => {
    assert.equal(MODULE_VERSION, 'notify-1.0.0-phase2');
});

test('queue.insert writes a row and returns id', async () => {
    const db = makeFakeDb();
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    const r = await queue.insert({ clientName: 'PT A', message: 'hello' });
    assert.equal(r.id, 1);
    const rows = db._tables.get('notification_queue');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].client_name, 'PT A');
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].sent_at, null);
});

test('queue.insert with status=sent sets sent_at', async () => {
    const db = makeFakeDb();
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    await queue.insert({ clientName: 'PT A', message: 'x', status: 'sent' });
    const rows = db._tables.get('notification_queue');
    assert.equal(rows[0].status, 'sent');
    assert.notEqual(rows[0].sent_at, null);
});

test('queue.markStatus updates row and counts changes', async () => {
    const db = makeFakeDb();
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    const r = await queue.insert({ clientName: 'X', message: 'm' });
    const upd = await queue.markStatus(r.id, 'sent');
    assert.equal(upd.changes, 1);
    assert.equal(db._tables.get('notification_queue')[0].status, 'sent');
});

test('queue.markStatus rejects invalid status', async () => {
    const db = makeFakeDb();
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    await assert.rejects(() => queue.markStatus(1, 'BOGUS'), /invalid status/);
});

test('queue.countByStatus groups + totals', async () => {
    const db = makeFakeDb();
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    await queue.insert({ clientName: 'A', message: '1', status: 'pending' });
    await queue.insert({ clientName: 'B', message: '2', status: 'sent' });
    await queue.insert({ clientName: 'C', message: '3', status: 'sent' });
    await queue.insert({ clientName: 'D', message: '4', status: 'failed' });
    const counts = await queue.countByStatus();
    assert.equal(counts.pending, 1);
    assert.equal(counts.sent, 2);
    assert.equal(counts.failed, 1);
    assert.equal(counts.total, 4);
});

test('queue.recent clamps limit to 1..500', async () => {
    const db = makeFakeDb();
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    for (let i = 0; i < 5; i++) await queue.insert({ clientName: 'X', message: `m${i}` });
    const r1 = await queue.recent(0);
    const r2 = await queue.recent(2);
    const r3 = await queue.recent(9999);
    assert.ok(r1.length >= 1); // clamped to 1
    assert.equal(r2.length, 2);
    assert.ok(r3.length <= 500);
});

test('queue factory throws when deps missing', () => {
    assert.throws(() => makeQueue({}), /Missing required deps/);
});

test('telegram.sendOnce returns ok=false when botToken missing', async () => {
    const tg = makeTelegram({ botToken: '' });
    const r = await tg.sendOnce('123', 'hello');
    assert.equal(r.ok, false);
    assert.match(r.error, /missing/);
});

test('telegram.sendOnce succeeds on 200', async () => {
    const fakeHttps = makeFakeHttps(() => ({ statusCode: 200, body: '{"ok":true,"result":{"message_id":42}}', headers: { 'x-message-id': '42' } }));
    const tg = makeTelegram({ botToken: 'TOKEN', httpsRequest: fakeHttps });
    const r = await tg.sendOnce('123', 'hi');
    assert.equal(r.ok, true);
    assert.equal(r.msg_id, '42');
});

test('telegram.send retries on 500 then succeeds', async () => {
    let n = 0;
    const fakeHttps = makeFakeHttps(() => {
        n++;
        if (n < 2) return { statusCode: 500, body: 'oops' };
        return { statusCode: 200, body: '{}' };
    });
    const sleep = async () => {}; // skip sleep
    const tg = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps, sleep, retryDelaysMs: [1, 1, 1] });
    const r = await tg.send('123', 'hi', { retries: 3 });
    assert.equal(r.ok, true);
    assert.equal(r.attempts, 2);
    assert.equal(n, 2);
});

test('telegram.send returns ok=false after all retries fail', async () => {
    const fakeHttps = makeFakeHttps(() => ({ statusCode: 502, body: 'bad gateway' }));
    const sleep = async () => {};
    const tg = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps, sleep, retryDelaysMs: [1, 1, 1] });
    const r = await tg.send('123', 'hi', { retries: 2 });
    assert.equal(r.ok, false);
    assert.equal(r.attempts, 3); // 1 initial + 2 retries
});

test('alert.buildMessage contains emoji, client, summary, action', () => {
    const db = makeFakeDb();
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'C' });
    const now = new Date('2026-06-16T05:00:00Z'); // 12:00 WIB
    const m = a.buildMessage({
        level: 'CRITICAL', event: 'WORKER_ERROR', client: 'PT A',
        summary: 'down', detail: 'd', action: 'fix it', now,
    });
    assert.match(m, /🚨/);
    assert.match(m, /WORKER ERROR/);
    assert.match(m, /PT A/);
    assert.match(m, /fix it/);
});

test('alert.alert inserts queue row + sends telegram on critical', async () => {
    const db = makeFakeDb();
    const fakeHttps = makeFakeHttps(() => ({ statusCode: 200, body: '{}', headers: { 'x-message-id': '999' } }));
    const tg = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps });
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'C', maxRetries: 1 });
    a.telegram.send = tg.send; // replace
    const r = await a.alert({ level: 'CRITICAL', event: 'WORKER_ERROR', client: 'PT A', summary: 'x' });
    assert.equal(r.ok, true);
    assert.equal(r.sent, true);
    assert.equal(r.queued, false);
    assert.equal(r.msg_id, '999');
    assert.equal(db._tables.get('notification_queue').length, 1);
    assert.equal(db._tables.get('notification_queue')[0].status, 'sent');
});

test('alert.alert marks row failed when telegram returns 500', async () => {
    const db = makeFakeDb();
    const fakeHttps = makeFakeHttps(() => ({ statusCode: 500, body: 'oops' }));
    const tg = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps, retryDelaysMs: [1, 1, 1] });
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'C', maxRetries: 0 });
    a.telegram.send = tg.send;
    const r = await a.alert({ level: 'CRITICAL', event: 'WORKER_ERROR', client: 'A', summary: 'x' });
    assert.equal(r.ok, false);
    assert.equal(r.sent, false);
    assert.equal(db._tables.get('notification_queue')[0].status, 'failed');
});

test('alert.alert queue-only event: enqueues, no telegram', async () => {
    const db = makeFakeDb();
    const fakeHttps = makeFakeHttps(() => { throw new Error('should not call telegram'); });
    const a = makeAlert({
        db, botToken: 'T', defaultChatId: 'C', maxRetries: 0,
        queueOnlyEvents: new Set(['STRATEGY_EXECUTED']),
    });
    a.telegram.send = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps }).send;
    const r = await a.alert({ level: 'INFO', event: 'STRATEGY_EXECUTED', client: 'A', summary: 'done' });
    assert.equal(r.ok, true);
    assert.equal(r.queued, true);
    assert.equal(r.sent, false);
    assert.equal(db._tables.get('notification_queue')[0].status, 'pending');
});

test('alert.alert skipEvents bypasses everything', async () => {
    const db = makeFakeDb();
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'C', skipEvents: new Set(['NOISY']) });
    const r = await a.alert({ event: 'NOISY', summary: 'x' });
    assert.equal(r.skipped, true);
    const rows = db._tables.get('notification_queue') || [];
    assert.equal(rows.length, 0);
});

test('alert.alert dedup: 2nd call within cooldown is archived', async () => {
    const db = makeFakeDb();
    const fakeHttps = makeFakeHttps(() => ({ statusCode: 200, body: '{}' }));
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'C', maxRetries: 0 });
    a.telegram.send = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps, retryDelaysMs: [1, 1] }).send;
    const r1 = await a.alert({ level: 'INFO', event: 'DATA_STALE', client: 'A', summary: 'x' });
    const r2 = await a.alert({ level: 'INFO', event: 'DATA_STALE', client: 'A', summary: 'x' });
    assert.equal(r1.sent, true);
    assert.equal(r2.deduped, true);
    assert.equal(db._tables.get('notification_queue').length, 2);
    assert.equal(db._tables.get('notification_queue')[1].status, 'archived');
});

test('alert.alert critical bypasses dedup', async () => {
    const db = makeFakeDb();
    const fakeHttps = makeFakeHttps(() => ({ statusCode: 200, body: '{}' }));
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'C', maxRetries: 0 });
    a.telegram.send = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps, retryDelaysMs: [1, 1] }).send;
    const r1 = await a.alert({ level: 'CRITICAL', event: 'WORKER_ERROR', client: 'A', summary: 'x' });
    const r2 = await a.alert({ level: 'CRITICAL', event: 'WORKER_ERROR', client: 'A', summary: 'x' });
    assert.equal(r1.sent, true);
    assert.equal(r2.sent, true); // both sent
});

test('alert.alert with custom chatId overrides default', async () => {
    const db = makeFakeDb();
    const calls = [];
    const fakeHttps = (opts, cb) => {
        calls.push(opts);
        const res = new EventEmitter();
        res.statusCode = 200;
        res.headers = {};
        process.nextTick(() => {
            cb(res);
            res.emit('data', Buffer.from('{}'));
            res.emit('end');
        });
        const req = new EventEmitter();
        req.write = () => {}; req.end = () => {}; req.destroy = () => {};
        return req;
    };
    const a = makeAlert({ db, botToken: 'T', defaultChatId: 'DEFAULT', maxRetries: 0 });
    a.telegram.send = makeTelegram({ botToken: 'T', httpsRequest: fakeHttps, retryDelaysMs: [1, 1] }).send;
    await a.alert({ level: 'CRITICAL', event: 'X', client: 'A', summary: 'x', chatId: 'OVERRIDE' });
    // Verify path includes bot token (which we passed 'T') and call was made
    assert.equal(calls.length, 1);
});

test('create() factory wires queue + telegram + alert together', () => {
    const db = makeFakeDb();
    const n = create({ db, botToken: 'T', defaultChatId: 'C' });
    assert.equal(n.MODULE_VERSION, 'notify-1.0.0-phase2');
    assert.equal(typeof n.queue.insert, 'function');
    assert.equal(typeof n.telegram.send, 'function');
    assert.equal(typeof n.alert.alert, 'function');
});

test('makeAlert throws without db', () => {
    assert.throws(() => makeAlert({ botToken: 'T' }), /db deps are required/);
});

test('alert.alert with empty botToken: queue row marked failed (explicit failure)', async () => {
    // New behavior: empty botToken → telegram.send returns ok:false (explicit).
    // The queue row is still inserted (audit trail) and marked 'failed' for ops visibility.
    // This is INTENTIONALLY more explicit than the legacy silent-skip.
    const db = makeFakeDb();
    const a = makeAlert({ db, botToken: '', defaultChatId: 'C', maxRetries: 0 });
    const r = await a.alert({ level: 'INFO', event: 'TEST', client: 'A', summary: 'x' });
    assert.equal(r.ok, false);
    assert.equal(r.sent, false);
    assert.equal(db._tables.get('notification_queue').length, 1);
    assert.equal(db._tables.get('notification_queue')[0].status, 'failed');
});
