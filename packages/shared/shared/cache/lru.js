// backend/shared/cache/lru.js
// Phase 2 — In-memory LRU cache with per-entry TTL + metrics.
// Backed by Map (preserves insertion order in JS — used for LRU).
//
// Features:
//   - get/set/delete/has/clear/size
//   - per-key TTL (auto-expire on read + lazy sweep)
//   - LRU eviction when size > maxSize (re-set on get moves to MRU)
//   - getOrSet(key, ttlMs, loader) for cache-aside pattern
//   - stats(): { hits, misses, sets, deletes, evictions, expirations, size, maxSize }
//
// NOT persistent. NOT distributed. For multi-process, use Redis.

'use strict';

function makeLru({ maxSize = 1000, defaultTtlMs = 60_000, logger = require('../logger').logger, sweepIntervalMs = 0 } = {}) {
    if (maxSize < 1) throw new Error('[cache.lru] maxSize must be >= 1');
    if (defaultTtlMs < 0) throw new Error('[cache.lru] defaultTtlMs must be >= 0');

    const store = new Map(); // key -> { value, expiresAt }
    const stats0 = { hits: 0, misses: 0, sets: 0, deletes: 0, evictions: 0, expirations: 0, getOrSet_loads: 0, getOrSet_errors: 0 };

    function now() { return Date.now(); }

    function isExpired(entry) {
        return entry.expiresAt != null && entry.expiresAt <= now();
    }

    function sweepExpired() {
        let removed = 0;
        for (const [k, v] of store) {
            if (isExpired(v)) {
                store.delete(k);
                removed++;
            }
        }
        if (removed) stats0.expirations += removed;
        return removed;
    }

    function evictLru() {
        // Map iterates in insertion order; first key is LRU.
        const firstKey = store.keys().next().value;
        if (firstKey !== undefined) {
            store.delete(firstKey);
            stats0.evictions++;
            return firstKey;
        }
        return null;
    }

    /**
     * Get a value. Returns undefined on miss or expired.
     * LRU: re-insert on hit to mark as most-recently-used.
     */
    function get(key) {
        if (!store.has(key)) {
            stats0.misses++;
            return undefined;
        }
        const entry = store.get(key);
        if (isExpired(entry)) {
            store.delete(key);
            stats0.expirations++;
            stats0.misses++;
            return undefined;
        }
        // Move to MRU
        store.delete(key);
        store.set(key, entry);
        stats0.hits++;
        return entry.value;
    }

    /**
     * Set a value with optional TTL (in ms). If maxSize exceeded, evict LRU.
     * @param {string} key
     * @param {*} value
     * @param {number} [ttlMs] - per-entry TTL override; 0 = no expiry
     */
    function set(key, value, ttlMs) {
        const ttl = ttlMs == null ? defaultTtlMs : Number(ttlMs);
        if (ttl < 0) throw new Error('[cache.lru] ttlMs must be >= 0');
        const expiresAt = ttl === 0 ? null : now() + ttl;
        // If key exists, delete first to re-insert as MRU.
        if (store.has(key)) store.delete(key);
        store.set(key, { value, expiresAt });
        stats0.sets++;
        // Evict if over capacity.
        while (store.size > maxSize) {
            evictLru();
        }
    }

    function has(key) {
        if (!store.has(key)) return false;
        const entry = store.get(key);
        if (isExpired(entry)) {
            store.delete(key);
            stats0.expirations++;
            return false;
        }
        return true;
    }

    function deleteKey(key) {
        const had = store.delete(key);
        if (had) stats0.deletes++;
        return had;
    }

    function clear() {
        const n = store.size;
        store.clear();
        return n; // number of entries removed
    }

    function size() { return store.size; }

    function keys() {
        // Skip expired on iteration
        const out = [];
        for (const [k, v] of store) {
            if (!isExpired(v)) out.push(k);
        }
        return out;
    }

    /**
     * Cache-aside: return cached value, or call loader() and cache the result.
     * @param {string} key
     * @param {number} ttlMs
     * @param {Function} loader - returns a value or Promise
     */
    async function getOrSet(key, ttlMs, loader) {
        const hit = get(key);
        if (hit !== undefined) return hit;
        stats0.getOrSet_loads++;
        try {
            const v = await loader();
            set(key, v, ttlMs);
            return v;
        } catch (err) {
            stats0.getOrSet_errors++;
            if (logger && logger.warn) {
                logger.warn('cache.lru.getOrSet failed', { key, error: err.message });
            }
            throw err;
        }
    }

    function getStats() {
        return { ...stats0, size: store.size, maxSize };
    }

    function resetStats() {
        for (const k of Object.keys(stats0)) stats0[k] = 0;
    }

    // Optional background sweep
    let sweepTimer = null;
    if (sweepIntervalMs > 0) {
        sweepTimer = setInterval(() => sweepExpired(), sweepIntervalMs);
        // Don't keep process alive just for sweep
        if (sweepTimer.unref) sweepTimer.unref();
    }

    function stopSweep() {
        if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
    }

    return {
        get, set, has, delete: deleteKey, clear,
        size, keys, sweepExpired, evictLru,
        getOrSet, getStats, resetStats, stopSweep,
    };
}

module.exports = { makeLru };
