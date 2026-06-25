// backend/shared/logger/worker.test.js
// Phase 2 slice 6 — tests for shared/logger/worker helper

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLogger, detectLevel, stripPrefix } = require('./worker');

function silentFs() {
    return { appendFileSync: () => {}, existsSync: () => true, readFileSync: () => '', writeFileSync: () => {}, unlinkSync: () => {}, mkdirSync: () => {} };
}

function captureLogger() {
    const calls = [];
    const make = (level) => (event, payload) => calls.push({ level, event, payload });
    return {
        calls,
        logger: {
            debug: make('debug'), info: make('info'), warn: make('warn'), error: make('error'),
        },
    };
}

test('detectLevel maps prefixes to levels', () => {
    assert.equal(detectLevel('ERROR: foo'), 'error');
    assert.equal(detectLevel('CRITICAL: foo'), 'error');
    assert.equal(detectLevel('WARN: foo'), 'warn');
    assert.equal(detectLevel('COOLDOWN: foo'), 'warn');
    assert.equal(detectLevel('ALERT: foo'), 'warn');
    assert.equal(detectLevel('SUCCESS: foo'), 'info');
    assert.equal(detectLevel('INFO: foo'), 'info');
    assert.equal(detectLevel('DEBUG: foo'), 'debug');
    assert.equal(detectLevel('foo'), 'info'); // default
    assert.equal(detectLevel(null), 'info');
});

test('stripPrefix removes level markers', () => {
    assert.equal(stripPrefix('ERROR: failed'), 'failed');
    assert.equal(stripPrefix('WARN: late'), 'late');
    assert.equal(stripPrefix('foo'), 'foo');
    assert.equal(stripPrefix(''), '');
});

test('createLogger requires name', () => {
    assert.throws(() => createLogger({}), /name is required/);
});

test('createLogger returns a function that does file + structured + console', () => {
    const { calls, logger } = captureLogger();
    const tmp = path.join(os.tmpdir(), `worker-log-test-${Date.now()}.log`);
    const log = createLogger({ name: 'test', file: tmp, logger, fs: silentFs() });
    log('INFO: hello world');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].level, 'info');
    assert.equal(calls[0].event, 'worker.test.info');
    assert.equal(calls[0].payload.msg, 'hello world');
    try { fs.unlinkSync(tmp); } catch (_) {}
});

test('createLogger routes ERROR to error level', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 't', logger, fs: silentFs() });
    log('ERROR: kaboom');
    assert.equal(calls[0].level, 'error');
    assert.equal(calls[0].payload.msg, 'kaboom');
});

test('createLogger routes CRITICAL to error level', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 't', logger, fs: silentFs() });
    log('CRITICAL: 5 crash-loops');
    assert.equal(calls[0].level, 'error');
});

test('createLogger routes WARN/COOLDOWN/ALERT to warn', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 't', logger, fs: silentFs() });
    log('WARN: x');
    log('COOLDOWN: y');
    log('ALERT: z');
    assert.equal(calls.length, 3);
    for (const c of calls) assert.equal(c.level, 'warn');
});

test('createLogger strips prefix from payload.msg but keeps raw event', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 'watchdog', logger, fs: silentFs() });
    log('SUCCESS: agency-os restarted');
    assert.equal(calls[0].event, 'worker.watchdog.info');
    assert.equal(calls[0].payload.msg, 'agency-os restarted');
});

test('createLogger swallows file write errors', () => {
    const failingFs = { appendFileSync: () => { throw new Error('disk-full'); } };
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 't', file: '/nonexistent/foo.log', logger, fs: failingFs });
    // Should not throw
    log('INFO: should still work');
    assert.equal(calls.length, 1);
});

test('createLogger works without file (file=null)', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 'no-file', logger, fs: silentFs() });
    log('INFO: hello');
    assert.equal(calls.length, 1);
});

test('createLogger event name uses module name', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 'agency-os-watchdog', logger, fs: silentFs() });
    log('INFO: starting');
    log('ERROR: crash');
    log('WARN: stale');
    assert.equal(calls[0].event, 'worker.agency-os-watchdog.info');
    assert.equal(calls[1].event, 'worker.agency-os-watchdog.error');
    assert.equal(calls[2].event, 'worker.agency-os-watchdog.warn');
});

test('createLogger handles non-string messages gracefully', () => {
    const { calls, logger } = captureLogger();
    const log = createLogger({ name: 't', logger, fs: silentFs() });
    log(null);
    log(undefined);
    log(42);
    log({ a: 1 });
    // All should be routed to info (default for non-string)
    assert.equal(calls.length, 4);
    for (const c of calls) assert.equal(c.level, 'info');
});
