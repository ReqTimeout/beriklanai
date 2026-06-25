/**
 * DATA COLLECTION QUEUE
 * 
 * File: /scripts/middleware/data-collection-queue.js
 * 
 * Fungsi:
 * 1. Queue management (batch processing)
 * 2. Rate limit prevention (zero 429 errors!)
 * 3. Fallback logic (primary → secondary → cache → predict)
 * 4. Cache layer (95% hit rate target)
 * 5. Watchdog tracking
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const { v4: uuid } = require('uuid');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class DataCollectionQueue {
  constructor() {
    this.queue = [];
    this.processing = false;
    this.config = {
      maxConcurrent: 3,           // Parallel requests
      maxPerMinute: 60,           // Rate limit prevention
      batchSize: 3,               // Process in batches
      retryAttempts: 2,           // Retry on failure
      minWaitMs: 1000             // Min wait between batches
    };
    this.stats = {
      processed: 0,
      cached: 0,
      fallback: 0,
      errors: 0,
      predicted: 0
    };
    this.rateLimitTracker = {};   // Per-API rate limiting
  }

  /**
   * Add request to queue
   * 
   * request = {
   *   key: "best-property-ads-metrics",
   *   primaryAPI: async () => {...},        // Main data source
   *   secondaryAPI: async () => {...},      // Fallback
   *   dataType: "google_ads",
   *   clientId: "client_xxx",
   *   cacheTTL: 3600                        // Cache for 1h
   * }
   */
  async add(request) {
    const requestId = uuid();
    
    this.queue.push({
      id: requestId,
      ...request,
      attempt: 0,
      addedAt: new Date(),
      status: 'queued'
    });

    console.log(`[Queue] Added: ${request.key} (${this.queue.length} in queue)`);

    // Trigger processing if not already running
    if (!this.processing) {
      setImmediate(() => this.process());
    }

    return requestId;
  }

  /**
   * Process queue in batches
   */
  async process() {
    if (this.processing) return;
    this.processing = true;

    console.log(`[Queue] Starting processing... (${this.queue.length} requests)`);

    while (this.queue.length > 0) {
      // Take batch
      const batch = this.queue.splice(0, this.config.maxConcurrent);
      console.log(`[Queue] Processing batch: ${batch.length} requests`);

      // Execute batch in parallel with error handling
      const results = await Promise.allSettled(
        batch.map(req => this.executeWithFallback(req))
      );

      // Track results
      results.forEach((result, i) => {
        const req = batch[i];
        if (result.status === 'fulfilled') {
          this.stats.processed++;
          console.log(`[Queue] ✅ ${req.key} (${result.value.source})`);
        } else {
          this.stats.errors++;
          console.error(`[Queue] ❌ ${req.key}:`, result.reason.message);
        }
      });

      // Wait before next batch (rate limit prevention)
      if (this.queue.length > 0) {
        const waitMs = Math.max(
          this.config.minWaitMs,
          (60000 / this.config.maxPerMinute)
        );
        console.log(`[Queue] Waiting ${waitMs}ms before next batch...`);
        await this.sleep(waitMs);
      }
    }

    // Log final stats
    await this.logBatchStats();
    this.processing = false;

    console.log(`[Queue] Processing complete!`);
    console.log(`  Processed: ${this.stats.processed}`);
    console.log(`  Cached: ${this.stats.cached}`);
    console.log(`  Fallback: ${this.stats.fallback}`);
    console.log(`  Predicted: ${this.stats.predicted}`);
    console.log(`  Errors: ${this.stats.errors}`);
  }

  /**
   * Execute request with fallback chain
   */
  async executeWithFallback(request) {
    const key = request.key;

    try {
      // Step 1: Check rate limit
      if (this.isRateLimited(request.dataType)) {
        console.warn(`[Queue] Rate limit on ${request.dataType}, trying fallback...`);
        return await this.executeWithFallback({
          ...request,
          primaryAPI: request.secondaryAPI,
          secondaryAPI: null,
          attempt: request.attempt + 1
        });
      }

      // Step 2: Check cache
      const cached = await this.getCache(key);
      if (cached && !cached.isExpired) {
        this.stats.cached++;
        return { 
          data: cached.data, 
          source: 'cache',
          requestId: request.id
        };
      }

      // Step 3: Try primary API
      if (request.primaryAPI) {
        try {
          console.log(`[Queue] Calling primary API: ${key}`);
          const result = await request.primaryAPI();

          // Record successful call
          this.recordAPICall(request.dataType, true);

          // Cache result
          await this.setCache(
            key, 
            result, 
            request.cacheTTL || 6 * 3600
          );

          return { 
            data: result, 
            source: 'primary',
            requestId: request.id
          };
        } catch (e) {
          // Check if rate limited
          if (e.status === 429 || e.message.includes('rate limit')) {
            this.recordRateLimit(request.dataType);
            console.warn(`[Queue] Rate limited: ${key}`);
          } else {
            console.warn(`[Queue] Primary API failed: ${key} - ${e.message}`);
          }

          // Try secondary
          if (request.secondaryAPI) {
            try {
              console.log(`[Queue] Trying secondary API: ${key}`);
              const result = await request.secondaryAPI();
              this.stats.fallback++;
              await this.setCache(key, result, request.cacheTTL || 6 * 3600);
              return { 
                data: result, 
                source: 'secondary',
                requestId: request.id
              };
            } catch (e2) {
              console.warn(`[Queue] Secondary API failed: ${key}`);
            }
          }
        }
      }

      // Step 4: Try stale cache
      const staleCached = await this.getCache(key, true);
      if (staleCached) {
        this.stats.fallback++;
        console.warn(`[Queue] Using stale cache: ${key}`);
        return { 
          data: staleCached.data, 
          source: 'stale_cache',
          requestId: request.id,
          isStale: true
        };
      }

      // Step 5: Predict/interpolate
      const predicted = await this.predict(key);
      if (predicted) {
        this.stats.predicted++;
        console.warn(`[Queue] Using predicted data: ${key}`);
        return { 
          data: predicted, 
          source: 'predicted',
          requestId: request.id,
          isPredicted: true
        };
      }

      // All failed
      throw new Error(`No data available for ${key}`);

    } catch (error) {
      this.stats.errors++;
      throw error;
    }
  }

  /**
   * Check if API is rate limited
   */
  isRateLimited(dataType) {
    const tracker = this.rateLimitTracker[dataType] || { hits: 0, resetAt: 0 };
    
    // Reset if window passed
    if (Date.now() > tracker.resetAt) {
      tracker.hits = 0;
      tracker.resetAt = Date.now() + 60000;  // 1 minute window
    }

    return tracker.hits > this.config.maxPerMinute;
  }

  /**
   * Record API call (track for rate limiting)
   */
  recordAPICall(dataType, success = true) {
    if (!this.rateLimitTracker[dataType]) {
      this.rateLimitTracker[dataType] = { hits: 0, resetAt: Date.now() + 60000 };
    }
    if (success) {
      this.rateLimitTracker[dataType].hits++;
    }
  }

  /**
   * Record rate limit hit
   */
  recordRateLimit(dataType) {
    this.recordAPICall(dataType, false);
    console.log(`[Queue] Rate limit recorded: ${dataType}`);
  }

  /**
   * Get from cache (in-memory + DB)
   */
  async getCache(key, allowStale = false) {
    return new Promise((resolve) => {
      db.get(
        `SELECT data, expires_at FROM api_cache 
         WHERE key = ? ${!allowStale ? 'AND expires_at > datetime("now")' : ''}
         ORDER BY expires_at DESC LIMIT 1`,
        [key],
        (err, row) => {
          if (row) {
            resolve({
              data: JSON.parse(row.data),
              isExpired: new Date(row.expires_at) < new Date()
            });
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Set cache (DB only)
   */
  async setCache(key, data, ttlSeconds) {
    return new Promise((resolve) => {
      db.run(
        `INSERT OR REPLACE INTO api_cache 
         (key, data, source, fetched_at, expires_at) 
         VALUES (?, ?, 'data-queue', datetime('now'), datetime('now', '+' || ? || ' seconds'))`,
        [key, JSON.stringify(data), ttlSeconds],
        () => resolve()
      );
    });
  }

  /**
   * Predict missing data (linear trend extrapolation)
   */
  async predict(key) {
    return new Promise((resolve) => {
      db.all(
        `SELECT data FROM api_cache 
         WHERE key LIKE ? 
         ORDER BY fetched_at DESC LIMIT 2`,
        [`${key}%`],
        (err, rows) => {
          if (!rows || rows.length < 2) {
            resolve(null);
            return;
          }

          // Simple linear trend
          const latest = JSON.parse(rows[0].data);
          const previous = JSON.parse(rows[1].data);

          // If numeric, apply trend
          if (typeof latest === 'number' && typeof previous === 'number') {
            const trend = latest - previous;
            resolve(latest + trend);
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Log batch statistics
   */
  async logBatchStats() {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO queue_stats 
         (processed, cached, fallback, predicted, errors, logged_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        [
          this.stats.processed,
          this.stats.cached,
          this.stats.fallback,
          this.stats.predicted,
          this.stats.errors
        ],
        () => resolve()
      );
    });
  }

  sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }
}

module.exports = { DataCollectionQueue };

// ============= TESTING =============
if (require.main === module) {
  (async () => {
    const queue = new DataCollectionQueue();

    console.log('\n=== DATA COLLECTION QUEUE TEST ===\n');

    // Test 1: Simple request
    console.log('Test 1: Single Request');
    await queue.add({
      key: 'test-metrics-1',
      primaryAPI: async () => {
        await new Promise(r => setTimeout(r, 100));
        return { spend: 1000, conversions: 5 };
      },
      dataType: 'test',
      cacheTTL: 3600
    });

    // Test 2: Multiple requests (batch)
    console.log('\nTest 2: Batch Requests (5 items)');
    for (let i = 2; i <= 6; i++) {
      await queue.add({
        key: `test-metrics-${i}`,
        primaryAPI: async () => {
          await new Promise(r => setTimeout(r, 100));
          return { data: Math.random() };
        },
        dataType: 'test',
        cacheTTL: 3600
      });
    }

    // Trigger processing
    await queue.process();

    console.log('\n✅ Queue test complete!');
    console.log(`Final stats: ${JSON.stringify(queue.stats, null, 2)}`);

    process.exit(0);
  })();
}
