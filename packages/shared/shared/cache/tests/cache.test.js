// backend/shared/cache/tests/cache.test.js
// Phase 2 slice 4 — unit tests for shared/cache/lru.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { makeLru, MODULE_VERSION } = require('../index');

function silentLogger() {
    const noop = () => {};
    return { debug: noop, info: noop, warn: noop, error: noop };
}

test('MODULE_VERSION is set', () => {
    assert.equal(MODULE_VERSION, 'cache-1.0.0-phase2');
});

test('makeLru throws on invalid maxSize/defaultTtlMs', () => {
    assert.throws(() => makeLru({ maxSize: 0 }), /maxSize/);
    assert.throws(() => makeLru({ defaultTtlMs: -1 }), /defaultTtlMs/);
});

test('set + get returns value, increments hits', () => {
    const c = makeLru();
    c.set('a', 1);
    assert.equal(c.get('a'), 1);
    const s = c.getStats();
    assert.equal(s.hits, 1);
    assert.equal(s.misses, 0);
    assert.equal(s.sets, 1);
});

test('get on missing key returns undefined, increments misses', () => {
    const c = makeLru();
    assert.equal(c.get('nope'), undefined);
    assert.equal(c.getStats().misses, 1);
});

test('expired entries return undefined and are removed', async () => {
    const c = makeLru();
    c.set('a', 1, 20); // 20ms TTL
    assert.equal(c.get('a'), 1);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(c.get('a'), undefined);
    assert.equal(c.size(), 0);
    assert.equal(c.getStats().expirations, 1);
});

test('TTL=0 means no expiry', async () => {
    const c = makeLru();
    c.set('forever', 'value', 0);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(c.get('forever'), 'value');
});

test('has() returns true for present, false for missing or expired', async () => {
    const c = makeLru();
    c.set('present', 1, 1000);
    c.set('soon', 2, 10);
    assert.equal(c.has('present'), true);
    assert.equal(c.has('missing'), false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(c.has('soon'), false);
});

test('delete() removes key + increments deletes', () => {
    const c = makeLru();
    c.set('a', 1);
    assert.equal(c.delete('a'), true);
    assert.equal(c.get('a'), undefined);
    assert.equal(c.delete('a'), false); // not present
    assert.equal(c.getStats().deletes, 1);
});

test('clear() removes all and returns count', () => {
    const c = makeLru();
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    assert.equal(c.clear(), 3);
    assert.equal(c.size(), 0);
});

test('LRU eviction: when size > maxSize, oldest is evicted', () => {
    const c = makeLru({ maxSize: 3 });
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    c.set('d', 4); // evicts 'a' (LRU)
    assert.equal(c.get('a'), undefined);
    assert.equal(c.get('b'), 2);
    assert.equal(c.get('c'), 3);
    assert.equal(c.get('d'), 4);
    assert.equal(c.getStats().evictions, 1);
});

test('get() promotes entry to MRU (most-recently-used)', () => {
    const c = makeLru({ maxSize: 3 });
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    c.get('a'); // 'a' is now MRU; 'b' is LRU
    c.set('d', 4); // evicts 'b'
    assert.equal(c.get('a'), 1); // still present
    assert.equal(c.get('b'), undefined); // evicted
    assert.equal(c.get('c'), 3);
    assert.equal(c.get('d'), 4);
});

test('set() on existing key updates value and re-inserts as MRU', () => {
    const c = makeLru({ maxSize: 3 });
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    c.set('a', 999); // updates 'a' to MRU; 'b' now LRU
    c.set('d', 4); // evicts 'b'
    assert.equal(c.get('a'), 999);
    assert.equal(c.get('b'), undefined);
});

test('keys() skips expired entries', async () => {
    const c = makeLru();
    c.set('a', 1, 1000);
    c.set('b', 2, 10);
    c.set('c', 3, 1000);
    await new Promise((r) => setTimeout(r, 30));
    const k = c.keys().sort();
    assert.deepEqual(k, ['a', 'c']);
});

test('sweepExpired() removes all expired, increments expirations', async () => {
    const c = makeLru();
    c.set('a', 1, 10);
    c.set('b', 2, 10);
    c.set('c', 3, 1000);
    await new Promise((r) => setTimeout(r, 30));
    const removed = c.sweepExpired();
    assert.equal(removed, 2);
    assert.equal(c.size(), 1);
    assert.equal(c.getStats().expirations, 2);
});

test('getOrSet returns cached value on hit', async () => {
    const c = makeLru();
    c.set('a', 'cached');
    let loaderCalled = false;
    const v = await c.getOrSet('a', 1000, async () => {
        loaderCalled = true;
        return 'fresh';
    });
    assert.equal(v, 'cached');
    assert.equal(loaderCalled, false);
});

test('getOrSet calls loader on miss + caches result', async () => {
    const c = makeLru();
    let loaderCalls = 0;
    const v1 = await c.getOrSet('a', 1000, async () => { loaderCalls++; return 'fresh'; });
    const v2 = await c.getOrSet('a', 1000, async () => { loaderCalls++; return 'fresh2'; });
    assert.equal(v1, 'fresh');
    assert.equal(v2, 'fresh');
    assert.equal(loaderCalls, 1);
    assert.equal(c.getStats().getOrSet_loads, 1);
});

test('getOrSet does not cache on loader error', async () => {
    const c = makeLru({ logger: silentLogger() });
    await assert.rejects(
        () => c.getOrSet('a', 1000, async () => { throw new Error('boom'); }),
        /boom/
    );
    assert.equal(c.get('a'), undefined);
    assert.equal(c.getStats().getOrSet_errors, 1);
});

test('getOrSet refreshes expired value', async () => {
    const c = makeLru();
    c.set('a', 'old', 5);
    await new Promise((r) => setTimeout(r, 15));
    const v = await c.getOrSet('a', 1000, async () => 'new');
    assert.equal(v, 'new');
    assert.equal(c.get('a'), 'new');
});

test('getOrSet returns sync value from sync loader', async () => {
    const c = makeLru();
    const v = await c.getOrSet('a', 1000, () => 42);
    assert.equal(v, 42);
});

test('size() reflects additions and deletions', () => {
    const c = makeLru();
    assert.equal(c.size(), 0);
    c.set('a', 1); c.set('b', 2);
    assert.equal(c.size(), 2);
    c.delete('a');
    assert.equal(c.size(), 1);
});

test('resetStats() clears all counters', () => {
    const c = makeLru();
    c.set('a', 1);
    c.get('a');
    c.get('nope');
    c.getStats(); // populate
    c.resetStats();
    const s = c.getStats();
    assert.equal(s.hits, 0);
    assert.equal(s.misses, 0);
    assert.equal(s.sets, 0);
});

test('set() with negative TTL throws', () => {
    const c = makeLru();
    assert.throws(() => c.set('a', 1, -5), /ttlMs/);
});

test('cache handles null and undefined values', () => {
    const c = makeLru();
    c.set('null', null);
    c.set('undef', undefined);
    assert.equal(c.get('null'), null);
    // undefined is treated as "not present" by get — but has() will still return true
    assert.equal(c.get('undef'), undefined);
    assert.equal(c.has('undef'), true);
});

test('cache handles object/array values', () => {
    const c = makeLru();
    const obj = { a: 1, nested: { b: 2 } };
    const arr = [1, 2, 3];
    c.set('obj', obj);
    c.set('arr', arr);
    assert.deepEqual(c.get('obj'), { a: 1, nested: { b: 2 } });
    assert.deepEqual(c.get('arr'), [1, 2, 3]);
});

test('stopSweep() turns off the background sweep timer', () => {
    const c = makeLru({ sweepIntervalMs: 1000 });
    c.stopSweep();
    // Calling again should be safe (idempotent)
    c.stopSweep();
    // No assertion — just confirm it doesn't throw
    assert.ok(true);
});
