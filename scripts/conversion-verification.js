#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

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

async function ensureConversionVerificationTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS conversion_verification (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            check_time DATETIME DEFAULT CURRENT_TIMESTAMP,
            status TEXT,
            ga4_data_json TEXT,
            gads_data_json TEXT,
            gtm_data_json TEXT,
            issues_json TEXT
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_conversion_verification_client_time
        ON conversion_verification(client_id, check_time DESC)
    `);
}

async function getGA4Check(clientId) {
    const row = await dbGet(
        `SELECT
            COUNT(*) AS rows_count,
            COALESCE(SUM(conversions), 0) AS conversion_count,
            COALESCE(AVG(bounce_rate), 0) AS bounce_rate
         FROM daily_funnel_audit
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', '-24 hours')`,
        [clientId]
    );

    return {
        status: Number(row?.rows_count || 0) > 0 ? 'pass' : 'fail',
        page_view_firing: Number(row?.rows_count || 0) > 0,
        conversion_event: 'conversion',
        event_count_24h: Number(row?.conversion_count || 0),
        bounce_rate: Number(row?.bounce_rate || 0),
        suspicious: Number(row?.bounce_rate || 0) < 0.01 && Number(row?.rows_count || 0) > 0,
    };
}

async function getGoogleAdsCheck(clientId) {
    const row = await dbGet(
        `SELECT
            COALESCE(SUM(conversions), 0) AS conversion_count,
            COUNT(*) AS rows_count
         FROM ads_snapshots
         WHERE client_id = ?
           AND datetime(timestamp) >= datetime('now', '-24 hours')
           AND (platform IS NULL OR platform IN ('google_ads', 'google-ads', 'ads', 'google'))`,
        [clientId]
    );

    return {
        status: Number(row?.rows_count || 0) > 0 ? 'pass' : 'fail',
        conversion_count_gads: Number(row?.conversion_count || 0),
        rows_count: Number(row?.rows_count || 0),
    };
}

function buildIssues(ga4, gads, gtmCheck) {
    const issues = [];

    if (ga4.suspicious) {
        issues.push({
            code: 'suspicious-bounce',
            severity: 'high',
            message: 'Bounce rate terlalu rendah (<1%), kemungkinan tracking anomaly.',
        });
    }

    if (ga4.event_count_24h > 0) {
        const diff = Math.abs(gads.conversion_count_gads - ga4.event_count_24h);
        const pct = diff / ga4.event_count_24h;
        if (pct > 0.15) {
            issues.push({
                code: 'conversion-discrepancy',
                severity: 'high',
                message: `Discrepancy GA4 vs Google Ads ${(pct * 100).toFixed(1)}% (>15%).`,
                mismatch: diff,
            });
        }
    }

    if (!gtmCheck.trigger_firing) {
        issues.push({
            code: 'trigger-down',
            severity: 'critical',
            message: 'GTM trigger tidak aktif atau GTM ID belum terpasang.',
        });
    }

    if (ga4.status === 'fail') {
        issues.push({
            code: 'ga4-no-data',
            severity: 'high',
            message: 'GA4 tidak memiliki data 24 jam terakhir.',
        });
    }

    return issues;
}

async function verifyClientConversions(client) {
    const ga4 = await getGA4Check(client.client_id);
    const gads = await getGoogleAdsCheck(client.client_id);

    const gtmCheck = {
        status: client.gtm_id ? 'pass' : 'fail',
        gtm_id: client.gtm_id || null,
        trigger_name: 'form-submit',
        trigger_firing: Boolean(client.gtm_id),
    };

    const googleAdsCheck = {
        status: gads.status,
        conversion_tag_installed: Boolean(client.google_ads_customer_id),
        conversion_count_ga4: ga4.event_count_24h,
        conversion_count_gads: gads.conversion_count_gads,
        mismatch: Math.abs(gads.conversion_count_gads - ga4.event_count_24h),
    };

    const issues = buildIssues(ga4, googleAdsCheck, gtmCheck);
    const hasCritical = issues.some((i) => i.severity === 'critical');
    const hasHigh = issues.some((i) => i.severity === 'high');
    const status = hasCritical || hasHigh ? 'fail' : 'pass';

    await dbRun(
        `INSERT INTO conversion_verification
         (client_id, check_time, status, ga4_data_json, gads_data_json, gtm_data_json, issues_json)
         VALUES (?, datetime('now'), ?, ?, ?, ?, ?)`,
        [
            client.client_id,
            status,
            JSON.stringify(ga4),
            JSON.stringify(googleAdsCheck),
            JSON.stringify(gtmCheck),
            JSON.stringify(issues),
        ]
    );

    if (issues.length > 0) {
        const level = hasCritical ? 'URGENT' : 'WARNING';
        await sendAlert(
            level,
            'CONVERSION_VERIFICATION_ALERT',
            client.nama || client.client_id,
            `Conversion verification ${status.toUpperCase()} (${issues.length} issue).`,
            issues.map((i) => `${i.code}: ${i.message}`).join(' | ').slice(0, 700),
            'Audit GTM/GA4/Google Ads tracking sebelum keputusan optimasi berikutnya.',
            client.client_id,
            issues.length
        ).catch(() => null);
    }

    return {
        client_id: client.client_id,
        status,
        issues,
        ga4,
        googleAdsCheck,
        gtmCheck,
    };
}

async function runConversionVerification(options = {}) {
    await ensureConversionVerificationTable();

    const whereClient = options.clientId ? 'AND client_id = ?' : '';
    const params = options.clientId ? [options.clientId] : [];
    const clients = await dbAll(
        `SELECT client_id, nama, gtm_id, google_ads_customer_id
         FROM clients
         WHERE status IN ('active', 'pending-data') ${whereClient}
         ORDER BY client_id`,
        params
    );

    const results = [];
    for (const client of clients) {
        const result = await verifyClientConversions(client);
        results.push(result);
    }

    return {
        total: clients.length,
        failed: results.filter((r) => r.status === 'fail').length,
        passed: results.filter((r) => r.status === 'pass').length,
        results,
        checked_at: new Date().toISOString(),
    };
}

async function main() {
    const args = process.argv.slice(2);
    const clientIdIdx = args.indexOf('--client-id');
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : null;
    const result = await runConversionVerification({ clientId });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[conversion-verification] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    runConversionVerification,
};
