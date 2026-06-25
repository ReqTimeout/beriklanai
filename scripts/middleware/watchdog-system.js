/**
 * WATCHDOG SYSTEM
 * 
 * File: /scripts/middleware/watchdog-system.js
 * 
 * Fungsi:
 * 1. Health checks setiap 60 detik
 * 2. Monitor: token cost, queue depth, cache hit, cron status, db connection
 * 3. Alert on failures (critical, warning, info)
 * 4. Detailed audit setiap 5 menit
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class WatchdogSystem {
  constructor() {
    this.components = new Map();
    this.alerts = [];
    this.running = false;
    this.checkInterval = 60000;  // 60 seconds
    this.auditInterval = 5 * 60000;  // 5 minutes
  }

  /**
   * Register component health checker
   * checker = async () => { healthy: bool, message: string, data: {} }
   */
  registerComponent(name, checker) {
    console.log(`[Watchdog] Registered component: ${name}`);
    this.components.set(name, checker);
  }

  /**
   * Start monitoring
   */
  async startMonitoring() {
    if (this.running) return;
    this.running = true;

    console.log(`[Watchdog] Starting system monitoring...`);

    // Health checks every 60 seconds
    this.checkInterval = setInterval(() => this.runHealthChecks(), 60000);

    // Detailed audit every 5 minutes
    this.auditInterval = setInterval(() => this.runDetailedAudit(), 5 * 60000);

    // Run first check immediately
    await this.runHealthChecks();
  }

  /**
   * Stop monitoring
   */
  stopMonitoring() {
    if (this.checkInterval) clearInterval(this.checkInterval);
    if (this.auditInterval) clearInterval(this.auditInterval);
    this.running = false;
    console.log(`[Watchdog] Monitoring stopped`);
  }

  /**
   * Run health checks for all components
   */
  async runHealthChecks() {
    console.log(`[Watchdog] Running health checks...`);

    for (const [name, checker] of this.components) {
      try {
        const result = await checker();

        // Log event
        await this.logEvent({
          type: 'health_check',
          component: name,
          severity: result.healthy ? 'info' : 'critical',
          message: result.message,
          data: result.data
        });

        // Send alert if unhealthy
        if (!result.healthy) {
          await this.sendAlert('CRITICAL', `${name} unhealthy`, result);
        }

      } catch (error) {
        console.error(`[Watchdog] Health check failed for ${name}:`, error.message);
        
        await this.logEvent({
          type: 'health_check_error',
          component: name,
          severity: 'critical',
          message: `Health check failed: ${error.message}`,
          data: { error: error.message }
        });

        await this.sendAlert('CRITICAL', `${name} check failed`, { error: error.message });
      }
    }
  }

  /**
   * Run detailed audit (every 5 minutes)
   */
  async runDetailedAudit() {
    console.log(`[Watchdog] Running detailed audit...`);

    // Token optimizer audit
    const tokenMetrics = await this.getTokenMetrics();
    console.log(`[Watchdog] Token metrics (1h):`, tokenMetrics);

    // Queue audit
    const queueMetrics = await this.getQueueMetrics();
    console.log(`[Watchdog] Queue metrics (1h):`, queueMetrics);

    // Cache hit rate
    if (queueMetrics) {
      const cacheHitRate = queueMetrics.cached / (queueMetrics.processed || 1);
      if (cacheHitRate < 0.80) {
        await this.sendAlert('WARNING', 'Cache hit rate low', { hitRate: (cacheHitRate * 100).toFixed(1) });
      }
    }

    // Check for stuck crons
    const stuckCrons = await this.checkStuckCrons();
    if (stuckCrons.length > 0) {
      await this.sendAlert('WARNING', 'Stuck crons detected', { crons: stuckCrons });
    }

    // Division scorer audit
    const scorerMetrics = await this.getScorerMetrics();
    console.log(`[Watchdog] Scorer metrics (1h):`, scorerMetrics);
  }

  /**
   * Get token optimizer metrics
   */
  async getTokenMetrics() {
    return new Promise((resolve) => {
      db.get(
        `SELECT 
          COUNT(*) as total_calls,
          AVG(prompt_tokens) as avg_prompt_tokens,
          AVG(response_tokens) as avg_response_tokens,
          SUM(cost_usd) as total_cost,
          COUNT(CASE WHEN source = 'cache' THEN 1 END) as cache_hits
         FROM llm_calls 
         WHERE requested_at > datetime('now', '-1 hour')`,
        (err, row) => {
          if (row) {
            resolve({
              totalCalls: row.total_calls,
              avgPromptTokens: row.avg_prompt_tokens,
              avgResponseTokens: row.avg_response_tokens,
              totalCost: row.total_cost || 0,
              cacheHits: row.cache_hits
            });
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Get queue metrics
   */
  async getQueueMetrics() {
    return new Promise((resolve) => {
      db.get(
        `SELECT processed, cached, fallback, predicted, errors
         FROM queue_stats 
         WHERE logged_at > datetime('now', '-1 hour')
         ORDER BY logged_at DESC LIMIT 1`,
        (err, row) => {
          if (row) {
            resolve(row);
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Get division scorer metrics
   */
  async getScorerMetrics() {
    return new Promise((resolve) => {
      db.get(
        `SELECT 
          COUNT(*) as total_runs,
          AVG(duration_ms) as avg_duration_ms,
          COUNT(DISTINCT client_id) as unique_clients
         FROM scoring_runs 
         WHERE run_at > datetime('now', '-1 hour')`,
        (err, row) => {
          if (row) {
            resolve({
              totalRuns: row.total_runs,
              avgDurationMs: row.avg_duration_ms,
              uniqueClients: row.unique_clients
            });
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Check for stuck crons (not ran in expected time)
   */
  async checkStuckCrons() {
    const crons = [
      { name: 'ads-patrol', expectedIntervalMinutes: 120 },
      { name: 'meta-patrol', expectedIntervalMinutes: 360 },
      { name: 'analytics-sync', expectedIntervalMinutes: 240 },
      { name: 'seo-monitor', expectedIntervalMinutes: 1440 },
      { name: 'metric-monitor', expectedIntervalMinutes: 360 }
    ];

    const stuck = [];

    for (const cron of crons) {
      const lastRun = await new Promise((resolve) => {
        db.get(
          `SELECT created_at FROM watchdog_events
           WHERE component = ? AND event_type = 'cron_end'
           ORDER BY created_at DESC LIMIT 1`,
          [cron.name],
          (err, row) => resolve(row)
        );
      });

      if (!lastRun) {
        stuck.push(`${cron.name}: never ran`);
        continue;
      }

      const minutesSinceRun = (Date.now() - new Date(lastRun.created_at)) / 60000;
      if (minutesSinceRun > cron.expectedIntervalMinutes * 1.5) {
        stuck.push(`${cron.name}: not ran for ${minutesSinceRun.toFixed(0)} minutes`);
      }
    }

    return stuck;
  }

  /**
   * Send alert (critical immediately, warning batched)
   */
  async sendAlert(severity, title, data) {
    console.log(`[Watchdog] ALERT [${severity}]: ${title}`);

    if (severity === 'CRITICAL') {
      // Send immediately (would be Telegram in production)
      console.error(`🔴 CRITICAL: ${title}`, data);
    } else if (severity === 'WARNING') {
      // Queue for hourly batch
      this.alerts.push({ severity, title, data, time: Date.now() });
    }

    // Log to DB
    await this.logEvent({
      type: 'alert',
      component: 'watchdog',
      severity: severity.toLowerCase(),
      message: title,
      data
    });
  }

  /**
   * Log event to DB
   */
  async logEvent(event) {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO watchdog_events (event_type, severity, component, message, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        [
          event.type || 'event',
          event.severity || 'info',
          event.component || 'watchdog',
          event.message || '',
          JSON.stringify(event.data || {})
        ],
        () => resolve()
      );
    });
  }

  /**
   * Get status report
   */
  async getStatusReport() {
    const tokenMetrics = await this.getTokenMetrics();
    const queueMetrics = await this.getQueueMetrics();
    const scorerMetrics = await this.getScorerMetrics();
    const stuckCrons = await this.checkStuckCrons();

    return {
      timestamp: new Date().toISOString(),
      running: this.running,
      components: Array.from(this.components.keys()),
      metrics: {
        token: tokenMetrics,
        queue: queueMetrics,
        scorer: scorerMetrics
      },
      alerts: {
        pending: this.alerts.length,
        stuckCrons
      }
    };
  }
}

module.exports = { WatchdogSystem };

// ============= TESTING =============
if (require.main === module) {
  (async () => {
    const watchdog = new WatchdogSystem();

    console.log('\n=== WATCHDOG SYSTEM TEST ===\n');

    // Register sample components
    watchdog.registerComponent('token-optimizer', async () => {
      const metrics = await watchdog.getTokenMetrics();
      return {
        healthy: metrics && metrics.totalCost < 10,
        message: `Cost: $${(metrics?.totalCost || 0).toFixed(2)}`,
        data: metrics
      };
    });

    watchdog.registerComponent('data-queue', async () => {
      const metrics = await watchdog.getQueueMetrics();
      return {
        healthy: metrics && metrics.errors === 0,
        message: `Errors: ${metrics?.errors || 0}`,
        data: metrics
      };
    });

    watchdog.registerComponent('api-cache', async () => {
      const metrics = await watchdog.getQueueMetrics();
      if (!metrics) return { healthy: true, message: 'No data yet', data: {} };
      const hitRate = metrics.cached / (metrics.processed || 1);
      return {
        healthy: hitRate > 0.8,
        message: `Hit rate: ${(hitRate * 100).toFixed(1)}%`,
        data: { hitRate }
      };
    });

    watchdog.registerComponent('crons-health', async () => {
      const stuck = await watchdog.checkStuckCrons();
      return {
        healthy: stuck.length === 0,
        message: stuck.length > 0 ? stuck.join('; ') : 'All crons running',
        data: { stuckCrons: stuck }
      };
    });

    // Start monitoring
    await watchdog.startMonitoring();

    // Let it run for 3 seconds
    await new Promise(r => setTimeout(r, 3000));

    // Get status
    const status = await watchdog.getStatusReport();
    console.log('\nStatus Report:');
    console.log(JSON.stringify(status, null, 2));

    watchdog.stopMonitoring();

    console.log('\n✅ Watchdog test complete!');
    process.exit(0);
  })();
}
