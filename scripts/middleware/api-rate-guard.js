/**
 * API RATE GUARD
 *
 * Thin convenience wrapper around DataCollectionQueue.
 * Use this in your workers instead of calling APIs directly.
 *
 * Usage:
 *   const { rateGuard } = require('./middleware/api-rate-guard');
 *   const data = await rateGuard.fetch(
 *     'bestproperty-biz-ads-snapshot',   // unique cache key
 *     () => googleAdsApi.call(...),       // primary API call (lazy fn)
 *     { ttl: 3600, clientId: 'bestproperty.biz', platform: 'google_ads' }
 *   );
 *
 * Options:
 *   ttl        – cache TTL in seconds (default: 3600 = 1h)
 *   clientId   – for per-client queue tracking (optional)
 *   platform   – label for logs: 'google_ads' | 'meta' | 'gsc' | 'ga4' | 'other'
 *   fallback   – async fn() called when primary + cache both fail (optional)
 */

require('dotenv').config();
const { DataCollectionQueue } = require('./data-collection-queue');
const { v4: uuid } = require('uuid');

class ApiRateGuard {
    constructor() {
        // Shared queue instance — handles rate limiting and logging internals
        this._queue = new DataCollectionQueue();
    }

    /**
     * Fetch data with rate limiting, caching, and fallback.
     * Calls executeWithFallback directly so the result is returned synchronously.
     *
     * @param {string} key         – unique cache key (e.g. 'clientid-platform-metric')
     * @param {Function} primaryFn – async fn that returns fresh data
     * @param {object} [opts]
     * @param {number}   [opts.ttl=3600]
     * @param {string}   [opts.clientId]
     * @param {string}   [opts.platform='other']
     * @param {Function} [opts.fallback]  – async fn for secondary fallback
     * @returns {Promise<any>} resolved data value
     */
    async fetch(key, primaryFn, opts = {}) {
        const { ttl = 3600, clientId = null, platform = 'other', fallback = null } = opts;

        const request = {
            id: uuid(),
            key,
            primaryAPI: primaryFn,
            secondaryAPI: fallback || null,
            dataType: platform,
            clientId: clientId || 'unknown',
            cacheTTL: ttl,
            attempt: 0,
        };

        // executeWithFallback returns { data, source, requestId }
        const result = await this._queue.executeWithFallback(request);
        return result.data;
    }

    /**
     * Fetch multiple items, returning an object keyed by request key.
     * Items that fail return null (not thrown).
     *
     * @param {Array<{key, fn, opts}>} items
     * @returns {Promise<Record<string, any>>}
     */
    async fetchMany(items) {
        const settled = await Promise.allSettled(
            items.map(({ key, fn, opts }) =>
                this.fetch(key, fn, opts).then(v => ({ key, v }))
            )
        );

        const out = {};
        for (const r of settled) {
            if (r.status === 'fulfilled') {
                out[r.value.key] = r.value.v;
            } else {
                console.warn('[ApiRateGuard] fetchMany item failed:', r.reason?.message);
            }
        }
        return out;
    }

    /** Expose raw queue stats for monitoring */
    getStats() {
        return this._queue.stats;
    }
}

// Singleton — avoids multiple queues competing with each other
const rateGuard = new ApiRateGuard();

module.exports = { ApiRateGuard, rateGuard };
