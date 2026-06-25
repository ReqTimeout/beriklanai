#!/usr/bin/env node
/**
 * negative-keyword-daily-report.js
 * Daily negative keyword summary - sent to Telegram per client
 *
 * Run: node scripts/negative-keyword-daily-report.js
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const { sendAlertToChat } = require('./middleware/alert');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const OWNER_CHAT_ID = getOwnerTelegramChatId();

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
    });
}

function escapeHTML(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatCurrency(num) {
    return Math.round(Number(num || 0)).toLocaleString('id-ID');
}

async function getNegativeKeywordSummary(dateYmd) {
    const rows = await dbAll(`
        SELECT
            l.client_id,
            c.nama as client_name,
            l.search_term,
            l.decision,
            l.spend,
            l.clicks,
            l.created_at
        FROM negative_keyword_decision_log l
        JOIN clients c ON c.client_id = l.client_id
        WHERE DATE(l.created_at) = DATE(?)
          AND l.decision IN ('applied_campaign_negative', 'auto_listed')
        ORDER BY l.client_id, l.created_at DESC
    `, [dateYmd]);

    // Group by client
    const byClient = {};
    for (const row of rows) {
        if (!byClient[row.client_id]) {
            byClient[row.client_id] = {
                client_name: row.client_name,
                applied: [],
                total_spend: 0,
                total_clicks: 0
            };
        }
        if (row.decision === 'applied_campaign_negative') {
            byClient[row.client_id].applied.push(row);
            byClient[row.client_id].total_spend += row.spend || 0;
            byClient[row.client_id].total_clicks += row.clicks || 0;
        }
    }
    return byClient;
}

async function getYesterdayNegatives() {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const dateYmd = yesterday.toISOString().split('T')[0];
    return getNegativeKeywordSummary(dateYmd);
}

async function sendDailyReport() {
    console.log('[NegativeKeyword-Daily] Starting daily report...');

    const byClient = await getYesterdayNegatives();
    const clientIds = Object.keys(byClient);

    if (clientIds.length === 0) {
        console.log('[NegativeKeyword-Daily] No negatives yesterday, skipping report');
        return;
    }

    const dateStr = new Date().toLocaleDateString('id-ID', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'Asia/Jakarta'
    });

    for (const clientId of clientIds) {
        const data = byClient[clientId];
        if (data.applied.length === 0) continue;

        const termsList = data.applied.slice(0, 10).map(r =>
            `• ${escapeHTML(r.search_term)} (Rp ${formatCurrency(r.spend)}, ${r.clicks} klik)`
        ).join('\n');
        const moreText = data.applied.length > 10
            ? `\n• ...dan ${data.applied.length - 10} lainnya`
            : '';

        const message = `🔕 <b>Negative Keyword Daily Report</b>

🏢 <b>${escapeHTML(data.client_name)}</b>
📅 ${dateStr}

✅ <b>${data.applied.length} keyword</b> di-negative kan kemarin:

${termsList}${moreText}

💰 Total hemat: <b>Rp ${formatCurrency(data.total_spend)}</b>
👆 Dari ${data.total_clicks} klik yang tidak relevan`;

        try {
            await sendAlertToChat(OWNER_CHAT_ID, message);
            console.log(`[NegativeKeyword-Daily] Sent report for ${data.client_name}`);
        } catch(e) {
            console.error(`[NegativeKeyword-Daily] Failed for ${data.client_name}:`, e.message);
        }
    }

    console.log(`[NegativeKeyword-Daily] Report sent for ${clientIds.length} clients`);
}

async function main() {
    try {
        await sendDailyReport();
    } catch(e) {
        console.error('[NegativeKeyword-Daily] Fatal:', e.message);
        process.exit(1);
    } finally {
        db.close();
    }
}

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('negative-keyword-daily-report', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('negative-keyword-daily-report', 'error', e.message).catch(() => {});
            console.error('[NegativeKeyword-Daily] Fatal:', e.message);
            process.exit(1);
        });
}

module.exports = { getNegativeKeywordSummary, sendDailyReport };