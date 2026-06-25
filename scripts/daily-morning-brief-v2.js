// scripts/daily-morning-brief-v2.js
// ─────────────────────────────────────────────────────────────────────────────
// Daily Morning Brief v2 — 08:00 WIB
//
// ✅ Timezone: Asia/Jakarta (WIB) konsisten
// ✅ Per divisi worker yang beroperasi berdasarkan layanan client
// ✅ Actionable: prescription dari campaign_diagnosis + pending queue
// ✅ AI OpenClaw learnable: tersimpan di daily_activity_new
//
// Schedule: Setiap pagi jam 08:00 WIB (= 1:00 UTC)
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const { optimizeRequest } = require('./middleware/token-optimizer');
const { sendAlert } = require('./middleware/alert');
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
function dayOfWeekWib() {
    return new Date().toLocaleDateString('id-ID', { weekday: 'long', timeZone: TZ });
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
function clean(text, maxLen = 150) {
    if (!text) return '';
    return String(text)
        .replace(/\*\*/g, '')
        .replace(/\n/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}

// ─── Service-to-Division mapping ────────────────────────────────────────────
function inferServicesFromContext(action_area, division, recommendation) {
    const text = `${action_area || ''} ${division || ''} ${recommendation || ''}`.toLowerCase();
    const svcs = [];
    if (/seo|gsc|backlink|keyword|article|ranking|indexing|content/.test(text)) svcs.push('seo');
    if (/google.?ads|adwords|campaign|bidding|budget|spend|cpc|cpm/.test(text)) svcs.push('google-ads');
    if (/meta|facebook|instagram|social.?media/.test(text)) svcs.push('meta-ads');
    if (/analytics|ga4|funnel|traffic|user.?session/.test(text)) svcs.push('analytics');
    if (/landing|ui|ux|website|page.?speed/.test(text)) svcs.push('website');
    if (/copywriting|email|cta|headline|banner/.test(text)) svcs.push('copywriting');
    return svcs.length > 0 ? svcs : ['umum'];
}

function serviceMatches(svc, action_area, division, recommendation) {
    const inferred = inferServicesFromContext(action_area, division, recommendation);
    return inferred.some(s => {
        if (s === 'google-ads') return /google.?ads|adwords|campaign|bidding|budget/.test(`${action_area||''} ${division||''} ${recommendation||''}`.toLowerCase());
        if (s === 'seo') return /seo|gsc|backlink|keyword|article|ranking|indexing/.test(`${action_area||''} ${division||''}`.toLowerCase());
        if (s === 'meta-ads') return /meta|facebook|instagram/.test(`${action_area||''} ${division||''}`.toLowerCase());
        if (s === 'analytics') return /analytics|ga4|funnel|traffic/.test(`${action_area||''} ${division||''}`.toLowerCase());
        if (s === 'website') return /landing|ui|ux|website/.test(`${action_area||''} ${division||''}`.toLowerCase());
        return false;
    });
}

// ─── Get approved tasks for today (to work on) ──────────────────────────────
async function getTodayTasks(db, clientId) {
    const today = todayYmd();
    const rows = await all(db,
        `SELECT id, action_area, division, recommendation, priority,
                delegated_worker, status, approved_at, primary_metric, metric_value_before
         FROM strategy_action_queue
         WHERE client_id = ?
           AND approval_status = 'approved'
           AND status IN ('proposed', 'running')
           AND date(COALESCE(approved_at, approval_requested_at)) <= ?
         ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                  datetime(approved_at) DESC
         LIMIT 8`,
        [clientId, today]
    );
    return rows;
}

// ─── Get yesterday's completed tasks ─────────────────────────────────────────
async function getYesterdayDone(db, clientId) {
    const yesterday = yesterdayYmd();
    const rows = await all(db,
        `SELECT id, action_area, division, recommendation, last_result,
                priority, worker_completed_at, primary_metric,
                metric_value_before, metric_value_after, metric_delta_pct, metric_status
         FROM strategy_action_queue
         WHERE client_id = ?
           AND status = 'done'
           AND date(COALESCE(worker_completed_at, last_run_at, updated_at)) = ?
         ORDER BY worker_completed_at DESC`,
        [clientId, yesterday]
    );
    return rows;
}

// ─── Get campaign diagnosis prescriptions ───────────────────────────────────
async function getDiagnosisPrescriptions(db, clientId) {
    const yesterday = yesterdayYmd();
    const rows = await all(db,
        `SELECT campaign_name, overall_status, overall_score,
                prescriptions_json, issues_json
         FROM campaign_diagnosis
         WHERE client_id = ?
           AND date(diagnosed_at) >= date(?, '-3 days')
         ORDER BY datetime(diagnosed_at) DESC
         LIMIT 5`,
        [clientId, yesterday]
    );

    const prescriptions = [];
    for (const row of rows) {
        const rx = parseJsonArraySafe(row.prescriptions_json || '[]');
        for (const p of rx) {
            if (p.action && !p.action.includes('review manual')) {
                prescriptions.push({
                    campaign: row.campaign_name,
                    status: row.overall_status,
                    priority: p.priority,
                    action_area: p.action_area,
                    action: clean(p.action, 120),
                    expected_impact: clean(p.expected_impact, 80),
                });
            }
        }
    }
    return prescriptions;
}

// ─── Get pending approvals ───────────────────────────────────────────────────
async function getPendingApprovals(db, clientId) {
    const rows = await all(db,
        `SELECT id, action_area, recommendation, priority, delegated_worker
         FROM strategy_action_queue
         WHERE client_id = ?
           AND approval_status = 'pending'
           AND status = 'proposed'
         ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
         LIMIT 5`,
        [clientId]
    );
    return rows;
}

// ─── Get daily performance metrics ──────────────────────────────────────────
async function getPerformanceMetrics(db, clientId, services) {
    const yesterday = yesterdayYmd();
    const today = todayYmd();

    const googleAds = services.includes('google-ads') || services.includes('ads')
        ? await get(db,
            `SELECT total_spend, total_clicks, total_impressions, total_conversions, avg_cpa
             FROM ads_daily_health
             WHERE client_id = ? AND date_key = ?`,
            [clientId, yesterday])
        : null;

    const metaAds = services.includes('meta-ads') || services.includes('meta ads')
        ? await get(db,
            `SELECT SUM(spend) AS spend, SUM(conversions) AS conv, SUM(impressions) AS impr
             FROM ads_snapshots
             WHERE client_id = ? AND date(timestamp) = ?
               AND LOWER(COALESCE(platform, '')) IN ('meta-ads','meta_ads','meta','facebook_ads')`,
            [clientId, yesterday])
        : null;

    const funnel = services.includes('analytics') || services.includes('ga4')
        ? await get(db,
            `SELECT users, sessions, conversions, bounce_rate, organic_users, paid_users
             FROM daily_funnel_audit
             WHERE client_id = ? AND audit_date = ?`,
            [clientId, yesterday])
        : null;

    const seoStats = services.includes('seo')
        ? await get(db,
            `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status IN ('published','indexed') AND date(COALESCE(published_at, created_at)) = ? THEN 1 ELSE 0 END) AS pub_yesterday,
                SUM(CASE WHEN CAST(gsc_position AS REAL) > 0 AND CAST(gsc_position AS REAL) <= 10 THEN 1 ELSE 0 END) AS page1,
                SUM(gsc_impressions_30d) AS impr, SUM(gsc_clicks_30d) AS clicks
             FROM keywords WHERE client_id = ?`,
            [yesterday, clientId])
        : null;

    return { googleAds, metaAds, funnel, seoStats };
}

// ─── Get deep insights / winning strategies ─────────────────────────────────
async function getWinningStrategies(db, clientId) {
    const insight = await get(db,
        `SELECT insight_data FROM client_deep_insights WHERE client_id = ?`,
        [clientId]
    );
    if (!insight?.insight_data) return null;
    try {
        const data = JSON.parse(insight.insight_data);
        return {
            summary: data.summary || '',
            winningStrategies: data.winningStrategies || data.winning_patterns || [],
            strengths: data.strengths || [],
            weaknesses: data.weaknesses || [],
            updatedAt: data.updatedAt || '',
        };
    } catch { return null; }
}

// ─── Get division scores ──────────────────────────────────────────────────────
async function getDivisionScores(db, clientId) {
    return await get(db,
        `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score
         FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`,
        [clientId]
    );
}

// ─── Build morning brief per client ─────────────────────────────────────────
async function buildMorningBrief(db, client) {
    const services = parseServices(client.layanan).map(s => s.toLowerCase()).filter(Boolean);
    if (services.length === 0) return null;

    const cid = client.client_id;
    const [todayTasks, yesterdayDone, prescriptions, pendingApprovals, perfMetrics, winningStrategies, divScores] = await Promise.all([
        getTodayTasks(db, cid),
        getYesterdayDone(db, cid),
        getDiagnosisPrescriptions(db, cid),
        getPendingApprovals(db, cid),
        getPerformanceMetrics(db, cid, services),
        getWinningStrategies(db, cid),
        getDivisionScores(db, cid),
    ]);

    const lines = [];
    lines.push(`🌅 *PAGI, ${client.nama.toUpperCase()}*`);
    lines.push(`📅 ${dayOfWeekWib()}, ${todayWib()}`);
    lines.push('');

    // ── 1. Yesterday Results (what was done by workers) ──────────────────────
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('✅ *HASIL KERJA KEMARIN*');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    if (yesterdayDone.length > 0) {
        const grouped = {};
        for (const t of yesterdayDone) {
            const div = t.division || t.action_area || 'Umum';
            if (!grouped[div]) grouped[div] = [];
            grouped[div].push(t);
        }
        for (const [div, tasks] of Object.entries(grouped).slice(0, 4)) {
            lines.push('');
            lines.push(`📌 *${div}*`);
            for (const t of tasks.slice(0, 3)) {
                const worker = t.delegated_worker || 'Worker';
                const rec = clean(t.recommendation, 100);
                const result = clean(t.last_result, 80);
                const delta = t.metric_delta_pct ? `${Number(t.metric_delta_pct) > 0 ? '↑' : '↓'}${Math.abs(Number(t.metric_delta_pct)).toFixed(1)}%` : '';
                const statusIcon = t.metric_status === 'improved' ? '🟢' : t.metric_status === 'degraded' ? '🔴' : '⚪';
                lines.push(`${statusIcon} ${worker}: ${rec}`);
                if (result && result !== rec) lines.push(`   → ${result}`);
                if (delta) lines.push(`   ${delta} ${t.primary_metric || ''}`);
            }
        }
    } else {
        lines.push('   ⚪ Tidak ada task yang tercatat selesai kemarin.');
    }

    // ── 2. Today To-Do (approved tasks — must execute today) ─────────────────
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`📋 *AGENDA HARI INI — ${dayOfWeekWib()}*`);
    lines.push('━━━━━━━━━━━━━━━━━━━━');

    // Filter tasks by client's services
    const matchedTasks = todayTasks.filter(t =>
        serviceMatches(services[0], t.action_area, t.division, t.recommendation) ||
        services.some(svc => serviceMatches(svc, t.action_area, t.division, t.recommendation))
    );

    if (matchedTasks.length > 0) {
        lines.push('');
        for (const t of matchedTasks.slice(0, 5)) {
            const priorityIcon = t.priority === 'high' ? '🔴' : t.priority === 'medium' ? '🟡' : '⚪';
            const worker = t.delegated_worker || 'Worker';
            const rec = clean(t.recommendation, 120);
            const area = t.action_area || t.division || '';
            lines.push(`${priorityIcon} [${area}] ${worker}: ${rec}`);
        }
    } else {
        lines.push('   ⚪ Belum ada task ter-assign hari ini. Monitoring otomatis aktif.');
    }

    // ── 3. Diagnosis & Prescriptions (actionable AI) ────────────────────────
    if (prescriptions.length > 0) {
        lines.push('');
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        lines.push('🧠 *AI PRESCRIPTIONS — HARUS DITINDAKLANJUTI*');
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        for (const p of prescriptions.slice(0, 4)) {
            const prioIcon = p.priority === 'high' ? '🔴' : p.priority === 'medium' ? '🟡' : '⚪';
            lines.push(`${prioIcon} [${p.campaign}]`);
            lines.push(`   ${p.action}`);
            if (p.expected_impact) lines.push(`   📈 Target: ${p.expected_impact}`);
        }
    }

    // ── 4. Performance Metrics Yesterday ───────────────────────────────────
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('📊 *PERFORMA KEMARIN*');
    lines.push('━━━━━━━━━━━━━━━━━━━━');

    if (services.includes('google-ads')) {
        const g = perfMetrics.googleAds;
        if (g) {
            const cpa = Number(g.total_conversions || 0) > 0
                ? Math.round(Number(g.total_spend || 0) / Number(g.total_conversions || 0))
                : 0;
            const ctr = Number(g.total_impressions || 0) > 0
                ? ((Number(g.total_clicks || 0) / Number(g.total_impressions || 0)) * 100).toFixed(1)
                : '0.0';
            lines.push('');
            lines.push(`🔵 *Google Ads*`);
            lines.push(`   Spend: ${fmtRp(g.total_spend)} | CTR: ${ctr}% | Conv: ${fmtNum(g.total_conversions)}`);
            if (cpa > 0) lines.push(`   CPA: ${fmtRp(cpa)}`);
        }
    }
    if (services.includes('meta-ads') || services.includes('meta ads')) {
        const m = perfMetrics.metaAds;
        if (m && (Number(m.spend || 0) > 0)) {
            lines.push('');
            lines.push(`🟠 *Meta Ads*`);
            lines.push(`   Spend: ${fmtRp(m.spend)} | Conv: ${fmtNum(m.conv)}`);
        }
    }
    if (services.includes('analytics') || services.includes('ga4')) {
        const f = perfMetrics.funnel;
        if (f && Number(f.users || 0) > 0) {
            lines.push('');
            lines.push(`🟢 *Traffic Website*`);
            lines.push(`   Users: ${fmtNum(f.users)} | Organic: ${fmtNum(f.organic_users)}`);
            lines.push(`   Bounce: ${fmtPct(f.bounce_rate)} | Konversi: ${fmtNum(f.conversions)}`);
        }
    }
    if (services.includes('seo')) {
        const s = perfMetrics.seoStats;
        if (s) {
            lines.push('');
            lines.push(`🔍 *SEO*`);
            lines.push(`   Keyword Page 1: ${fmtNum(s.page1 || 0)}`);
            lines.push(`   GSC Impressions 30d: ${fmtNum(s.impr || 0)} | Clicks: ${fmtNum(s.clicks || 0)}`);
            lines.push(`   Artikel kemarin: ${fmtNum(s.pub_yesterday || 0)}`);
        }
    }

    // ── 5. Winning Strategies / Deep Insights ──────────────────────────────
    if (winningStrategies) {
        lines.push('');
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        lines.push('🏆 *INSIGHT & WINNING STRATEGIES*');
        lines.push('━━━━━━━━━━━━━━━━━━━━');
        if (winningStrategies.strengths?.length > 0) {
            lines.push('   💪 Strengths:');
            for (const s of winningStrategies.strengths.slice(0, 2)) {
                lines.push(`   • ${clean(s, 100)}`);
            }
        }
        if (winningStrategies.weaknesses?.length > 0) {
            lines.push('   ⚠️ Weaknesses:');
            for (const w of winningStrategies.weaknesses.slice(0, 2)) {
                lines.push(`   • ${clean(w, 100)}`);
            }
        }
        if (winningStrategies.winningStrategies?.length > 0) {
            lines.push('   🚀 Winning Actions:');
            for (const a of winningStrategies.winningStrategies.slice(0, 2)) {
                lines.push(`   → ${clean(a, 100)}`);
            }
        }
    }

    // ── 6. Pending Approvals ────────────────────────────────────────────────
    if (pendingApprovals.length > 0) {
        lines.push('');
        lines.push(`⏰ *${pendingApprovals.length} AKSI MENUNGGU PERSETUJUAN*`);
        for (const p of pendingApprovals.slice(0, 3)) {
            const prioIcon = p.priority === 'high' ? '🔴' : p.priority === 'medium' ? '🟡' : '⚪';
            lines.push(`${prioIcon} [${p.action_area}] ${clean(p.recommendation, 80)}`);
        }
    }

    // ── 7. Next Steps ──────────────────────────────────────────────────────
    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push('🎯 *NEXT STEPS*');
    lines.push('━━━━━━━━━━━━━━━━━━━━');

    // Build next steps from prescriptions + winning strategies + scores
    const nextSteps = [];
    if (matchedTasks.length > 0) nextSteps.push(`1. Eksekusi ${matchedTasks.length} task ter-approve hari ini`);
    if (prescriptions.length > 0) nextSteps.push(`2. Follow-up ${prescriptions.length} prescription AI (prioritas tinggi)`);
    if (pendingApprovals.length > 0) nextSteps.push(`3. Approve/reject ${pendingApprovals.length} aksi pending`);
    if (winningStrategies?.winningStrategies?.length > 0) nextSteps.push(`4. Test winning strategy terbaru`);

    if (nextSteps.length > 0) {
        for (const step of nextSteps) lines.push(`   ${step}`);
    } else {
        lines.push('   → Monitoring rutin & evaluasi performa campaign aktif');
    }

    // ── 8. Division Scores ────────────────────────────────────────────────
    if (divScores) {
        const scores = [
            { key: 'seo_score', svc: 'seo', label: 'SEO' },
            { key: 'google_ads_score', svc: 'google-ads', label: 'Google Ads' },
            { key: 'meta_ads_score', svc: 'meta-ads', label: 'Meta Ads' },
            { key: 'analytics_score', svc: 'analytics', label: 'Analytics' },
        ];
        const activeScores = scores.filter(s => services.includes(s.svc) && Number(divScores[s.key] || 0) > 0);
        if (activeScores.length > 0) {
            lines.push('');
            lines.push('━━━━━━━━━━━━━━━━━━━━');
            lines.push('📈 *DIVISI SCORE*');
            lines.push('━━━━━━━━━━━━━━━━━━━━');
            for (const s of activeScores) {
                const score = Math.round(Number(divScores[s.key] || 0));
                const emoji = score >= 70 ? '🟢' : score >= 50 ? '🟡' : '🔴';
                lines.push(`   ${emoji} ${s.label}: ${score}/100`);
            }
        }
    }

    lines.push('');
    lines.push('━━━━━━━━━━━━━━━━━━━━');
    lines.push(`Tim Beriklan Agency 🙏`);
    lines.push(`📎 Dashboard: https://agency.beriklan.com`);

    return lines.join('\n');
}

// ─── Log to database ─────────────────────────────────────────────────────────
async function logBriefToDb(db, client, message, metrics, briefType = 'morning_v2') {
    const today = todayYmd();
    const now = new Date().toLocaleString('sv-SE', { timeZone: TZ });

    // Build structured summary for AI learning
    const summaryData = {
        brief_type: briefType,
        sent_at: now,
        timezone: TZ,
        version: 'v2',
        metrics_summary: {
            google_ads_spend: metrics?.googleAds?.total_spend || 0,
            google_ads_conv: metrics?.googleAds?.total_conversions || 0,
            seo_page1: metrics?.seoStats?.page1 || 0,
            funnel_users: metrics?.funnel?.users || 0,
        },
        message_preview: String(message || '').slice(0, 500),
    };

    try {
        await run(db,
            `INSERT INTO daily_activity_new
                (client_id, activity_date, activity_type, platform, data, status)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [client.client_id, today, `brief_${briefType}`, 'whatsapp', JSON.stringify(summaryData), 'sent']
        );
        await run(db,
            `INSERT INTO client_report_log
                (client_id, client_name, channel, schedule_type, status, message_preview, sent_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+7 hours'))`,
            [client.client_id, client.nama || client.domain, 'whatsapp', `daily_${briefType}`, 'sent', String(message || '').slice(0, 300)]
        );
    } catch (err) {
        console.warn(`[MorningBriefV2] DB log failed: ${err.message}`);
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
        return { ok: true };
    } catch (err) {
        return { ok: false, reason: err.message };
    }
}

// ─── MAIN ────────────────────────────────────────────────────────────────────
async function runMorningBriefV2(options = {}) {
    const db = openDb();
    const forcedTestTo = String(options.testTo || process.env.OPENCLAW_TEST_WA_TO || '').replace(/[^0-9]/g, '');
    const stats = { sent: 0, skipped: 0, noData: 0, failed: 0, clients: [] };

    try {
        const startTime = Date.now();
        console.log(`[MorningBriefV2] ⏰ Starting at ${new Date().toLocaleString('id-ID', { timeZone: TZ })} WIB`);

        const clients = await all(db, `SELECT * FROM clients WHERE status = 'active'`);

        for (const client of clients) {
            const phone = forcedTestTo || String(client.telegram_chat_id || '').replace(/[^0-9]/g, '');
            if (!phone || phone.length < 8 || (!forcedTestTo && /x/i.test(String(client.telegram_chat_id || '')))) {
                console.log(`[MorningBriefV2] Skip ${client.domain} — no valid WA`);
                stats.skipped++;
                continue;
            }

            const message = await buildMorningBrief(db, client);
            if (!message) {
                stats.noData++;
                continue;
            }

            // Get perf metrics for logging
            const services = parseServices(client.layanan);
            const perfMetrics = await getPerformanceMetrics(db, client.client_id, services);

            // Log to DB first
            await logBriefToDb(db, client, message, perfMetrics, 'morning_v2');

            // Send WA
            const result = sendWA(phone, message);
            if (result.ok) {
                stats.sent++;
                stats.clients.push({ domain: client.domain, sent: 1, target: phone });
                console.log(`[MorningBriefV2] Sent → ${client.domain}`);
            } else {
                stats.failed++;
                console.warn(`[MorningBriefV2] ${client.domain}: ${result.reason}`);
            }
        }

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        const ownerMsg =
            `🌅 *LAPORAN PAGI HARIAN — v2*\n` +
            `⏰ ${new Date().toLocaleString('id-ID', { timeZone: TZ })} WIB\n\n` +
            `✅ Terkirim  : ${stats.sent}\n` +
            `❌ Gagal     : ${stats.failed}\n` +
            `⏭️ Skip      : ${stats.skipped}\n` +
            `📭 No data   : ${stats.noData}\n` +
            `⏱️ Duration  : ${duration}s\n` +
            (forcedTestTo ? `🧪 Mode test → ${forcedTestTo}\n` : '');
        await sendAlert('INFO', 'MORNING_BRIEF_V2', 'System', ownerMsg);

        console.log(`[MorningBriefV2] ✅ Done in ${duration}s: sent=${stats.sent}`);
        return stats;
    } finally {
        db.close();
    }
}

if (require.main === module) {
    const idx = process.argv.indexOf('--test-to');
    const testTo = idx >= 0 ? process.argv[idx + 1] : '';
    runMorningBriefV2({ testTo })
        .then(s => { console.log('[MorningBriefV2] Complete:', JSON.stringify(s)); process.exit(0); })
        .catch(e => { console.error('[MorningBriefV2] Fatal:', e.message); process.exit(1); });
}

module.exports = { runMorningBriefV2, buildMorningBrief };
