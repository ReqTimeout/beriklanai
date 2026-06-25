/**
 * client-report-sender.js
 * Laporan Otomatis ke Klien — B6
 *
 * Kirim laporan mingguan via Telegram atau WA (wacli).
 * Bahasa: marketing / human-friendly — bukan teknis.
 *
 * Usage:
 *   node client-report-sender.js [clientId]   ← kirim 1 klien
 *   node client-report-sender.js              ← kirim semua enabled
 */

'use strict';

const sqlite3 = require('sqlite3').verbose();
const { execSync } = require('child_process');
const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WACLI = '/root/go/bin/wacli';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';

// ─── DB helpers ──────────────────────────────────────────────────────────────

function openDb() { return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000); }

function dbGet(db, sql, params = []) {
    return new Promise((res, rej) => db.get(sql, params, (e, r) => e ? rej(e) : res(r)));
}
function dbAll(db, sql, params = []) {
    return new Promise((res, rej) => db.all(sql, params, (e, r) => e ? rej(e) : res(r || [])));
}
function dbRun(db, sql, params = []) {
    return new Promise((res, rej) => db.run(sql, params, function(e) { e ? rej(e) : res(this); }));
}

// ─── Formatters ──────────────────────────────────────────────────────────────

function fRp(n) {
    const v = Number(n || 0);
    if (v >= 1_000_000) return `Rp ${(v / 1_000_000).toFixed(1).replace('.0', '')} jt`;
    if (v >= 1_000) return `Rp ${(v / 1_000).toFixed(0)} rb`;
    return `Rp ${v.toFixed(0)}`;
}

function fPct(n) {
    const v = Number(n || 0);
    return v.toFixed(1) + '%';
}

function fN(n, suffix = '') {
    const v = Number(n || 0);
    if (v >= 1_000_000) return (v / 1_000_000).toFixed(1) + 'jt' + suffix;
    if (v >= 1_000) return (v / 1_000).toFixed(1) + 'rb' + suffix;
    return v.toFixed(0) + suffix;
}

function trendArrow(now, before) {
    const n = Number(now || 0), b = Number(before || 0);
    if (b === 0) return '';
    const pct = Math.round(((n - b) / b) * 100);
    if (pct > 5) return ` ↑ ${pct}%`;
    if (pct < -5) return ` ↓ ${Math.abs(pct)}%`;
    return ` ↔ stabil`;
}

function periodLabel(days = 7) {
    const end = new Date();
    const start = new Date(Date.now() - days * 86400000);
    const fmt = d => d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
    return `${fmt(start)} – ${fmt(end)}`;
}

// ─── Data fetchers ───────────────────────────────────────────────────────────

async function fetchAdsData(db, clientId) {
    const curr = await dbGet(db,
        `SELECT SUM(spend) AS spend, SUM(clicks) AS clicks, SUM(impressions) AS impr,
                SUM(conversions) AS conv
         FROM ads_snapshots
         WHERE client_id = ? AND timestamp >= datetime('now', '-7 days')`,
        [clientId]
    );
    const prev = await dbGet(db,
        `SELECT SUM(spend) AS spend, SUM(conversions) AS conv
         FROM ads_snapshots
         WHERE client_id = ? AND timestamp >= datetime('now', '-14 days') AND timestamp < datetime('now', '-7 days')`,
        [clientId]
    );
    return { curr: curr || {}, prev: prev || {} };
}

async function fetchSeoData(db, clientId) {
    const articles = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM keywords
         WHERE client_id = ? AND status IN ('published','indexed')
         AND date(COALESCE(published_at, created_at)) >= date('now', '-7 days')`,
        [clientId]
    );
    // GSC data from client_pages (indexed URLs tracked)
    const gscRow = await dbGet(db,
        `SELECT COUNT(*) AS indexed_count, SUM(gsc_clicks_30d) AS clicks, AVG(gsc_position) AS avg_pos
         FROM client_pages
         WHERE client_id = ? AND gsc_verdict IS NOT NULL AND gsc_verdict != ''`,
        [clientId]
    );
    // Published articles total
    const totalPub = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM keywords WHERE client_id = ? AND status IN ('published','indexed')`,
        [clientId]
    );
    const lpAudit = await dbGet(db,
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN severity='CRITICAL' THEN 1 ELSE 0 END) AS crit,
                SUM(CASE WHEN severity='WARNING'  THEN 1 ELSE 0 END) AS warn,
                AVG(bounce_rate) AS avg_bounce
         FROM lp_audit_snapshots
         WHERE client_id = ?
         AND audit_date >= datetime('now', '-7 days')`,
        [clientId]
    );
    return {
        articlesCnt: (articles || {}).cnt || 0,
        indexedCount: (gscRow || {}).indexed_count || 0,
        gscClicks: (gscRow || {}).clicks || 0,
        avgPosition: (gscRow || {}).avg_pos || 0,
        totalPublished: (totalPub || {}).cnt || 0,
        lp: lpAudit || {},
    };
}

async function fetchAnalyticsData(db, clientId) {
    const curr = await dbGet(db,
        `SELECT SUM(sessions) AS sessions, SUM(users) AS users, SUM(conversions) AS conv,
                AVG(bounce_rate) AS bounce
         FROM daily_funnel_audit
         WHERE client_id = ? AND audit_date >= date('now', '-7 days')`,
        [clientId]
    );
    const prev = await dbGet(db,
        `SELECT SUM(sessions) AS sessions, SUM(users) AS users
         FROM daily_funnel_audit
         WHERE client_id = ? AND audit_date >= date('now', '-14 days') AND audit_date < date('now', '-7 days')`,
        [clientId]
    );
    return { curr: curr || {}, prev: prev || {} };
}

async function fetchDriveLink(db, clientId) {
    const c = await dbGet(db, `SELECT drive_folder_id FROM clients WHERE client_id = ?`, [clientId]);
    if (c && c.drive_folder_id) {
        return `https://drive.google.com/drive/folders/${c.drive_folder_id}`;
    }
    return null;
}

async function fetchStrategySummary(db, clientId) {
    const active = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM strategy_action_queue
         WHERE client_id = ? AND status IN ('proposed','running')`,
        [clientId]
    );
    const done = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM strategy_action_queue
         WHERE client_id = ? AND status = 'done'
         AND date(COALESCE(last_run_at, updated_at)) >= date('now', '-7 days')`,
        [clientId]
    );
    return {
        active: (active || {}).cnt || 0,
        doneThisWeek: (done || {}).cnt || 0,
    };
}

// ─── Build marketing-language report ─────────────────────────────────────────

async function buildWeeklyReport(db, client) {
    const cid = client.client_id;
    const nama = client.nama || client.domain;
    const services = (() => {
        try { return JSON.parse(client.layanan || '[]'); } catch { return String(client.layanan || '').split(','); }
    })().map(s => String(s).trim().toLowerCase());

    const hasService = (...keys) => keys.some(k => services.includes(k));

    const [ads, seo, analytics, driveLink, strategy] = await Promise.all([
        fetchAdsData(db, cid),
        fetchSeoData(db, cid),
        fetchAnalyticsData(db, cid),
        fetchDriveLink(db, cid),
        fetchStrategySummary(db, cid),
    ]);

    const lines = [];
    lines.push(`📊 Laporan Mingguan — ${nama}`);
    lines.push(`Periode: ${periodLabel(7)}`);
    lines.push('');

    // ── Google Ads section ──
    if (hasService('google-ads', 'ads') && Number(ads.curr.spend || 0) > 0) {
        const spend = Number(ads.curr.spend || 0);
        const clicks = Number(ads.curr.clicks || 0);
        const impr = Number(ads.curr.impr || 0);
        const conv = Number(ads.curr.conv || 0);
        const ctr = impr > 0 ? ((clicks / impr) * 100).toFixed(1) : '0.0';
        const cpa = conv > 0 ? fRp(spend / conv) : '—';
        const convTrend = trendArrow(conv, ads.prev.conv);

        lines.push(`💰 Google Ads`);
        lines.push(`• Budget digunakan: ${fRp(spend)}`);
        lines.push(`• Iklan muncul: ${fN(impr)} kali | Diklik: ${fN(clicks)} kali | CTR: ${ctr}%`);
        lines.push(`• Hasil (konversi): ${conv} lead${convTrend}`);
        if (conv > 0) lines.push(`• Biaya per lead: ${cpa}`);
        lines.push('');
    }

    // ── SEO section ──
    if (hasService('seo') && (seo.articlesCnt > 0 || seo.indexedCount > 0 || seo.totalPublished > 0)) {
        lines.push(`🔍 SEO & Konten`);
        if (seo.articlesCnt > 0) lines.push(`• Artikel baru tayang minggu ini: ${seo.articlesCnt} artikel`);
        if (seo.totalPublished > 0) lines.push(`• Total konten aktif di Google: ${seo.totalPublished} artikel`);
        if (seo.indexedCount > 0) lines.push(`• Halaman termonitor GSC: ${seo.indexedCount} halaman`);
        if (Number(seo.avgPosition) > 0) lines.push(`• Posisi rata-rata di Google: ${Number(seo.avgPosition).toFixed(1)}`);
        if (Number(seo.gscClicks) > 0) lines.push(`• Klik dari Google: ${fN(seo.gscClicks)} klik (30 hari)`);
        if (seo.lp && Number(seo.lp.crit || 0) > 0) {
            lines.push(`• ⚠️ ${seo.lp.crit} halaman butuh perhatian (bounce rate tinggi)`);
        }
        lines.push('');
    }

    // ── Analytics / Traffic section ──
    if (Number(analytics.curr.sessions || 0) > 0) {
        const sessions = Number(analytics.curr.sessions || 0);
        const users = Number(analytics.curr.users || 0);
        const conv = Number(analytics.curr.conv || 0);
        const sessionTrend = trendArrow(sessions, analytics.prev.sessions);

        lines.push(`📈 Traffic Website`);
        lines.push(`• Pengunjung unik: ${fN(users)} user | ${fN(sessions)} sesi${sessionTrend}`);
        if (conv > 0) lines.push(`• Konversi dari website: ${conv}`);
        lines.push('');
    }

    // ── Strategy section ──
    lines.push(`🎯 Update Strategi Beriklan`);
    if (strategy.doneThisWeek > 0) {
        lines.push(`• ${strategy.doneThisWeek} optimasi selesai minggu ini`);
    }
    if (strategy.active > 0) {
        lines.push(`• ${strategy.active} strategi aktif berjalan otomatis`);
    }
    if (strategy.doneThisWeek === 0 && strategy.active === 0) {
        lines.push(`• Sistem monitoring aktif, belum ada perubahan strategi minggu ini`);
    }
    lines.push('');

    // ── Drive link ──
    if (driveLink) {
        lines.push(`📎 Laporan lengkap: ${driveLink}`);
        lines.push('');
    }

    lines.push(`Pertanyaan? Balas pesan ini atau hubungi tim kami.`);
    lines.push(`Tim Beriklan Agency 🙏`);

    return lines.join('\n');
}

// ─── Delivery functions ───────────────────────────────────────────────────────

async function sendViaTelegram(chatId, message) {
    if (!BOT_TOKEN || !chatId) return { ok: false, error: 'No bot token or chat ID' };
    const https = require('https');
    const body = JSON.stringify({ chat_id: String(chatId), text: message });
    return new Promise((resolve) => {
        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${BOT_TOKEN}/sendMessage`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        }, (res) => {
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => {
                try {
                    const j = JSON.parse(data);
                    resolve({ ok: j.ok, error: j.description || null });
                } catch {
                    resolve({ ok: false, error: 'parse error' });
                }
            });
        });
        req.on('error', e => resolve({ ok: false, error: e.message }));
        req.setTimeout(15000, () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
        req.write(body);
        req.end();
    });
}

function sendViaWA(phone, message) {
    const normalized = String(phone || '').replace(/[^0-9]/g, '');
    if (!normalized || normalized.length < 8) return { ok: false, error: 'Invalid phone' };
    const safeMsg = message.slice(0, 1000);
    const escaped = safeMsg.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/`/g, '\\`').replace(/\$/g, '\\$');
    try {
        execSync(`${WACLI} send text --to "${normalized}" --message "${escaped}"`, { timeout: 20000, stdio: 'pipe' });
        return { ok: true };
    } catch (e) {
        return { ok: false, error: e.message.slice(0, 200) };
    }
}

async function deliverReport(client, message) {
    const channel = client.report_channel || 'telegram';
    let result;

    if (channel === 'telegram' && client.telegram_chat_id) {
        result = await sendViaTelegram(client.telegram_chat_id, message);
    } else if (channel === 'whatsapp' && client.telegram_chat_id) {
        result = sendViaWA(client.telegram_chat_id, message);
    } else if (channel === 'telegram' && !client.telegram_chat_id) {
        result = { ok: false, error: 'telegram_chat_id tidak diisi' };
    } else {
        result = { ok: false, error: `Channel '${channel}' belum dikonfigurasi` };
    }

    return result;
}

// ─── Log to DB ───────────────────────────────────────────────────────────────

async function logResult(db, client, scheduleType, message, result) {
    await dbRun(db,
        `INSERT INTO client_report_log (client_id, client_name, channel, schedule_type, status, message_preview, error_msg, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [
            client.client_id,
            client.nama || client.domain,
            client.report_channel || 'telegram',
            scheduleType,
            result.ok ? 'sent' : 'failed',
            message.slice(0, 300),
            result.error || null,
        ]
    );
    // Update last_sent in clients for easy display
    await dbRun(db,
        `UPDATE clients SET drive_docs_id = drive_docs_id WHERE client_id = ?`, // no-op keep as is
        [client.client_id]
    ).catch(() => {});
}

// ─── Main: send reports ───────────────────────────────────────────────────────

/**
 * Send weekly report to one or all enabled clients.
 * @param {string|null} targetClientId — if null, send to all enabled
 */
async function sendWeeklyReports(targetClientId = null) {
    const db = openDb();
    const results = [];

    try {
        let clients;
        if (targetClientId) {
            const c = await dbGet(db, `SELECT * FROM clients WHERE client_id = ?`, [targetClientId]);
            clients = c ? [c] : [];
        } else {
            clients = await dbAll(db,
                `SELECT * FROM clients WHERE status = 'active' AND report_enabled = 1`
            );
        }

        if (clients.length === 0) {
            console.log('[Report] Tidak ada klien yang enabled atau ID tidak ditemukan.');
            return { ok: true, sent: 0, failed: 0, results: [] };
        }

        for (const client of clients) {
            try {
                const message = await buildWeeklyReport(db, client);
                const deliveryResult = await deliverReport(client, message);
                await logResult(db, client, 'weekly', message, deliveryResult);

                const status = deliveryResult.ok ? '✅ Terkirim' : `❌ Gagal: ${deliveryResult.error}`;
                console.log(`[Report] ${client.nama}: ${status}`);
                results.push({ clientId: client.client_id, nama: client.nama, ...deliveryResult, message });
            } catch (err) {
                console.error(`[Report] Error untuk ${client.nama}:`, err.message);
                await logResult(db, client, 'weekly', '', { ok: false, error: err.message });
                results.push({ clientId: client.client_id, nama: client.nama, ok: false, error: err.message });
            }
        }

        const sent = results.filter(r => r.ok).length;
        const failed = results.filter(r => !r.ok).length;
        console.log(`[Report] Selesai: ${sent} terkirim, ${failed} gagal`);
        return { ok: true, sent, failed, results };
    } finally {
        db.close();
    }
}

module.exports = { sendWeeklyReports, buildWeeklyReport };

// CLI
if (require.main === module) {
    const clientId = process.argv[2] || null;
    sendWeeklyReports(clientId)
        .then(r => {
            console.log(JSON.stringify({ sent: r.sent, failed: r.failed }, null, 2));
            if (r.results && r.results[0]) {
                console.log('\n--- Preview Pesan ---\n');
                console.log(r.results[0].message || '(no message)');
            }
        })
        .catch(e => { console.error(e.message); process.exit(1); });
}
