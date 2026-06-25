// scripts/daily-client-brief.js
// ─────────────────────────────────────────────────────────────────────────────
// Daily 17:00 WIB client brief — personalized per-service message via WA.
//
// Services covered:
//   google-ads  → active campaign name, spend/impr/clicks/conv from yesterday,
//                 RAG business context, LLM daily strategy
//   meta-ads    → reach/impr/clicks/spend/conv, LLM strategy
//   seo         → articles published, keyword count, GSC metrics, LLM focus
//   analytics   → full funnel (Akuisisi → Interaksi → Konversi),
//                 worker delegation from strategy_action_queue
//
// Delivery: WhatsApp via wacli CLI (telegram_chat_id field used as WA number)
//           + owner Telegram summary alert
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const { google } = require('googleapis');
const { optimizeRequest } = require('./middleware/token-optimizer');
const { sendAlert } = require('./middleware/alert');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { choosePhaseAwareBiddingPlan } = require('./phase-aware-bidding');
const { formatClientEveningBrief } = require('./middleware/copywriting-formatter');
const { resolveClientMemoryArtifacts } = require('./utils/client-awareness');
const { getDashboardUrlForClient } = require('./utils/runtime-targets');
const {
    GOOGLE_ADS_DAY_KEY_SQL,
    buildLatestGoogleAdsCampaignDaySubquery,
} = require('./utils/google-ads-aggregates');
require('dotenv').config();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WACLI = '/root/go/bin/wacli';
const RAG_BASE = path.join(__dirname, '..', 'memory', 'clients');
const TZ = 'Asia/Jakarta';
const adsApi = new GoogleAdsApi();

// ─── DB helpers ──────────────────────────────────────────────────────────────
function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
    return db;
}

function all(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
}
function get(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null))));
}

// ─── Formatters ──────────────────────────────────────────────────────────────
function fmtRp(n) { return 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID'); }
function fmtNum(n) { return Number(n || 0).toLocaleString('id-ID'); }
function fmtPct(n) { return (Number(n || 0) * 100).toFixed(1) + '%'; }
function fmtRpShort(n) {
    const val = Math.round(Number(n || 0));
    if (val >= 1000000) return `Rp ${(val / 1000000).toFixed(1)}J`;
    if (val >= 1000) return `Rp ${Math.round(val / 1000)}K`;
    return `Rp ${val}`;
}

function summarizeMarketingForWA(message, maxChars = 700) {
    const clean = String(message || '')
        .replace(/\r/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (!clean) return '';
    if (clean.length <= maxChars) return clean;

    const lines = clean.split('\n').map((line) => line.trim()).filter(Boolean);
    const kept = [];

    for (const line of lines) {
        let compact = line.replace(/\s+/g, ' ').trim();
        if (compact.length > 120) compact = `${compact.slice(0, 117)}...`;
        const nextLen = kept.join('\n').length + compact.length + 1;
        if (nextLen > maxChars - 70) break;
        kept.push(compact);
    }

    kept.push('Ringkasan dipadatkan agar sesuai batas WA.');
    return kept.join('\n').slice(0, maxChars);
}

function todayWib() {
    return new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: TZ });
}
function yesterdayWib() {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: TZ });
}
function todayYmd() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
}
function yesterdayYmd() {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}

function getClientDashboardUrl(client) {
    return getDashboardUrlForClient(client);
}

// ─── Service check ───────────────────────────────────────────────────────────
function parseServices(raw) {
    try { return JSON.parse(raw || '[]'); } catch { return []; }
}
function has(client, svc) {
    return parseServices(client.layanan).map(s => s.toLowerCase()).includes(svc.toLowerCase());
}

function parseJsonArraySafe(raw) {
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function normalizeGoogleAdsCampaignRow(row) {
    return {
        campaign_id: String(row?.campaign_id || row?.campaignId || '').trim(),
        campaign_name: String(row?.campaign_name || row?.campaignName || row?.name || 'Campaign Aktif').trim() || 'Campaign Aktif',
        campaign_status: row?.campaign_status || row?.campaignStatus || row?.status || null,
        spend: Number(row?.spend || 0),
        clicks: Number(row?.clicks || 0),
        impr: Number(row?.impr ?? row?.impressions ?? 0),
        conv: Number(row?.conv ?? row?.conversions ?? 0),
    };
}

async function getGoogleAdsHealthSummary(db, client, dayYmd) {
    const row = await get(
        db,
        `SELECT total_spend, total_clicks, total_impressions, total_conversions, avg_cpa, campaigns_json
         FROM ads_daily_health
         WHERE client_id = ? AND date_key = ?
         LIMIT 1`,
        [client.client_id, dayYmd]
    );

    if (!row) return null;

    const campaigns = parseJsonArraySafe(row.campaigns_json)
        .map(normalizeGoogleAdsCampaignRow)
        .filter((campaign) => campaignBelongsToClient(campaign.campaign_name, client));

    return {
        spend: Number(row.total_spend || 0),
        clicks: Number(row.total_clicks || 0),
        impr: Number(row.total_impressions || 0),
        conv: Number(row.total_conversions || 0),
        conversions: Number(row.total_conversions || 0),
        avg_cpa: row.avg_cpa != null ? Number(row.avg_cpa) : null,
        campaigns,
    };
}

async function getGoogleAdsSnapshotSummary(db, client, dayYmd) {
    const rows = await all(
        db,
        `SELECT campaign_id,
                campaign_name,
                campaign_status,
                impressions AS impr,
                clicks,
                spend,
                conversions AS conv
         FROM (${buildLatestGoogleAdsCampaignDaySubquery(`client_id = ? AND ${GOOGLE_ADS_DAY_KEY_SQL} = ?`)})
         ORDER BY spend DESC, conv DESC, clicks DESC`,
        [client.client_id, dayYmd]
    );

    const campaigns = rows
        .map(normalizeGoogleAdsCampaignRow)
        .filter((campaign) => campaignBelongsToClient(campaign.campaign_name, client));

    const summary = campaigns.reduce(
        (acc, campaign) => ({
            impr: acc.impr + Number(campaign.impr || 0),
            clicks: acc.clicks + Number(campaign.clicks || 0),
            spend: acc.spend + Number(campaign.spend || 0),
            conv: acc.conv + Number(campaign.conv || 0),
        }),
        { impr: 0, clicks: 0, spend: 0, conv: 0 }
    );

    return {
        ...summary,
        conversions: Number(summary.conv || 0),
        avg_cpa: Number(summary.conv || 0) > 0 ? Number(summary.spend || 0) / Number(summary.conv || 0) : null,
        campaigns,
    };
}

async function getGoogleAdsDaySummary(db, client, dayYmd, options = {}) {
    const preferHealth = options.preferHealth !== false;
    if (preferHealth) {
        const healthSummary = await getGoogleAdsHealthSummary(db, client, dayYmd);
        if (healthSummary) return healthSummary;
    }
    return getGoogleAdsSnapshotSummary(db, client, dayYmd);
}

function getBriefWindowSqlExpr(mode = 'yesterday') {
    const normalized = String(mode || '').toLowerCase();
    return normalized === 'morning' || normalized === 'yesterday'
        ? "date('now','localtime','-1 day')"
        : "date('now','localtime')";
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

// ─── Campaign domain matching ─────────────────────────────────────────────────
// Returns a Set of lowercase keywords derived from the client domain + business name.
// Used to filter campaigns that belong to this specific client.
function getClientKeywords(client) {
    const words = new Set();
    const root = (client.domain || '').split('.')[0].toLowerCase();
    if (root) {
        words.add(root);
        root.split(/[-_]/).forEach(w => w.length > 2 && words.add(w));
    }
    (client.nama || '').toLowerCase().split(/\s+/).forEach(w => w.length > 2 && words.add(w));
    return words;
}

function campaignBelongsToClient(campaignName, client) {
    const cLower = (campaignName || '').toLowerCase().replace(/[_\-]/g, ' ');
    return [...getClientKeywords(client)].some(kw => cLower.includes(kw));
}

// ─── RAG / memory ────────────────────────────────────────────────────────────
function readClientProfile(client) {
    const artifacts = resolveClientMemoryArtifacts(client || {});
    if (artifacts.profilePath && fs.existsSync(artifacts.profilePath)) {
        return fs.readFileSync(artifacts.profilePath, 'utf8').trim();
    }
    return null;
}

function extractBusinessContext(profileText) {
    if (!profileText) return null;
    return profileText
        .replace(/^#+.*$/gm, '')
        .replace(/\*\*/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 400);
}

function bizOneLiner(client) {
    const profile = readClientProfile(client);
    const ctx = extractBusinessContext(profile);
    if (!ctx) return `bisnis ${client.nama}`;
    // Skip funnel/flow lines ("->"), markdown items, and very short lines
    const good = ctx.split('\n').find(l => {
        const t = l.trim();
        return t.length > 30 && !t.includes('->') && !t.includes(':') && !t.startsWith('-') && !t.startsWith('*');
    });
    if (good) return good.trim().slice(0, 150);
    // Fallback: look for a line describing the business type
    const typeLine = ctx.split('\n').find(l => /type|produk|bisnis|platform|properti|agency|travel/i.test(l));
    if (typeLine) {
        // Remove leading markdown markers AND key-value labels like "- Type:", "* Products:"
        return typeLine
            .replace(/^[-*\s]*\w[\w\s]*?:\s*/,'')  // strip "Type: ", "- Products: " etc.
            .replace(/\*\*/g, '')
            .trim()
            .slice(0, 150);
    }
    return ctx.split('\n').filter(l => l.trim().length > 10 && !l.includes('->'))[0]?.trim().slice(0, 120) || `bisnis ${client.nama}`;
}

function cleanOneLine(text, fallback = '-') {
    const raw = String(text || '').replace(/\*\*/g, '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    return raw || fallback;
}

const INDONESIA_CITY_KEYWORDS = [
    'jakarta', 'bandung', 'surabaya', 'medan', 'makassar', 'semarang', 'yogyakarta',
    'jogja', 'denpasar', 'bogor', 'depok', 'bekasi', 'tangerang', 'solo', 'malang',
    'palembang', 'batam', 'balikpapan', 'pontianak', 'banjarmasin',
];

function isLikelyIndonesiaCity(city) {
    const c = String(city || '').toLowerCase();
    return INDONESIA_CITY_KEYWORDS.some((kw) => c.includes(kw));
}

function detectMarketPolicy(client, adsProfile) {
    const profile = readClientProfile(client) || '';
    const text = `${profile}\n${JSON.stringify(adsProfile || {})}`.toLowerCase();

    const hasMalaysia = /malaysia|kuala lumpur|selangor|penang|johor/.test(text);
    const hasIndonesiaIntent = /indonesia|jakarta|bandung|surabaya/.test(text);
    const globalNonId = /global selain indonesia|global non indonesia|outside indonesia|selain indonesia/.test(text);
    const explicitTarget = cleanOneLine(adsProfile?.target_kota || '', '');

    return {
        forceNonIndonesia: Boolean(globalNonId || (hasMalaysia && !hasIndonesiaIntent) || (hasMalaysia && /global|internasional|international/.test(text))),
        targetCityText: explicitTarget,
        rawContext: profile,
    };
}

function chooseBiddingMode(yd, adsProfile, allTimeConv = 0) {
    const plan = choosePhaseAwareBiddingPlan({
        adsProfile,
        spend: Number(yd?.spend || 0),
        conversions: Number(yd?.conv || 0),
        clicks: Number(yd?.clicks || 0),
        impressions: Number(yd?.impr || 0),
        allTimeConversions: Number(allTimeConv || 0),
    });
    return {
        mode: plan.mode,
        reason: plan.reason,
        phase: plan.phase,
        budgetGuardNote: plan.budgetGuardNote,
    };
}

async function getClientAdsProfile(db, clientId) {
    try {
        return await get(db, `SELECT * FROM client_ads_profile WHERE client_id = ?`, [clientId]);
    } catch {
        return null;
    }
}

async function fetchOrganicTopCities(ga4PropertyId, days = 14) {
    if (!ga4PropertyId) return [];
    try {
        const saPath = path.resolve(__dirname, '..', 'config', 'service_account.json');
        const auth = new google.auth.GoogleAuth({
            keyFile: saPath,
            scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
        });
        const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
        const endDate = new Date(); endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date(); startDate.setDate(startDate.getDate() - days);
        const fmt = (d) => d.toISOString().split('T')[0];

        const resp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                dimensions: [{ name: 'city' }, { name: 'sessionDefaultChannelGrouping' }],
                metrics: [{ name: 'sessions' }],
                limit: 200,
            },
        });

        const rows = resp?.data?.rows || [];
        const map = new Map();
        for (const row of rows) {
            const city = row.dimensionValues?.[0]?.value || '(not set)';
            const channel = (row.dimensionValues?.[1]?.value || '').toLowerCase();
            const sessions = Number(row.metricValues?.[0]?.value || 0);
            if (!channel.includes('organic') || city === '(not set)') continue;
            map.set(city, (map.get(city) || 0) + sessions);
        }

        return [...map.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([city, sessions]) => ({ city, sessions }));
    } catch {
        return [];
    }
}

async function fetchGoogleAdsCampaignPerf(customerId, dateYmd) {
    if (!customerId) return [];
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT campaign.id, campaign.name, campaign.status,
                    metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
             FROM campaign
             WHERE campaign.status = 'ENABLED'
             AND segments.date = '${dateYmd}'`
        );
        const arr = Array.isArray(rows?.results) ? rows.results : (Array.isArray(rows) ? rows : []);
        return arr.map((r) => ({
            campaignId: String(r.campaign?.id || ''),
            campaignName: String(r.campaign?.name || ''),
            impressions: Number(r.metrics?.impressions || 0),
            clicks: Number(r.metrics?.clicks || 0),
            spend: Number(r.metrics?.costMicros || r.metrics?.cost_micros || 0) / 1000000,
            conversions: Number(r.metrics?.conversions || 0),
        }));
    } catch {
        return [];
    }
}

async function applyNoBudgetStrategyShift(client, yd, campaigns, adsProfile) {
    const targetCpa = Number(adsProfile?.target_cpa || 0);
    const minSpend = Math.max(targetCpa > 0 ? Math.round(targetCpa * 0.6) : 50000, 50000);
    const shouldAdjust = Number(yd?.conv || 0) === 0 && Number(yd?.spend || 0) >= minSpend;
    if (!shouldAdjust || !client.google_ads_customer_id) return { changed: false, note: 'Tidak ada perubahan strategy otomatis.' };

    const candidate = campaigns
        .filter(c => c.campaignId && c.spend > 0 && c.conversions === 0)
        .sort((a, b) => b.spend - a.spend)[0];
    if (!candidate) return { changed: false, note: 'Tidak ada campaign kandidat untuk adjustment.' };

    try {
        const cleanId = String(client.google_ads_customer_id || '').replace(/-/g, '');
        const selectedMode = chooseBiddingMode(yd, adsProfile, 0);
        const update = {
            resourceName: `customers/${cleanId}/campaigns/${candidate.campaignId}`,
        };
        let updateMask = 'maximize_clicks';
        if (selectedMode.mode === 'Maximize Conversions') {
            update.maximizeConversions = {};
            updateMask = 'maximize_conversions';
        } else {
            // Default safest switch for underperforming campaign
            update.maximizeClicks = {};
            updateMask = 'maximize_clicks';
        }

        await adsApi.call('google-ads', `v23/customers/${cleanId}/campaigns:mutate`, 'POST', {
            operations: [{
                update,
                updateMask,
            }],
            partialFailure: true,
            validateOnly: false,
        });
        return {
            changed: true,
            note: `Auto-shift strategy campaign "${candidate.campaignName}" ke ${selectedMode.mode} (budget tetap).`,
            campaignName: candidate.campaignName,
        };
    } catch (e) {
        return { changed: false, note: `Adjustment gagal: ${e.message}` };
    }
}

async function getGoogleAdsConversionKeywords(customerId, dateYmd) {
    if (!customerId) return [];
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT ad_group_criterion.keyword.text, metrics.conversions
             FROM keyword_view
             WHERE segments.date = '${dateYmd}'`
        );
        const arr = Array.isArray(rows?.results) ? rows.results : (Array.isArray(rows) ? rows : []);
        const keywordMap = new Map();

        for (const row of arr) {
            const keyword = row.adGroupCriterion?.keyword?.text
                || row.keyword?.text
                || row.keywordText
                || row.segments?.keyword?.text
                || '';
            const conv = Number(row.metrics?.conversions || row.conversions || 0);
            if (!keyword || conv <= 0) continue;
            keywordMap.set(String(keyword), (keywordMap.get(String(keyword)) || 0) + conv);
        }

        return [...keywordMap.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([k]) => k);
    } catch {
        return [];
    }
}

function getStrategyAssessment(summary) {
    const conversions = Number(summary?.conv || 0);
    const spend = Number(summary?.spend || 0);
    const cpa = conversions > 0 ? spend / conversions : spend;
    const competitorCpaBenchmark = 150000;

    if (conversions > 0 && cpa > 0 && cpa <= competitorCpaBenchmark) {
        return {
            status: 'AMAN',
            keep: true,
            reason: `Ada konversi dan CPA ${fmtRp(Math.round(cpa))}, lebih efisien dari benchmark kompetitor ${fmtRp(competitorCpaBenchmark)}.`,
            nextPlan: 'Strategi dipertahankan, scale bertahap di adset/keyword terbaik.',
        };
    }

    if (spend > 0 && conversions <= 0) {
        return {
            status: 'PERLU PENYESUAIAN',
            keep: false,
            reason: `Spend sudah berjalan ${fmtRp(Math.round(spend))} tanpa konversi.`,
            nextPlan: 'Besok tim Ads akan optimasi keyword intent tinggi, rapikan search terms, dan perbaiki relevansi landing page (auto-implement sesuai rule).',
        };
    }

    return {
        status: 'MONITORING',
        keep: true,
        reason: 'Data conversion belum cukup untuk keputusan agresif.',
        nextPlan: 'Strategi berjalan konservatif sambil menunggu data tambahan.',
    };
}

function toClientActionLabel(actionArea = '') {
    const area = String(actionArea || '').toLowerCase();
    if (area.includes('ui') || area.includes('ux') || area.includes('landing')) return 'Optimasi halaman penjualan';
    if (area.includes('seo') || area.includes('content')) return 'Optimasi SEO & konten';
    if (area.includes('ads') || area.includes('google ads')) return 'Optimasi iklan Google Ads';
    if (area.includes('meta')) return 'Optimasi iklan Meta Ads';
    if (area.includes('backlink')) return 'Penguatan authority website';
    return 'Optimasi performa marketing';
}

function getClientDataNeeds(client, services, hasAdsData, hasTrafficData) {
    const needs = [];
    if (services.includes('google-ads')) {
        if (!client.google_ads_customer_id) needs.push('Google Ads Customer ID belum terhubung.');
        if (!hasAdsData) needs.push('Data Ads harian (tayangan/klik/spend) belum masuk.');
        if (!client.ga4_property_id) needs.push('GA4 Property ID belum terhubung untuk atribusi konversi.');
    }
    if (services.includes('seo') && !client.gsc_site_url) {
        needs.push('GSC Site URL belum terhubung untuk validasi indexing.');
    }
    if ((services.includes('analytics') || services.includes('ga4')) && !client.ga4_property_id) {
        needs.push('GA4 Property ID belum terhubung untuk data funnel.');
    }
    if (!hasTrafficData) {
        needs.push('Data funnel harian (users/sessions/conversion) belum cukup.');
    }
    return needs.slice(0, 3);
}

async function buildGoogleAdsStrategyLine(client, yd, topCampaignName, adsProfile, organicTopCities, autoAdjust) {
    const marketPolicy = detectMarketPolicy(client, adsProfile);
    const targetCities = cleanOneLine(adsProfile?.target_kota || '-', '-');
    const audience = cleanOneLine(adsProfile?.buyer_persona || '-', '-');
    const industry = cleanOneLine(adsProfile?.industri || '-', '-');
    const filteredOrganicCities = marketPolicy.forceNonIndonesia
        ? organicTopCities.filter((c) => !isLikelyIndonesiaCity(c.city))
        : organicTopCities;
    const organicCityLine = filteredOrganicCities.length
        ? filteredOrganicCities.slice(0, 3).map((c) => `${c.city} (${c.sessions})`).join(', ')
        : '-';
    const bidding = chooseBiddingMode(yd, adsProfile, 0);

    const deterministic = Number(yd.conv || 0) > 0
        ? `Pertahankan ${bidding.mode}, fokus query intent tinggi, dan scale bertahap ke kota prioritas (${targetCities !== '-' ? targetCities : organicCityLine}).`
        : `Switch ke ${bidding.mode} tanpa ubah budget, rapikan keyword intent rendah, dan fokus kota prioritas (${targetCities !== '-' ? targetCities : organicCityLine}).`;

    const prompt =
        'Buat 1 kalimat strategy Google Ads harian, sangat singkat, jelas, tanpa emoji, tanpa markdown. ' +
        'WAJIB patuh business context dan market scope. Jika market bukan Indonesia, jangan sebut kota Indonesia. ' +
        'Wajib sebut model bidding Google Ads yang dipakai (Maximize Clicks / Maximize Conversions / Target CPA).';

    const ctx = {
        client: client.nama,
        domain: client.domain,
        campaign: topCampaignName,
        industry,
        audience,
        targetCities,
        marketScope: marketPolicy.forceNonIndonesia ? 'global_non_indonesia' : 'normal',
        organicTopCities: organicCityLine,
        impressions: yd.impr,
        clicks: yd.clicks,
        conversions: yd.conv,
        spend: yd.spend,
        biddingMode: bidding.mode,
        phase: bidding.phase,
        budgetGuardNote: bidding.budgetGuardNote,
        deterministicBaseline: deterministic,
        autoAction: autoAdjust.note,
    };

    try {
        const severe = Number(yd.conv || 0) === 0 && Number(yd.spend || 0) >= 50000;
        const res = await optimizeRequest(prompt, ctx, 'daily-brief-gads-strategy', {
            delta: { significant: severe },
            severity: severe ? 'warning' : 'normal',
        });
        if (res.usedLLM) {
            const line = cleanOneLine(res.prompt, deterministic);
            if (marketPolicy.forceNonIndonesia && INDONESIA_CITY_KEYWORDS.some((kw) => line.toLowerCase().includes(kw))) {
                return deterministic;
            }
            return line;
        }
    } catch {}

    return deterministic;
}

// ─── WA delivery ─────────────────────────────────────────────────────────────
function sendWA(phone, message) {
    const norm = String(phone || '').replace(/[^0-9]/g, '');
    if (!norm || norm.length < 8 || /x/i.test(String(phone || ''))) {
        return { ok: false, reason: 'invalid-phone' };
    }
    // No character limit truncation — WhatsApp handles long messages.
    // Show full brief without "Ringkasan dipadatkan..." placeholder.
    const safeMessage = String(message || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    const escaped = safeMessage
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/`/g, '\\`')
        .replace(/\$/g, '\\$');

// ─── LLM strategy generator ──────────────────────────────────────────────────
async function buildStrategyText(context, serviceType, clientName) {
    const systemPrompt =
        `Kamu adalah strateg marketing digital OpenClaw Agency. Buat strategi harian ${serviceType} ` +
        `untuk klien "${clientName}" dalam 2-3 kalimat singkat, tanpa markdown, tanpa bintang, ` +
        `pakai bahasa semi-formal Indonesia yang friendly. Fokus pada aksi nyata hari ini.`;
    try {
        const res = await optimizeRequest(systemPrompt, context, `daily-brief-${serviceType}`, {
            delta: { significant: true },
            severity: 'info',
        });
        if (res.usedLLM) {
            return String(res.prompt || '').replace(/\*\*/g, '').replace(/\*/g, '').trim();
        }
    } catch { /* fall through to null */ }
    return null;
}

// ─── GOOGLE ADS BRIEF ────────────────────────────────────────────────────────
async function buildGoogleAdsBrief(client, db) {
    const yesterday = yesterdayYmd();
    const today = todayYmd();

    const [yesterdaySummary, todaySummary] = await Promise.all([
        getGoogleAdsDaySummary(db, client, yesterday),
        getGoogleAdsDaySummary(db, client, today, { preferHealth: false }),
    ]);

    const matchedYd = yesterdaySummary.campaigns;
    const yd = {
        impr: Number(yesterdaySummary.impr || 0),
        clicks: Number(yesterdaySummary.clicks || 0),
        spend: Number(yesterdaySummary.spend || 0),
        conv: Number(yesterdaySummary.conv || 0),
    };
    const activeCampaigns = (todaySummary.campaigns || [])
        .filter((campaign) => Number(campaign.impr) > 0 || Number(campaign.spend) > 0);

    // Keep briefing deterministic even when data is sparse (avoid null message)
    const topCampaign = activeCampaigns[0] || matchedYd[0] || { campaign_name: 'Campaign Aktif' };
    const adsProfile = await getClientAdsProfile(db, client.client_id);
    const [campaignPerfToday, organicTopCities] = await Promise.all([
        fetchGoogleAdsCampaignPerf(client.google_ads_customer_id, today),
        fetchOrganicTopCities(client.ga4_property_id, 14),
    ]);
    const autoAdjust = await applyNoBudgetStrategyShift(client, yd, campaignPerfToday, adsProfile);
    const bidding = chooseBiddingMode(yd, adsProfile, 0);
    const strategyLine = await buildGoogleAdsStrategyLine(
        client,
        yd,
        topCampaign.campaign_name,
        adsProfile,
        organicTopCities,
        autoAdjust,
    );

    const campaignRowsRaw = matchedYd
        .map((row) => {
            const spend = Number(row.spend || 0);
            const clicks = Number(row.clicks || 0);
            const impressions = Number(row.impr || 0);
            const conversions = Number(row.conv || 0);
            const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
            const roas = spend > 0 ? (conversions * 150000) / spend : 0;
            return {
                campaignName: row.campaign_name || 'Campaign Aktif',
                spend,
                ctr,
                roas,
                conversions,
            };
        })
        .sort((a, b) => b.spend - a.spend || b.conversions - a.conversions || b.ctr - a.ctr);

    const campaignRows = campaignRowsRaw
        .filter((row) => row.spend > 0 || row.conversions > 0 || row.ctr > 0)
        .slice(0, 4);

    const dailyBudget = Number(adsProfile?.daily_budget || 0);
    const budgetPct = dailyBudget > 0 ? Math.min(999, Math.round((yd.spend / dailyBudget) * 100)) : null;
    const topByRoas = campaignRowsRaw
        .slice()
        .sort((a, b) => (b.roas - a.roas) || (b.conversions - a.conversions))[0] || null;
    const watchItem = campaignRowsRaw.find((row) => row.roas > 0 && row.roas < 2)
        || campaignRowsRaw.find((row) => row.conversions === 0 && row.spend > 0)
        || null;
    const ragLine = cleanOneLine(bizOneLiner(client), '');

    const lines = [
        `✅ LAPORAN ADS HARIAN — ${client.domain}`,
        `📅 ${todayWib()}`,
        '',
        'GOOGLE ADS:',
    ];

    if (campaignRows.length > 0) {
        campaignRows.forEach((row) => {
            lines.push(`• ${row.campaignName} | Spend: ${fmtRpShort(row.spend)} | CTR: ${row.ctr.toFixed(1)}% | ROAS: ${row.roas.toFixed(1)}`);
        });
        if (campaignRowsRaw.length > campaignRows.length) {
            lines.push(`• +${campaignRowsRaw.length - campaignRows.length} campaign lain (lihat detail di dashboard)`);
        }
    } else {
        lines.push(`• ${topCampaign.campaign_name} | Spend: ${fmtRpShort(yd.spend)} | CTR: 0.0% | ROAS: 0.0`);
    }

    lines.push('');
    lines.push(
        budgetPct === null
            ? `💰 Total Spend: ${fmtRp(yd.spend)} / Budget: belum di-set`
            : `💰 Total Spend: ${fmtRp(yd.spend)} / Budget ${fmtRp(dailyBudget)} (${budgetPct}%)`
    );

    if (topByRoas) {
        lines.push(`🏆 Top: ${topByRoas.campaignName} — ROAS ${topByRoas.roas.toFixed(1)}x`);
    }
    if (watchItem) {
        lines.push(`⚠️ Perlu perhatian: ${watchItem.campaignName} — ROAS ${watchItem.roas.toFixed(1)}x`);
    }

    if (ragLine) {
        lines.push(`🎯 Konteks bisnis: ${ragLine}`);
    }
    lines.push(`🧠 Analisis hari ini: ${strategyLine}`);
    if (autoAdjust.changed) {
        lines.push(`🛠️ Aksi sistem: ${autoAdjust.note}`);
    }

    return lines.filter((line) => line !== null && line !== undefined).join('\n');
}

// ─── META ADS BRIEF ──────────────────────────────────────────────────────────
async function buildMetaAdsBrief(client, db) {
    const yesterday = yesterdayYmd();

    const yd = await get(db,
        `SELECT SUM(impressions) AS impr, SUM(clicks) AS clicks,
                SUM(spend) AS spend, SUM(conversions) AS conv,
                SUM(reach) AS reach, AVG(cpm) AS cpm
         FROM ads_snapshots
         WHERE client_id=? AND platform IN ('meta','facebook_ads','meta_ads')
         AND date(timestamp)=?`,
        [client.client_id, yesterday]);

    const recentCampaigns = await all(db,
        `SELECT DISTINCT campaign_name FROM ads_snapshots
         WHERE client_id=? AND platform IN ('meta','facebook_ads','meta_ads')
         AND date(timestamp) >= date('now','-3 days')
         ORDER BY timestamp DESC LIMIT 3`,
        [client.client_id]);

    // Also check meta_campaign_mapping_audit
    const metaAudit = await all(db,
        `SELECT campaign_name, SUM(impressions) AS impr, SUM(clicks) AS clicks, SUM(spend) AS spend
         FROM meta_campaign_mapping_audit
         WHERE mapped_client_id=? AND date(audit_date)=?
         GROUP BY campaign_name ORDER BY spend DESC LIMIT 3`,
        [client.client_id, yesterday]);

    const hasData = (yd?.impr > 0) || (yd?.spend > 0) || metaAudit.length > 0;
    if (!hasData) return null;

    const bio = bizOneLiner(client);
    const allCampaigns = recentCampaigns.length > 0
        ? recentCampaigns.map(c => `   • ${c.campaign_name}`).join('\n')
        : metaAudit.length > 0
            ? metaAudit.map(c => `   • ${c.campaign_name}`).join('\n')
            : '   • Campaign Meta Aktif';

    const strategy = await buildStrategyText(
        { spend: yd?.spend, reach: yd?.reach, conv: yd?.conv, impr: yd?.impr, domain: client.domain },
        'Meta Ads', client.nama
    ) || `Fokus hari ini: perketat audience relevan dan refresh creative yang CTR rendah.`;

    return [
        `Halo kak ${client.nama},`,
        `Laporan Meta Ads ${todayWib()}`,
        `Campaign: ${allCampaigns.replace(/\n/g, '; ')}`,
        `Impresi : ${fmtNum(yd?.impr || 0)}`,
        `Klik : ${fmtNum(yd?.clicks || 0)}`,
        `Konversi : ${fmtNum(yd?.conv || 0)}`,
        `Spend : ${fmtRp(yd?.spend || 0)}`,
        `Strategy campaign hari ini : ${cleanOneLine(strategy)}`,
    ].join('\n');
}

// ─── SEO BRIEF ───────────────────────────────────────────────────────────────
async function buildSeoBrief(client, db) {
    const today = todayYmd();

    const [pubToday, pubWeek, totalKw, bestRank, gscData] = await Promise.all([
        get(db,
            `SELECT COUNT(*) AS cnt FROM keywords
             WHERE client_id=? AND date(COALESCE(published_at, created_at))=?
             AND status IN ('published','indexed')`,
            [client.client_id, today]),
        get(db,
            `SELECT COUNT(*) AS cnt FROM keywords
             WHERE client_id=? AND date(COALESCE(published_at, created_at)) >= date('now', '-7 days')
             AND status IN ('published','indexed')`,
            [client.client_id]),
        get(db,
            `SELECT COUNT(*) AS total, SUM(CASE WHEN status='indexed' THEN 1 ELSE 0 END) AS indexed
             FROM keywords WHERE client_id=?`,
            [client.client_id]),
        get(db,
            `SELECT MIN(CAST(gsc_position AS REAL)) AS best FROM keywords
             WHERE client_id=? AND gsc_position IS NOT NULL AND CAST(gsc_position AS REAL) > 0`,
            [client.client_id]),
        get(db,
            `SELECT SUM(gsc_impressions_30d) AS impr, SUM(gsc_clicks_30d) AS clicks, AVG(gsc_position) AS pos
             FROM keywords WHERE client_id=? AND gsc_impressions_30d > 0`,
            [client.client_id]),
    ]);

    const bio = bizOneLiner(client);
    const strategy = await buildStrategyText(
        { domain: client.domain, totalKeywords: totalKw?.total, indexed: totalKw?.indexed, bestRank: bestRank?.best, pubWeek: pubWeek?.cnt, impressions: gscData?.impr },
        'SEO', client.nama
    ) || `Fokus hari ini: tingkatkan internal linking dan optimasi halaman dengan impressi tinggi namun CTR rendah.`;

    return [
        `Halo kak ${client.nama},`,
        `Update SEO ${todayWib()}`,
        `Artikel tayang hari ini : ${pubToday?.cnt || 0}`,
        `Total keyword : ${totalKw?.total || 0} (indexed: ${totalKw?.indexed || 0})`,
        `Ranking terbaik : #${Math.round(bestRank?.best || 0) || 'N/A'}`,
        `Impresi GSC : ${fmtNum(gscData?.impr || 0)}`,
        `Klik GSC : ${fmtNum(gscData?.clicks || 0)}`,
        `Fokus hari ini : ${cleanOneLine(strategy)}`,
    ].join('\n');
}

// ─── ANALYTICS BRIEF (all-channel funnel + worker delegation) ────────────────
async function buildAnalyticsBrief(client, db) {
    const today = todayYmd();

    const [funnel, adsToday, metaToday, workers] = await Promise.all([
        get(db,
            `SELECT users, sessions, conversions, avg_duration_seconds,
                    bounce_rate, organic_users, paid_users, social_users, direct_users, other_users
             FROM daily_funnel_audit WHERE client_id=? AND audit_date=?`,
            [client.client_id, today]),
        getGoogleAdsDaySummary(db, client, today, { preferHealth: false }),
        get(db,
            `SELECT SUM(spend) AS spend, SUM(conversions) AS conv, SUM(reach) AS reach
             FROM ads_snapshots
             WHERE client_id=? AND platform IN ('meta','facebook_ads','meta_ads') AND date(timestamp)=?`,
            [client.client_id, today]),
        all(db,
            `SELECT action_area, delegated_worker, recommendation, priority, status, last_result
             FROM strategy_action_queue
             WHERE client_id=? AND status IN ('proposed','running','done')
             ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, id DESC
             LIMIT 6`,
            [client.client_id]),
    ]);

    const users = funnel?.users || 0;
    const sessions = funnel?.sessions || 0;
    const conv = funnel?.conversions || 0;
    const organic = funnel?.organic_users || 0;
    const paid = funnel?.paid_users || 0;
    const direct = funnel?.direct_users || 0;
    const social = funnel?.social_users || 0;
    const avgDur = funnel
        ? `${Math.floor((funnel.avg_duration_seconds || 0) / 60)}m ${Math.round((funnel.avg_duration_seconds || 0) % 60)}s`
        : '0m 0s';

    const workerLines = workers.length > 0
        ? workers.slice(0, 3).map(w => `${w.delegated_worker}: ${(w.recommendation || '').slice(0, 70)}`)
        : ['Belum ada delegasi worker aktif.'];

    const strategy = await buildStrategyText(
        { users, sessions, conv, organic, paid, bounce: funnel?.bounce_rate, domain: client.domain },
        'Analytics & Strategy', client.nama
    ) || `Fokus: tingkatkan traffic organic dan optimalkan halaman dengan bounce rate tinggi agar konversi membaik.`;

    const lines = [
        `Halo kak ${client.nama},`,
        `Rangkuman Analytics ${todayWib()}`,
        `Akuisisi: Users ${fmtNum(users)} | Sesi ${fmtNum(sessions)} | Organic ${fmtNum(organic)} | Paid ${fmtNum(paid)}`,
        `Interaksi: Avg Durasi ${avgDur} | Bounce ${fmtPct(funnel?.bounce_rate || 0)}`,
        `Konversi: ${fmtNum(conv)}`,
    ];

    if (has(client, 'google-ads') && ((adsToday?.spend || 0) > 0 || (adsToday?.clicks || 0) > 0)) {
        lines.push('');
        lines.push(`Google Ads: Spend ${fmtRp(adsToday.spend)} | Conv ${fmtNum(adsToday.conv)} | Klik ${fmtNum(adsToday.clicks)}`);
    }
    if ((has(client, 'meta-ads') || has(client, 'meta ads')) && ((metaToday?.spend || 0) > 0 || (metaToday?.reach || 0) > 0)) {
        lines.push(`Meta Ads: Reach ${fmtNum(metaToday.reach)} | Spend ${fmtRp(metaToday.spend)} | Conv ${fmtNum(metaToday.conv)}`);
    }

    lines.push(`Strategi hari ini: ${cleanOneLine(strategy)}`);
    lines.push(`Delegasi worker:`);
    workerLines.forEach(l => lines.push(l));

    return lines.join('\n');
}

// ─── CONSOLIDATED BRIEF BUILDER ──────────────────────────────────────────────
async function buildConsolidatedBrief(client, db) {
    const today = todayYmd();
    const yesterday = yesterdayYmd();
    const activeServices = parseServices(client.layanan)
        .map((s) => String(s || '').trim().toLowerCase())
        .filter(Boolean);

    let kpiTargets = {};
    try {
        kpiTargets = JSON.parse(client?.kpi_targets || '{}') || {};
    } catch (_) {
        kpiTargets = {};
    }

    // Skip truly empty configs
    if (activeServices.length === 0) return null;

    const [googleAdsToday, googleAdsYesterday, metaAdsToday, metaAdsYesterday, funnelToday, funnelYesterday, keywordStats, doneRows, nextRows, pendingApprovalRows, latestDivisionScore, weekAgoDivisionScore, c7Summary] = await Promise.all([
        getGoogleAdsDaySummary(db, client, today, { preferHealth: false }),
        getGoogleAdsDaySummary(db, client, yesterday),
        get(
            db,
            `SELECT
                SUM(COALESCE(spend,0)) AS spend,
                SUM(COALESCE(conversions,0)) AS conv,
                SUM(COALESCE(clicks,0)) AS clicks,
                SUM(COALESCE(impressions,0)) AS impressions
             FROM ads_snapshots
             WHERE client_id = ?
               AND date(timestamp) = ?
               AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')`,
            [client.client_id, today]
        ),
        get(
            db,
            `SELECT
                SUM(COALESCE(spend,0)) AS spend,
                SUM(COALESCE(conversions,0)) AS conv,
                SUM(COALESCE(clicks,0)) AS clicks,
                SUM(COALESCE(impressions,0)) AS impressions
             FROM ads_snapshots
             WHERE client_id = ?
               AND date(timestamp) = ?
               AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')`,
            [client.client_id, yesterday]
        ),
        get(
            db,
            `SELECT users, bounce_rate, organic_users, paid_users
             FROM daily_funnel_audit
             WHERE client_id = ?
               AND audit_date = ?`,
            [client.client_id, today]
        ),
        get(
            db,
            `SELECT users, bounce_rate, organic_users, paid_users
             FROM daily_funnel_audit
             WHERE client_id = ?
               AND audit_date = ?`,
            [client.client_id, yesterday]
        ),
        get(
            db,
            `SELECT
                SUM(CASE WHEN CAST(gsc_position AS REAL) > 0 AND CAST(gsc_position AS REAL) <= 10 THEN 1 ELSE 0 END) AS page1
             FROM keywords
             WHERE client_id = ?`,
            [client.client_id]
        ),
        all(
            db,
            `SELECT action_area, recommendation, last_result, status, delegated_worker, division
             FROM strategy_action_queue
             WHERE client_id = ?
               AND status = 'done'
               AND date(COALESCE(worker_completed_at, last_run_at, updated_at, created_at)) = ?
             ORDER BY id DESC
             LIMIT 4`,
            [client.client_id, today]
        ),
        all(
            db,
            `SELECT action_area, recommendation, delegated_worker, division, status, approval_status
             FROM strategy_action_queue
             WHERE client_id = ?
                             AND queue_type = 'worker'
                             AND approval_status = 'approved'
                             AND status IN ('proposed','running')
             ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END,
                      CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                      id DESC
             LIMIT 3`,
            [client.client_id]
        ),
        all(
            db,
            `SELECT id, action_area, recommendation, delegated_worker, division, priority
             FROM strategy_action_queue
             WHERE client_id = ?
               AND approval_status = 'pending'
               AND status = 'proposed'
             ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                      datetime(created_at) DESC
             LIMIT 5`,
            [client.client_id]
        ),
        get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`, [client.client_id]),
        get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? AND datetime(created_at) <= datetime('now', '-7 days') ORDER BY datetime(created_at) DESC LIMIT 1`, [client.client_id]),
        getC7BriefingSummary(db, client.client_id, 'yesterday'),
    ]);

    const fallbackPrevDivisionScore = !weekAgoDivisionScore
        ? await get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1 OFFSET 1`, [client.client_id])
        : null;

    const prevScore = weekAgoDivisionScore || fallbackPrevDivisionScore || latestDivisionScore || {};

    const metrics = {
        ads24h: {
            spend: Number(googleAdsYesterday?.spend || 0) + Number(metaAdsYesterday?.spend || 0),
            conv: Number(googleAdsYesterday?.conversions || 0) + Number(metaAdsYesterday?.conv || 0),
            clicks: Number(googleAdsYesterday?.clicks || 0) + Number(metaAdsYesterday?.clicks || 0),
            impressions: Number(googleAdsYesterday?.impressions || 0) + Number(metaAdsYesterday?.impressions || 0),
        },
        adsToday: {
            spend: Number(googleAdsToday?.spend || 0) + Number(metaAdsToday?.spend || 0),
            conv: Number(googleAdsToday?.conversions || 0) + Number(metaAdsToday?.conv || 0),
            clicks: Number(googleAdsToday?.clicks || 0) + Number(metaAdsToday?.clicks || 0),
            impressions: Number(googleAdsToday?.impressions || 0) + Number(metaAdsToday?.impressions || 0),
        },
        analyticsToday: {
            users: Number(funnelToday?.users || 0),
            organic_users: Number(funnelToday?.organic_users || 0),
            bounce_rate: Number(funnelToday?.bounce_rate || 0),
        },
        analyticsYesterday: {
            users: Number(funnelYesterday?.users || 0),
            organic_users: Number(funnelYesterday?.organic_users || 0),
            bounce_rate: Number(funnelYesterday?.bounce_rate || 0),
        },
        keywordStats: {
            page1: Number(keywordStats?.page1 || 0),
        },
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
    };

    return formatClientEveningBrief(
        {
            client_id: client.client_id,
            nama: client.nama || client.domain || '—',
            domain: client.domain,
            activeServices,
        },
        metrics,
        {
            doneRows,
            nextRows,
            pendingApprovalRows,
            pendingApprovalCount: pendingApprovalRows.length,
            topRecommendation: pendingApprovalRows[0]?.recommendation || nextRows[0]?.recommendation || doneRows[0]?.recommendation || '',
            c7Summary,
            dashboardUrl: getClientDashboardUrl(client),
        },
        'client_evening_a'
    );
}

// ─── MAIN RUNNER ─────────────────────────────────────────────────────────────
async function runDailyClientBrief(options = {}) {
    const db = openDb();
    const forcedTestTo = String(options.testTo || process.env.OPENCLAW_TEST_WA_TO || '').replace(/[^0-9]/g, '');
    const stats = { sent: 0, skipped: 0, noData: 0, failed: 0, clients: [] };

    try {
        if (forcedTestTo) {
            console.log(`[DailyBrief] TEST MODE ACTIVE → all messages will be sent to ${forcedTestTo}`);
        }
        const clients = await all(db, `SELECT * FROM clients WHERE status='active'`);

        for (const client of clients) {
            console.log(`[DailyBrief] Processing: ${client.nama} (${client.domain})`);
            const phone = forcedTestTo || String(client.telegram_chat_id || '').replace(/[^0-9]/g, '');
            if (!phone || phone.length < 8 || (!forcedTestTo && /x/i.test(String(client.telegram_chat_id || '')))) {
                console.log(`[DailyBrief] Skipped ${client.domain} — no valid WA number`);
                stats.skipped++;
                continue;
            }

            // Build ONE consolidated message
            const message = await buildConsolidatedBrief(client, db);
            if (!message) {
                console.log(`[DailyBrief] No data to send for ${client.domain}`);
                stats.noData++;
                continue;
            }

            const result = sendWA(phone, message);
            if (result.ok) {
                stats.sent++;
                stats.clients.push({ domain: client.domain, sent: 1, target: phone });
            } else {
                stats.failed++;
                console.warn(`[DailyBrief] ${client.domain}: ${result.reason}`);
            }
        }

        // Owner summary Telegram alert
        const ownerMsg =
            `📬 <b>DAILY BRIEF 17:00 WIB selesai</b>\n` +
            `✅ Terkirim  : ${stats.sent} klien\n` +
            `⚠️ Gagal     : ${stats.failed}\n` +
            `⏭️ Skip      : ${stats.skipped}\n` +
            `📭 No data   : ${stats.noData}\n` +
            (forcedTestTo ? `🧪 Mode test : aktif (${forcedTestTo})\n` : '') +
            (stats.clients.length > 0
                ? `\n📋 Detail:\n${stats.clients.map(c => `• ${c.domain}: ${c.sent} pesan → ${c.target}`).join('\n')}`
                : '');
        await sendAlert('INFO', 'DAILY_BRIEF', 'System', ownerMsg);

        console.log(`[DailyBrief] Done: sent=${stats.sent} skipped=${stats.skipped} failed=${stats.failed}`);
        return stats;
    } finally {
        db.close();
    }
}

// ─── CLI / executor entry point ───────────────────────────────────────────────
if (require.main === module) {
    const idx = process.argv.indexOf('--test-to');
    const testTo = idx >= 0 ? process.argv[idx + 1] : '';
    runDailyClientBrief({ testTo })
        .then(s => { console.log('[DailyBrief] Complete:', JSON.stringify(s)); process.exit(0); })
        .catch(e => { console.error('[DailyBrief] Fatal:', e.message); process.exit(1); });
}

module.exports = { runDailyClientBrief, buildConsolidatedBrief, buildGoogleAdsBrief, buildMetaAdsBrief, buildSeoBrief, buildAnalyticsBrief };
    try {
        execSync(`${WACLI} send text --to "${norm}" --message "${escaped}"`, {
            timeout: 15000, stdio: 'pipe',
        });
        console.log(`[DailyBrief] WA ✓ → ${norm}`);
        return { ok: true };
    } catch (err) {
        console.error(`[DailyBrief] WA ✗ ${norm}: ${err.message}`);
        return { ok: false, reason: err.message };
    }
}

// ─── LLM strategy generator ──────────────────────────────────────────────────
async function buildStrategyText(context, serviceType, clientName) {
    const systemPrompt =
        `Kamu adalah strateg marketing digital OpenClaw Agency. Buat strategi harian ${serviceType} ` +
        `untuk klien "${clientName}" dalam 2-3 kalimat singkat, tanpa markdown, tanpa bintang, ` +
        `pakai bahasa semi-formal Indonesia yang friendly. Fokus pada aksi nyata hari ini.`;
    try {
        const res = await optimizeRequest(systemPrompt, context, `daily-brief-${serviceType}`, {
            delta: { significant: true },
            severity: 'info',
        });
        if (res.usedLLM) {
            return String(res.prompt || '').replace(/\*\*/g, '').replace(/\*/g, '').trim();
        }
    } catch { /* fall through to null */ }
    return null;
}

// ─── GOOGLE ADS BRIEF ────────────────────────────────────────────────────────
async function buildGoogleAdsBrief(client, db) {
    const yesterday = yesterdayYmd();
    const today = todayYmd();

    const [yesterdaySummary, todaySummary] = await Promise.all([
        getGoogleAdsDaySummary(db, client, yesterday),
        getGoogleAdsDaySummary(db, client, today, { preferHealth: false }),
    ]);

    const matchedYd = yesterdaySummary.campaigns;
    const yd = {
        impr: Number(yesterdaySummary.impr || 0),
        clicks: Number(yesterdaySummary.clicks || 0),
        spend: Number(yesterdaySummary.spend || 0),
        conv: Number(yesterdaySummary.conv || 0),
    };
    const activeCampaigns = (todaySummary.campaigns || [])
        .filter((campaign) => Number(campaign.impr) > 0 || Number(campaign.spend) > 0);

    // Keep briefing deterministic even when data is sparse (avoid null message)
    const topCampaign = activeCampaigns[0] || matchedYd[0] || { campaign_name: 'Campaign Aktif' };
    const adsProfile = await getClientAdsProfile(db, client.client_id);
    const [campaignPerfToday, organicTopCities] = await Promise.all([
        fetchGoogleAdsCampaignPerf(client.google_ads_customer_id, today),
        fetchOrganicTopCities(client.ga4_property_id, 14),
    ]);
    const autoAdjust = await applyNoBudgetStrategyShift(client, yd, campaignPerfToday, adsProfile);
    const bidding = chooseBiddingMode(yd, adsProfile, 0);
    const strategyLine = await buildGoogleAdsStrategyLine(
        client,
        yd,
        topCampaign.campaign_name,
        adsProfile,
        organicTopCities,
        autoAdjust,
    );

    const campaignRowsRaw = matchedYd
        .map((row) => {
            const spend = Number(row.spend || 0);
            const clicks = Number(row.clicks || 0);
            const impressions = Number(row.impr || 0);
            const conversions = Number(row.conv || 0);
            const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
            const roas = spend > 0 ? (conversions * 150000) / spend : 0;
            return {
                campaignName: row.campaign_name || 'Campaign Aktif',
                spend,
                ctr,
                roas,
                conversions,
            };
        })
        .sort((a, b) => b.spend - a.spend || b.conversions - a.conversions || b.ctr - a.ctr);

    const campaignRows = campaignRowsRaw
        .filter((row) => row.spend > 0 || row.conversions > 0 || row.ctr > 0)
        .slice(0, 4);

    const dailyBudget = Number(adsProfile?.daily_budget || 0);
    const budgetPct = dailyBudget > 0 ? Math.min(999, Math.round((yd.spend / dailyBudget) * 100)) : null;
    const topByRoas = campaignRowsRaw
        .slice()
        .sort((a, b) => (b.roas - a.roas) || (b.conversions - a.conversions))[0] || null;
    const watchItem = campaignRowsRaw.find((row) => row.roas > 0 && row.roas < 2)
        || campaignRowsRaw.find((row) => row.conversions === 0 && row.spend > 0)
        || null;
    const ragLine = cleanOneLine(bizOneLiner(client), '');

    const lines = [
        `✅ LAPORAN ADS HARIAN — ${client.domain}`,
        `📅 ${todayWib()}`,
        '',
        'GOOGLE ADS:',
    ];

    if (campaignRows.length > 0) {
        campaignRows.forEach((row) => {
            lines.push(`• ${row.campaignName} | Spend: ${fmtRpShort(row.spend)} | CTR: ${row.ctr.toFixed(1)}% | ROAS: ${row.roas.toFixed(1)}`);
        });
        if (campaignRowsRaw.length > campaignRows.length) {
            lines.push(`• +${campaignRowsRaw.length - campaignRows.length} campaign lain (lihat detail di dashboard)`);
        }
    } else {
        lines.push(`• ${topCampaign.campaign_name} | Spend: ${fmtRpShort(yd.spend)} | CTR: 0.0% | ROAS: 0.0`);
    }

    lines.push('');
    lines.push(
        budgetPct === null
            ? `💰 Total Spend: ${fmtRp(yd.spend)} / Budget: belum di-set`
            : `💰 Total Spend: ${fmtRp(yd.spend)} / Budget ${fmtRp(dailyBudget)} (${budgetPct}%)`
    );

    if (topByRoas) {
        lines.push(`🏆 Top: ${topByRoas.campaignName} — ROAS ${topByRoas.roas.toFixed(1)}x`);
    }
    if (watchItem) {
        lines.push(`⚠️ Perlu perhatian: ${watchItem.campaignName} — ROAS ${watchItem.roas.toFixed(1)}x`);
    }

    if (ragLine) {
        lines.push(`🎯 Konteks bisnis: ${ragLine}`);
    }
    lines.push(`🧠 Analisis hari ini: ${strategyLine}`);
    if (autoAdjust.changed) {
        lines.push(`🛠️ Aksi sistem: ${autoAdjust.note}`);
    }

    return lines.filter((line) => line !== null && line !== undefined).join('\n');
}

// ─── META ADS BRIEF ──────────────────────────────────────────────────────────
async function buildMetaAdsBrief(client, db) {
    const yesterday = yesterdayYmd();

    const yd = await get(db,
        `SELECT SUM(impressions) AS impr, SUM(clicks) AS clicks,
                SUM(spend) AS spend, SUM(conversions) AS conv,
                SUM(reach) AS reach, AVG(cpm) AS cpm
         FROM ads_snapshots
         WHERE client_id=? AND platform IN ('meta','facebook_ads','meta_ads')
         AND date(timestamp)=?`,
        [client.client_id, yesterday]);

    const recentCampaigns = await all(db,
        `SELECT DISTINCT campaign_name FROM ads_snapshots
         WHERE client_id=? AND platform IN ('meta','facebook_ads','meta_ads')
         AND date(timestamp) >= date('now','-3 days')
         ORDER BY timestamp DESC LIMIT 3`,
        [client.client_id]);

    // Also check meta_campaign_mapping_audit
    const metaAudit = await all(db,
        `SELECT campaign_name, SUM(impressions) AS impr, SUM(clicks) AS clicks, SUM(spend) AS spend
         FROM meta_campaign_mapping_audit
         WHERE mapped_client_id=? AND date(audit_date)=?
         GROUP BY campaign_name ORDER BY spend DESC LIMIT 3`,
        [client.client_id, yesterday]);

    const hasData = (yd?.impr > 0) || (yd?.spend > 0) || metaAudit.length > 0;
    if (!hasData) return null;

    const bio = bizOneLiner(client);
    const allCampaigns = recentCampaigns.length > 0
        ? recentCampaigns.map(c => `   • ${c.campaign_name}`).join('\n')
        : metaAudit.length > 0
            ? metaAudit.map(c => `   • ${c.campaign_name}`).join('\n')
            : '   • Campaign Meta Aktif';

    const strategy = await buildStrategyText(
        { spend: yd?.spend, reach: yd?.reach, conv: yd?.conv, impr: yd?.impr, domain: client.domain },
        'Meta Ads', client.nama
    ) || `Fokus hari ini: perketat audience relevan dan refresh creative yang CTR rendah.`;

    return [
        `Halo kak ${client.nama},`,
        `Laporan Meta Ads ${todayWib()}`,
        `Campaign: ${allCampaigns.replace(/\n/g, '; ')}`,
        `Impresi : ${fmtNum(yd?.impr || 0)}`,
        `Klik : ${fmtNum(yd?.clicks || 0)}`,
        `Konversi : ${fmtNum(yd?.conv || 0)}`,
        `Spend : ${fmtRp(yd?.spend || 0)}`,
        `Strategy campaign hari ini : ${cleanOneLine(strategy)}`,
    ].join('\n');
}

// ─── SEO BRIEF ───────────────────────────────────────────────────────────────
async function buildSeoBrief(client, db) {
    const today = todayYmd();

    const [pubToday, pubWeek, totalKw, bestRank, gscData] = await Promise.all([
        get(db,
            `SELECT COUNT(*) AS cnt FROM keywords
             WHERE client_id=? AND date(COALESCE(published_at, created_at))=?
             AND status IN ('published','indexed')`,
            [client.client_id, today]),
        get(db,
            `SELECT COUNT(*) AS cnt FROM keywords
             WHERE client_id=? AND date(COALESCE(published_at, created_at)) >= date('now', '-7 days')
             AND status IN ('published','indexed')`,
            [client.client_id]),
        get(db,
            `SELECT COUNT(*) AS total, SUM(CASE WHEN status='indexed' THEN 1 ELSE 0 END) AS indexed
             FROM keywords WHERE client_id=?`,
            [client.client_id]),
        get(db,
            `SELECT MIN(CAST(gsc_position AS REAL)) AS best FROM keywords
             WHERE client_id=? AND gsc_position IS NOT NULL AND CAST(gsc_position AS REAL) > 0`,
            [client.client_id]),
        get(db,
            `SELECT SUM(gsc_impressions_30d) AS impr, SUM(gsc_clicks_30d) AS clicks, AVG(gsc_position) AS pos
             FROM keywords WHERE client_id=? AND gsc_impressions_30d > 0`,
            [client.client_id]),
    ]);

    const bio = bizOneLiner(client);
    const strategy = await buildStrategyText(
        { domain: client.domain, totalKeywords: totalKw?.total, indexed: totalKw?.indexed, bestRank: bestRank?.best, pubWeek: pubWeek?.cnt, impressions: gscData?.impr },
        'SEO', client.nama
    ) || `Fokus hari ini: tingkatkan internal linking dan optimasi halaman dengan impressi tinggi namun CTR rendah.`;

    return [
        `Halo kak ${client.nama},`,
        `Update SEO ${todayWib()}`,
        `Artikel tayang hari ini : ${pubToday?.cnt || 0}`,
        `Total keyword : ${totalKw?.total || 0} (indexed: ${totalKw?.indexed || 0})`,
        `Ranking terbaik : #${Math.round(bestRank?.best || 0) || 'N/A'}`,
        `Impresi GSC : ${fmtNum(gscData?.impr || 0)}`,
        `Klik GSC : ${fmtNum(gscData?.clicks || 0)}`,
        `Fokus hari ini : ${cleanOneLine(strategy)}`,
    ].join('\n');
}

// ─── ANALYTICS BRIEF (all-channel funnel + worker delegation) ────────────────
async function buildAnalyticsBrief(client, db) {
    const today = todayYmd();

    const [funnel, adsToday, metaToday, workers] = await Promise.all([
        get(db,
            `SELECT users, sessions, conversions, avg_duration_seconds,
                    bounce_rate, organic_users, paid_users, social_users, direct_users, other_users
             FROM daily_funnel_audit WHERE client_id=? AND audit_date=?`,
            [client.client_id, today]),
        getGoogleAdsDaySummary(db, client, today, { preferHealth: false }),
        get(db,
            `SELECT SUM(spend) AS spend, SUM(conversions) AS conv, SUM(reach) AS reach
             FROM ads_snapshots
             WHERE client_id=? AND platform IN ('meta','facebook_ads','meta_ads') AND date(timestamp)=?`,
            [client.client_id, today]),
        all(db,
            `SELECT action_area, delegated_worker, recommendation, priority, status, last_result
             FROM strategy_action_queue
             WHERE client_id=? AND status IN ('proposed','running','done')
             ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, id DESC
             LIMIT 6`,
            [client.client_id]),
    ]);

    const users = funnel?.users || 0;
    const sessions = funnel?.sessions || 0;
    const conv = funnel?.conversions || 0;
    const organic = funnel?.organic_users || 0;
    const paid = funnel?.paid_users || 0;
    const direct = funnel?.direct_users || 0;
    const social = funnel?.social_users || 0;
    const avgDur = funnel
        ? `${Math.floor((funnel.avg_duration_seconds || 0) / 60)}m ${Math.round((funnel.avg_duration_seconds || 0) % 60)}s`
        : '0m 0s';

    const workerLines = workers.length > 0
        ? workers.slice(0, 3).map(w => `${w.delegated_worker}: ${(w.recommendation || '').slice(0, 70)}`)
        : ['Belum ada delegasi worker aktif.'];

    const strategy = await buildStrategyText(
        { users, sessions, conv, organic, paid, bounce: funnel?.bounce_rate, domain: client.domain },
        'Analytics & Strategy', client.nama
    ) || `Fokus: tingkatkan traffic organic dan optimalkan halaman dengan bounce rate tinggi agar konversi membaik.`;

    const lines = [
        `Halo kak ${client.nama},`,
        `Rangkuman Analytics ${todayWib()}`,
        `Akuisisi: Users ${fmtNum(users)} | Sesi ${fmtNum(sessions)} | Organic ${fmtNum(organic)} | Paid ${fmtNum(paid)}`,
        `Interaksi: Avg Durasi ${avgDur} | Bounce ${fmtPct(funnel?.bounce_rate || 0)}`,
        `Konversi: ${fmtNum(conv)}`,
    ];

    if (has(client, 'google-ads') && ((adsToday?.spend || 0) > 0 || (adsToday?.clicks || 0) > 0)) {
        lines.push('');
        lines.push(`Google Ads: Spend ${fmtRp(adsToday.spend)} | Conv ${fmtNum(adsToday.conv)} | Klik ${fmtNum(adsToday.clicks)}`);
    }
    if ((has(client, 'meta-ads') || has(client, 'meta ads')) && ((metaToday?.spend || 0) > 0 || (metaToday?.reach || 0) > 0)) {
        lines.push(`Meta Ads: Reach ${fmtNum(metaToday.reach)} | Spend ${fmtRp(metaToday.spend)} | Conv ${fmtNum(metaToday.conv)}`);
    }

    lines.push(`Strategi hari ini: ${cleanOneLine(strategy)}`);
    lines.push(`Delegasi worker:`);
    workerLines.forEach(l => lines.push(l));

    return lines.join('\n');
}

// ─── CONSOLIDATED BRIEF BUILDER ──────────────────────────────────────────────
async function buildConsolidatedBrief(client, db) {
    const today = todayYmd();
    const yesterday = yesterdayYmd();
    const activeServices = parseServices(client.layanan)
        .map((s) => String(s || '').trim().toLowerCase())
        .filter(Boolean);

    let kpiTargets = {};
    try {
        kpiTargets = JSON.parse(client?.kpi_targets || '{}') || {};
    } catch (_) {
        kpiTargets = {};
    }

    // Skip truly empty configs
    if (activeServices.length === 0) return null;

    const [googleAdsToday, googleAdsYesterday, metaAdsToday, metaAdsYesterday, funnelToday, funnelYesterday, keywordStats, doneRows, nextRows, pendingApprovalRows, latestDivisionScore, weekAgoDivisionScore, c7Summary] = await Promise.all([
        getGoogleAdsDaySummary(db, client, today, { preferHealth: false }),
        getGoogleAdsDaySummary(db, client, yesterday),
        get(
            db,
            `SELECT
                SUM(COALESCE(spend,0)) AS spend,
                SUM(COALESCE(conversions,0)) AS conv,
                SUM(COALESCE(clicks,0)) AS clicks,
                SUM(COALESCE(impressions,0)) AS impressions
             FROM ads_snapshots
             WHERE client_id = ?
               AND date(timestamp) = ?
               AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')`,
            [client.client_id, today]
        ),
        get(
            db,
            `SELECT
                SUM(COALESCE(spend,0)) AS spend,
                SUM(COALESCE(conversions,0)) AS conv,
                SUM(COALESCE(clicks,0)) AS clicks,
                SUM(COALESCE(impressions,0)) AS impressions
             FROM ads_snapshots
             WHERE client_id = ?
               AND date(timestamp) = ?
               AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')`,
            [client.client_id, yesterday]
        ),
        get(
            db,
            `SELECT users, bounce_rate, organic_users, paid_users
             FROM daily_funnel_audit
             WHERE client_id = ?
               AND audit_date = ?`,
            [client.client_id, today]
        ),
        get(
            db,
            `SELECT users, bounce_rate, organic_users, paid_users
             FROM daily_funnel_audit
             WHERE client_id = ?
               AND audit_date = ?`,
            [client.client_id, yesterday]
        ),
        get(
            db,
            `SELECT
                SUM(CASE WHEN CAST(gsc_position AS REAL) > 0 AND CAST(gsc_position AS REAL) <= 10 THEN 1 ELSE 0 END) AS page1
             FROM keywords
             WHERE client_id = ?`,
            [client.client_id]
        ),
        all(
            db,
            `SELECT action_area, recommendation, last_result, status, delegated_worker, division
             FROM strategy_action_queue
             WHERE client_id = ?
               AND status = 'done'
               AND date(COALESCE(worker_completed_at, last_run_at, updated_at, created_at)) = ?
             ORDER BY id DESC
             LIMIT 4`,
            [client.client_id, today]
        ),
        all(
            db,
            `SELECT action_area, recommendation, delegated_worker, division, status, approval_status
             FROM strategy_action_queue
             WHERE client_id = ?
                             AND queue_type = 'worker'
                             AND approval_status = 'approved'
                             AND status IN ('proposed','running')
             ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END,
                      CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                      id DESC
             LIMIT 3`,
            [client.client_id]
        ),
        all(
            db,
            `SELECT id, action_area, recommendation, delegated_worker, division, priority
             FROM strategy_action_queue
             WHERE client_id = ?
               AND approval_status = 'pending'
               AND status = 'proposed'
             ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                      datetime(created_at) DESC
             LIMIT 5`,
            [client.client_id]
        ),
        get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`, [client.client_id]),
        get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? AND datetime(created_at) <= datetime('now', '-7 days') ORDER BY datetime(created_at) DESC LIMIT 1`, [client.client_id]),
        getC7BriefingSummary(db, client.client_id, 'yesterday'),
    ]);

    const fallbackPrevDivisionScore = !weekAgoDivisionScore
        ? await get(db, `SELECT seo_score, google_ads_score, meta_ads_score FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1 OFFSET 1`, [client.client_id])
        : null;

    const prevScore = weekAgoDivisionScore || fallbackPrevDivisionScore || latestDivisionScore || {};

    const metrics = {
        ads24h: {
            spend: Number(googleAdsYesterday?.spend || 0) + Number(metaAdsYesterday?.spend || 0),
            conv: Number(googleAdsYesterday?.conversions || 0) + Number(metaAdsYesterday?.conv || 0),
            clicks: Number(googleAdsYesterday?.clicks || 0) + Number(metaAdsYesterday?.clicks || 0),
            impressions: Number(googleAdsYesterday?.impressions || 0) + Number(metaAdsYesterday?.impressions || 0),
        },
        adsToday: {
            spend: Number(googleAdsToday?.spend || 0) + Number(metaAdsToday?.spend || 0),
            conv: Number(googleAdsToday?.conversions || 0) + Number(metaAdsToday?.conv || 0),
            clicks: Number(googleAdsToday?.clicks || 0) + Number(metaAdsToday?.clicks || 0),
            impressions: Number(googleAdsToday?.impressions || 0) + Number(metaAdsToday?.impressions || 0),
        },
        analyticsToday: {
            users: Number(funnelToday?.users || 0),
            organic_users: Number(funnelToday?.organic_users || 0),
            bounce_rate: Number(funnelToday?.bounce_rate || 0),
        },
        analyticsYesterday: {
            users: Number(funnelYesterday?.users || 0),
            organic_users: Number(funnelYesterday?.organic_users || 0),
            bounce_rate: Number(funnelYesterday?.bounce_rate || 0),
        },
        keywordStats: {
            page1: Number(keywordStats?.page1 || 0),
        },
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
    };

    return formatClientEveningBrief(
        {
            client_id: client.client_id,
            nama: client.nama || client.domain || '—',
            domain: client.domain,
            activeServices,
        },
        metrics,
        {
            doneRows,
            nextRows,
            pendingApprovalRows,
            pendingApprovalCount: pendingApprovalRows.length,
            topRecommendation: pendingApprovalRows[0]?.recommendation || nextRows[0]?.recommendation || doneRows[0]?.recommendation || '',
            c7Summary,
            dashboardUrl: getClientDashboardUrl(client),
        },
        'client_evening_a'
    );
}

// ─── MAIN RUNNER ─────────────────────────────────────────────────────────────
async function runDailyClientBrief(options = {}) {
    const db = openDb();
    const forcedTestTo = String(options.testTo || process.env.OPENCLAW_TEST_WA_TO || '').replace(/[^0-9]/g, '');
    const stats = { sent: 0, skipped: 0, noData: 0, failed: 0, clients: [] };

    try {
        if (forcedTestTo) {
            console.log(`[DailyBrief] TEST MODE ACTIVE → all messages will be sent to ${forcedTestTo}`);
        }
        const clients = await all(db, `SELECT * FROM clients WHERE status='active'`);

        for (const client of clients) {
            console.log(`[DailyBrief] Processing: ${client.nama} (${client.domain})`);
            const phone = forcedTestTo || String(client.telegram_chat_id || '').replace(/[^0-9]/g, '');
            if (!phone || phone.length < 8 || (!forcedTestTo && /x/i.test(String(client.telegram_chat_id || '')))) {
                console.log(`[DailyBrief] Skipped ${client.domain} — no valid WA number`);
                stats.skipped++;
                continue;
            }

            // Build ONE consolidated message
            const message = await buildConsolidatedBrief(client, db);
            if (!message) {
                console.log(`[DailyBrief] No data to send for ${client.domain}`);
                stats.noData++;
                continue;
            }

            const result = sendWA(phone, message);
            if (result.ok) {
                stats.sent++;
                stats.clients.push({ domain: client.domain, sent: 1, target: phone });
            } else {
                stats.failed++;
                console.warn(`[DailyBrief] ${client.domain}: ${result.reason}`);
            }
        }

        // Owner summary Telegram alert
        const ownerMsg =
            `📬 <b>DAILY BRIEF 17:00 WIB selesai</b>\n` +
            `✅ Terkirim  : ${stats.sent} klien\n` +
            `⚠️ Gagal     : ${stats.failed}\n` +
            `⏭️ Skip      : ${stats.skipped}\n` +
            `📭 No data   : ${stats.noData}\n` +
            (forcedTestTo ? `🧪 Mode test : aktif (${forcedTestTo})\n` : '') +
            (stats.clients.length > 0
                ? `\n📋 Detail:\n${stats.clients.map(c => `• ${c.domain}: ${c.sent} pesan → ${c.target}`).join('\n')}`
                : '');
        await sendAlert('INFO', 'DAILY_BRIEF', 'System', ownerMsg);

        console.log(`[DailyBrief] Done: sent=${stats.sent} skipped=${stats.skipped} failed=${stats.failed}`);
        return stats;
    } finally {
        db.close();
    }
}

// ─── CLI / executor entry point ───────────────────────────────────────────────
if (require.main === module) {
    const idx = process.argv.indexOf('--test-to');
    const testTo = idx >= 0 ? process.argv[idx + 1] : '';
    runDailyClientBrief({ testTo })
        .then(s => { console.log('[DailyBrief] Complete:', JSON.stringify(s)); process.exit(0); })
        .catch(e => { console.error('[DailyBrief] Fatal:', e.message); process.exit(1); });
}

module.exports = { runDailyClientBrief, buildConsolidatedBrief, buildGoogleAdsBrief, buildMetaAdsBrief, buildSeoBrief, buildAnalyticsBrief };
