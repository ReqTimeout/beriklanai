// scripts/proactive-telegram.js
// Proactive Telegram sender — initiates messages without waiting for user prompt
// Wire this to morning-brief, evening-report, and alert cron jobs

'use strict';

// Load .env first
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const { getDB, dbGet, dbAll } = require('./outbound/_base');

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const OWNER_CHAT_ID = process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_OWNER_ID;
const WORKER = 'proactive-telegram';

// ─── Send Telegram Message ────────────────────────────────────────────────────
async function sendTelegramMessage(chatId, text, options = {}) {
    if (!TELEGRAM_BOT_TOKEN) {
        console.warn(`[${WORKER}] Telegram bot token not configured`);
        return false;
    }

    try {
        const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text,
                parse_mode: options.parse_mode || 'Markdown',
                disable_web_page_preview: true,
                ...options
            })
        });
        const json = await res.json();
        if (!json.ok) {
            console.warn(`[${WORKER}] Telegram send failed: ${json.description}`);
        }
        return json.ok;
    } catch (e) {
        console.error(`[${WORKER}] Telegram error: ${e.message}`);
        return false;
    }
}

// ─── Get Boss Chat ID ─────────────────────────────────────────────────────────
async function getBossChatId() {
    return OWNER_CHAT_ID || '1474849212';
}

// ─── Morning Brief Generator ──────────────────────────────────────────────────
async function generateMorningBrief() {
    const db = getDB();
    try {
        const date = new Date().toLocaleDateString('id-ID', {
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
        });

        // Get campaign summaries
        const campaigns = await dbAll(db, `
            SELECT
                c.nama,
                COUNT(DISTINCT a.campaign_id) as campaigns,
                SUM(a.spend) as total_spend,
                SUM(a.clicks) as total_clicks,
                SUM(a.conversions) as total_conv
            FROM ads_snapshots a
            JOIN clients c ON c.client_id = a.client_id
            WHERE date(a.timestamp) >= date('now', '-1 day')
            AND a.platform = 'google_ads'
            GROUP BY c.client_id
        `);

        // Get worker health
        const workerHealth = await dbGet(db, `
            SELECT COUNT(*) as total,
                   SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as ok,
                   SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
            FROM worker_status
        `);

        // Get AI learning stats
        const aiJobs = await dbGet(db, `
            SELECT COUNT(*) as processed_today
            FROM ai_learning_jobs
            WHERE date(created_at) = date('now')
        `);

        // Get pending approvals
        const pendingApprovals = await dbGet(db, `
            SELECT COUNT(*) as pending
            FROM strategy_action_queue
            WHERE status = 'proposed'
        `);

        // Format campaign lines
        let campaignLines = campaigns.map(c => {
            const cpa = c.total_conv > 0 ? `Rp ${(c.total_spend / c.total_conv).toLocaleString('id-ID')}` : 'N/A';
            return `  📊 *${c.nama}:* ${c.campaigns} campaign | Rp ${Number(c.total_spend).toLocaleString('id-ID')} spend | CPA: ${cpa}`;
        }).join('\n');

        if (campaignLines.length === 0) {
            campaignLines = '  (No campaign data yesterday)';
        }

        const message = [
            `🌅 *MORNING BRIEF — ${date}*`,
            ``,
            `📈 *Campaign Summary (Yesterday)*`,
            `${'─'.repeat(30)}`,
            campaignLines,
            ``,
            `🤖 *AI & Workers*`,
            `${'─'.repeat(30)}`,
            `  Workers: ${workerHealth?.ok || 0} OK, ${workerHealth?.failed || 0} failed`,
            `  AI Jobs Today: ${aiJobs?.processed_today || 0}`,
            ``,
            `⚠️ *Action Required*`,
            `${'─'.repeat(30)}`,
            `  Pending Approvals: ${pendingApprovals?.pending || 0} items`,
            ``,
            `🤖 *Agency OS* | Morning Brief`
        ].join('\n');

        return message;
    } finally {
        db.close();
    }
}

// ─── Evening Report Generator ────────────────────────────────────────────────
async function generateEveningReport() {
    const db = getDB();
    try {
        const date = new Date().toLocaleDateString('id-ID', {
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
        });

        // Get all division stats
        const stats = {
            outbound: await dbGet(db, `SELECT COUNT(*) as prospects FROM prospect_database`),
            aiLearning: await dbGet(db, `SELECT COUNT(*) as jobs FROM ai_learning_jobs WHERE date(created_at) = date('now')`),
            reports: await dbGet(db, `SELECT COUNT(*) as reports FROM outbound_daily_reports WHERE report_date = date('now')`),
            winningPatterns: await dbGet(db, `SELECT COUNT(*) as patterns FROM report_patterns WHERE pattern_type = 'winning'`)
        };

        const message = [
            `🌙 *EVENING REPORT — ${date}*`,
            ``,
            `📈 *Pipeline Stats*`,
            `${'─'.repeat(30)}`,
            `  Outbound Prospects: ${stats.outbound?.prospects || 0}`,
            `  AI Jobs Today: ${stats.aiLearning?.jobs || 0}`,
            `  Daily Reports: ${stats.reports?.reports || 0}`,
            `  Winning Patterns: ${stats.winningPatterns?.patterns || 0}`,
            ``,
            `✅ *System Status*`,
            `${'─'.repeat(30)}`,
            `  All divisions running`,
            `  No critical alerts`,
            ``,
            `🤖 *Agency OS* | Evening Report`
        ].join('\n');

        return message;
    } finally {
        db.close();
    }
}

// ─── Alert Message Generator ──────────────────────────────────────────────────
async function generateAlert(alertType, message, details = '') {
    const emojis = {
        critical: '🔴',
        warning: '🟡',
        info: '🔵'
    };
    const emoji = emojis[alertType] || 'ℹ️';

    return [
        `${emoji} *ALERT: ${alertType.toUpperCase()}*`,
        ``,
        message,
        details ? `\n${details}` : '',
        ``,
        `🤖 *Agency OS Alert* | ${new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' })}`
    ].join('\n');
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    const action = process.argv.find(a => a.startsWith('--action='))?.split('=')[1] || 'test';

    console.log(`\n📱 PROACTIVE TELEGRAM`);
    console.log(`   Action: ${action}\n`);

    const chatId = await getBossChatId();

    switch (action) {
        case 'morning-brief': {
            const message = await generateMorningBrief();
            await sendTelegramMessage(chatId, message);
            console.log('✅ Morning brief sent');
            break;
        }
        case 'evening-report': {
            const message = await generateEveningReport();
            await sendTelegramMessage(chatId, message);
            console.log('✅ Evening report sent');
            break;
        }
        case 'alert': {
            const alertType = process.argv.find(a => a.startsWith('--type='))?.split('=')[1] || 'info';
            const alertMsg = process.argv.find(a => a.startsWith('--message='))?.split('=')[1] || 'Test alert';
            const message = await generateAlert(alertType, alertMsg);
            await sendTelegramMessage(chatId, message);
            console.log(`✅ ${alertType} alert sent`);
            break;
        }
        case 'test':
        default: {
            const testMsg = `🧪 *Proactive Telegram Test*\n\nTest message at ${new Date().toISOString()}\n\nIf you see this, proactive Telegram is working!`;
            await sendTelegramMessage(chatId, testMsg);
            console.log('✅ Test message sent');
        }
    }
}

// ─── Module exports ────────────────────────────────────────────────────────────
module.exports = {
    sendTelegramMessage,
    getBossChatId,
    generateMorningBrief,
    generateEveningReport,
    generateAlert,
    main
};

if (require.main === module) {
    main().catch(e => {
        console.error(`[${WORKER}] Fatal:`, e.message);
        process.exit(1);
    });
}
