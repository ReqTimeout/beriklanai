const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');

function parseDate(value) {
    if (!value) return null;
    const raw = String(value);
    const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
    const date = new Date(normalized);
    return Number.isFinite(date.getTime()) ? date : null;
}

function hoursSince(value, nowMs = Date.now()) {
    const date = parseDate(value);
    if (!date) return null;
    return Math.max(0, (nowMs - date.getTime()) / 3600000);
}

function queueUrgencyLevel(summary, nowMs = Date.now()) {
    const pendingCount = Number(summary?.pendingCount || 0);
    if (pendingCount <= 0) return 'clean';

    const urgentCount = Number(summary?.urgentCount || 0);
    const ageHours = hoursSince(summary?.oldestPendingAt, nowMs);
    if (urgentCount > 0 || (ageHours !== null && ageHours >= 72)) return 'urgent';
    if (ageHours === null || ageHours >= 24) return 'aging';
    return 'fresh';
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve, reject) => {
        db.close((err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

function isoOffset(nowMs, hours) {
    return new Date(nowMs - (hours * 3600000)).toISOString();
}

function buildFixtures(nowMs) {
    return [
        { name: 'clean-no-pending', pendingCount: 0, urgentCount: 0, oldestPendingAt: null },
        { name: 'fresh-6h', pendingCount: 3, urgentCount: 0, oldestPendingAt: isoOffset(nowMs, 6) },
        { name: 'aging-36h', pendingCount: 4, urgentCount: 0, oldestPendingAt: isoOffset(nowMs, 36) },
        { name: 'urgent-96h', pendingCount: 5, urgentCount: 2, oldestPendingAt: isoOffset(nowMs, 96) },
    ].map((fixture) => ({
        ...fixture,
        expected: fixture.name.startsWith('clean')
            ? 'clean'
            : fixture.name.startsWith('fresh')
                ? 'fresh'
                : fixture.name.startsWith('aging')
                    ? 'aging'
                    : 'urgent',
        actual: queueUrgencyLevel(fixture, nowMs),
    }));
}

async function loadLiveRows(db) {
    return dbAll(db, `
        WITH queue_summary AS (
            SELECT client_id,
                   SUM(CASE WHEN approval_status = 'pending' AND status = 'proposed' THEN 1 ELSE 0 END) AS pending_count,
                   MIN(CASE WHEN approval_status = 'pending' AND status = 'proposed' THEN created_at END) AS oldest_pending_at,
                   SUM(CASE WHEN approval_status = 'pending' AND status = 'proposed' AND datetime(created_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS urgent_count
            FROM strategy_action_queue
            GROUP BY client_id
        )
        SELECT c.client_id,
               c.nama,
               COALESCE(q.pending_count, 0) AS pending_count,
               COALESCE(q.urgent_count, 0) AS urgent_count,
               q.oldest_pending_at AS oldest_pending_at
        FROM clients c
        LEFT JOIN queue_summary q ON q.client_id = c.client_id
        ORDER BY c.nama COLLATE NOCASE ASC
    `);
}

function summarizeLiveRows(rows, nowMs) {
    const counts = { urgent: 0, aging: 0, fresh: 0, clean: 0 };
    const samples = [];

    for (const row of rows || []) {
        const summary = {
            pendingCount: Number(row.pending_count || 0),
            urgentCount: Number(row.urgent_count || 0),
            oldestPendingAt: row.oldest_pending_at || null,
        };
        const urgency = queueUrgencyLevel(summary, nowMs);
        counts[urgency] += 1;
        samples.push({
            client_id: String(row.client_id || ''),
            nama: String(row.nama || ''),
            urgency,
            pendingCount: summary.pendingCount,
            urgentCount: summary.urgentCount,
            oldestPendingAt: summary.oldestPendingAt,
            ageHours: summary.oldestPendingAt ? Number(hoursSince(summary.oldestPendingAt, nowMs).toFixed(1)) : null,
        });
    }

    return { counts, samples };
}

async function main() {
    const nowMs = Date.now();
    const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY);
db.configure('busyTimeout', 5000);

    try {
        const fixtures = buildFixtures(nowMs);
        const liveRows = await loadLiveRows(db);
        const live = summarizeLiveRows(liveRows, nowMs);

        console.log(JSON.stringify({
            evaluatedAt: new Date(nowMs).toISOString(),
            fixtures,
            live,
        }, null, 2));
    } finally {
        await closeDb(db);
    }
}

main().catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
});