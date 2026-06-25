/**
 * WEEKLY DOC REPORTER
 *
 * Generates a professional Google Docs weekly report per client with:
 *   1. Executive Summary (spend, conversions, ROAS, overall score)
 *   2. What's Working (top performing campaigns / channels)
 *   3. What Needs Fixing (low scores, high CPA, low conversions)
 *   4. Strategy Next 7 Days (from AI strategy phases)
 *
 * Google Doc is created in the client's drive_docs_id folder (or drive_folder_id).
 * A shareable link is sent via alert/Telegram.
 *
 * Cron: Monday 06:00 WIB — fires BEFORE the broader portfolio-weekly-summary (07:30)
 *
 * Usage:
 *   node scripts/weekly-doc-reporter.js               # all active clients
 *   node scripts/weekly-doc-reporter.js bestproperty.biz  # single client
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');
const { logDecisionAudit } = require('./middleware/decision-audit');
const { updateWorkerStatus } = require('./shared/worker-status');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

// ─── DB helpers ──────────────────────────────────────────────────────────────

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])))
    );
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)))
    );
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        })
    );
}

// ─── Ensure log table ────────────────────────────────────────────────────────

async function ensureReportLog() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS weekly_doc_report_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            week_key TEXT NOT NULL,
            doc_id TEXT,
            doc_url TEXT,
            status TEXT DEFAULT 'created',
            error TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
}

function classifyDriveArtifactError(error) {
    const message = String(error?.message || error || '').trim() || 'unknown_error';
    const lower = message.toLowerCase();
    const permissionDenied = lower.includes('403') && (
        lower.includes('does not have permission')
        || lower.includes('permission denied')
        || lower.includes('forbidden')
    );
    const apiDisabled = lower.includes('has not been used in project')
        || lower.includes('enable it by visiting')
        || (lower.includes('google') && lower.includes('it is disabled'));
    const quotaExceeded = lower.includes('quota') || lower.includes('storage quota');
    const rateLimited = lower.includes('429') || lower.includes('rate-limit') || lower.includes('rate limit');

    if (permissionDenied) {
        return { external: true, code: 'permission_denied', message };
    }
    if (apiDisabled) {
        return { external: true, code: 'api_disabled', message };
    }
    if (quotaExceeded) {
        return { external: true, code: 'quota_exceeded', message };
    }
    if (rateLimited) {
        return { external: true, code: 'rate_limited', message };
    }
    return { external: false, code: 'internal_error', message };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getWeekKey() {
    const now = new Date();
    const y = now.getUTCFullYear();
    const start = new Date(Date.UTC(y, 0, 1));
    const day = Math.floor((now - start) / 86400000);
    const week = Math.ceil((day + start.getUTCDay() + 1) / 7);
    return `${y}-W${String(week).padStart(2, '0')}`;
}

function fRp(n) {
    const num = Number(n) || 0;
    if (Math.abs(num) >= 1_000_000_000) return `Rp${(num / 1_000_000_000).toFixed(1)}M`;
    if (Math.abs(num) >= 1_000_000)     return `Rp${(num / 1_000_000).toFixed(1)}jt`;
    if (Math.abs(num) >= 1_000)         return `Rp${(num / 1_000).toFixed(0)}rb`;
    return `Rp${num.toFixed(0)}`;
}

function fN(n, dec = 0) { return (Number(n) || 0).toFixed(dec); }

function fPct(n) { return `${(Number(n) || 0).toFixed(1)}%`; }

function arrow(score) {
    if (score >= 75) return '✅';
    if (score >= 50) return '⚠️';
    return '❌';
}

// ─── Data gathering ───────────────────────────────────────────────────────────

async function gatherClientData(clientId) {
    const [adsRows, funnelRows, scores, strategy] = await Promise.all([
        dbAll(
            `SELECT platform, SUM(spend) as spend, SUM(clicks) as clicks,
                    SUM(impressions) as impressions, SUM(conversions) as conversions,
                    AVG(cpa) as avg_cpa, MAX(timestamp) as latest
             FROM ads_snapshots
             WHERE client_id = ? AND timestamp >= datetime('now', '-8 days')
             GROUP BY platform`,
            [clientId]
        ),
        dbAll(
            `SELECT audit_date, users, sessions, conversions, avg_duration_seconds,
                    bounce_rate, organic_users, paid_users
             FROM daily_funnel_audit
             WHERE client_id = ? AND audit_date >= date('now', '-8 days')
             ORDER BY audit_date DESC`,
            [clientId]
        ),
        dbGet(
            `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score,
                    bi_score, overall_score, created_at
             FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`,
            [clientId]
        ),
        dbGet(
            `SELECT phases_json, overall_score, analysis_json, generated_at
             FROM client_strategies WHERE client_id = ? ORDER BY generated_at DESC LIMIT 1`,
            [clientId]
        ),
    ]);

    return { adsRows, funnelRows, scores, strategy };
}

// ─── Report builder ───────────────────────────────────────────────────────────

function buildReportText(client, data, weekKey) {
    const { adsRows, funnelRows, scores, strategy } = data;

    // Aggregate ads data
    let totalSpend = 0, totalClicks = 0, totalConversions = 0, totalImpressions = 0;
    const byPlatform = {};
    for (const row of adsRows) {
        totalSpend       += Number(row.spend)       || 0;
        totalClicks      += Number(row.clicks)      || 0;
        totalConversions += Number(row.conversions) || 0;
        totalImpressions += Number(row.impressions) || 0;
        byPlatform[row.platform] = row;
    }
    const roas = totalSpend > 0 ? (totalConversions * 100) / totalSpend : 0; // proxy
    const cpa  = totalConversions > 0 ? totalSpend / totalConversions : 0;
    const ctr  = totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0;

    // Aggregate funnel data
    let totalUsers = 0, totalSessions = 0, totalWebConversions = 0, avgBounce = 0;
    for (const row of funnelRows) {
        totalUsers          += Number(row.users)       || 0;
        totalSessions       += Number(row.sessions)    || 0;
        totalWebConversions += Number(row.conversions) || 0;
        avgBounce           += Number(row.bounce_rate) || 0;
    }
    if (funnelRows.length > 0) avgBounce /= funnelRows.length;

    // Score helpers
    const sc    = scores || {};
    const overall  = Number(sc.overall_score)    || 0;
    const seo      = Number(sc.seo_score)        || 0;
    const gAds     = Number(sc.google_ads_score) || 0;
    const meta     = Number(sc.meta_ads_score)   || 0;
    const analytics= Number(sc.analytics_score)  || 0;

    // Strategy phases
    let phases = {};
    try { phases = JSON.parse(strategy?.phases_json || '{}'); } catch { phases = {}; }
    const strategyText = phases.phase1
        ? `📌 Phase 1 (Next 30 days): ${phases.phase1}`
        : 'Strategy belum tersedia. Jalankan AI Learning untuk generate strategy.';

    // What's working (score >= 70)
    const working = [];
    if (gAds >= 70) working.push(`Google Ads performing well (score ${fN(gAds)}/100, CTR ${fPct(ctr)})`);
    if (meta >= 70) working.push(`Meta Ads menunjukkan ROI positif (score ${fN(meta)}/100)`);
    if (seo  >= 70) working.push(`SEO ranking kuat (score ${fN(seo)}/100, organic users: ${fN(totalUsers * 0.6, 0)})`);
    if (totalWebConversions > 0 && avgBounce < 60) working.push(`Website conversion rate sehat (bounce rate ${fPct(avgBounce)})`);
    if (working.length === 0) working.push('Semua channel dalam tahap stabilisasi — perlu 2-4 minggu lebih untuk melihat tren.');

    // What needs fixing (score < 50 or high CPA)
    const fixing = [];
    if (gAds > 0 && gAds < 50) fixing.push(`Google Ads butuh optimasi (score ${fN(gAds)}/100) — review keyword bidding dan ad copy`);
    if (meta > 0 && meta < 50) fixing.push(`Meta Ads belum optimal (score ${fN(meta)}/100) — test creative baru dan audience lookalike`);
    if (seo  < 40)              fixing.push(`SEO perlu diperkuat (score ${fN(seo)}/100) — tambah konten dan perbaiki on-page`);
    if (cpa > 0 && cpa > 500000) fixing.push(`CPA terlalu tinggi (${fRp(cpa)}) — review landing page dan targeting`);
    if (avgBounce > 70)         fixing.push(`Bounce rate tinggi (${fPct(avgBounce)}) — optimasi page speed dan UX`);
    if (fixing.length === 0)    fixing.push('Tidak ada masalah kritis minggu ini. Pertahankan performa!');

    const now = new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    const lines = [
        `LAPORAN MINGGUAN DIGITAL MARKETING`,
        `Klien: ${client.nama} | Domain: ${client.domain}`,
        `Periode: ${weekKey} | Dibuat: ${now}`,
        ``,
        `════════════════════════════════════════`,
        `📊 1. EXECUTIVE SUMMARY`,
        `════════════════════════════════════════`,
        ``,
        `Overall Performance Score: ${fN(overall)}/100 ${arrow(overall)}`,
        ``,
        `PAID ADVERTISING (7 hari terakhir):`,
        `  • Total Spend      : ${fRp(totalSpend)}`,
        `  • Total Clicks     : ${fN(totalClicks)} (CTR ${fPct(ctr)})`,
        `  • Total Conversions: ${fN(totalConversions)}`,
        `  • CPA (biaya/konversi): ${cpa > 0 ? fRp(cpa) : 'N/A'}`,
        `  • ROAS Proxy       : ${fN(roas, 2)}x`,
        ``,
        byPlatform['google'] || byPlatform['google_ads']
            ? `Google Ads: Spend ${fRp(byPlatform['google']?.spend || byPlatform['google_ads']?.spend || 0)}, Conv ${fN(byPlatform['google']?.conversions || byPlatform['google_ads']?.conversions || 0)}`
            : '  Google Ads: Tidak ada data minggu ini',
        byPlatform['meta'] || byPlatform['facebook']
            ? `Meta Ads  : Spend ${fRp(byPlatform['meta']?.spend || byPlatform['facebook']?.spend || 0)}, Conv ${fN(byPlatform['meta']?.conversions || byPlatform['facebook']?.conversions || 0)}`
            : '  Meta Ads: Tidak ada data minggu ini',
        ``,
        `WEBSITE & ANALYTICS (7 hari terakhir):`,
        `  • Total Users      : ${fN(totalUsers)}`,
        `  • Total Sessions   : ${fN(totalSessions)}`,
        `  • Web Conversions  : ${fN(totalWebConversions)}`,
        `  • Avg Bounce Rate  : ${fPct(avgBounce)}`,
        ``,
        `DIVISION SCORES:`,
        `  SEO         : ${fN(seo)}/100 ${arrow(seo)}`,
        `  Google Ads  : ${fN(gAds)}/100 ${arrow(gAds)}`,
        `  Meta Ads    : ${fN(meta)}/100 ${arrow(meta)}`,
        `  Analytics   : ${fN(analytics)}/100 ${arrow(analytics)}`,
        ``,
        `════════════════════════════════════════`,
        `✅ 2. WHAT'S WORKING`,
        `════════════════════════════════════════`,
        ``,
        ...working.map(w => `• ${w}`),
        ``,
        `════════════════════════════════════════`,
        `🔧 3. WHAT NEEDS FIXING`,
        `════════════════════════════════════════`,
        ``,
        ...fixing.map(f => `• ${f}`),
        ``,
        `════════════════════════════════════════`,
        `🚀 4. STRATEGY MINGGU DEPAN`,
        `════════════════════════════════════════`,
        ``,
        strategyText,
        ``,
        ...(phases.phase2 ? [`📌 Phase 2 (30-60 hari): ${phases.phase2}`, ``] : []),
        ``,
        `────────────────────────────────────────`,
        `Laporan ini dibuat otomatis oleh Agency OS.`,
        `Pertanyaan? Hubungi tim kami.`,
    ];

    return lines.join('\n');
}

// ─── Main: generate report for one client ───────────────────────────────────

async function generateClientReport(client) {
    const weekKey = getWeekKey();
    console.log(`[WeeklyDocReporter] ${client.client_id} (${client.nama}) — ${weekKey}`);

    let docId = null;
    let docUrl = null;
    let error = null;
    let status = 'created';

    try {
        const data = await gatherClientData(client.client_id);

        const reportText = buildReportText(client, data, weekKey);

        // Create or update Google Doc
        const folderId = client.drive_docs_id || client.drive_folder_id || process.env.PORTFOLIO_SUMMARY_FOLDER_ID || '';
        const title = `Weekly Report — ${client.nama} ${weekKey}`;

        if (folderId) {
            try {
                const docFile = await drive.createDoc(title, folderId);
                docId = docFile.id;
                docUrl = `https://docs.google.com/document/d/${docId}`;
                await drive.replaceDoc(docId, reportText);
                console.log(`[WeeklyDocReporter] Doc created: ${docUrl}`);
            } catch (docErr) {
                const failure = classifyDriveArtifactError(docErr);
                if (!failure.external) throw docErr;
                error = failure.message;
                status = 'fallback';
                console.warn(`[WeeklyDocReporter] Doc fallback for ${client.client_id}: ${failure.message}`);
            }
        } else {
            console.warn(`[WeeklyDocReporter] No folder configured for ${client.client_id}, skipping Google Doc creation.`);
        }

        // Log to DB
        await dbRun(
            `INSERT INTO weekly_doc_report_log (client_id, week_key, doc_id, doc_url, status, error)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [client.client_id, weekKey, docId, docUrl, status, error]
        );

        // Send alert (Telegram/notification)
        const alertLines = [
            `📊 *Laporan Mingguan ${client.nama}* (${weekKey})`,
            `Domain: ${client.domain}`,
            `Overall Score: ${fN(Number((await dbGet(`SELECT overall_score FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`, [client.client_id]))?.overall_score || 0))}/100`,
            docUrl ? `🔗 Doc: ${docUrl}` : null,
            !docUrl && error ? `⚠️ Artifact fallback: ${error}` : null,
        ].filter(Boolean);

        const alertMsg = alertLines.join('\n');

        await sendAlert('INFO', 'WEEKLY_DOC_REPORT', client.client_id, alertMsg);

        await logDecisionAudit({
            clientId: client.client_id,
            decisionType: 'weekly_doc_report',
            reportType: 'weekly',
            decisionPayload: { weekKey, docId, docUrl, error },
            skillExpected: 'marketing-analytics,google-docs-skill',
            skillUsed: docId ? 'marketing-analytics,google-docs-skill' : 'marketing-analytics,google-docs-skill',
            complianceStatus: docId ? 'ok' : 'fallback',
            fallbackUsed: !docId,
            confidenceScore: 0.9,
        });

        return { clientId: client.client_id, weekKey, docId, docUrl, status, error };

    } catch (err) {
        error = err.message;
        console.error(`[WeeklyDocReporter] ❌ ${client.client_id}:`, err.message);

        await dbRun(
            `INSERT INTO weekly_doc_report_log (client_id, week_key, doc_id, doc_url, status, error)
             VALUES (?, ?, NULL, NULL, 'error', ?)`,
            [client.client_id, weekKey, error]
        ).catch(() => {});

        return { clientId: client.client_id, weekKey, docId: null, docUrl: null, status: 'error', error };
    }
}

// ─── Main runner ─────────────────────────────────────────────────────────────

async function runWeeklyDocReporter(targetClientId = null) {
    await ensureReportLog();

    const whereClause = targetClientId
        ? `WHERE client_id = ?  AND status = 'active'`
        : `WHERE status = 'active'`;
    const params = targetClientId ? [targetClientId] : [];

    const clients = await dbAll(
        `SELECT client_id, nama, domain, drive_folder_id, drive_docs_id FROM clients ${whereClause} ORDER BY client_id`,
        params
    );

    if (clients.length === 0) {
        console.log('[WeeklyDocReporter] No active clients found.');
        return [];
    }

    console.log(`[WeeklyDocReporter] Processing ${clients.length} client(s)...`);

    const results = [];
    for (const client of clients) {
        const result = await generateClientReport(client);
        results.push(result);
        // Brief pause between clients to avoid Drive API throttling
        if (clients.length > 1) await new Promise(r => setTimeout(r, 2000));
    }

    const ok = results.filter(r => r.status === 'created').length;
    const fallback = results.filter(r => r.status === 'fallback').length;
    const err = results.filter(r => r.status === 'error').length;
    console.log(`[WeeklyDocReporter] Done: ${ok} created, ${fallback} fallback, ${err} errors`);

    return results;
}

module.exports = { runWeeklyDocReporter, generateClientReport };

// ─── CLI entrypoint ──────────────────────────────────────────────────────────

if (require.main === module) {
    const targetClientId = process.argv[2] || null;
    const WORKER = 'weekly-doc-reporter';
    runWeeklyDocReporter(targetClientId)
        .then(async results => {
            console.log('[WeeklyDocReporter] Results:', JSON.stringify(results, null, 2));
            await updateWorkerStatus(WORKER, 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async err => {
            console.error('[WeeklyDocReporter] Fatal:', err.message);
            await updateWorkerStatus(WORKER, 'error', err.message).catch(() => {});
            process.exit(1);
        });
}
