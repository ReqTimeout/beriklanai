// scripts/outbound/daily-report.js
// Phase 5b: Generates daily outbound pipeline report
// Sends summary to Telegram
//
// Usage:
//   node scripts/outbound/daily-report.js [--client-id=xxx]
//   node scripts/outbound/daily-report.js --all-clients

'use strict';

const {
    getDB, dbGet, dbAll, dbRun,
    getSettings,
} = require('./_base');

const CLIENT_ID = (process.argv.find(a => a.startsWith('--client-id=')) || '').split('=')[1]
                  || process.env.OUTBOUND_CLIENT_ID
                  || null;
const ALL_CLIENTS = process.argv.includes('--all-clients');
const WORKER    = 'outbound-daily-report';

function log(msg) {
    console.log(`[${WORKER}] ${msg}`);
}

// ─── Fetch report data ─────────────────────────────────────────────────────────

async function getReportData(clientId, dateStr) {
    const db = getDB();
    try {
        // Analytics row
        const analytics = dbGet(db, `
            SELECT * FROM outbound_daily_analytics
            WHERE client_id = ? AND report_date = ?
        `, [clientId, dateStr]);

        // Prospect counts
        const prospectStats = dbGet(db, `
            SELECT
                COUNT(*) AS total,
                SUM(contacted = 1) AS contacted,
                SUM(score_hot = 1) AS hot,
                SUM(score_warm = 1) AS warm,
                SUM(score_cold = 1) AS cold
            FROM prospect_database
            WHERE client_id = ?
        `, [clientId]);

        // Email stats
        const emailStats = dbGet(db, `
            SELECT COUNT(*) AS sent
            FROM sent_emails
            WHERE client_id = ? AND DATE(sent_at) = ?
        `, [clientId, dateStr]);

        // Queue status
        const queueStats = dbGet(db, `
            SELECT
                SUM(CASE WHEN state = 'not_contacted' THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN state = 'sent' THEN 1 ELSE 0 END) AS sent,
                SUM(CASE WHEN state = 'blocked' THEN 1 ELSE 0 END) AS blocked
            FROM outbound_campaign_targets t
            JOIN outbound_campaigns c ON c.id = t.campaign_id
            WHERE c.client_id = ?
        `, [clientId]);

        // Client info
        const client = dbGet(db, `SELECT nama FROM clients WHERE client_id = ?`, [clientId]);

        // Top performers
        const topProspects = dbAll(db, `
            SELECT business_name, email, score_hot, score_warm, contacted, contacted_at
            FROM prospect_database
            WHERE client_id = ?
            ORDER BY score_hot DESC, score_warm DESC
            LIMIT 5
        `, [clientId]);

        return {
            client,
            analytics,
            prospectStats,
            emailStats,
            queueStats,
            topProspects,
        };
    } finally {
        db.close();
    }
}

// ─── Format Telegram message ──────────────────────────────────────────────────

function formatTelegramMessage(clientId, clientName, data) {
    const {
        analytics,
        prospectStats = {},
        emailStats = {},
        queueStats = {},
        topProspects = [],
    } = data;

    const dateStr = new Date().toLocaleDateString('id-ID', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });

    const lines = [
        `📊 *LAPORAN HARIAN OUTBOUND*`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        `🏢 *${clientName || clientId}*`,
        `📅 ${dateStr}`,
        ``,
        `📈 *Pipeline Summary*`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        `  🧑‍💻 Total Prospects: ${prospectStats.total || 0}`,
        `  🔥 Hot: ${prospectStats.hot || 0}`,
        `  🌡️ Warm: ${prospectStats.warm || 0}`,
        `  ❄️ Cold: ${prospectStats.cold || 0}`,
        `  ✉️  contacted: ${prospectStats.contacted || 0}`,
        ``,
        `📧 *Email Stats* (today)`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        `  ✅ Sent: ${emailStats.sent || 0}`,
        `  📬 Pending: ${queueStats.pending || 0}`,
        `  🚫 Blocked: ${queueStats.blocked || 0}`,
        ``,
    ];

    if (analytics) {
        const status = analytics.status === 'success' ? '✅ Success'
            : analytics.status === 'partial_failure' ? '⚠️ Partial'
            : '❌ Failed';
        lines.push(`🔄 *Pipeline Status*: ${status}`);
        lines.push(`  ⏱️  Duration: ${((analytics.total_duration_ms || 0) / 1000).toFixed(1)}s`);
        lines.push(`  🏃 Steps run: ${analytics.steps_run || 0}`);
        if (analytics.steps_failed > 0) {
            lines.push(`  ⚠️  Steps failed: ${analytics.steps_failed}`);
        }
        lines.push(``);
    }

    if (topProspects.length > 0) {
        lines.push(`🏆 *Top Prospects*:`);
        topProspects.forEach((p, i) => {
            const tier = p.score_hot ? '🔥' : '🌡️';
            const status = p.contacted ? '✅' : '⏳';
            lines.push(`  ${i + 1}. ${tier} ${status} ${p.business_name || 'N/A'} (${p.email || 'no email'})`);
        });
        lines.push(``);
    }

    lines.push(`━━━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`🤖 Beriklan OS | Outbound Pipeline`);

    return lines.join('\n');
}

// ─── Save report to DB ──────────────────────────────────────────────────────────

async function saveDailyReport(clientId, dateStr, data, message) {
    if (!message) return;
    const db = getDB();
    try {
        const stmt = db.prepare(`
            INSERT OR REPLACE INTO outbound_daily_reports
            (client_id, report_date, prospects_found, emails_sent, dm_sent,
             forms_submitted, notes, generated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const info = stmt.run(
            clientId,
            dateStr,
            data.prospectStats?.total || 0,
            data.emailStats?.sent || 0,
            0,
            0,
            message.slice(0, 4000),
            new Date().toISOString()
        );
        stmt.finalize();
    } finally {
        db.close();
    }
}

// Ensure outbound_daily_reports table
function ensureReportTable() {
    const db = getDB();
    try {
        db.exec(`CREATE TABLE IF NOT EXISTS outbound_daily_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            report_date TEXT NOT NULL,
            prospects_found INTEGER DEFAULT 0,
            emails_sent INTEGER DEFAULT 0,
            dm_sent INTEGER DEFAULT 0,
            forms_submitted INTEGER DEFAULT 0,
            notes TEXT,
            generated_at TEXT,
            UNIQUE(client_id, report_date)
        )`);
    } finally {
        db.close();
    }
}

// ─── Get Telegram bot token ────────────────────────────────────────────────────

async function sendTelegramMessage(chatId, text) {
    const db = getDB();
    let token;
    try {
        const row = dbGet(db, `SELECT value FROM app_settings WHERE key = 'telegram_bot_token'`);
        token = row?.value;
    } finally {
        db.close();
    }

    if (!token) {
        console.warn(`[${WORKER}] Telegram bot token not configured, skipping send`);
        return false;
    }

    try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text,
                parse_mode: 'Markdown',
                disable_web_page_preview: true,
            }),
        });
        const json = await res.json();
        if (!json.ok) {
            console.warn(`[${WORKER}] Telegram send failed: ${json.description}`);
        }
        return json.ok;
    } catch (e) {
        console.warn(`[${WORKER}] Telegram error: ${e.message}`);
        return false;
    }
}

// ─── Get outbound-enabled clients ─────────────────────────────────────────────
async function getActiveOutboundClients() {
    const db = getDB();
    try {
        return dbAll(db, `
            SELECT c.client_id, c.nama, c.telegram_chat_id
            FROM clients c
            JOIN outbound_settings s ON s.client_id = c.client_id
            WHERE c.status = 'active' AND s.outbound_enabled = 1
        `);
    } finally {
        db.close();
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    log(`\n📊 OUTBOUND DAILY REPORT`);
    log(`   Client: ${CLIENT_ID || 'all-clients'}`);
    log(`   Date: ${new Date().toISOString().slice(0, 10)}\n`);

    ensureReportTable();
    const dateStr = new Date().toISOString().slice(0, 10);

    const sendReport = async (clientId, clientName) => {
        log(`Generating report for ${clientId} (${clientName})...`);
        const data = await getReportData(clientId, dateStr);

        if (!data.client && !data.prospectStats) {
            log(`No data found for ${clientId}, skipping`);
            return;
        }

        const message = formatTelegramMessage(clientId, clientName, data);
        await saveDailyReport(clientId, dateStr, data, message);
        log(`Report saved for ${clientId}`);
        return message;
    };

    if (CLIENT_ID) {
        const db = getDB();
        const client = dbGet(db, `SELECT nama FROM clients WHERE client_id = ?`, [CLIENT_ID]);
        db.close();

        const message = await sendReport(CLIENT_ID, client?.nama || CLIENT_ID);

        if (message) {
            const db = getDB();
            const clientChatId = dbGet(db, `SELECT telegram_chat_id FROM clients WHERE client_id = ?`, [CLIENT_ID])?.telegram_chat_id;
            db.close();
            if (clientChatId) {
                await sendTelegramMessage(clientChatId, message);
                log(`Telegram message sent to ${clientChatId}`);
            }
        }
    } else if (ALL_CLIENTS) {
        const clients = await getActiveOutboundClients();
        log(`Found ${clients.length} outbound-enabled clients`);

        for (const c of clients) {
            try {
                await sendReport(c.client_id, c.nama);
            } catch (e) {
                log(`Error for ${c.client_id}: ${e.message}`);
            }
            await new Promise(r => setTimeout(r, 1000));
        }
    }

    log(`\n✅ Daily report generation complete`);
}

if (require.main === module) {
    main().catch(e => { console.error(`[${WORKER}] FATAL:`, e); process.exit(1); });
}

module.exports = { getReportData, formatTelegramMessage, saveDailyReport, sendTelegramMessage };
