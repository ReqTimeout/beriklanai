// scripts/daily-client-brief-v2.js
// ─────────────────────────────────────────────────────────────────────────────
// Daily Evening Brief v2 — Laporan per Divisi ke Client
//
// ✅ Timezone: Asia/Jakarta (WIB) konsisten
// ✅ Format: Per divisi worker yang kerja hari ini + hasil
// ✅ Sore hari: worker melaporkan hasil ke client
// ✅ Database: tersimpan di daily_activity_new untuk AI OpenClaw
//
// Schedule: Setiap sore jam 17:00 WIB
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const { optimizeRequest } = require('./middleware/token-optimizer');
const { sendAlert } = require('./middleware/alert');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { formatClientEveningBrief } = require('./middleware/copywriting-formatter');
require('dotenv').config();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WACLI = '/root/go/bin/wacli';
const TZ = 'Asia/Jakarta';

// ─── DB helpers ──────────────────────────────────────────────────────────────
function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
    return db;
}

function all(db, sql, params = []) {
    return new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r || []))));
}
function get(db, sql, params = []) {
    return new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r || null))));
}
function run(db, sql, params = []) {
    return new Promise((res, rej) => db.run(sql, params, function(e) { e ? rej(e) : res(this); }));
}

// ─── Timezone helpers (WIB) ─────────────────────────────────────────────────
function nowWib() { return new Date().toLocaleString('id-ID', { timeZone: TZ }); }
function todayWib() { return new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: TZ }); }
function todayYmd() { return new Date().toLocaleDateString('sv-SE', { timeZone: TZ }); }
function yesterdayYmd() {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}

// ─── Formatters ──────────────────────────────────────────────────────────────
function fmtRp(n) { return 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID'); }
function fmtRpShort(n) {
    const val = Math.round(Number(n || 0));
    if (val >= 1000000) return `Rp ${(val / 1000000).toFixed(1)}Jt`;
    if (val >= 1000) return `Rp ${Math.round(val / 1000)}K`;
    return `Rp ${val}`;
}
function fmtNum(n) { return Number(n || 0).toLocaleString('id-ID'); }
function fmtPct(n) { return (Number(n || 0) * 100).toFixed(1) + '%'; }
function parseJsonArraySafe(raw) {
    try {
        const p = JSON.parse(raw || '[]');
        return Array.isArray(p) ? p : [];
    } catch { return []; }
}
function parseServices(raw) {
    try { return JSON.parse(raw || '[]'); } catch { return []; }
}
function hasService(client, svc) {
    return parseServices(client.layanan).map(s => s.toLowerCase()).includes(svc.toLowerCase());
}

// ─── Division detection ──────────────────────────────────────────────────────
function detectDivision(row) {
    const text = `${row.action_area || ''} ${row.division || ''} ${row.delegated_worker || ''} ${row.recommendation || ''}`.toLowerCase();
    if (/seo|gsc|backlink|keyword|content|artikel|ranking/.test(text)) return 'SEO';
    if (/ads|google|campaign|bidding|budget|spend/.test(text)) return 'Google Ads';
    if (/meta|facebook|instagram|social/.test(text)) return 'Meta Ads';
    if (/analytics|ga4|funnel|traffic|conversion/.test(text)) return 'Analytics';
    if (/landing|ui|ux|website|page/.test(text)) return 'Website';
    if (/email|copywriting|brief/.test(text)) return 'Copywriting';
    return 'Umum';
}

// ─── Parse daily_activity_new for today ─────────────────────────────────────
async function getWorkersActivityToday(db, clientId) {
    const today = todayYmd();
    
    // Get today's completed strategy actions (workers who worked today)
    const doneRows = await all(db,
        `SELECT 
            sa.id,
            sa.action_area,
            sa.division,
            sa.delegated_worker,
            sa.recommendation,
            sa.last_result,
            sa.status,
            sa.worker_completed_at,
            sa.priority
         FROM strategy_action_queue sa
         WHERE sa.client_id = ?
           AND sa.status = 'done'
           AND date(COALESCE(sa.worker_completed_at, sa.last_run_at, sa.updated_at)) = ?
         ORDER BY sa.worker_completed_at DESC`,
        [clientId, today]
    );

    return { doneRows };
}

// ─── Build per-division summary ───────────────────────────────────────────────
function groupByDivision(rows) {
    const groups = {};
    for (const row of rows) {
        const div = detectDivision(row) || 'Umum';
        if (!groups[div]) groups[div] = [];
        groups[div].push(row);
    }
    return groups;
}

function cleanResult(text) {
    if (!text) return 'Selesai';
    return String(text)
        .replace(/\*\*/g, '')
        .replace(/\n/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
}

function cleanRecommendation(text) {
    if (!text) return '';
    return String(text)
        .replace(/\*\*/g, '')
        .replace(/\n/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 150);
}

function buildDivisionSection(divName, rows) {
    const lines = [];
    lines.push(`📌 *${divName}*`);
    for (const row of rows.slice(0, 3)) {
        const worker = row.delegated_worker || 'System';
        const rec = cleanRecommendation(row.recommendation || row.action_taken || '');
        const result = cleanResult(row.last_result || row.outcome || '');
        const priority = row.priority === 'high' ? '🔴' : row.priority === 'medium' ? '🟡' : '⚪';
        if (rec) {
            lines.push(`${priority} ${worker}: ${rec}`);
        }
        if (result && result !== 'Selesai') {
            lines.push(`   → ${result}`);
        }
    }
    return lines.join('\n');
}

// ─── Build per-client brief ──────────────────────────────────────────────────
async function buildDailyBrief(db, client) {
    const today = todayYmd();
    const yesterday = yesterdayYmd();
    const cid = client.client_id;

    // Get services
    const services = parseServices(client.layanan).map(s => s.toLowerCase()).filter(Boolean);
    if (services.length === 0) return null;

    // Workers who worked today (per division)
    const { doneRows } = await getWorkersActivityToday(db, cid);
    const allWorkerRows = [...doneRows];
    const byDivision = groupByDivision(allWorkerRows);

    // Google Ads yesterday data
    const googleAdsYesterday = await get(db,
        `SELECT total_spend, total_clicks, total_impressions, total_conversions
         FROM ads_daily_health
         WHERE client_id = ? AND date_key = ?`,
        [cid, yesterday]
    );

    // Meta Ads yesterday
    const metaYesterday = await get(db,
        `SELECT SUM(spend) AS spend, SUM(conversions) AS conv, SUM(impressions) AS impr
         FROM ads_snapshots
         WHERE client_id = ? AND date(timestamp) = ?
           AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')`,
        [cid, yesterday]
    );

    // Funnel yesterday
    const funnelYesterday = await get(db,
        `SELECT users, sessions, conversions, bounce_rate, organic_users, paid_users
         FROM daily_funnel_audit
         WHERE client_id = ? AND audit_date = ?`,
        [cid, yesterday]
    );

    // SEO stats
    const seoStats = await get(db,
        `SELECT 
            COUNT(*) AS total,
            SUM(CASE WHEN status IN ('published','indexed') AND date(COALESCE(published_at, created_at)) = ? THEN 1 ELSE 0 END) AS pub_today,
            SUM(CASE WHEN CAST(gsc_position AS REAL) > 0 AND CAST(gsc_position AS REAL) <= 10 THEN 1 ELSE 0 END) AS page1
         FROM keywords WHERE client_id = ?`,
        [today, cid]
    );

    // Division scores
    const divScores = await get(db,
        `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score
         FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`,
        [cid]
    );

    // Pending approvals count
    const pendingApprovals = await get(db,
        `SELECT COUNT(*) AS cnt FROM strategy_action_queue
         WHERE client_id = ? AND approval_status = 'pending' AND status = 'proposed'`,
        [cid]
    );

    // Build lines
    const lines = [];
    lines.push(`📊 *LAPORAN HARIAN — ${client.nama || client.domain}*`);
    lines.push(`📅 ${todayWib()}`);
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('📋 *HASIL KERJA PER DIVISI HARI INI*');
    lines.push('━━━━━━━━━━━━━━━━━━━━');

    // Per-division results
    const divOrder = ['Google Ads', 'Meta Ads', 'SEO', 'Analytics', 'Website', 'Copywriting', 'Umum'];
    let hasWork = false;
    for (const div of divOrder) {
        if (byDivision[div] && byDivision[div].length > 0) {
            lines.push('');
            lines.push(buildDivisionSection(div, byDivision[div]));
            hasWork = true;
        }
    }

    if (!hasWork) {
        lines.push('');
        lines.push('⚪ Belum ada aktivitas worker yang tercatat hari ini.');
        lines.push('   Monitoring otomatis berjalan di background.');
    }

    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('📈 *PERFORMA KEMARIN*');
    lines.push('━━━━━━━━━━━━━━━━━━━━');

    // Google Ads performance
    const gadsSpend = Number(googleAdsYesterday?.total_spend || 0);
    const gadsConv = Number(googleAdsYesterday?.total_conversions || 0);
    const gadsClicks = Number(googleAdsYesterday?.total_clicks || 0);
    const gadsImpr = Number(googleAdsYesterday?.total_impressions || 0);
    if (hasService(client, 'google-ads')) {
        const cpa = gadsConv > 0 ? Math.round(gadsSpend / gadsConv) : 0;
        const ctr = gadsImpr > 0 ? ((gadsClicks / gadsImpr) * 100).toFixed(1) : '0.0';
        lines.push('');
        lines.push('🔵 *Google Ads*');
        lines.push(`   Spend : ${fmtRp(gadsSpend)}`);
        lines.push(`   Tayangan: ${fmtNum(gadsImpr)} | Klik: ${fmtNum(gadsClicks)} | CTR: ${ctr}%`);
        lines.push(`   Konversi: ${fmtNum(gadsConv)}${gadsConv > 0 ? ` | CPA: ${fmtRp(cpa)}` : ''}`);
    }

    // Meta Ads performance
    const metaSpend = Number(metaYesterday?.spend || 0);
    const metaConv = Number(metaYesterday?.conv || 0);
    const metaImpr = Number(metaYesterday?.impressions || 0);
    if (hasService(client, 'meta-ads') || hasService(client, 'meta ads')) {
        lines.push('');
        lines.push('🟠 *Meta Ads*');
        lines.push(`   Spend : ${fmtRp(metaSpend)}`);
        lines.push(`   Tayangan: ${fmtNum(metaImpr)} | Konversi: ${fmtNum(metaConv)}`);
    }

    // Funnel
    const users = Number(funnelYesterday?.users || 0);
    const organic = Number(funnelYesterday?.organic_users || 0);
    const bounce = Number(funnelYesterday?.bounce_rate || 0);
    if (users > 0) {
        lines.push('');
        lines.push('🟢 *Traffic Website*');
        lines.push(`   Users: ${fmtNum(users)} | Organic: ${fmtNum(organic)}`);
        lines.push(`   Bounce Rate: ${fmtPct(bounce)}`);
    }

    // SEO
    const page1 = Number(seoStats?.page1 || 0);
    const pubToday = Number(seoStats?.pub_today || 0);
    if (hasService(client, 'seo')) {
        lines.push('');
        lines.push('🔍 *SEO*');
        lines.push(`   Keyword Halaman 1: ${page1}`);
        lines.push(`   Artikel Dipublikasi Hari Ini: ${pubToday}`);
    }

    // Division scores
    if (divScores) {
        lines.push('');
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        lines.push('📊 *SCORE DIVISI*');
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        if (Number(divScores.seo_score || 0) > 0) lines.push(`   SEO: ${Math.round(divScores.seo_score)}/100`);
        if (Number(divScores.google_ads_score || 0) > 0) lines.push(`   Google Ads: ${Math.round(divScores.google_ads_score)}/100`);
        if (Number(divScores.meta_ads_score || 0) > 0) lines.push(`   Meta Ads: ${Math.round(divScores.meta_ads_score)}/100`);
        if (Number(divScores.analytics_score || 0) > 0) lines.push(`   Analytics: ${Math.round(divScores.analytics_score)}/100`);
    }

    // Pending approvals
    const pending = Number(pendingApprovals?.cnt || 0);
    if (pending > 0) {
        lines.push('');
        lines.push(`⏰ *${pending} aksi masih menunggu persetujuan Anda.*`);
        lines.push('   Silakan review di dashboard.');
    }

    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('💡 *RINGKASAN*');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    const totalWorkers = allWorkerRows.length;
    const totalDiv = Object.keys(byDivision).length;
    lines.push(`   Worker aktif: ${totalWorkers} | Divisi: ${totalDiv}`);
    lines.push(`   Total spend kemarin: ${fmtRp(gadsSpend + metaSpend)}`);
    lines.push('');
    lines.push('Tim Beriklan Agency 🙏');
    lines.push('📎 Dashboard: https://agency.beriklan.com');

    return lines.join('\n');
}

// ─── Save to database (for AI learning) ─────────────────────────────────────
async function logBriefToDb(db, client, message, divisionWorkSummary, workerCount) {
    const today = todayYmd();
    const now = new Date().toLocaleString('sv-SE', { timeZone: TZ });

    try {
        // Log to daily_activity_new (structured for AI learning)
        await run(db,
            `INSERT INTO daily_activity_new 
                (client_id, activity_date, activity_type, platform, data, status)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                client.client_id,
                today,
                'daily_brief_sent',
                'whatsapp',
                JSON.stringify({
                    sent_at: now,
                    message_preview: String(message || '').slice(0, 500),
                    worker_count: workerCount,
                    division_summary: divisionWorkSummary,
                    timezone: TZ,
                    version: 'v2',
                }),
                'sent',
            ]
        );

        // Also log to client_report_log for tracking
        await run(db,
            `INSERT INTO client_report_log
                (client_id, client_name, channel, schedule_type, status, message_preview, sent_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+7 hours'))`,
            [
                client.client_id,
                client.nama || client.domain,
                'whatsapp',
                'daily_evening_v2',
                'sent',
                String(message || '').slice(0, 300),
            ]
        );

        console.log(`[DailyBriefV2] Logged to DB for ${client.domain}`);
    } catch (err) {
        console.warn(`[DailyBriefV2] DB log failed for ${client.domain}: ${err.message}`);
    }
}

// ─── WA delivery ─────────────────────────────────────────────────────────────
function sendWA(phone, message) {
    const norm = String(phone || '').replace(/[^0-9]/g, '');
    if (!norm || norm.length < 8 || /x/i.test(String(phone || ''))) {
        return { ok: false, reason: 'invalid-phone' };
    }
    const escaped = String(message || '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/`/g, '\\`')
        .replace(/\$/g, '\\$')
        .slice(0, 1500);
    try {
        execSync(`${WACLI} send text --to "${norm}" --message "${escaped}"`, {
            timeout: 20000, stdio: 'pipe',
        });
        console.log(`[DailyBriefV2] WA ✓ → ${norm}`);
        return { ok: true };
    } catch (err) {
        console.error(`[DailyBriefV2] WA ✗ ${norm}: ${err.message}`);
        return { ok: false, reason: err.message };
    }
}

// ─── MAIN RUNNER ─────────────────────────────────────────────────────────────
async function runDailyBriefV2(options = {}) {
    const db = openDb();
    const forcedTestTo = String(options.testTo || process.env.OPENCLAW_TEST_WA_TO || '').replace(/[^0-9]/g, '');
    const stats = { sent: 0, skipped: 0, noData: 0, failed: 0, clients: [] };

    try {
        const startTime = Date.now();
        console.log(`[DailyBriefV2] ⏰ Starting at ${new Date().toLocaleString('id-ID', { timeZone: TZ })} WIB`);
        
        const clients = await all(db, `SELECT * FROM clients WHERE status = 'active'`);

        for (const client of clients) {
            const phone = forcedTestTo || String(client.telegram_chat_id || '').replace(/[^0-9]/g, '');
            if (!phone || phone.length < 8 || (!forcedTestTo && /x/i.test(String(client.telegram_chat_id || '')))) {
                console.log(`[DailyBriefV2] Skip ${client.domain} — no valid WA number`);
                stats.skipped++;
                continue;
            }

            // Build per-division brief
            const message = await buildDailyBrief(db, client);
            if (!message) {
                console.log(`[DailyBriefV2] No data for ${client.domain}`);
                stats.noData++;
                continue;
            }

            // Get worker count for logging
            const { doneRows: dr } = await getWorkersActivityToday(db, client.client_id);
            const workerCount = dr.length;
            const divisions = [...new Set(dr.map(r => detectDivision(r)))];

            // Log to database FIRST (before sending - for AI learning even if send fails)
            await logBriefToDb(db, client, message, divisions.join(', '), workerCount);

            // Send WA
            const result = sendWA(phone, message);
            if (result.ok) {
                stats.sent++;
                stats.clients.push({ domain: client.domain, sent: 1, target: phone, workers: workerCount });
            } else {
                stats.failed++;
                console.warn(`[DailyBriefV2] ${client.domain}: ${result.reason}`);
            }
        }

        // Owner summary
        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        const ownerMsg =
            `📬 *LAPORAN SORE HARIAN — v2*\n` +
            `⏰ ${new Date().toLocaleString('id-ID', { timeZone: TZ })} WIB\n\n` +
            `✅ Terkirim  : ${stats.sent} klien\n` +
            `❌ Gagal     : ${stats.failed}\n` +
            `⏭️ Skip      : ${stats.skipped}\n` +
            `📭 No data   : ${stats.noData}\n` +
            `⏱️ Duration  : ${duration}s\n` +
            (forcedTestTo ? `🧪 Mode test : aktif → ${forcedTestTo}\n` : '') +
            (stats.clients.length > 0
                ? `\n📋 Detail:\n${stats.clients.map(c => `• ${c.domain}: ${c.workers} worker aktif`).join('\n')}`
                : '');
        await sendAlert('INFO', 'DAILY_BRIEF_V2', 'System', ownerMsg);

        console.log(`[DailyBriefV2] ✅ Done in ${duration}s: sent=${stats.sent} skipped=${stats.skipped} failed=${stats.failed}`);
        return stats;
    } finally {
        db.close();
    }
}

// ─── CLI entry point ──────────────────────────────────────────────────────────
if (require.main === module) {
    const idx = process.argv.indexOf('--test-to');
    const testTo = idx >= 0 ? process.argv[idx + 1] : '';
    const onlyClient = process.argv.includes('--client') 
        ? process.argv[process.argv.indexOf('--client') + 1] 
        : null;
    
    runDailyBriefV2({ testTo, onlyClient })
        .then(s => { console.log('[DailyBriefV2] Complete:', JSON.stringify(s)); process.exit(0); })
        .catch(e => { console.error('[DailyBriefV2] Fatal:', e.message); process.exit(1); });
}

module.exports = { runDailyBriefV2, buildDailyBrief };
