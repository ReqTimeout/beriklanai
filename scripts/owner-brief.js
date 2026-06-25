// scripts/owner-brief.js
// Owner Brief (Telegram) + Client WA Brief via wacli
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { formatJsonWithPhi } = require('./openrouter-client');
const { getDashboardUrlForClient } = require('./utils/runtime-targets');
const {
  formatClientMorningBrief,
  formatClientEveningBrief,
  formatOwnerMorningBrief,
  formatOwnerEveningBrief,
  buildUpgradeMorningBrief,
  buildUpgradeEveningBrief,
} = require('./middleware/copywriting-formatter');

// Also import work plan generator
const { runWorkPlanGenerator } = require('./work-plan-generator');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WACLI = '/root/go/bin/wacli';
const RAG_BASE = path.join(__dirname, '..', 'memory', 'clients');

// ────────────────────────────────────────────────────────────
// DB helpers (fresh connection per call to avoid long-lived
// handle across cron cycles)
// ────────────────────────────────────────────────────────────
function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
    return db;
}

function all(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function get(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

// ────────────────────────────────────────────────────────────
// Utilities
// ────────────────────────────────────────────────────────────
function parseServices(raw) {
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed.map((s) => String(s).trim().toLowerCase()).filter(Boolean) : [];
    } catch {
        return String(raw || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
}

function hasService(client, name) {
    return Array.isArray(client.activeServices) && client.activeServices.includes(name);
}

function fmtRp(n) {
    return 'Rp ' + Math.round(Number(n || 0)).toLocaleString('id-ID');
}

function todayDate() {
    return new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
}

function getClientDashboardUrl(client) {
    return getDashboardUrlForClient(client);
}

function summarizeMarketingForWA(message, maxChars = 3000) {
    // WhatsApp handles long messages well. NO truncation.
    // "Ringkasan dipadatkan..." placeholder MUST NEVER appear.
    const clean = String(message || '')
        .replace(/\r/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (!clean) return 'Tidak ada data brief hari ini.';
    return clean;
}

function fmtPct(n) {
    const value = Number(n || 0);
    if (!value) return '0%';
    return `${value.toFixed(1)}%`;
}

function fmtAvgStay(seconds) {
    const s = Math.round(Number(seconds || 0));
    if (s <= 0) return 'minus';
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}m ${rem}s`;
}

function getSeoHealthStatus(seoData) {
    const indexed = Number(seoData?.indexedCount || 0);
    const avgPos = Number(seoData?.avgPosition || 0);
    const bounce = Number(seoData?.bounceRate || 0);

    if (indexed > 0 && avgPos > 0 && avgPos <= 20 && bounce > 0 && bounce <= 70) {
        return '🟢 GOOD';
    }
    if ((indexed === 0 && avgPos >= 50) || bounce >= 85) {
        return '🔴 CRITICAL';
    }
    return '🟡 WARNING';
}

function getDivisionFromWorker(action = {}) {
    const worker = String(action.delegated_worker || '').toLowerCase();
    const area = String(action.action_area || '').toLowerCase();

    if (worker.includes('seo') || area.includes('seo') || area.includes('content')) {
        return {
            label: 'Divisi SEO',
            target: 'target konten terbit konsisten setiap hari sesuai prioritas keyword bisnis.',
        };
    }
    if (worker.includes('gsc') || area.includes('gsc') || area.includes('index')) {
        return {
            label: 'Divisi Google Visibility',
            target: 'target percepatan index halaman prioritas agar cepat tampil di Google.',
        };
    }
    if (worker.includes('backlink') || area.includes('backlink')) {
        return {
            label: 'Divisi Backlink',
            target: 'target pertumbuhan backlink berkualitas untuk dorong authority website.',
        };
    }
    if (worker.includes('ads') || area.includes('ads')) {
        return {
            label: 'Divisi Ads',
            target: 'target optimasi iklan harian agar konversi naik dan biaya lebih efisien.',
        };
    }
    if (area.includes('ui') || area.includes('ux') || area.includes('landing')) {
        return {
            label: 'Divisi Optimasi Website',
            target: 'target perbaikan halaman agar pengunjung lebih mudah menjadi leads/penjualan.',
        };
    }

    return {
        label: 'Divisi Growth',
        target: 'target eksekusi optimasi prioritas harian berbasis performa terbaru.',
    };
}

async function getSeoNotificationData(db, clientId) {
    const [seo, pub, bl, funnel] = await Promise.all([
        get(
            db,
            `SELECT COUNT(*) AS total_keywords,
                    SUM(CASE WHEN status='indexed' THEN 1 ELSE 0 END) AS indexed_count,
                    AVG(CASE WHEN gsc_position > 0 THEN gsc_position END) AS avg_position
             FROM keywords
             WHERE client_id = ?`,
            [clientId]
        ),
        get(
            db,
            `SELECT COUNT(*) AS artikel_tayang
             FROM keywords
             WHERE client_id = ?
               AND date(COALESCE(published_at, created_at)) = date('now')
               AND status IN ('published','indexed')`,
            [clientId]
        ),
        get(
            db,
            `SELECT COUNT(*) AS backlink_total
             FROM backlink_submissions
             WHERE client_id = ?`,
            [clientId]
        ),
        get(
            db,
            `SELECT conversions, avg_duration_seconds, bounce_rate
             FROM daily_funnel_audit
             WHERE client_id = ?
             ORDER BY audit_date DESC
             LIMIT 1`,
            [clientId]
        ),
    ]);

    return {
        artikelTayang: Number(pub?.artikel_tayang || 0),
        indexedCount: Number(seo?.indexed_count || 0),
        avgPosition: Number(seo?.avg_position || 0),
        backlinkTotal: Number(bl?.backlink_total || 0),
        conversions: Number(funnel?.conversions || 0),
        avgDurationSeconds: Number(funnel?.avg_duration_seconds || 0),
        bounceRate: Number(funnel?.bounce_rate || 0),
    };
}

function getClientDataNeeds(client, metrics) {
    const needs = [];
    if (hasService(client, 'google-ads')) {
        if (!client.google_ads_customer_id) needs.push('Google Ads Customer ID belum terhubung');
        if (!client.ga4_property_id) needs.push('GA4 Property ID belum terhubung untuk atribusi konversi');
        if (Number(metrics?.ads24h?.impressions || 0) === 0 && Number(metrics?.ads24h?.clicks || 0) === 0) {
            needs.push('Data Ads harian belum masuk (tayangan/klik)');
        }
    }
    if (hasService(client, 'seo') && !client.gsc_site_url) {
        needs.push('GSC Site URL belum terhubung');
    }
    if ((hasService(client, 'analytics') || hasService(client, 'ga4')) && !client.ga4_property_id) {
        needs.push('GA4 Property ID belum terhubung untuk data funnel');
    }
    return needs.slice(0, 2);
}

function parseJsonArraySafe(raw) {
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function getBriefWindowSqlExpr(mode = 'yesterday') {
    const normalized = String(mode || '').toLowerCase();
    return normalized === 'morning' || normalized === 'yesterday'
        ? "date('now','localtime','-1 day')"
        : "date('now','localtime')";
}

function formatC7ImpactLine(summary = {}) {
    const evidence = Number(summary.beforeAfterEvidenceCount || 0);
    if (evidence <= 0) {
        return 'belum tervalidasi (evidence before/after belum tersedia)';
    }
    return `${Number(summary.improvedCount || 0)} improved, ${Number(summary.degradedCount || 0)} degraded, ${Number(summary.noChangeCount || 0)} stable (${evidence} evidence)`;
}

function formatC7OwnerLines(summary = {}) {
    const windowLabel = summary.window === 'today' ? 'hari ini' : 'kemarin';
    const winningClaim = summary.winningClaimAllowed
        ? 'boleh ditampilkan dengan evidence.'
        : 'diblok sampai evidence before/after tersedia.';
    return [
        `🧪 C7 Snapshot (${windowLabel})`,
        `• Critical issues: ${Number(summary.criticalIssues || 0)}`,
        `• Approved actions: ${Number(summary.approvedActions || 0)}`,
        `• Impact ${windowLabel}: ${formatC7ImpactLine(summary)}`,
        `• Winning claim: ${winningClaim}`,
    ].join('\n');
}

async function getC7BriefingSummary(db, clientId, mode = 'yesterday') {
    const cid = String(clientId || '').trim();
    const windowExpr = getBriefWindowSqlExpr(mode);
    const normalized = String(mode || '').toLowerCase();
    const summary = {
        window: normalized === 'morning' || normalized === 'yesterday' ? 'yesterday' : 'today',
        criticalIssues: 0,
        approvedActions: 0,
        beforeAfterEvidenceCount: 0,
        improvedCount: 0,
        degradedCount: 0,
        noChangeCount: 0,
        avgDeltaPct: 0,
        winningClaimAllowed: false,
    };
    if (!cid) return summary;

    const diagnosisRows = await all(
        db,
        `SELECT overall_status, issues_json
         FROM campaign_diagnosis
         WHERE client_id = ?
           AND date(diagnosed_at) = ${windowExpr}
         ORDER BY datetime(diagnosed_at) DESC
         LIMIT 60`,
        [cid]
    );

    let criticalIssues = 0;
    for (const row of diagnosisRows) {
        const issues = parseJsonArraySafe(row?.issues_json);
        if (issues.length > 0) {
            const criticalFromIssues = issues.filter((it) => String(it?.severity || '').toLowerCase() === 'critical').length;
            criticalIssues += criticalFromIssues;
            if (criticalFromIssues === 0 && String(row?.overall_status || '').toLowerCase() === 'critical') {
                criticalIssues += 1;
            }
            continue;
        }
        if (String(row?.overall_status || '').toLowerCase() === 'critical') {
            criticalIssues += 1;
        }
    }

    const approvedRow = await get(
        db,
        `SELECT COUNT(*) AS approved_actions
         FROM strategy_action_queue
         WHERE client_id = ?
           AND report_type LIKE 'c7-%'
           AND approval_status = 'approved'
           AND date(COALESCE(approved_at, approval_requested_at, created_at)) = ${windowExpr}`,
        [cid]
    );

    const impactRow = await get(
        db,
        `SELECT
           SUM(CASE WHEN metric_value_before IS NOT NULL AND metric_value_after IS NOT NULL THEN 1 ELSE 0 END) AS evidence_count,
           SUM(CASE WHEN metric_status = 'improved' THEN 1 ELSE 0 END) AS improved_count,
           SUM(CASE WHEN metric_status = 'degraded' THEN 1 ELSE 0 END) AS degraded_count,
           SUM(CASE WHEN metric_status = 'no_change' THEN 1 ELSE 0 END) AS no_change_count,
           AVG(CASE WHEN metric_value_before IS NOT NULL AND metric_value_after IS NOT NULL THEN metric_delta_pct END) AS avg_delta_pct
         FROM strategy_action_queue
         WHERE client_id = ?
           AND report_type LIKE 'c7-%'
           AND status IN ('done', 'failed', 'dead_letter')
           AND date(COALESCE(metric_checked_at, worker_completed_at, last_run_at, updated_at, created_at)) = ${windowExpr}`,
        [cid]
    );

    summary.criticalIssues = criticalIssues;
    summary.approvedActions = Number(approvedRow?.approved_actions || 0);
    summary.beforeAfterEvidenceCount = Number(impactRow?.evidence_count || 0);
    summary.improvedCount = Number(impactRow?.improved_count || 0);
    summary.degradedCount = Number(impactRow?.degraded_count || 0);
    summary.noChangeCount = Number(impactRow?.no_change_count || 0);
    summary.avgDeltaPct = Number(impactRow?.avg_delta_pct || 0);
    summary.winningClaimAllowed = summary.beforeAfterEvidenceCount > 0;

    return summary;
}

// ────────────────────────────────────────────────────────────
// RAG: read latest analysis summary from file cache
// ────────────────────────────────────────────────────────────
function readRagSummary(domain) {
    const candidates = [
        path.join(RAG_BASE, domain, 'analysis-daily.md'),
        path.join(RAG_BASE, domain, 'analysis.md'),
    ];
    for (const p of candidates) {
        if (fs.existsSync(p)) {
            const content = fs.readFileSync(p, 'utf8').trim();
            // Return first 600 chars (enough for AI context, not too long for WA)
            return content.slice(0, 600) || null;
        }
    }
    return null;
}

// ────────────────────────────────────────────────────────────
// WA send via wacli CLI
// ────────────────────────────────────────────────────────────
function sendWA(phone, message) {
    const normalized = String(phone || '').replace(/[^0-9]/g, '');
    if (!normalized || normalized.length < 8 || /x/i.test(String(phone || ''))) {
        console.warn(`[WA] Skipped – invalid phone: ${phone}`);
        return 'skipped';
    }
    // Escape double-quotes in message for shell safety
    const safeMessage = summarizeMarketingForWA(message, 700);
    const escaped = safeMessage.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/`/g, '\\`').replace(/\$/g, '\\$');
    try {
        execSync(`${WACLI} send text --to "${normalized}" --message "${escaped}"`, {
            timeout: 15000,
            stdio: 'pipe',
        });
        console.log(`[WA] Sent to ${normalized}`);
        return 'sent';
    } catch (err) {
        console.error(`[WA] Failed to send to ${normalized}: ${err.message}`);
        return 'failed';
    }
}

// ────────────────────────────────────────────────────────────
// Metrics fetch
// ────────────────────────────────────────────────────────────
async function getClientMetrics(db, client) {
    let kpiTargets = {};
    try {
        kpiTargets = JSON.parse(client?.kpi_targets || '{}') || {};
    } catch (_) {
        kpiTargets = {};
    }

    // Get ads_briefing strategic insights (most recent)
    const adsBriefingRaw = await get(db, `
        SELECT data_json FROM ads_briefing 
        WHERE client_id = ? 
        ORDER BY brief_date DESC LIMIT 1
    `, [client.client_id]);
    
    let adsStrategic = null;
    if (adsBriefingRaw?.data_json) {
        try {
            adsStrategic = JSON.parse(adsBriefingRaw.data_json);
        } catch(e) {}
    }

    const [
        keywordStats,
        ads24h,
        adsTodayStats,
        analyticsYesterday,
        analyticsToday,
        analyticsPrev,
        pubToday,
        pubYesterday,
        latestDivisionScore,
        weekAgoDivisionScore,
    ] = await Promise.all([
        get(
            db,
            `SELECT
                SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
                COUNT(*) AS total,
                SUM(CASE WHEN CAST(gsc_position AS REAL) > 0 AND CAST(gsc_position AS REAL) <= 10 THEN 1 ELSE 0 END) AS page1
             FROM keywords WHERE client_id = ?`,
            [client.client_id]
        ),
        get(db, `SELECT SUM(COALESCE(spend,0)) AS spend, SUM(COALESCE(conversions,0)) AS conv, SUM(COALESCE(clicks,0)) AS clicks, SUM(COALESCE(impressions,0)) AS impressions FROM ads_snapshots WHERE client_id = ? AND date(timestamp) = date('now', '-1 day')`, [client.client_id]),
        get(db, `SELECT SUM(COALESCE(spend,0)) AS spend, SUM(COALESCE(conversions,0)) AS conv, SUM(COALESCE(clicks,0)) AS clicks, SUM(COALESCE(impressions,0)) AS impressions FROM ads_snapshots WHERE client_id = ? AND date(timestamp) = date('now')`, [client.client_id]),
        get(db, `SELECT users, sessions, conversions, bounce_rate, organic_users, paid_users FROM daily_funnel_audit WHERE client_id = ? AND date(audit_date) = date('now', '-1 day') LIMIT 1`, [client.client_id]),
        get(db, `SELECT users, sessions, conversions, bounce_rate FROM daily_funnel_audit WHERE client_id = ? AND date(audit_date) = date('now') LIMIT 1`, [client.client_id]),
        get(db, `SELECT users, sessions, conversions, bounce_rate, organic_users, paid_users FROM daily_funnel_audit WHERE client_id = ? AND date(audit_date) = date('now', '-2 day') LIMIT 1`, [client.client_id]),
        get(db, `SELECT COUNT(*) AS cnt FROM keywords WHERE client_id = ? AND date(COALESCE(published_at, created_at)) = date('now') AND status IN ('published','indexed')`, [client.client_id]),
        get(db, `SELECT COUNT(*) AS cnt FROM keywords WHERE client_id = ? AND date(COALESCE(published_at, created_at)) = date('now', '-1 day') AND status IN ('published','indexed')`, [client.client_id]),
        get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`, [client.client_id]),
        get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? AND datetime(created_at) <= datetime('now', '-7 days') ORDER BY datetime(created_at) DESC LIMIT 1`, [client.client_id]),
    ]);

    const fallbackPrevDivisionScore = !weekAgoDivisionScore
        ? await get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1 OFFSET 1`, [client.client_id])
        : null;

    const prevScore = weekAgoDivisionScore || fallbackPrevDivisionScore || latestDivisionScore || {};

    return {
        keywordStats: keywordStats || { pending: 0, total: 0, page1: 0 },
        ads24h: ads24h || { spend: 0, conv: 0 },
        adsToday: adsTodayStats || { spend: 0, conv: 0, clicks: 0 },
        analyticsYesterday: analyticsYesterday || null,
        analyticsToday: analyticsToday || null,
        analyticsPrev: analyticsPrev || null,
        pubToday: (pubToday || { cnt: 0 }).cnt,
        pubYesterday: (pubYesterday || { cnt: 0 }).cnt,
        roasCurrent: Number(kpiTargets.roas_current || kpiTargets.roasCurrent || 0),
        divisionScores: {
            current: {
                seo: Number(latestDivisionScore?.seo_score || 0),
                google_ads: Number(latestDivisionScore?.google_ads_score || 0),
                meta_ads: Number(latestDivisionScore?.meta_ads_score || 0),
            },
            previous: {
                seo: Number(prevScore?.seo_score || 0),
                google_ads: Number(prevScore?.google_ads_score || 0),
                meta_ads: Number(prevScore?.meta_ads_score || 0),
            },
        },
        adsStrategic: adsStrategic,
    };
}
async function checkWorkerStatus(db) {
    const workers = await all(db, `SELECT worker_name, status, consecutive_failures, updated_at FROM worker_status ORDER BY worker_name ASC`);
    const issues = workers.filter((w) => w.status === 'error' || (w.consecutive_failures || 0) > 2);
    return { workers_ok: issues.length === 0, issues };
}

// ────────────────────────────────────────────────────────────
// Message formatters (plain text for WA — no HTML)
// ────────────────────────────────────────────────────────────
async function getTodayPlan(db, clientId) {
    const actions = await all(db,
                `SELECT id, action_area, recommendation, delegated_worker
         FROM strategy_action_queue
         WHERE client_id = ?
           AND queue_type = 'worker'
           AND approval_status = 'approved'
           AND status IN ('proposed','running')
         ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
         LIMIT 3`,
        [clientId]
    );
    return actions;
}

// ────────────────────────────────────────────────────────────
// Build actions per service for copywriting formatter (MORNING)
// ────────────────────────────────────────────────────────────
function buildActionsPerService(client, todayActions, metrics) {
    const actions = {
        ads: { plan: '—' },
        website: { plan: '—' },
        seo: { plan: '—' },
    };

    // Map actions to services based on action_area
    if (todayActions && todayActions.length > 0) {
        todayActions.forEach(action => {
            const area = String(action.action_area || '').toLowerCase();
            const rec = (action.recommendation || '').slice(0, 60);

            if (area.includes('ads') || area.includes('google')) {
                actions.ads.plan = rec;
            } else if (area.includes('ui') || area.includes('website') || area.includes('landing')) {
                actions.website.plan = rec;
            } else if (area.includes('seo') || area.includes('content') || area.includes('gsc')) {
                actions.seo.plan = rec;
            }
        });
    }

    // Fallback based on client services
    if (actions.ads.plan === '—' && hasService(client, 'google-ads')) {
        actions.ads.plan = 'Optimasi Google Ads';
    }
    if (actions.website.plan === '—' && (hasService(client, 'ui-ux') || hasService(client, 'landing'))) {
        actions.website.plan = 'Perbaikan landing page';
    }
    if (actions.seo.plan === '—' && hasService(client, 'seo')) {
        actions.seo.plan = 'Publikasi konten SEO';
    }

    return actions;
}

// ────────────────────────────────────────────────────────────
// Build completed actions per service for copywriting formatter (EVENING)
// ────────────────────────────────────────────────────────────
function buildCompletedActionsPerService(client, todayResults, metrics) {
    const actions = {
        ads: { completed: '—' },
        website: { completed: '—' },
        seo: { completed: '—' },
    };

    // Map results to services
    if (todayResults && todayResults.length > 0) {
        todayResults.forEach(result => {
            const area = String(result.action_area || '').toLowerCase();
            const msg = (result.last_result || '').slice(0, 60);

            if (area.includes('ads') || area.includes('google')) {
                actions.ads.completed = msg || 'Bid optimization selesai';
            } else if (area.includes('ui') || area.includes('website') || area.includes('landing')) {
                actions.website.completed = msg || 'Audit landing page selesai';
            } else if (area.includes('seo') || area.includes('content') || area.includes('gsc')) {
                actions.seo.completed = msg || 'Konten SEO dipublikasikan';
            }
        });
    }

    return actions;
}

// NOTE: duplicate helper definitions removed to prevent overrides.

function sanitizeClientText(text, maxLen = 45) {
    if (!text) return '';
    let s = String(text).replace(/REVIEW NEEDED:/gi, '').replace(/AUTO - /gi, '').trim();
    const sentences = s.split(/[.!?]/);
    s = sentences[0].trim();
    if (s.length > maxLen) {
        s = s.substring(0, maxLen - 3) + '...';
    }
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatActionForClient(action, mode) {
    const div = getDivisionFromWorker(action).label;
    const sourceText = mode === 'done' 
        ? (action.last_result || action.recommendation || 'selesai dieksekusi')
        : (action.recommendation || action.last_result || 'penjadwalan rutin');
    
    // Extremely brief text
    let text = String(sourceText).replace(/REVIEW NEEDED:/gi, '').replace(/AUTO - /gi, '').trim().split('.')[0];
    let words = text.split(' ').filter(w => w.trim());
    text = words.slice(0, 6).join(' ');
    
    return `- ${div}: ${text.charAt(0).toUpperCase() + text.slice(1)}`;
}

// fmtRp already defined above

function formatMorningWA(client, metrics, ragSnippet, todayActions, seoData) {
    const nama = client.nama || client.domain || 'Client';
    const dateOpts = { day: 'numeric', month: 'short' };
    const dateStr = new Date(Date.now() - 86400000).toLocaleDateString('id-ID', dateOpts);

    const spend = Number(metrics.ads24h?.spend || 0);
    const conv = Number(metrics.ads24h?.conv || 0);
    const cpa = conv > 0 ? `Rp ${Math.round(spend / conv).toLocaleString('id-ID')}` : '-';
    const users = Number(metrics.analyticsYesterday?.users || 0);
    const bounce = Number(metrics.analyticsYesterday?.bounceRate || 0).toFixed(0);
    const rankMsg = Number(seoData?.indexedCount || 0) > 0 ? `${seoData.indexedCount} keyword di halaman 1 Google` : 'Sedang proses indexing';

    const lines = [];
    lines.push(`Pagi, ${nama}! 🌅\n`);
    lines.push(`Kemarin (${dateStr}):`);
    
    if (hasService(client, 'google-ads')) {
        lines.push(`✓ Iklan: ${spend ? fmtRp(spend) : 'Rp 0'}, ${conv} konversi (CPA: ${cpa})`);
    } else {
        lines.push(`✓ Iklan: -`);
    }
    
    if (hasService(client, 'analytics') || hasService(client, 'ga4')) {
        lines.push(`✓ Traffic: ${users} pengunjung, Bounce: ${bounce}%`);
    } else {
        lines.push(`✓ Traffic: -`);
    }
    
    if (hasService(client, 'seo')) {
        lines.push(`✓ Rank: ${rankMsg}`);
    } else {
        lines.push(`✓ Rank: -`);
    }

    lines.push('\nRencana Hari Ini:');
    
    if (todayActions && todayActions.length > 0) {
        todayActions.slice(0, 3).forEach((action) => {
            lines.push(formatActionForClient(action, 'plan'));
        });
    } else {
        lines.push('- Fokus pemantauan rutin harian');
    }

    lines.push('\nTanya apapun? Reply chat ini!');
    return lines.join('\n');
}

function calculateDailyScore(metrics, todayResults) {
    let score = 5.0; // Baseline
    
    // Ads factor
    if (metrics.adsToday?.spend > 0) {
        if (metrics.adsToday?.conv > 0) score += 2.0; // Good!
        else score -= 0.5; // Spent money, no conv
    }

    // Traffic factor
    if (metrics.analyticsToday?.users > 0) {
        score += 1.0;
    }

    // Execution factor
    if (todayResults && todayResults.length > 0) {
        score += 1.0 + (Math.min(todayResults.length, 3) * 0.2); // Up to +1.6
    }
    
    // Cap at 9.8 maximum for realism, floor at 3.0
    score = Math.min(Math.max(score, 3.0), 9.8);
    
    let emoji = '🟢 Excellent';
    if (score < 6) emoji = '🔴 Perlu Perbaikan';
    else if (score < 8) emoji = '🟡 Good';

    return `${score.toFixed(1)}/10 (${emoji})`;
}

function formatEveningWA(client, metrics, ragSnippet, todayResults, nextSteps, seoData) {
    const nama = client.nama || client.domain || 'Client';
    const dateOpts = { day: 'numeric', month: 'short' };
    const dateStr = new Date().toLocaleDateString('id-ID', dateOpts);

    const spend = Number(metrics.adsToday?.spend || 0);
    const conv = Number(metrics.adsToday?.conv || 0);
    const cpa = conv > 0 ? `Rp ${Math.round(spend / conv).toLocaleString('id-ID')}` : '-';
    const users = Number(metrics.analyticsToday?.users || 0);
    const bounce = Number(metrics.analyticsToday?.bounceRate || 0).toFixed(0);
    const rankMsg = Number(seoData?.indexedCount || 0) > 0 ? `${seoData.indexedCount} keyword naik ke halaman 1 Google` : 'Sedang proses sinkronisasi ranking';

    const lines = [];
    lines.push(`Sore, ${nama}! 🌇\n`);
    lines.push(`Hari Ini (${dateStr}):`);
    
    if (hasService(client, 'google-ads')) {
        lines.push(`✓ Iklan: ${spend ? fmtRp(spend) : 'Rp 0'}, ${conv} konversi (CPA: ${cpa})`);
    } else {
        lines.push(`✓ Iklan: -`);
    }
    
    if (hasService(client, 'analytics') || hasService(client, 'ga4')) {
        lines.push(`✓ Traffic: ${users} pengunjung, Bounce: ${bounce}%`);
    } else {
        lines.push(`✓ Traffic: -`);
    }
    
    if (hasService(client, 'seo')) {
        lines.push(`✓ Rank: ${rankMsg}`);
    } else {
        lines.push(`✓ Rank: -`);
    }

    lines.push('\nHasil Hari Ini:');
    
    if (todayResults && todayResults.length > 0) {
        const uniqueDivs = new Set();
        todayResults.forEach((action) => {
            const formatted = formatActionForClient(action, 'done');
            if (!uniqueDivs.has(formatted)) {
                lines.push(formatted.replace(/^-/, '✓'));
                uniqueDivs.add(formatted);
            }
        });
        if (lines.length > 10) lines.length = 10; // Cap
    } else {
        lines.push('✓ Semua pemantauan selesai.');
    }

    const dailyScore = calculateDailyScore(metrics, todayResults);
    lines.push(`\nScore Hari Ini: ${dailyScore}`);
    return lines.join('\n');
}

// ────────────────────────────────────────────────────────────
async function runClientWABrief(mode = 'morning', options = {}) {
    const db = openDb();
    const forcedTestTo = String(options.testTo || process.env.OPENCLAW_TEST_WA_TO || '').replace(/[^0-9]/g, '');
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    const clientDispatchRows = [];
    const fallback = { sent: 0, failed: 0, skipped: 0 };

    try {
        const clients = await all(db, `SELECT * FROM clients WHERE status = 'active'`);

        for (const client of clients) {
            client.activeServices = parseServices(client.layanan);
            const metrics = await getClientMetrics(db, client);

            try {
                const phone = forcedTestTo || String(client.telegram_chat_id || '').replace(/[^0-9]/g, '');
                if (!phone || phone.length < 8 || (!forcedTestTo && /x/i.test(String(client.telegram_chat_id || '')))) {
                    skipped += 1;
                    clientDispatchRows.push({
                        clientId: client.client_id,
                        domain: client.domain,
                        status: 'skipped',
                        reason: 'invalid_wa_target',
                    });
                    console.log(`[WA-Brief] ${mode} → ${client.nama}: skipped (invalid target)`);
                    continue;
                }

                let message;

                if (mode === 'morning') {
                    // Get today's actions from strategy queue + work plan queue
                    const [todayActions, nextStepsRaw, pendingApprovals, c7Summary, workPlanRows] = await Promise.all([
                        getTodayPlan(db, client.client_id),
                        getNextSteps(db, client.client_id),
                        getPendingApprovals(db, client.client_id),
                        getC7BriefingSummary(db, client.client_id, 'yesterday'),
                        getWorkPlanRows(db, client.client_id),
                    ]);
                    const plannedIds = new Set((todayActions || []).map((row) => row?.id).filter(Boolean));
                    const nextSteps = (nextStepsRaw || []).filter((row) => !plannedIds.has(row?.id)).slice(0, 2);

                    // Skip truly empty configs
                    if ((client.activeServices || []).length === 0 && (todayActions || []).length === 0 && (workPlanRows || []).length === 0) {
                        skipped += 1;
                        clientDispatchRows.push({
                            clientId: client.client_id,
                            domain: client.domain,
                            status: 'skipped',
                            reason: 'empty_config',
                        });
                        continue;
                    }

                    // Use new BRIEF-UPGRADE.MD v2 template (with work plan integration)
                    message = buildUpgradeMorningBrief(
                        { client_id: client.client_id, nama: client.nama || client.domain, domain: client.domain, activeServices: client.activeServices, layanan: client.layanan },
                        metrics,
                        {
                            planRows: todayActions,
                            workPlanRows: workPlanRows,
                            nextRows: nextSteps,
                            pendingApprovalRows: pendingApprovals,
                            pendingApprovalCount: pendingApprovals.length,
                            topRecommendation: pendingApprovals[0]?.recommendation || todayActions[0]?.recommendation || nextSteps[0]?.recommendation || '',
                            c7Summary,
                            dashboardUrl: getClientDashboardUrl(client),
                        },
                        'client_morning_upgrade'
                    );
                } else {
                    // Evening: completed actions + work completion log
                    const [todayResults, nextSteps, pendingApprovals, c7Summary, completionLog, workPlanRows] = await Promise.all([
                        getTodayResults(db, client.client_id),
                        getNextSteps(db, client.client_id),
                        getPendingApprovals(db, client.client_id),
                        getC7BriefingSummary(db, client.client_id, 'yesterday'),
                        getCompletionLog(db, client.client_id),
                        getWorkPlanRows(db, client.client_id),
                    ]);

                    // Skip truly empty configs
                    if ((client.activeServices || []).length === 0 && (todayResults || []).length === 0 && (nextSteps || []).length === 0 && (completionLog || []).length === 0) {
                        skipped += 1;
                        continue;
                    }

                    // Use new BRIEF-UPGRADE.MD v2 template (with verification integration)
                    message = buildUpgradeEveningBrief(
                        { client_id: client.client_id, nama: client.nama || client.domain, domain: client.domain, activeServices: client.activeServices, layanan: client.layanan },
                        metrics,
                        {
                            doneRows: todayResults,
                            nextRows: nextSteps,
                            completionLog: completionLog,
                            workPlanRows: workPlanRows,
                            pendingApprovalRows: pendingApprovals,
                            pendingApprovalCount: pendingApprovals.length,
                            topRecommendation: pendingApprovals[0]?.recommendation || nextSteps[0]?.recommendation || todayResults[0]?.recommendation || '',
                            c7Summary,
                            dashboardUrl: getClientDashboardUrl(client),
                        },
                        'client_evening_upgrade'
                    );
                }

                // Truncate to WA limit if needed
                const compact = message.length > 1000 ? message.slice(0, 997) + '...' : message;

                // Send to WhatsApp
                const state = sendWA(phone, compact);
                if (state === 'sent') sent += 1;
                else if (state === 'failed') failed += 1;
                else skipped += 1;

                clientDispatchRows.push({
                    clientId: client.client_id,
                    domain: client.domain,
                    status: state,
                    target: phone,
                });

                console.log(`[WA-Brief] ${mode} → ${client.nama}: ${state}`);
            } catch (err) {
                console.error(`[WA-Brief] Error sending to ${client.nama}:`, err.message);
                failed += 1;
                clientDispatchRows.push({
                    clientId: client.client_id,
                    domain: client.domain,
                    status: 'failed',
                    reason: String(err?.message || 'unknown error').slice(0, 200),
                });
            }
        }

        console.log(`[WA-Brief] ${mode}: sent=${sent} failed=${failed} skipped=${skipped}`);
        
        // Alert owner to Telegram
        await sendAlert('INFO', 'WA_BRIEF_SUMMARY', 'System',
            `📱 WA Brief ${mode}: ✅ ${sent} sent | ❌ ${failed} failed | ⏭️ ${skipped} skipped${forcedTestTo ? ` | 🧪 test ${forcedTestTo}` : ''}`);

        return {
            status: 'success',
            mode,
            sent,
            failed,
            skipped,
            clients: clientDispatchRows,
            fallback,
        };
    } finally {
        db.close();
    }
}

// ───────────────────────────────────────────────────────────
// Owner Telegram brief — SEPARATE message per client
// ───────────────────────────────────────────────────────────-
async function runOwnerBrief(mode = 'morning', _options = {}) {
    const db = openDb();
    let sent = 0;
    let skipped = 0;

    try {
        const clients = await all(db, `SELECT * FROM clients WHERE status = 'active'`);

        for (const client of clients) {
            client.activeServices = parseServices(client.layanan);
            const [metrics, c7Summary] = await Promise.all([
                getClientMetrics(db, client),
                getC7BriefingSummary(db, client.client_id, 'yesterday'),
            ]);

            const hasNoData = metrics.keywordStats.total === 0 && metrics.ads24h.spend === 0 && !metrics.analyticsYesterday;
            const hasServices = hasService(client, 'google-ads') || hasService(client, 'seo') || hasService(client, 'analytics');
            
            // Skip if no data AND no services - otherwise send message (even if empty)
            if (hasNoData && !hasServices) {
                skipped += 1;
                continue;
            }

            let message = '';
            const header = mode === 'morning' ? '🌅 <b>BRIEF PAGI</b>' : '🌇 <b>BRIEF SORE</b>';
            message += `${header}\n\n`;
            message += `🏢 <b>${client.nama}</b>\n`;
            message += `━━━━━━━━━━━━━━━━━━━━━━\n`;

            // If no data but has services configured - show alert!
            if (hasNoData && hasServices) {
                message += `⚠️ <b>DATA KOSONG</b>\n\n`;
                
                if (hasService(client, 'google-ads')) {
                    message += `• Google Ads: <b>terkonfigurasi tapi tidak ada data</b>\n`;
                    message += `  → Cek credential atau tunggu sync berikutnya\n`;
                }
                if (hasService(client, 'seo')) {
                    message += `• SEO: <b>terkonfigurasi tapi tidak ada data</b>\n`;
                    message += `  → Cek keyword tracking atau sitemap\n`;
                }
                if (hasService(client, 'analytics')) {
                    message += `• Analytics: <b>terkonfigurasi tapi tidak ada data</b>\n`;
                    message += `  → Cek GA4 tracking code\n`;
                }
                
                message += `\n💡 <b>ACTION:</b> Setup atau sync data untuk client ini\n`;
                message += `\n${formatC7OwnerLines(c7Summary)}\n`;
            } else {
                // Normal morning message with data
                if (mode === 'morning') {
                    // Yesterday metrics
                    const parts = [];
                    if (hasService(client, 'google-ads') && metrics.ads24h.spend > 0) {
                        parts.push(`Ads ${fmtRp(metrics.ads24h.spend)} · ${metrics.ads24h.conv} conv`);
                    }
                    if (metrics.analyticsYesterday?.sessions > 0) {
                        parts.push(`Traffic ${metrics.analyticsYesterday.users} user`);
                    }
                    if (parts.length > 0) message += `📊 ${parts.join(' | ')}\n`;
                    message += `\n${formatC7OwnerLines(c7Summary)}\n`;

                    // Strategic insights from ads_briefing
                    if (metrics.adsStrategic) {
                        const s = metrics.adsStrategic;
                        
                        // Winning campaigns
                        if (s.winning_campaigns && s.winning_campaigns.length > 0) {
                            if (c7Summary.winningClaimAllowed) {
                                message += `\n🔥 WINNING:\n`;
                                s.winning_campaigns.forEach(c => {
                                    message += `• ${c.name}: ${c.insight}\n`;
                                });
                            } else {
                                message += `\n🚫 WINNING CLAIM DIBLOK:\n`;
                                message += `• Evidence before/after C7 belum tersedia untuk validasi klaim winning.\n`;
                            }
                        }
                        
                        // Losing campaigns
                        if (s.losing_campaigns && s.losing_campaigns.length > 0) {
                            message += `\n❌ UNDERPERFORMING:\n`;
                            s.losing_campaigns.forEach(c => {
                                message += `• ${c.name}: ${c.insight}\n`;
                            });
                        }
                        
                        // Recommendations
                        if (s.recommendations && s.recommendations.length > 0) {
                            message += `\n💡 ${s.recommendations.join('\n💡 ')}\n`;
                        }
                    }

                    const plan = await getTodayPlan(db, client.client_id);
                    if (plan.length > 0) {
                        message += `\n📋 Plan: ${plan.map(a => a.action_area).join(', ')}\n`;
                    }
                } else {
                    // Evening: today results
                    const parts = [];
                    if (hasService(client, 'google-ads') && metrics.adsToday.spend > 0) {
                        parts.push(`Ads ${fmtRp(metrics.adsToday.spend)} · ${metrics.adsToday.conv} conv`);
                    }
                    if (metrics.analyticsToday?.sessions > 0) {
                        parts.push(`Traffic ${metrics.analyticsToday.users} user`);
                    }
                    if (parts.length > 0) message += `📈 ${parts.join(' | ')}\n`;
                    message += `\n${formatC7OwnerLines(c7Summary)}\n`;

                    const results = await getTodayResults(db, client.client_id);
                    if (results.length > 0) {
                        message += `\n📌 Done: ${results.map(r => r.action_area).join(', ')}\n`;
                    }
                }
            }

            // Send separate message per client
            await sendAlert('INFO', 'OWNER_BRIEF', 'System', message);
            sent += 1;
            console.log(`[Owner-Brief] ${mode} → ${client.nama}: sent`);
        }

        console.log(`[Owner-Brief] ${mode}: sent=${sent} skipped=${skipped}`);
        return { status: sent > 0 ? 'success' : 'no_data', sent, skipped };
    } finally {
        db.close();
    }
}

// ────────────────────────────────────────────────────────────
// Owner WhatsApp Brief — Marketing language, compact format
// ────────────────────────────────────────────────────────────
async function runOwnerWABrief(mode = 'morning') {
    const db = openDb();
    const ownerChatId = process.env.TELEGRAM_CHAT_ID;
    
    try {
        const clients = await all(db, `SELECT * FROM clients WHERE status = 'active' LIMIT 5`);
        if (clients.length === 0) return { status: 'no_data' };

        // Build metrics map
        const metricsMap = {};
        for (const client of clients) {
            client.activeServices = parseServices(client.layanan);
            metricsMap[client.client_id] = await getClientMetrics(db, client);
        }

        let message;
        
        if (mode === 'morning') {
            message = formatOwnerMorningBrief(clients, metricsMap, 'owner_morning_a');
        } else {
            message = formatOwnerEveningBrief(clients, metricsMap, {}, 'owner_evening_a');
        }

        // Send to owner WhatsApp
        const waState = sendWA(ownerChatId, message);
        
        // Also send to Telegram as notification
        await sendAlert('INFO', 'OWNER_WA_BRIEF', 'System', message);

        console.log(`[Owner-WA-Brief] ${mode}: WhatsApp state=${waState}`);
        return { status: 'success', mode, whatsappState: waState };
    } finally {
        db.close();
    }
}

module.exports = { runOwnerBrief, runClientWABrief, runOwnerWABrief };

async function getTodayResults(db, clientId) {
    const results = await all(db,
                `SELECT action_area, recommendation, last_result, status, delegated_worker, approval_status, division
                 FROM strategy_action_queue
                 WHERE client_id = ?
                     AND status = 'done'
                     AND date(COALESCE(worker_completed_at, last_run_at, updated_at, created_at)) = date('now')
                 ORDER BY id DESC
                 LIMIT 4`,
        [clientId]
    );
    return results;
}

async function getNextSteps(db, clientId) {
        const rows = await all(db,
        `SELECT id, action_area, recommendation, delegated_worker, division, status, approval_status
                 FROM strategy_action_queue
                 WHERE client_id = ?
                     AND queue_type = 'worker'
                     AND approval_status = 'approved'
                     AND status IN ('proposed','running')
                 ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END,
                                    CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                                    id DESC
                 LIMIT 3`,
                [clientId]
        );
        return rows;
}

async function getPendingApprovals(db, clientId) {
        const rows = await all(
                db,
                `SELECT id, action_area, recommendation, delegated_worker, division, priority
                 FROM strategy_action_queue
                 WHERE client_id = ?
                     AND approval_status = 'pending'
                     AND status = 'proposed'
                 ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                                    datetime(created_at) DESC
                 LIMIT 5`,
                [clientId]
        );
        return rows;
}

function getTodayYmd() {
        return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
}

async function getWorkPlanRows(db, clientId) {
        const dateYmd = getTodayYmd();
        try {
                const rows = await all(
                        db,
                        `SELECT id, division, task, reason, priority, task_type, status
                         FROM work_plan_queue
                         WHERE client_id = ? AND date_ymd = ?
                         ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
                         LIMIT 10`,
                        [clientId, dateYmd]
                );
                return rows;
        } catch {
                return [];
        }
}

async function getCompletionLog(db, clientId) {
        const dateYmd = getTodayYmd();
        try {
                const rows = await all(
                        db,
                        `SELECT division, task, status, evidence, verification_method
                         FROM work_completion_log
                         WHERE client_id = ? AND date_ymd = ?`,
                        [clientId, dateYmd]
                );
                return rows;
        } catch {
                return [];
        }
}
