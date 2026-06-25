// filepath: backend/modules/observability/service.js
// Phase 2 — Business logic for observability module.
// Phase 1 of master.md rebuild, observability.

const os = require('node:os');
const { metrics } = require('../../shared/metrics');
const repository = require('./repository');

function processStats() {
    const mem = process.memoryUsage();
    return {
        pid: process.pid,
        uptime_seconds: Math.round(process.uptime()),
        node_version: process.version,
        memory_mb: {
            rss: Math.round(mem.rss / 1024 / 1024),
            heap_used: Math.round(mem.heapUsed / 1024 / 1024),
            heap_total: Math.round(mem.heapTotal / 1024 / 1024),
            external: Math.round(mem.external / 1024 / 1024),
        },
        system: {
            hostname: os.hostname(),
            platform: os.platform(),
            arch: os.arch(),
            cpus: os.cpus().length,
            loadavg: os.loadavg(),
        },
    };
}

async function getSystemHealth({ verbose = false } = {}) {
    const startedAt = Date.now();
    const [dbPing, dbSize, systemEvents, notificationQueue, workers, staleWorkers] = await Promise.all([
        repository.pingDb(),
        repository.getDbSize(),
        repository.countOpenSystemEvents(),
        repository.countNotificationQueue(),
        repository.countWorkers(),
        verbose ? repository.listStaleWorkers(60) : Promise.resolve([]),
    ]);

    // Overall health score: degraded if db is down, critical events > 0,
    // or notification failed > 5, or any worker in error state.
    const overall =
        !dbPing.ok ? 'down' :
        systemEvents.critical > 0 || notificationQueue.failed > 5 || workers.error > 0 ? 'degraded' :
        'healthy';

    const result = {
        overall,
        checked_at: new Date().toISOString(),
        elapsed_ms: Date.now() - startedAt,
        database: {
            ok: dbPing.ok,
            latency_ms: dbPing.latency_ms,
            size_bytes: dbSize,
            size_mb: Math.round(dbSize / 1024 / 1024 * 100) / 100,
        },
        system_events: systemEvents,
        notification_queue: notificationQueue,
        workers: workers,
        process: processStats(),
    };
    if (verbose) {
        result.stale_workers = staleWorkers;
    }
    // Gauges for next scrape
    metrics.set('system_overall_health', { status: overall }, 1, '1=current overall health, 0=other');
    metrics.set('system_open_critical_events', {}, systemEvents.critical);
    metrics.set('system_open_warning_events', {}, systemEvents.warning);
    metrics.set('system_notification_pending', {}, notificationQueue.pending);
    metrics.set('system_notification_failed', {}, notificationQueue.failed);
    metrics.set('system_workers_total', {}, workers.total);
    metrics.set('system_workers_error', {}, workers.error);
    metrics.set('process_uptime_seconds', {}, result.process.uptime_seconds);
    metrics.set('process_memory_rss_mb', {}, result.process.memory_mb.rss);
    return result;
}

function getPrometheusMetrics() {
    return metrics.toPrometheus();
}

function getJsonMetrics() {
    return {
        counters: Array.from(metrics.counters.entries()).map(([name, c]) => ({
            name,
            values: Array.from(c.values.values()),
        })),
        gauges: Array.from(metrics.gauges.entries()).map(([name, g]) => ({
            name,
            values: Array.from(g.values.values()),
        })),
        histograms: Array.from(metrics.histograms.entries()).map(([name, h]) => ({
            name,
            buckets: h.buckets,
            values: Array.from(h.values.values()).map((v) => ({
                labels: v.labels,
                count: v.count,
                sum: v.sum,
                buckets: Object.fromEntries(v.buckets),
            })),
        })),
    };
}

module.exports = {
    getSystemHealth,
    getPrometheusMetrics,
    getJsonMetrics,
    processStats,
};
