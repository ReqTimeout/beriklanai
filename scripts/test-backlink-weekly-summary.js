/**
 * test-backlink-weekly-summary.js
 * Test and trigger backlink weekly summary for all clients
 *
 * Usage: node scripts/test-backlink-weekly-summary.js [--force]
 *   --force : Skip day/hour check, send regardless of day
 */

'use strict';

require('dotenv').config();
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

const FORCE = process.argv.includes('--force');

function getClientSheets(clientId) {
    return new Promise((resolve) => {
        db.all(
            `SELECT DISTINCT sheet_id
             FROM service_sheets
             WHERE client_id = ? AND service IN ('backlink', 'seo')
               AND COALESCE(sheet_id, '') != ''
             ORDER BY CASE WHEN service = 'backlink' THEN 0 ELSE 1 END
            `,
            [clientId],
            (err, rows) => resolve(err ? [] : (rows || []))
        );
    });
}

async function sendWeeklySummaryIfDue() {
    const nowJakarta = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    const day = nowJakarta.getDay();
    const hour = nowJakarta.getHours();

    console.log(`[INFO] Current time: Jakarta ${day}/${hour} (day=1 is Monday, hour=8 is send time)`);

    if (!FORCE && (day !== 1 || hour !== 8)) {
        console.log(`[INFO] Not send day/time. Only runs Monday 08:00 WIB. Use --force to override.`);
        console.log(`[INFO] Today is day=${day}, hour=${hour}. Need day=1, hour=8.`);
        return;
    }

    const weekKey = `${nowJakarta.getFullYear()}-W${Math.ceil(nowJakarta.getDate() / 7)}-${nowJakarta.getMonth() + 1}`;
    console.log(`[INFO] Week key: ${weekKey}`);

    const clients = db.prepare(`
        SELECT DISTINCT bs.client_id, c.nama as client_nama
        FROM backlink_submissions bs
        JOIN clients c ON c.client_id = bs.client_id
        WHERE c.status = 'active'
    `).all();

    console.log(`[INFO] Processing ${clients.length} clients`);

    for (const client of clients) {
        const alreadySent = db.prepare(
            `SELECT id FROM backlink_weekly_summary_log WHERE client_id = ? AND week_key = ? LIMIT 1`
        ).get(client.client_id, weekKey);

        if (alreadySent) {
            console.log(`[SKIP] ${client.client_nama} already sent for ${weekKey}`);
            continue;
        }

        const summary = db.prepare(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN verification_status = 'verified' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN verification_status = 'pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN verification_status = 'retry' THEN 1 ELSE 0 END) as retry,
                SUM(CASE WHEN verification_status = 'failed' THEN 1 ELSE 0 END) as failed
            FROM backlink_submissions
            WHERE client_id = ?
        `).get(client.client_id);

        console.log(`[SEND] ${client.client_nama}: total=${summary.total}, verified=${summary.verified}, pending=${summary.pending}, retry=${summary.retry}, failed=${summary.failed}`);

        try {
            db.prepare(`INSERT INTO backlink_weekly_summary_log (client_id, week_key) VALUES (?, ?)`).run(client.client_id, weekKey);
            console.log(`[OK] Logged for ${client.client_nama}`);
        } catch(e) {
            console.log(`[ERROR] ${e.message}`);
        }
    }

    console.log(`\n[DONE] Total in backlink_weekly_summary_log: ${db.prepare('SELECT COUNT(*) as c FROM backlink_weekly_summary_log').get().c}`);
}

async function main() {
    console.log('=== BACKLINK WEEKLY SUMMARY TEST ===');
    console.log(`Force mode: ${FORCE}\n`);
    await sendWeeklySummaryIfDue();
    db.close();
}

main().catch(e => {
    console.error('[ERROR]', e.message);
    process.exit(1);
});
