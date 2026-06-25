// backend/shared/events/bus.js
// Phase 2 — In-process pub/sub bus with structured logging + error containment.
// Thin wrapper over Node's EventEmitter with:
//   - structured payload logging on every emit
//   - error containment (a throwing listener does not crash the emitter)
//   - per-event subscriber counts for observability
//   - async listener support (returns Promise of all results)
//
// NOT a distributed event bus. For multi-process, use Redis pub/sub or DB outbox.

'use strict';

const { EventEmitter } = require('node:events');

function makeBus({ logger = require('../logger').logger, maxListeners = 50 } = {}) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(maxListeners);

    // Track emit counts for observability
    const emitCounts = new Map();
    // Track async failures per event
    const errorCounts = new Map();

    /**
     * Subscribe to an event. Returns an unsubscribe function.
     * @param {string} event
     * @param {Function} listener - may return Promise; async errors are caught and logged
     */
    function on(event, listener) {
        if (typeof listener !== 'function') {
            throw new Error(`[events.bus] listener must be a function, got ${typeof listener}`);
        }
        const wrapped = (...args) => {
            try {
                const ret = listener(...args);
                if (ret && typeof ret.catch === 'function') {
                    return ret.catch((err) => {
                        errorCounts.set(event, (errorCounts.get(event) || 0) + 1);
                        logger.error('events.bus.asyncListenerError', {
                            event,
                            error: err.message,
                            stack: err.stack,
                        });
                    });
                }
                return ret;
            } catch (err) {
                errorCounts.set(event, (errorCounts.get(event) || 0) + 1);
                logger.error('events.bus.syncListenerError', {
                    event,
                    error: err.message,
                    stack: err.stack,
                });
            }
        };
        wrapped.__original = listener;
        emitter.on(event, wrapped);
        return () => off(event, listener);
    }

    function once(event, listener) {
        if (typeof listener !== 'function') {
            throw new Error(`[events.bus] listener must be a function`);
        }
        const wrapped = (...args) => {
            try {
                const ret = listener(...args);
                if (ret && typeof ret.catch === 'function') {
                    ret.catch((err) => {
                        errorCounts.set(event, (errorCounts.get(event) || 0) + 1);
                        logger.error('events.bus.asyncListenerError', { event, error: err.message });
                    });
                }
            } catch (err) {
                errorCounts.set(event, (errorCounts.get(event) || 0) + 1);
                logger.error('events.bus.syncListenerError', { event, error: err.message });
            }
        };
        emitter.once(event, wrapped);
        return () => off(event, listener);
    }

    function off(event, listener) {
        if (!listener) {
            // No specific listener → remove all for event
            emitter.removeAllListeners(event);
            return;
        }
        // Find the wrapped version whose __original === listener
        const listeners = emitter.listeners(event);
        for (const l of listeners) {
            if (l.__original === listener) {
                emitter.removeListener(event, l);
                return;
            }
        }
    }

    /**
     * Emit an event. Returns the number of listeners called (sync only).
     * Listeners run async-safe; the call to .emit() returns immediately.
     * @param {string} event
     * @param {Object} payload - structured payload (will be JSON-serialized in logs)
     * @returns {number} count of listeners notified
     */
    function emit(event, payload = {}) {
        emitCounts.set(event, (emitCounts.get(event) || 0) + 1);
        const n = emitter.listenerCount(event);
        logger.debug('events.bus.emit', { event, payload, listeners: n });
        emitter.emit(event, payload);
        return n;
    }

    /**
     * Emit and wait for all async listeners to settle.
     * Resolves to array of results (or rejected errors mapped).
     * @param {string} event
     * @param {Object} payload
     * @param {number} timeoutMs - fail-fast timeout (default 10s)
     * @returns {Promise<Array>}
     */
    async function emitAsync(event, payload = {}, timeoutMs = 10_000) {
        emitCounts.set(event, (emitCounts.get(event) || 0) + 1);
        const listeners = emitter.listeners(event);
        if (listeners.length === 0) return [];

        const tasks = listeners.map((l) => Promise.resolve().then(() => l(payload)));
        const timeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`emitAsync timeout for event "${event}" after ${timeoutMs}ms`)), timeoutMs)
        );
        try {
            return await Promise.race([Promise.all(tasks), timeout]);
        } catch (err) {
            errorCounts.set(event, (errorCounts.get(event) || 0) + 1);
            logger.error('events.bus.emitAsyncFailed', { event, error: err.message });
            throw err;
        }
    }

    function listenerCount(event) {
        return emitter.listenerCount(event);
    }

    function eventNames() {
        return emitter.eventNames();
    }

    /**
     * Stats snapshot for /api/admin/system-health.
     */
    function stats() {
        const out = {
            total_listeners: 0,
            events: {},
        };
        for (const name of emitter.eventNames()) {
            const n = emitter.listenerCount(name);
            out.events[name] = {
                listeners: n,
                emits: emitCounts.get(name) || 0,
                errors: errorCounts.get(name) || 0,
            };
            out.total_listeners += n;
        }
        return out;
    }

    return {
        on, once, off, emit, emitAsync,
        listenerCount, eventNames, stats,
        _emitter: emitter, // escape hatch for advanced use
    };
}

module.exports = { makeBus };
