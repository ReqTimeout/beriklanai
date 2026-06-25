// scripts/google-ads-daily-brief.js
// ─────────────────────────────────────────────────────────────────────────────
// Daily Google Ads Briefing + Approval Queue Reminder
//
// ✅ Sent every morning @ 07:30 WIB to Telegram
// ✅ Per-client Google Ads performance summary
// ✅ Division work summary (keyword-intelligence, winning-engine, etc)
// ✅ Pending approval items with quick-action commands
//
// Commands from Telegram:
//   /approve N     → approve item #N
//   /approve all    → approve ALL pending items
//   /approve high   → approve high/critical priority only
//   /reject N       → reject item #N
//   /list           → show all pending items
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const TZ = 'Asia/Jakarta';

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const adsApi = new GoogleAdsApi();

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

function toJakartaYmd(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

function nowWib() {
    return new Date().toLocaleString('id-ID', { timeZone: TZ });
}

function fmtRp(n) {
    const val = Math.round(Number(n || 0));
    if (val >= 1000000) return `Rp${(val / 1000000).toFixed(1)}Jt`;
    if (val >= 1000) return `Rp${Math.round(val / 1000)}K`;
    return `Rp${val}`;
}

function fmtNum(n) {
    return Number(n || 0).toLocaleString('id-ID');
}

function fmtPct(n) {
    return (Number(n || 0) * 100).toFixed(1) + '%';
}

// ─── Get active Google Ads clients ───────────────────────────────────────
async function getAdsClients() {
    return dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id
        FROM clients c
        WHERE c.status = 'active'
          AND c.layanan LIKE '%google-ads%'
        ORDER BY c.nama
    `);
}

// ─── Get yesterday's performance from ads_snapshots ───────────────────────
async function getYesterdayPerformance(clientId, customerId) {
    const yesterday = toJakartaYmd(new Date(Date.now() - 86400000));

    const row = await dbGet(`
        SELECT
            SUM(spend) AS spend,
            SUM(clicks) AS clicks,
            SUM(impressions) AS impressions,
            SUM(conversions) AS conversions
        FROM ads_snapshots
        WHERE client_id = ?
          AND DATE(timestamp) = ?
    `, [clientId, yesterday]);

    // Get campaign breakdown
    const campaigns = await dbAll(`
        SELECT campaign_name,
               SUM(spend) AS spend,
               SUM(clicks) AS clicks,
               SUM(impressions) AS impressions,
               SUM(conversions) AS conversions
        FROM ads_snapshots
        WHERE client_id = ?
          AND DATE(timestamp) = ?
          AND campaign_name IS NOT NULL
        GROUP BY campaign_name
        ORDER BY spend DESC
        LIMIT 3
    `, [clientId, yesterday]);

    return {
        spend: Number(row?.spend || 0),
        clicks: Number(row?.clicks || 0),
        impressions: Number(row?.impressions || 0),
        conversions: Number(row?.conversions || 0),
        campaigns
    };
}

// ─── Get Google Ads division work done today ──────────────────────────────
async function getAdsDivisionWorkToday(clientId) {
    const today = toJakartaYmd(new Date());

    return dbAll(`
        SELECT
            sa.id,
            sa.action_area,
            sa.delegated_worker,
            sa.recommendation,
            sa.last_result,
            sa.status,
            sa.priority,
            sa.created_at
        FROM strategy_action_queue sa
        WHERE sa.client_id = ?
          AND sa.division = 'google-ads'
          AND DATE(sa.updated_at) = ?
          AND sa.status IN ('done', 'applied', 'proposed', 'approved')
        ORDER BY sa.updated_at DESC
        LIMIT 5
    `, [clientId, today]);
}

// ─── Get pending approval items for Google Ads ──────────────────────────
async function getPendingApprovals(clientId = null) {
    let sql = `
        SELECT
            q.rowid as id,
            q.client_id,
            c.nama as client_name,
            q.action_area,
            q.priority,
            q.recommendation,
            q.primary_metric,
            q.expected_outcome,
            q.created_at
        FROM strategy_action_queue q
        LEFT JOIN clients c ON q.client_id = c.client_id
        WHERE q.approval_status = 'pending'
          AND q.status = 'proposed'
    `;
    const params = [];

    if (clientId) {
        sql += ' AND q.client_id = ?';
        params.push(clientId);
    }

    sql += ` ORDER BY
            CASE q.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
            q.created_at ASC
        LIMIT 20
    `;

    return dbAll(sql, params);
}

// ─── Get queue stats ─────────────────────────────────────────────────────
async function getQueueStats() {
    const total = await dbGet(`SELECT COUNT(*) AS cnt FROM strategy_action_queue WHERE approval_status = 'pending' AND status = 'proposed'`);
    const high = await dbGet(`SELECT COUNT(*) AS cnt FROM strategy_action_queue WHERE approval_status = 'pending' AND status = 'proposed' AND priority IN ('high', 'critical')`);
    const byClient = await dbAll(`
        SELECT c.nama as client_name, COUNT(*) as cnt
        FROM strategy_action_queue q
        JOIN clients c ON q.client_id = c.client_id
        WHERE q.approval_status = 'pending' AND q.status = 'proposed'
        GROUP BY c.client_id, c.nama
        ORDER BY cnt DESC
    `);
    return {
        total: Number(total?.cnt || 0),
        high: Number(high?.cnt || 0),
        byClient
    };
}

// ─── Format single item for display ───────────────────────────────────────
function formatItem(item, index) {
    const age = Math.round((Date.now() - new Date(item.created_at).getTime()) / (1000 * 60 * 60));
    const rec = String(item.recommendation || '').substring(0, 70);
    return `  [${item.id}] ${item.client_name}: ${rec}... (${item.priority}, ${age}h)`;
}

// ─── Build per-client report ─────────────────────────────────────────────
function buildClientReport(client, perf, works) {
    const lines = [];
    lines.push(`━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`🔵 *GOOGLE ADS — ${client.nama}*`);
    lines.push(`📅 ${nowWib()}`);
    lines.push('');

    // Performance
    const cpa = perf.conversions > 0 ? Math.round(perf.spend / perf.conversions) : 0;
    const ctr = perf.impressions > 0 ? ((perf.clicks / perf.impressions) * 100).toFixed(1) : '0.0';

    lines.push(`📊 *Performa Kemarin*`);
    lines.push(`   Spend: ${fmtRp(perf.spend)}`);
    lines.push(`   Tayangan: ${fmtNum(perf.impressions)} | Klik: ${fmtNum(perf.clicks)} | CTR: ${ctr}%`);
    lines.push(`   Konversi: ${fmtNum(perf.conversions)}${cpa > 0 ? ` | CPA: ${fmtRp(cpa)}` : ''}`);

    if (perf.campaigns && perf.campaigns.length > 0) {
        lines.push('');
        lines.push(`📋 *Top Campaign:*`);
        for (const camp of perf.campaigns) {
            const campCpa = camp.conversions > 0 ? Math.round(camp.spend / camp.conversions) : 0;
            lines.push(`   • ${camp.campaign_name}: ${fmtRp(camp.spend)} | Conv ${camp.conversions}${campCpa > 0 ? ` | CPA ${fmtRp(campCpa)}` : ''}`);
        }
    }

    // Division work
    if (works && works.length > 0) {
        lines.push('');
        lines.push(`⚙️ *Aksi Divisi Google Ads:*`);
        for (const w of works) {
            const worker = w.delegated_worker || 'System';
            const result = String(w.last_result || '').replace(/\*\*/g, '').replace(/\n/g, ' ').trim().slice(0, 80);
            lines.push(`   • ${worker}: ${result}`);
        }
    } else {
        lines.push('');
        lines.push(`⚙️ *Aksi Divisi:* Monitoring & optimization berjalan di background`);
    }

    lines.push('');
    return lines.join('\n');
}

// ─── Build queue reminder ─────────────────────────────────────────────────
function buildQueueReminder(stats, pending) {
    const lines = [];
    lines.push(`━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`📋 *APPROVAL QUEUE — ${stats.total} items*`);

    if (stats.high > 0) {
        lines.push(`🔴 ${stats.high} items HIGH/CRITICAL priority`);
    }

    if (stats.byClient && stats.byClient.length > 0) {
        lines.push('');
        lines.push(`📊 *Per Client:*`);
        for (const c of stats.byClient) {
            lines.push(`   • ${c.client_name}: ${c.cnt} pending`);
        }
    }

    if (pending && pending.length > 0) {
        lines.push('');
        lines.push(`📝 *Items terbaru:*`);
        for (let i = 0; i < Math.min(8, pending.length); i++) {
            lines.push(formatItem(pending[i], i + 1));
        }
        if (pending.length > 8) {
            lines.push(`   ... dan ${pending.length - 8} lagi`);
        }
    }

    lines.push('');
    lines.push(`⚡ *Quick Actions:*`);
    lines.push(`   /approve N      → approve item #N`);
    lines.push(`   /approve all   → approve ALL`);
    lines.push(`   /approve high  → approve high priority`);
    lines.push(`   /reject N      → reject item #N`);
    lines.push(`   /list          → show all pending`);
    lines.push(`━━━━━━━━━━━━━━━━━━━━`);

    return lines.join('\n');
}

// ─── Main ─────────────────────────────────────────────────────────────────
async function runGoogleAdsDailyBrief() {
    console.log('[GoogleAdsBrief] Starting daily brief...');

    const clients = await getAdsClients();
    const stats = await getQueueStats();
    const pending = await getPendingApprovals();

    const lines = [];
    lines.push(`🌅 *Google Ads Daily Briefing*`);
    lines.push(`📅 ${nowWib()}`);
    lines.push('');

    // Per-client reports
    for (const client of clients) {
        try {
            const perf = await getYesterdayPerformance(client.client_id, client.google_ads_customer_id);
            const works = await getAdsDivisionWorkToday(client.client_id);
            lines.push(buildClientReport(client, perf, works));

            // Log per-client notification to DB for AI learning
            await logNotification({
                clientId: client.client_id,
                clientName: client.nama,
                notificationType: NOTIF_TYPES.DAILY_BRIEF,
                level: LEVELS.INFO,
                title: `Daily Brief - ${client.nama}`,
                message: lines.join('\n'),
                data: {
                    spend: perf.spend,
                    clicks: perf.clicks,
                    impressions: perf.impressions,
                    conversions: perf.conversions,
                    cpa: perf.conversions > 0 ? Math.round(perf.spend / perf.conversions) : 0,
                    campaignCount: perf.campaigns?.length || 0
                },
                sourceScript: 'google-ads-daily-brief'
            });
        } catch (err) {
            console.error(`[Brief] ${client.nama} error: ${err.message}`);
            lines.push(`━━━━━━━━━━━━━━━━━━━━`);
            lines.push(`🔵 *GOOGLE ADS — ${client.nama}*`);
            lines.push(`   ⚠️ Error fetching data`);
        }
    }

    // Queue reminder
    if (stats.total > 0) {
        lines.push('');
        lines.push(buildQueueReminder(stats, pending));
    } else {
        lines.push('');
        lines.push(`✅ *Tidak ada items yang perlu approval*`);
    }

    const message = lines.join('\n');

    // Send to Telegram
    try {
        await sendAlert('INFO', 'GOOGLE_ADS_DAILY_BRIEF', 'System', message,
            stats.total > 0 ? 'Ada items perlu approval' : 'Queue empty, no action needed',
            null, null);
        console.log(`[GoogleAdsBrief] Sent to Telegram. Queue items: ${stats.total}`);

        // Log queue reminder notification
        if (stats.total > 0) {
            await logNotification({
                clientId: 'SYSTEM',
                clientName: 'Google Ads Division',
                notificationType: NOTIF_TYPES.QUEUE_REMINDER,
                level: stats.high > 0 ? LEVELS.HIGH : LEVELS.MEDIUM,
                title: `Approval Queue - ${stats.total} items pending`,
                message: message,
                data: {
                    totalItems: stats.total,
                    highPriority: stats.high,
                    byClient: stats.byClient
                },
                sourceScript: 'google-ads-daily-brief'
            });
        }
    } catch (err) {
        console.error(`[GoogleAdsBrief] Failed to send: ${err.message}`);
    }

    console.log('[GoogleAdsBrief] Done.');
    return { clients: clients.length, queueItems: stats.total, highPriority: stats.high };
}

module.exports = { runGoogleAdsDailyBrief };

if (require.main === module) {
    runGoogleAdsDailyBrief()
        .then((r) => { console.log(JSON.stringify(r)); process.exit(0); })
        .catch((e) => { console.error(e.message); process.exit(1); })
        .finally(() => db.close());
}
