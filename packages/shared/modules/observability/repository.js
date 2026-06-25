// filepath: backend/modules/observability/repository.js
// Phase 2 — DB queries for system-health aggregation.
// All queries are best-effort; if a table is missing, the count is 0.
// Phase 1 of master.md rebuild, observability.

const { dbGet, dbAll } = require('../../shared/db');

async function pingDb() {
    const start = process.hrtime.bigint();
    const row = await dbGet('SELECT 1 AS ok').catch(() => null);
    const latencyMs = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    return { ok: Boolean(row && row.ok === 1), latency_ms: latencyMs };
}

async function getDbSize() {
    const row = await dbGet(`SELECT page_count * page_size AS size_bytes FROM pragma_page_count(), pragma_page_size()`).catch(() => null);
    return row && row.size_bytes ? Number(row.size_bytes) : 0;
}

async function countOpenSystemEvents() {
    const row = await dbGet(
        `SELECT
            SUM(CASE WHEN severity='critical' THEN 1 ELSE 0 END) AS critical,
            SUM(CASE WHEN severity='warning' THEN 1 ELSE 0 END) AS warning,
            SUM(CASE WHEN severity='info' THEN 1 ELSE 0 END) AS info,
            COUNT(*) AS total
         FROM system_events WHERE status='open'`
    ).catch(() => null);
    return {
        critical: Number(row?.critical || 0),
        warning: Number(row?.warning || 0),
        info: Number(row?.info || 0),
        total: Number(row?.total || 0),
    };
}

async function countNotificationQueue() {
    const row = await dbGet(
        `SELECT
            SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
            SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) AS sent,
            COUNT(*) AS total
         FROM notification_queue`
    ).catch(() => null);
    return {
        pending: Number(row?.pending || 0),
        failed: Number(row?.failed || 0),
        sent: Number(row?.sent || 0),
        total: Number(row?.total || 0),
    };
}

async function countWorkers() {
    const rows = await dbAll(
        `SELECT status, COUNT(*) AS c
         FROM worker_status
         GROUP BY status`
    ).catch(() => []);
    const result = { healthy: 0, warning: 0, error: 0, unknown: 0, total: 0 };
    for (const r of rows || []) {
        const k = String(r.status || 'unknown').toLowerCase();
        if (k in result) result[k] += Number(r.c);
        else result.unknown += Number(r.c);
        result.total += Number(r.c);
    }
    return result;
}

async function listStaleWorkers(staleMinutes = 60) {
    return dbAll(
        `SELECT worker_name, status, last_run, last_success, consecutive_failures
         FROM worker_status
         WHERE last_run IS NULL
            OR (julianday('now') - julianday(last_run)) * 24 * 60 > ?
         ORDER BY last_run ASC NULLS FIRST
         LIMIT 20`,
        [staleMinutes]
    ).catch(() => []);
}

module.exports = {
    pingDb,
    getDbSize,
    countOpenSystemEvents,
    countNotificationQueue,
    countWorkers,
    listStaleWorkers,
};
