#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

const FRESHNESS_THRESHOLDS = {
    'google-ads': { warning: 4, critical: 8 },
    'meta-ads': { warning: 4, critical: 8 },
    ga4: { warning: 6, critical: 12 },
    gsc: { warning: 12, critical: 24 },
    backlink: { warning: 24, critical: 48 },
};

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

async function ensureFreshnessTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS data_freshness_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            division TEXT,
            last_data_at DATETIME,
            freshness_status TEXT,
            hours_stale REAL,
            alert_sent INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_data_freshness_client_division
        ON data_freshness_log(client_id, division, created_at DESC)
    `);
}

function toDate(value) {
    if (!value) return null;
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? null : d;
}

function diffHours(fromDate, toDate = new Date()) {
    if (!fromDate) return null;
    return (toDate.getTime() - fromDate.getTime()) / 3600000;
}

function getStatus(hoursStale, threshold) {
    if (hoursStale === null) return 'no_data';
    if (hoursStale >= threshold.critical) return 'critical';
    if (hoursStale >= threshold.warning) return 'warning';
    return 'fresh';
}

async function getLatestTimestamp(clientId, division) {
    if (division === 'google-ads') {
        const row = await dbGet(
            `SELECT MAX(ts) AS last_data_at FROM (
                SELECT datetime(created_at) AS ts FROM ads_daily_learning WHERE client_id = ?
                UNION ALL
                SELECT datetime(date_ymd || ' 00:00:00') AS ts FROM ads_daily_learning WHERE client_id = ?
                UNION ALL
                SELECT datetime(last_data_at) AS ts FROM client_credentials WHERE client_id = ? AND platform = 'google_ads'
            )`,
            [clientId, clientId, clientId]
        );
        return row?.last_data_at || null;
    }

    if (division === 'meta-ads') {
        const row = await dbGet(
            `SELECT MAX(ts) AS last_data_at FROM (
                SELECT datetime(timestamp) AS ts FROM ads_snapshots WHERE client_id = ? AND platform = 'meta'
                UNION ALL
                SELECT datetime(last_data_at) AS ts FROM client_credentials WHERE client_id = ? AND platform = 'meta_ads'
            )`,
            [clientId, clientId]
        );
        return row?.last_data_at || null;
    }

    if (division === 'ga4') {
        const row = await dbGet(
            `SELECT MAX(ts) AS last_data_at FROM (
                SELECT datetime(created_at) AS ts FROM daily_funnel_audit WHERE client_id = ?
                UNION ALL
                SELECT datetime(audit_date || ' 00:00:00') AS ts FROM daily_funnel_audit WHERE client_id = ?
                UNION ALL
                SELECT datetime(last_data_at) AS ts FROM client_credentials WHERE client_id = ? AND platform = 'ga4'
            )`,
            [clientId, clientId, clientId]
        );
        return row?.last_data_at || null;
    }

    if (division === 'gsc') {
        const row = await dbGet(
            `SELECT MAX(ts) AS last_data_at FROM (
                SELECT datetime(created_at) AS ts FROM keywords WHERE client_id = ?
                UNION ALL
                SELECT datetime(last_gsc_check) AS ts FROM keywords WHERE client_id = ?
                UNION ALL
                SELECT datetime(last_data_at) AS ts FROM client_credentials WHERE client_id = ? AND platform = 'gsc'
            )`,
            [clientId, clientId, clientId]
        );
        return row?.last_data_at || null;
    }

    if (division === 'backlink') {
        const row = await dbGet(
            `SELECT MAX(ts) AS last_data_at FROM (
                SELECT datetime(submitted_at) AS ts FROM backlink_submissions WHERE client_id = ?
                UNION ALL
                SELECT datetime(last_verified_at) AS ts FROM backlink_submissions WHERE client_id = ?
            )`,
            [clientId, clientId]
        );
        return row?.last_data_at || null;
    }

    return null;
}

async function runDataFreshnessCheck(options = {}) {
    const notify = options.notify !== false;
    await ensureFreshnessTable();

    const clients = await dbAll(
        `SELECT client_id, nama FROM clients WHERE status IN ('active', 'pending-data') ORDER BY client_id`
    );

    const divisions = Object.keys(FRESHNESS_THRESHOLDS);
    const summary = {
        totalClients: clients.length,
        checks: 0,
        fresh: 0,
        warning: 0,
        critical: 0,
        noData: 0,
        rows: [],
    };

    for (const client of clients) {
        for (const division of divisions) {
            const threshold = FRESHNESS_THRESHOLDS[division];
            const lastDataAt = await getLatestTimestamp(client.client_id, division);
            const lastDataDate = toDate(lastDataAt);
            const hoursStale = diffHours(lastDataDate);
            const status = getStatus(hoursStale, threshold);

            if (status === 'fresh') summary.fresh += 1;
            if (status === 'warning') summary.warning += 1;
            if (status === 'critical') summary.critical += 1;
            if (status === 'no_data') summary.noData += 1;

            summary.checks += 1;

            await dbRun(
                `INSERT INTO data_freshness_log
                 (client_id, division, last_data_at, freshness_status, hours_stale, alert_sent)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    client.client_id,
                    division,
                    lastDataAt,
                    status,
                    hoursStale,
                    (notify && (status === 'warning' || status === 'critical')) ? 1 : 0,
                ]
            );

            if (notify && (status === 'warning' || status === 'critical')) {
                const level = status === 'critical' ? 'URGENT' : 'WARNING';
                const staleText = hoursStale === null ? 'no_data' : `${hoursStale.toFixed(1)} jam`;
                await sendAlert(
                    level,
                    'DATA_FRESHNESS_ALERT',
                    client.nama || client.client_id,
                    `Data ${division} ${status}: stale=${staleText}`,
                    `threshold warning=${threshold.warning}h critical=${threshold.critical}h`,
                    'Periksa cron collector dan credential integrasi terkait.'
                ).catch(() => null);
            }

            summary.rows.push({
                client_id: client.client_id,
                division,
                status,
                last_data_at: lastDataAt,
                hours_stale: hoursStale,
            });
        }
    }

    return summary;
}

async function main() {
    const args = process.argv.slice(2);
    const notify = !args.includes('--no-notify');
    const result = await runDataFreshnessCheck({ notify });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[data-freshness-check] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    FRESHNESS_THRESHOLDS,
    runDataFreshnessCheck,
};
