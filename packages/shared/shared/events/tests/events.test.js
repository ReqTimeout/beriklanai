// backend/shared/events/tests/events.test.js
// Phase 2 slice 3 — unit tests for shared/events/bus.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { makeBus, EVENTS, MODULE_VERSION } = require('../index');

function makeSilentLogger() {
    const noop = () => {};
    return {
        debug: noop, info: noop, warn: noop, error: noop,
    };
}

test('MODULE_VERSION is set', () => {
    assert.equal(MODULE_VERSION, 'events-1.0.0-phase2');
});

test('EVENTS constants are stable (anti-typo guard)', () => {
    assert.equal(EVENTS.WORKER_STARTED, 'worker:started');
    assert.equal(EVENTS.QUEUE_ITEM_EXECUTED, 'queue:item:executed');
    assert.equal(EVENTS.NOTIFY_SENT, 'notify:sent');
    assert.equal(EVENTS.CLIENT_ONBOARDED, 'client:onboarded');
});

test('on() + emit() delivers payload to listener', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let captured = null;
    bus.on('test:event', (p) => { captured = p; });
    bus.emit('test:event', { a: 1 });
    assert.deepEqual(captured, { a: 1 });
});

test('on() returns an unsubscribe function', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let calls = 0;
    const unsub = bus.on('e', () => { calls++; });
    bus.emit('e');
    bus.emit('e');
    unsub();
    bus.emit('e');
    assert.equal(calls, 2);
});

test('once() fires only on first emit', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let calls = 0;
    bus.once('e', () => { calls++; });
    bus.emit('e');
    bus.emit('e');
    bus.emit('e');
    assert.equal(calls, 1);
});

test('off() removes a specific listener', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let a = 0, b = 0;
    const la = () => a++;
    const lb = () => b++;
    bus.on('e', la);
    bus.on('e', lb);
    bus.emit('e');
    bus.off('e', la);
    bus.emit('e');
    assert.equal(a, 1);
    assert.equal(b, 2);
});

test('off() with no listener arg removes all listeners for event', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('e', () => {});
    bus.on('e', () => {});
    bus.off('e');
    assert.equal(bus.listenerCount('e'), 0);
});

test('emit() returns listener count', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('e', () => {});
    bus.on('e', () => {});
    bus.on('e', () => {});
    assert.equal(bus.emit('e', {}), 3);
});

test('emit() with no listeners returns 0 and does not throw', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    assert.equal(bus.emit('orphan:event', { a: 1 }), 0);
});

test('multiple listeners all receive the payload', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    const got = [];
    bus.on('e', (p) => got.push(['a', p]));
    bus.on('e', (p) => got.push(['b', p]));
    bus.emit('e', { x: 1 });
    assert.equal(got.length, 2);
    assert.deepEqual(got[0][1], { x: 1 });
    assert.deepEqual(got[1][1], { x: 1 });
});

test('sync listener throwing does NOT crash the bus', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let after = false;
    bus.on('e', () => { throw new Error('boom'); });
    bus.on('e', () => { after = true; });
    assert.doesNotThrow(() => bus.emit('e'));
    assert.equal(after, true);
});

test('async listener rejection does NOT crash the bus', async () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let after = false;
    bus.on('e', async () => { throw new Error('async-boom'); });
    bus.on('e', async () => { after = true; });
    bus.emit('e');
    // Give microtasks a chance to settle
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(after, true);
});

test('emitAsync awaits all async listeners and returns results', async () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('e', async (p) => p.x * 2);
    bus.on('e', async (p) => p.x * 3);
    const results = await bus.emitAsync('e', { x: 5 });
    assert.deepEqual(results.sort(), [10, 15]);
});

test('emitAsync with no listeners returns []', async () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    const r = await bus.emitAsync('never', { x: 1 });
    assert.deepEqual(r, []);
});

test('emitAsync with one listener still returns single-element array', async () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('e', async (p) => `got ${p.x}`);
    const r = await bus.emitAsync('e', { x: 7 });
    assert.deepEqual(r, ['got 7']);
});

test('emitAsync timeout rejects when a listener hangs', async () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('e', () => new Promise(() => {})); // never resolves
    await assert.rejects(
        () => bus.emitAsync('e', {}, 50),
        /emitAsync timeout/
    );
});

test('listenerCount() reflects subscribe/unsubscribe', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    assert.equal(bus.listenerCount('e'), 0);
    const u1 = bus.on('e', () => {});
    assert.equal(bus.listenerCount('e'), 1);
    const u2 = bus.on('e', () => {});
    assert.equal(bus.listenerCount('e'), 2);
    u1();
    assert.equal(bus.listenerCount('e'), 1);
    u2();
    assert.equal(bus.listenerCount('e'), 0);
});

test('eventNames() returns registered event names', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('alpha', () => {});
    bus.on('beta', () => {});
    bus.on('gamma', () => {});
    const names = bus.eventNames().sort();
    assert.deepEqual(names, ['alpha', 'beta', 'gamma']);
});

test('stats() reports listeners + emits + errors per event', async () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    bus.on('ok', () => {});
    bus.on('ok', () => {});
    bus.on('bad', () => { throw new Error('x'); });
    bus.emit('ok', {});
    bus.emit('ok', {});
    bus.emit('bad', {});
    bus.emit('orphan', {});
    const s = bus.stats();
    assert.equal(s.events.ok.listeners, 2);
    assert.equal(s.events.ok.emits, 2);
    assert.equal(s.events.bad.errors, 1);
    assert.equal(s.total_listeners, 3);
    assert.equal(s.events.orphan, undefined); // never subscribed
});

test('on() rejects non-function listener', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    assert.throws(() => bus.on('e', 'not-a-fn'), /must be a function/);
    assert.throws(() => bus.once('e', 42), /must be a function/);
});

test('unsubscribe is idempotent (safe to call twice)', () => {
    const bus = makeBus({ logger: makeSilentLogger() });
    let calls = 0;
    const u = bus.on('e', () => { calls++; });
    bus.emit('e');
    u();
    u(); // second call should be no-op
    bus.emit('e');
    assert.equal(calls, 1);
});

test('setMaxListeners warning not triggered under threshold', () => {
    const bus = makeBus({ logger: makeSilentLogger(), maxListeners: 5 });
    for (let i = 0; i < 5; i++) bus.on('e', () => {});
    // If we get here without an unhandled warning, the threshold is respected.
    assert.equal(bus.listenerCount('e'), 5);
});
