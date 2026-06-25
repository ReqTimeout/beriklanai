// scripts/diagnosis-master.js
// ─────────────────────────────────────────────────────────────────────────────
// AI Strategist Decision Framework — Deep Diagnosis Engine
//
// AI panggil ini untuk menjawab pertanyaan strategik:
// "Kenapa ads tidak ada klik?", "Kenapa ROAS turun?", "Siapa target market?"
//
// Framework berpikir:
//   1. GOOGLE ADS → impression, CTR, CPC, bid strategy, keywords
//   2. GA4 ANALYTICS → users, bounce, device, traffic source, conversions
//   3. GSC → queries, CTR, position, indexing
//   4. KEYWORDS → ranking, search intent, competition
//   5. LANDING PAGE → speed, CTA, trust signals, bounce rate
//   6. COMPETITOR → what's working, gaps
//   7. COPYWRITING → ad copy, headlines, CTA relevance
//   8. BUSINESS CONTEXT → RAG, target audience, market scope
//   9. DIVISION SCORES → health per division
//
// Output: diagnosis + actionable tasks per division
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const { google } = require('googleapis');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { optimizeRequest } = require('./middleware/token-optimizer');
const { jobStarted, jobCompleted } = require('./middleware/notify');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const TZ = 'Asia/Jakarta';
const adsApi = new GoogleAdsApi();

// ─── DB helpers ──────────────────────────────────────────────────────────────
function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;');
    return db;
}
function get(db, sql, params = []) {
    return new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r || null))));
}
function all(db, sql, params = []) {
    return new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r || []))));
}

// ─── Timezone ────────────────────────────────────────────────────────────────
function todayYmd() { return new Date().toLocaleDateString('sv-SE', { timeZone: TZ }); }
function yesterdayYmd() {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}
function last7dYmd() {
    const d = new Date(); d.setDate(d.getDate() - 7);
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}
function last14dYmd() {
    const d = new Date(); d.setDate(d.getDate() - 14);
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}

// ─── JSON helpers ────────────────────────────────────────────────────────────
function parseJson(raw, fallback = null) {
    if (!raw) return fallback;
    try { const p = JSON.parse(raw); return p; } catch { return fallback; }
}
function parseJsonArray(raw) {
    if (!raw) return [];
    try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; }
}

// ─── FORMATTING ──────────────────────────────────────────────────────────────
function fmtRp(n) { return 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID'); }
function fmtNum(n) { return Number(n || 0).toLocaleString('id-ID'); }
function fmtPct(n) { return (Number(n || 0) * 100).toFixed(1) + '%'; }
function clean(text, max = 200) {
    if (!text) return '';
    return String(text).replace(/\*\*/g, '').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// ──────────────────────────────────────────────────────────────
// LAYER 1: GOOGLE ADS DIAGNOSIS
// ──────────────────────────────────────────────────────────────
async function diagnoseGoogleAds(db, clientId, customerId) {
    const today = todayYmd();
    const yesterday = yesterdayYmd();
    const last7 = last7dYmd();
    const last14 = last14dYmd();

    // Overall health
    const health = await get(db,
        `SELECT total_spend, total_clicks, total_impressions, total_conversions, avg_cpa, avg_ctr, health_score, status, campaigns_json
         FROM ads_daily_health WHERE client_id = ? AND date_key = ?`,
        [clientId, yesterday]);

    // 7-day summary
    const weekSummary = await get(db,
        `SELECT SUM(total_spend) AS spend, SUM(total_clicks) AS clicks,
                SUM(total_impressions) AS impr, SUM(total_conversions) AS conv
         FROM ads_daily_health WHERE client_id = ? AND date_key >= ? AND date_key <= ?`,
        [clientId, last7, yesterday]);

    // Week-over-week comparison
    const prevWeek = await get(db,
        `SELECT SUM(total_spend) AS spend, SUM(total_conversions) AS conv
         FROM ads_daily_health WHERE client_id = ? AND date_key >= ? AND date_key < ?`,
        [clientId, last14, last7]);

    // Parse campaigns from JSON (no direct campaign_name col in ads_daily_health)
    const campaigns = (() => {
        const cj = parseJson(health?.campaigns_json, []);
        return Array.isArray(cj) ? cj.slice(0, 10) : [];
    })();

    // Device breakdown from ads_device_breakdown
    const deviceBreakdown = await all(db,
        `SELECT device, SUM(spend) AS spend, SUM(clicks) AS clicks, SUM(impressions) AS impr, SUM(conversions) AS conv
         FROM ads_device_breakdown WHERE client_id = ? AND date_ymd >= ? AND date_ymd <= ?
         GROUP BY device ORDER BY spend DESC`,
        [clientId, last7, yesterday]);

    // Geo breakdown from ads_geo_breakdown
    const geoBreakdown = await all(db,
        `SELECT COALESCE(region, country, 'Unknown') AS region, SUM(spend) AS spend, SUM(clicks) AS clicks, SUM(conversions) AS conv
         FROM ads_geo_breakdown WHERE client_id = ? AND date_ymd >= ? AND date_ymd <= ?
         GROUP BY COALESCE(region, country)
         ORDER BY spend DESC LIMIT 5`,
        [clientId, last7, yesterday]);

    // Search terms / queries
    const searchTerms = await all(db,
        `SELECT search_term, match_type, SUM(spend) AS spend, SUM(clicks) AS clicks, SUM(conversions) AS conv
         FROM ads_search_terms WHERE client_id = ? AND date_ymd >= ? AND date_ymd <= ?
         GROUP BY search_term ORDER BY spend DESC LIMIT 10`,
        [clientId, last7, yesterday]);

    // Bidding strategies from campaign_diagnosis
    const diagnosisRows = await all(db,
        `SELECT campaign_id, campaign_name, overall_status, dimensions_json, prescriptions_json, diagnosed_at
         FROM campaign_diagnosis WHERE client_id = ?
         ORDER BY datetime(diagnosed_at) DESC LIMIT 10`,
        [clientId]);

    // Real-time Google Ads API data (live campaign names + statuses)
    let liveCampaigns = [];
    if (customerId) {
        try {
            const resp = await adsApi.query(customerId,
                `SELECT campaign.id, campaign.name, campaign.status,
                        metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
                 FROM campaign WHERE campaign.status = 'ENABLED' LIMIT 20`
            );
            const arr = parseJsonArray(resp?.results || resp);
            liveCampaigns = arr.map(r => ({
                name: r.campaign?.name || '',
                status: r.campaign?.status || '',
                impressions: Number(r.metrics?.impressions || 0),
                clicks: Number(r.metrics?.clicks || 0),
                spend: Number(r.metrics?.costMicros || r.metrics?.cost_micros || 0) / 1000000,
                conversions: Number(r.metrics?.conversions || 0),
            }));
        } catch (e) {
            console.warn(`[DiagnosisMaster] GADS API error: ${e.message}`);
        }
    }

    return {
        health,
        weekSummary,
        prevWeek,
        campaigns,
        deviceBreakdown,
        geoBreakdown,
        searchTerms,
        diagnosisRows,
        liveCampaigns,
    };
}

// ──────────────────────────────────────────────────────────────
// LAYER 2: GA4 ANALYTICS DIAGNOSIS
// ──────────────────────────────────────────────────────────────
async function diagnoseGA4(db, clientId, ga4PropertyId) {
    if (!ga4PropertyId) return null;
    const yesterday = yesterdayYmd();
    const last7 = last7dYmd();

    try {
        const saPath = path.resolve(__dirname, '..', 'config', 'service_account.json');
        const auth = new google.auth.GoogleAuth({ keyFile: saPath, scopes: ['https://www.googleapis.com/auth/analytics.readonly'] });
        const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });

        const endDate = new Date(); endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date(); startDate.setDate(startDate.getDate() - 7);
        const fmt = d => d.toISOString().split('T')[0];

        // Top pages
        const pagesResp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                dimensions: [{ name: 'pagePath' }],
                metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'bounceRate' }, { name: 'averageSessionDuration' }],
                orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
                limit: 10,
            },
        });

        // Device breakdown
        const deviceResp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                dimensions: [{ name: 'deviceCategory' }],
                metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'bounceRate' }, { name: 'conversions' }],
                limit: 10,
            },
        });

        // Traffic source
        const sourceResp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }],
                metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'bounceRate' }],
                orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
                limit: 10,
            },
        });

        // Geo
        const geoResp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                dimensions: [{ name: 'country' }, { name: 'city' }],
                metrics: [{ name: 'sessions' }, { name: 'totalUsers' }],
                orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
                limit: 10,
            },
        });

        // Conversions by channel
        const convResp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                dimensions: [{ name: 'sessionDefaultChannelGrouping' }],
                metrics: [{ name: 'conversions' }, { name: 'totalRevenue' }],
                limit: 10,
            },
        });

        return {
            topPages: (pagesResp?.data?.rows || []).map(r => ({
                path: r.dimensionValues?.[0]?.value || '',
                sessions: Number(r.metricValues?.[0]?.value || 0),
                users: Number(r.metricValues?.[1]?.value || 0),
                bounceRate: Number(r.metricValues?.[2]?.value || 0),
                avgDuration: Number(r.metricValues?.[3]?.value || 0),
            })),
            devices: (deviceResp?.data?.rows || []).map(r => ({
                device: r.dimensionValues?.[0]?.value || '',
                sessions: Number(r.metricValues?.[0]?.value || 0),
                users: Number(r.metricValues?.[1]?.value || 0),
                bounceRate: Number(r.metricValues?.[2]?.value || 0),
                conversions: Number(r.metricValues?.[3]?.value || 0),
            })),
            sources: (sourceResp?.data?.rows || []).map(r => ({
                source: r.dimensionValues?.[0]?.value || '',
                medium: r.dimensionValues?.[1]?.value || '',
                sessions: Number(r.metricValues?.[0]?.value || 0),
                users: Number(r.metricValues?.[1]?.value || 0),
                bounceRate: Number(r.metricValues?.[2]?.value || 0),
            })),
            geo: (geoResp?.data?.rows || []).map(r => ({
                country: r.dimensionValues?.[0]?.value || '',
                city: r.dimensionValues?.[1]?.value || '',
                sessions: Number(r.metricValues?.[0]?.value || 0),
                users: Number(r.metricValues?.[1]?.value || 0),
            })),
            conversions: (convResp?.data?.rows || []).map(r => ({
                channel: r.dimensionValues?.[0]?.value || '',
                conversions: Number(r.metricValues?.[0]?.value || 0),
                revenue: Number(r.metricValues?.[1]?.value || 0),
            })),
        };
    } catch (e) {
        console.warn(`[DiagnosisMaster] GA4 error: ${e.message}`);
        return null;
    }
}

// ──────────────────────────────────────────────────────────────
// LAYER 3: GSC DIAGNOSIS
// ──────────────────────────────────────────────────────────────
async function diagnoseGSC(db, clientId) {
    const last7 = last7dYmd();
    const last30 = new Date(); last30.setDate(last30.getDate() - 30);
    const last30Str = last30.toLocaleDateString('sv-SE', { timeZone: TZ });

    // From keywords table (GSC data synced there)
    const kwStats = await get(db,
        `SELECT COUNT(*) AS total,
                SUM(gsc_impressions_30d) AS impr, SUM(gsc_clicks_30d) AS clicks,
                AVG(gsc_position) AS avg_pos,
                SUM(CASE WHEN CAST(gsc_position AS REAL) BETWEEN 1 AND 3 THEN 1 ELSE 0 END) AS top3,
                SUM(CASE WHEN CAST(gsc_position AS REAL) BETWEEN 4 AND 10 THEN 1 ELSE 0 END) AS page1
         FROM keywords WHERE client_id = ?`,
        [clientId]);

    // Top queries by impressions
    const topQueries = await all(db,
        `SELECT keyword, gsc_position, gsc_impressions_30d, gsc_clicks_30d, status
         FROM keywords WHERE client_id = ? AND gsc_impressions_30d > 0
         ORDER BY gsc_impressions_30d DESC LIMIT 15`,
        [clientId]);

    return { kwStats, topQueries };
}

// ──────────────────────────────────────────────────────────────
// LAYER 4: KEYWORDS DIAGNOSIS
// ──────────────────────────────────────────────────────────────
async function diagnoseKeywords(db, clientId) {
    const yesterday = yesterdayYmd();
    const topByRank = await all(db,
        `SELECT keyword, gsc_position, gsc_impressions_30d, gsc_clicks_30d
         FROM keywords WHERE client_id = ? AND CAST(gsc_position AS REAL) > 0
         ORDER BY CAST(gsc_position AS REAL) ASC LIMIT 20`,
        [clientId]);

    const recentPublished = await all(db,
        `SELECT keyword, status, published_at, gsc_position
         FROM keywords WHERE client_id = ? AND date(COALESCE(published_at, created_at)) >= date(?, '-14 days')
         ORDER BY datetime(COALESCE(published_at, created_at)) DESC LIMIT 10`,
        [clientId, yesterday]);

    return { topByRank, recentPublished };
}

// ──────────────────────────────────────────────────────────────
// LAYER 5: LANDING PAGE AUDIT
// ──────────────────────────────────────────────────────────────
async function diagnoseLandingPage(db, clientId) {
    const last7 = last7dYmd();
    const yesterday = yesterdayYmd();

    const lpAudit = await get(db,
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN severity = 'CRITICAL' THEN 1 ELSE 0 END) AS critical,
                SUM(CASE WHEN severity = 'WARNING' THEN 1 ELSE 0 END) AS warning,
                AVG(bounce_rate) AS avg_bounce,
                AVG(sessions) AS avg_sessions,
                AVG(conversions) AS avg_conversions
         FROM lp_audit_snapshots WHERE client_id = ? AND audit_date >= ?`,
        [clientId, last7]);

    // Top problematic pages
    const problemPages = await all(db,
        `SELECT landing_page, severity, bounce_rate, sessions, conversions, avg_duration_s, diagnosis
         FROM lp_audit_snapshots WHERE client_id = ? AND audit_date >= ?
           AND severity IN ('CRITICAL', 'WARNING')
         ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 ELSE 1 END, bounce_rate DESC
         LIMIT 5`,
        [clientId, last7]);

    return { lpAudit, problemPages };
}

// ──────────────────────────────────────────────────────────────
// LAYER 6: COMPETITOR ANALYSIS
// ──────────────────────────────────────────────────────────────
async function diagnoseCompetitors(db, clientId) {
    const last7 = last7dYmd();

    const competitors = await all(db,
        `SELECT competitor_domain, competitor_name, is_active, created_at
         FROM competitor_registry WHERE client_id = ? AND is_active = 1 LIMIT 5`,
        [clientId]);

    const metrics = await all(db,
        `SELECT competitor_domain, metric_date, keyword_overlap, avg_our_position, avg_comp_position,
                keywords_we_win, keywords_they_win, opportunity_score, our_total_clicks, our_total_impressions
         FROM competitor_metrics WHERE client_id = ? AND metric_date >= date(?, '-7 days')
         ORDER BY datetime(metric_date) DESC LIMIT 20`,
        [clientId, last7]);

    return { competitors, metrics };
}

// ──────────────────────────────────────────────────────────────
// LAYER 7: COPYWRITING AUDIT
// ──────────────────────────────────────────────────────────────
async function diagnoseCopywriting(db, clientId) {
    const creatives = await all(db,
        `SELECT ad_type, impressions, clicks, ctr, conversions, cpa, performance_bucket, recommendation
         FROM ad_creative_tracking WHERE client_id = ? AND analysis_date >= date(?, '-7 days')
         ORDER BY impressions DESC LIMIT 5`,
        [clientId, last7dYmd()]);

    return { creatives };
}

// ──────────────────────────────────────────────────────────────
// LAYER 8: BUSINESS CONTEXT (RAG)
// ──────────────────────────────────────────────────────────────
async function diagnoseBusinessContext(clientId, clientDomain) {
    const profilePath = path.join(__dirname, '..', 'memory', 'clients', clientDomain, 'profile.md');
    const goalsPath = path.join(__dirname, '..', 'memory', 'clients', clientDomain, 'goals.md');

    let profile = null, goals = null;
    if (fs.existsSync(profilePath)) {
        profile = fs.readFileSync(profilePath, 'utf8').trim().slice(0, 2000);
    }
    if (fs.existsSync(goalsPath)) {
        goals = fs.readFileSync(goalsPath, 'utf8').trim().slice(0, 1000);
    }

    return { profile, goals };
}

// ──────────────────────────────────────────────────────────────
// LAYER 9: DIVISION SCORES
// ──────────────────────────────────────────────────────────────
async function diagnoseDivisionScores(db, clientId) {
    return await get(db,
        `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score, created_at
         FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`,
        [clientId]);
}

// ──────────────────────────────────────────────────────────────
// LAYER 10: STRATEGY ACTION QUEUE (for context)
// ──────────────────────────────────────────────────────────────
async function diagnoseStrategyQueue(db, clientId) {
    const pending = await all(db,
        `SELECT action_area, recommendation, priority, status, delegated_worker
         FROM strategy_action_queue WHERE client_id = ? AND approval_status = 'pending' AND status = 'proposed'
         ORDER BY CASE priority WHEN 'high' THEN 1 ELSE 3 END LIMIT 5`,
        [clientId]);

    const approved = await all(db,
        `SELECT action_area, recommendation, priority, status, delegated_worker
         FROM strategy_action_queue WHERE client_id = ? AND approval_status = 'approved' AND status IN ('proposed', 'running')
         ORDER BY CASE priority WHEN 'high' THEN 1 ELSE 3 END LIMIT 5`,
        [clientId]);

    return { pending, approved };
}

// ──────────────────────────────────────────────────────────────
// DETERMINISTIC ANALYSIS (Fallback when LLM unavailable)
// ──────────────────────────────────────────────────────────────
function generateDeterministicAnalysis(diagnosis, question = '') {
    const { client, layers } = diagnosis;
    const gads = layers.googleAds;
    const ga4 = layers.ga4;
    const gsc = layers.gsc;
    const kw = layers.keywords;
    const lp = layers.landingPage;
    const comp = layers.competitors;
    const copy = layers.copywriting;
    const scores = layers.divisionScores;
    const queue = layers.strategyQueue;

    const lines = [];
    lines.push(`═══════════════════════════════════════════════════════════`);
    lines.push(`🔍 DIAGNOSIS MASTER — ${(client.nama || client.domain).toUpperCase()}`);
    lines.push(`═══════════════════════════════════════════════════════════`);
    lines.push(`Pertanyaan: "${question}"`);
    lines.push(``);

    // 1. ROOT CAUSES
    lines.push(`📌 ROOT CAUSE ANALYSIS`);
    lines.push(`─────────────────────────────────────────────────────────────`);
    const rootCauses = [];

    const gadsSpend = Number(gads?.health?.total_spend || 0);
    const gadsClicks = Number(gads?.health?.total_clicks || 0);
    const gadsImpr = Number(gads?.health?.total_impressions || 0);
    const gadsConv = Number(gads?.health?.total_conversions || 0);
    const gadsCtr = gadsImpr > 0 ? ((gadsClicks / gadsImpr) * 100).toFixed(2) : '0.00';

    if (gadsSpend > 0 && gadsClicks === 0) rootCauses.push(`1. GADS spend Rp${fmtRp(gadsSpend)} TANPA klik — kemungkinan: bid terlalu rendah, keyword intent salah, atau ad rank tidak kompetitif.`);
    else if (gadsCtr > 0 && parseFloat(gadsCtr) < 1 && gadsSpend > 0) rootCauses.push(`2. CTR ${gadsCtr}% sangat rendah (benchmark 2-5%) — headline tidak relevant dengan keyword search intent.`);
    else if (gadsSpend === 0) rootCauses.push(`3. GADS spend = Rp0 — campaign belum aktif atau di-pause.`);
    if (gadsConv === 0 && gadsClicks > 0) rootCauses.push(`4. Klik ADA tapi 0 konversi — cek landing page relevance atau conversion tracking.`);
    const bounceRaw = Number(ga4?.topPages?.[0]?.bounceRate || 0);
    const bouncePct = bounceRaw > 1 ? bounceRaw : bounceRaw * 100;
    if (bouncePct > 60) rootCauses.push(`5. Bounce rate ${bouncePct.toFixed(0)}% tinggi — landing page tidak relevant atau slow loading.`);
    const avgPos = Number(gsc?.kwStats?.avg_pos || 0);
    if (avgPos > 20) rootCauses.push(`6. Avg organic position #${avgPos.toFixed(0)} — belum ranking page 1, organic traffic minimal.`);
    const lpW = Number(lp?.lpAudit?.warning || 0) + Number(lp?.lpAudit?.critical || 0);
    if (lpW > 50) rootCauses.push(`7. ${lp?.lpAudit?.critical || 0} LP critical + ${lp?.lpAudit?.warning || 0} warning — banyak halaman affect konversi.`);
    if (rootCauses.length === 0) lines.push(`✅ Tidak ada masalah kritis terdeteksi dari data.`);    else rootCauses.forEach(rc => lines.push(`• ${rc}`));
    lines.push(``);

    // 2. CROSS-DIVISION INSIGHTS
    lines.push(`📊 CROSS-DIVISION INSIGHTS`);
    lines.push(`─────────────────────────────────────────────────────────────`);

    lines.push(`\n🔵 GOOGLE ADS:`);
    if (gadsSpend > 0) {
        lines.push(`   Spend: ${fmtRp(gadsSpend)} | Clicks: ${fmtNum(gadsClicks)} | CTR: ${gadsCtr}% | Conv: ${fmtNum(gadsConv)}`);
        lines.push(`   CPA: ${gadsConv > 0 ? fmtRp(Math.round(gadsSpend / gadsConv)) : '-'}`);
        if (parseFloat(gadsCtr) < 1) lines.push(`   ⚠️ CTR ${gadsCtr}% rendah — cek headline relevance atau bidding.`);
        if (gadsConv === 0 && gadsClicks > 0) lines.push(`   ⚠️ Klik ada, 0 konversi — cek LP & tracking GA4.`);
    } else { lines.push(`   ⚠️ Campaign tidak aktif (spend = Rp0)`); }
    const geoD = (gads?.geoBreakdown || []).sort((a, b) => b.spend - a.spend);
    if (geoD.length > 0) lines.push(`   Top geo: ${geoD.slice(0, 3).map(g => `${g.region}:${fmtRp(g.spend)}`).join(' | ')}`);
    const devD = (gads?.deviceBreakdown || []);
    if (devD.length > 0) lines.push(`   Devices: ${devD.map(d => `${d.device}:${fmtRp(d.spend)}`).join(' | ')}`);

    lines.push(`\n🟢 ANALYTICS:`);
    const totalSess = (ga4?.topPages || []).reduce((s, p) => s + Number(p.sessions || 0), 0);
    lines.push(`   Sessions 7d: ${fmtNum(totalSess)}`);
    const topCities = (ga4?.geo || []).sort((a, b) => b.sessions - a.sessions);
    if (topCities.length > 0) lines.push(`   Top cities: ${topCities.slice(0, 3).map(g => `${g.city}(${fmtNum(g.sessions)})`).join(' | ')}`);
    const convCh = (ga4?.conversions || []).filter(c => Number(c.conversions) > 0);
    if (convCh.length > 0) lines.push(`   Channels: ${convCh.map(c => `${c.channel}:${c.conversions}conv`).join(' | ')}`);
    else lines.push(`   ⚠️ Tidak ada konversi dari GA4`);

    lines.push(`\n🔍 SEO/GSC:`);
    lines.push(`   Keywords: ${fmtNum(gsc?.kwStats?.total || 0)} | Page1: ${fmtNum(gsc?.kwStats?.page1 || 0)} | Top3: ${fmtNum(gsc?.kwStats?.top3 || 0)}`);
    lines.push(`   Avg pos: #${avgPos > 0 ? avgPos.toFixed(1) : '-'} | GSC Impr: ${fmtNum(gsc?.kwStats?.impr || 0)} | Clicks: ${fmtNum(gsc?.kwStats?.clicks || 0)}`);
    const topQ = (gsc?.topQueries || []).filter(q => !(q.keyword || '').toLowerCase().includes('sitemap')).slice(0, 5);
    if (topQ.length > 0) lines.push(`   Top queries: ${topQ.map(q => `${q.keyword}(#${Math.round(q.gsc_position || 99)})`).join(' | ')}`);
    lines.push(`   Published 14d: ${(kw?.recentPublished || []).length} keywords`);

    lines.push(`\n🟡 LANDING PAGE:`);
    lines.push(`   Issues: ${lp?.lpAudit?.critical || 0} critical, ${lp?.lpAudit?.warning || 0} warning`);
    lines.push(`   Avg bounce: ${(bouncePct > 0 ? bouncePct.toFixed(0) + '%' : '-')}`);
    const probLp = (lp?.problemPages || []).filter(p => p.severity === 'CRITICAL').slice(0, 2);
    if (probLp.length > 0) lines.push(`   Problem: ${probLp.map(p => `${p.landing_page?.slice(0, 40)}(${p.severity})`).join(' | ')}`);

    lines.push(`\n🟠 COMPETITOR:`);
    const compM = (comp?.metrics || []).filter(m => Number(m.keyword_overlap) > 0)[0];
    if (compM) lines.push(`   Our pos: #${Math.round(Number(compM.avg_our_position || 0))} | Comp pos: #${Math.round(Number(compM.avg_comp_position || 0))} | We win: ${compM.keywords_we_win || 0}kw`);
    else lines.push(`   Tidak ada data competitor — perlu setup competitor monitoring`);

    lines.push(`\n✍️ COPYWRITING:`);
    const creatives = copy?.creatives || [];
    if (creatives.length > 0) lines.push(`   Best: ${creatives[0]?.ad_type} | CTR: ${creatives[0]?.ctr}% | ${creatives[0]?.clicks} clicks`);
    else lines.push(`   ⚠️ Tidak ada creative data — GADS mungkin tidak aktif`);

    lines.push(`\n📈 DIVISION SCORES:`);
    const svcSet = new Set((client.services || []).map(s => s.toLowerCase()));
    const scoreDefs = [['google_ads_score','google-ads','Google Ads'],['seo_score','seo','SEO'],['meta_ads_score','meta-ads','Meta'],['analytics_score','analytics','Analytics']];
    for (const [key, svc, label] of scoreDefs) {
        if (!svcSet.has(svc)) continue;
        const val = Number(scores?.[key] || 0);
        if (val > 0) lines.push(`   ${val >= 70 ? '🟢' : val >= 50 ? '🟡' : '🔴'} ${label}: ${Math.round(val)}/100`);
    }
    lines.push(``);

    // 3. TASKS PER DIVISION
    lines.push(`📋 ACTIONABLE TASKS PER DIVISION`);
    lines.push(`─────────────────────────────────────────────────────────────`);
    const tasks = { 'Google Ads': [], 'SEO': [], 'Analytics': [], 'Website': [], 'Copywriting': [] };
    const HI = '🔴', MED = '🟡', LO = '⚪';

    if (gadsSpend === 0 && svcSet.has('google-ads')) tasks['Google Ads'].push([HI, 'Approve & aktifkan task "Reaktifkan Google Ads" di queue — prioritas #1.']);
    if (parseFloat(gadsCtr || '0') < 1 && gadsSpend > 0) {
        tasks['Google Ads'].push([HI, 'Perbaiki CTR — ubah headline agar lebih relevant dengan search intent target.']);
        tasks['Google Ads'].push([MED, 'Review search terms — negative keyword untuk irrelevant queries.']);
    }
    if (gadsConv === 0 && gadsClicks > 0) {
        tasks['Google Ads'].push([HI, 'Verifikasi conversion tracking GA4 vs GADS.']);
        tasks['Website'].push([HI, 'Audit landing page dari GADS — bounce rate per page.']);
    }
    if (avgPos > 15) tasks['SEO'].push([HI, `Avg pos #${Math.round(avgPos)} — optimasi meta + content untuk top queries.`]);
    if ((gsc?.kwStats?.page1 || 0) < 3) tasks['SEO'].push([HI, `Hanya ${gsc?.kwStats?.page1 || 0} keyword page 1 — prioritas 5 keyword highest intent.`]);
    const sitemapQ = (gsc?.topQueries || []).filter(q => (q.keyword || '').toLowerCase().includes('sitemap'));
    if (sitemapQ.length > 3) tasks['SEO'].push([HI, 'Banyak Sitemap URL indexed — buat dedicated landing page untuk top keywords.']);
    if (bouncePct > 60) tasks['Website'].push([HI, `Bounce ${bouncePct.toFixed(0)}% — cek page speed mobile + CTA + relevance.`]);
    if (probLp.length > 0) tasks['Website'].push([HI, `Fix ${probLp.length} critical LP pages.`]);
    if (convCh.length === 0 && totalSess > 50) tasks['Analytics'].push([HI, 'Traffic ada tapi 0 konversi — cek GA4 conversion event setup.']);
    if (parseFloat(gadsCtr || '0') < 2) {
        tasks['Copywriting'].push([HI, 'Buat 3 headline variation untuk top search terms — test A/B.']);
        if (topQ[0]) tasks['Copywriting'].push([MED, `Headline harus mention: "${topQ[0].keyword}".`]);
    }
    // Queue-based
    for (const p of (queue?.pending || []).filter(q => q.priority === 'high').slice(0, 3)) {
        const area = (p.action_area || '').toLowerCase();
        const text = `[QUEUE] ${clean(p.recommendation, 100)}`;
        if (/google.?ads|ads/.test(area)) tasks['Google Ads'].push([HI, text]);
        else if (/seo|gsc|backlink/.test(area)) tasks['SEO'].push([HI, text]);
        else if (/landing|website|ui|ux/.test(area)) tasks['Website'].push([HI, text]);
        else if (/analytics|funnel/.test(area)) tasks['Analytics'].push([HI, text]);
        else if (/copywriting|cta|headline/.test(area)) tasks['Copywriting'].push([HI, text]);
        else tasks['Website'].push([MED, text]);
    }

    for (const [div, tList] of Object.entries(tasks)) {
        if (!tList.length) continue;
        lines.push(`\n[${div}]`);
        for (const [icon, t] of tList.slice(0, 4)) lines.push(`  ${icon} ${t}`);
    }
    lines.push(``);

    // 4. WINNING STRATEGY
    lines.push(`🏆 WINNING STRATEGY`);
    lines.push(`─────────────────────────────────────────────────────────────`);
    const wStrats = [];
    if (gadsSpend > 0 && parseFloat(gadsCtr) > 2 && gadsConv > 0) wStrats.push(`• CTR ${gadsCtr}% dengan konversi — scale bid 10-20% untuk keyword converting.`);
    if (avgPos > 0 && avgPos < 10 && (gsc?.kwStats?.clicks || 0) > 0) wStrats.push(`• Organic ranking #${avgPos.toFixed(0)} dengan ${fmtNum(gsc?.kwStats?.clicks || 0)} clicks — invest backlink + content.`);
    if (topCities[0]?.country === 'Indonesia') wStrats.push(`• Focus geo: ${topCities[0].city} — bid GADS dengan geo focus untuk kota ini.`);
    if (wStrats.length === 0) wStrats.push(`• Belum ada winning signal — prioritas: (1) aktifkan GADS, (2) optimasi 5 keyword page 1, (3) fix LP bounce.`);
    wStrats.forEach(w => lines.push(w));
    lines.push(``);

    // 5. IMMEDIATE NEXT STEP
    lines.push(`🎯 IMMEDIATE NEXT STEP — HARI INI`);
    lines.push(`─────────────────────────────────────────────────────────────`);
    if (gadsSpend === 0) lines.push(`🔴 1. APPROVE task "Reaktifkan Google Ads" di queue — tanpa ads = 0 leads.`);
    else if (parseFloat(gadsCtr || '0') < 1) lines.push(`🔴 1. Review top 5 search terms dari GADS — negative keyword + new headlines.`);
    else if (bouncePct > 60) lines.push(`🔴 1. Audit landing page bounce rate — cek page paling banyak traffic GADS.`);
    else if (avgPos > 15) lines.push(`🔴 1. Optimasi 3 top queries ranking >10 — update meta + internal links.`);
    else lines.push(`🟡 1. Review ${(queue?.pending || []).length} pending approvals di queue.`);
    lines.push(``);
    lines.push(`═══════════════════════════════════════════════════════════`);
    lines.push(`Data: ${diagnosis.timestamp} | ${(client.services || []).join(', ')}`);
    lines.push(`Note: Deterministic analysis — hasil LLM lebih komprehensif jika credits tersedia.`);
    return lines.join('\n');
}

// ──────────────────────────────────────────────────────────────
// MASTER DIAGNOSIS
// ──────────────────────────────────────────────────────────────
async function runMasterDiagnosis(clientDomain, options = {}) {
    const db = openDb();
    const forceClientId = options.clientId || null;
    const focusAreas = options.focusAreas || []; // ['google-ads', 'seo', 'analytics']

    try {
        // Get client info
        const client = forceClientId
            ? await get(db, `SELECT * FROM clients WHERE client_id = ?`, [forceClientId])
            : await get(db, `SELECT * FROM clients WHERE domain = ? OR nama = ?`, [clientDomain, clientDomain]);

        if (!client) {
            throw new Error(`Client not found: ${clientDomain}`);
        }

        const cid = client.client_id;
        const services = parseJson(client.layanan, []);
        const serviceSet = new Set(services.map(s => s.toLowerCase()));

        console.log(`[DiagnosisMaster] Running for ${client.nama} (${client.domain})`);
        console.log(`[DiagnosisMaster] Services: ${services.join(', ')}`);

        // Run all layers in parallel where possible
        const [
            googleAdsData, ga4Data, gscData, kwData, lpData,
            compData, copyData, bizCtx, divScores, strategyQueue,
        ] = await Promise.all([
            serviceSet.has('google-ads') || serviceSet.has('ads')
                ? diagnoseGoogleAds(db, cid, client.google_ads_customer_id)
                : Promise.resolve(null),
            serviceSet.has('analytics') || serviceSet.has('ga4')
                ? diagnoseGA4(db, cid, client.ga4_property_id)
                : Promise.resolve(null),
            serviceSet.has('seo') || serviceSet.has('gsc')
                ? diagnoseGSC(db, cid)
                : Promise.resolve(null),
            serviceSet.has('seo')
                ? diagnoseKeywords(db, cid)
                : Promise.resolve(null),
            diagnoseLandingPage(db, cid),
            diagnoseCompetitors(db, cid),
            serviceSet.has('google-ads')
                ? diagnoseCopywriting(db, cid)
                : Promise.resolve(null),
            diagnoseBusinessContext(cid, client.domain),
            diagnoseDivisionScores(db, cid),
            diagnoseStrategyQueue(db, cid),
        ]);

        db.close();

        // ── BUILD STRATEGIC DIAGNOSIS ────────────────────────────────────────
        let diagnosis;
        try {
            diagnosis = {
                timestamp: new Date().toISOString(),
                client: {
                    id: cid,
                    nama: client.nama,
                    domain: client.domain,
                    services,
                },
                layers: {
                    googleAds: googleAdsData,
                    ga4: ga4Data,
                    gsc: gscData,
                    keywords: kwData,
                    landingPage: lpData,
                    competitors: compData,
                    copywriting: copyData,
                    businessContext: bizCtx,
                    divisionScores: divScores,
                    strategyQueue,
                },
            };
        } catch (diagErr) {
            console.warn('[DiagnosisMaster] Build diagnosis error:', diagErr.message);
            diagnosis = {
                timestamp: new Date().toISOString(),
                client: { id: cid, nama: client.nama, domain: client.domain, services },
                layers: {},
            };
        }

        // ── GENERATE STRATEGIC ANALYSIS via LLM ──────────────────────────────
        let analysisResult;
        try {
            analysisResult = await generateStrategicAnalysis(diagnosis, focusAreas, options.question || null);
        } catch (llmErr) {
            console.warn('[DiagnosisMaster] LLM error:', llmErr.message);
            analysisResult = { usedLLM: false, analysis: null };
        }

        // Fallback: if LLM failed, generate deterministic analysis
        const analysisNeedsFallback = !analysisResult?.usedLLM || typeof analysisResult?.analysis !== 'string' || (analysisResult?.analysis?.length || 0) < 50;
        if (analysisNeedsFallback) {
            console.log('[DiagnosisMaster] Generating deterministic analysis...');
            const fallbackQ = analysisResult?.analysis?.length < 50 ? analysisResult.analysis : null;
            analysisResult = {
                usedLLM: false,
                analysis: generateDeterministicAnalysis(diagnosis, options.question || 'Kenapa ads tidak ada klik? Berikan actionable recommendations.'),
            };
        }

        return {
            diagnosis,
            analysis: typeof analysisResult.analysis === 'string' ? analysisResult.analysis : String(analysisResult.analysis || ''),
            usedLLM: analysisResult.usedLLM || false,
        };

    } catch (err) {
        console.warn('[DiagnosisMaster] Fatal error in diagnosis:', err.message);
        throw err;
    }
}

// ──────────────────────────────────────────────────────────────
// STRATEGIC ANALYSIS ENGINE (LLM-powered reasoning)
// ──────────────────────────────────────────────────────────────
async function generateStrategicAnalysis(diagnosis, focusAreas = [], question = null) {
    const { client, layers } = diagnosis;

    const gads = layers.googleAds;
    const ga4 = layers.ga4;
    const gsc = layers.gsc;
    const kw = layers.keywords;
    const lp = layers.landingPage;
    const comp = layers.competitors;
    const copy = layers.copywriting;
    const ctx = layers.businessContext;
    const scores = layers.divisionScores;
    const queue = layers.strategyQueue;

    const questionText = question || 'Kenapa ads tidak ada klik? Berikan analisis menyeluruh dan actionable recommendations.';
    const actualQuestion = typeof focusAreas === 'string' ? focusAreas : questionText;

    // Build context summary
    const contextSummary = `
CLIENT: ${client.nama} (${client.domain})
SERVICES: ${client.services.join(', ')}
TIMEZONE: Asia/Jakarta

── GOOGLE ADS ──
Yesterday: spend=${fmtRp(gads?.health?.total_spend || 0)}, clicks=${fmtNum(gads?.health?.total_clicks || 0)}, impr=${fmtNum(gads?.health?.total_impressions || 0)}, conv=${fmtNum(gads?.health?.total_conversions || 0)}
7-day: spend=${fmtRp(gads?.weekSummary?.spend || 0)}, conv=${fmtNum(gads?.weekSummary?.conv || 0)}
Prev week: spend=${fmtRp(gads?.prevWeek?.spend || 0)}, conv=${fmtNum(gads?.prevWeek?.conv || 0)}
CTR Yesterday: ${gads?.health ? ((Number(gads.health.total_clicks || 0) / Math.max(Number(gads.health.total_impressions || 1), 1)) * 100).toFixed(2) : '0.00'}%
CPA Yesterday: ${gads?.health?.avg_cpa ? fmtRp(gads.health.avg_cpa) : '-'}
Top campaigns: ${(gads?.campaigns || []).slice(0, 3).map(c => `${c.campaign_name || c.name || 'Campaign'}: Rp${Math.round(c.total_spend || c.spend || 0)}/${c.total_conversions || c.conversions || 0}conv`).join(' | ') || '-'}
Devices: ${(gads?.deviceBreakdown || []).map(d => `${d.device}:Rp${Math.round(d.spend)}`).join(' | ') || '-'}
Geo: ${(gads?.geoBreakdown || []).map(g => `${g.region}:Rp${Math.round(g.spend)}`).join(' | ') || '-'}
Top queries: ${(gads?.searchTerms || []).slice(0, 5).map(s => `${s.search_term}(Rp${Math.round(s.spend)})`).join(' | ') || '-'}
Diagnosis: ${(gads?.diagnosisRows || []).map(d => `${d.campaign_name}:${d.overall_status}`).join(' | ') || '-'}
Prescriptions: ${(gads?.diagnosisRows || []).flatMap(d => parseJsonArray(d.prescriptions_json).map(p => p.action?.slice(0, 80))).filter(Boolean).join(' | ') || '-'}

── GA4 ANALYTICS ──
Top pages: ${(ga4?.topPages || []).slice(0, 5).map(p => `${p.path}(${p.sessions}s/${p.bounceRate}%bounce)`).join(' | ') || 'no data'}
Devices: ${(ga4?.devices || []).map(d => `${d.device}:${d.sessions}s`).join(' | ') || 'no data'}
Traffic sources: ${(ga4?.sources || []).slice(0, 5).map(s => `${s.source}(${s.sessions}s)`).join(' | ') || 'no data'}
Conversions by channel: ${(ga4?.conversions || []).map(c => `${c.channel}:${c.conversions}conv`).join(' | ') || 'no data'}
Geo: ${(ga4?.geo || []).slice(0, 5).map(g => `${g.city},${g.country}:${g.sessions}s`).join(' | ') || 'no data'}

── GSC / SEO ──
Keywords total: ${gsc?.kwStats?.total || 0}, Page1: ${gsc?.kwStats?.page1 || 0}, Top3: ${gsc?.kwStats?.top3 || 0}
GSC Impressions 30d: ${fmtNum(gsc?.kwStats?.impr || 0)}, Clicks: ${fmtNum(gsc?.kwStats?.clicks || 0)}
Avg position: ${gsc?.kwStats?.avg_pos ? Number(gsc.kwStats.avg_pos).toFixed(1) : '-'}
Top queries: ${(gsc?.topQueries || []).slice(0, 10).map(q => `${q.keyword}:#${Math.round(q.gsc_position || 99)}(${q.gsc_impressions_30d}impr)`).join(' | ') || '-'}

── KEYWORDS ──
Top ranked: ${(kw?.topByRank || []).slice(0, 5).map(k => `${k.keyword}:#${Math.round(k.gsc_position || 99)}`).join(' | ') || '-'}
Recent published: ${(kw?.recentPublished || []).slice(0, 3).map(k => `${k.keyword}(${k.status})`).join(' | ') || '-'}
${(kw?.recentPublished || []).length > 0 ? `Last 14d: ${kw.recentPublished.length} keywords published` : ''}

── LANDING PAGE ──
LP Issues: critical=${lp?.lpAudit?.critical || 0}, warning=${lp?.lpAudit?.warning || 0}
Avg bounce rate: ${lp?.lpAudit?.avg_bounce ? (Number(lp.lpAudit.avg_bounce) > 1 ? Number(lp.lpAudit.avg_bounce).toFixed(0) + '%' : (Number(lp.lpAudit.avg_bounce) * 100).toFixed(0) + '%') : '-'}
Problem pages: ${(lp?.problemPages || []).map(p => `${p.landing_page?.slice(0, 50)}(${p.severity},${p.bounce_rate}%bounce)`).join(' | ') || '-'}
${(lp?.problemPages || []).map(p => `  → ${clean(p.diagnosis || '')}`).join('\n')}

── COMPETITORS ──
${(comp?.competitors || []).slice(0, 3).map(c => `${c.competitor_domain}: ${c.competitor_name || ''}`).join('\n') || 'no competitor registry'}
Keyword gap (avg our pos vs comp): ${(comp?.metrics || []).filter(m => m.keyword_overlap > 0).slice(0, 3).map(m => `our #${m.avg_our_position} vs them #${m.avg_comp_position} (${m.keywords_they_win} keywords they win)`).join(' | ') || 'no data'}
We win: ${(comp?.metrics || []).slice(0, 3).map(m => `${m.keywords_we_win || 0}kw`).join(' | ') || '-'}

── COPYWRITING ──
Top creatives: ${(copy?.creatives || []).slice(0, 3).map(c => `${c.ad_type}(${c.ctr}%CTR,${c.clicks}click,${c.conversions}conv)`).join(' | ') || 'no data'}
Performance: ${(copy?.creatives || []).slice(0, 3).map(c => `${c.performance_bucket || 'N/A'}`).join(' | ') || '-'}

── BUSINESS CONTEXT ──
${ctx?.profile ? `Profile:\n${ctx.profile.slice(0, 800)}` : 'no profile'}
${ctx?.goals ? `Goals:\n${ctx.goals.slice(0, 400)}` : 'no goals'}

── DIVISION SCORES ──
SEO: ${scores?.seo_score ? Math.round(scores.seo_score) : '-'} | GADS: ${scores?.google_ads_score ? Math.round(scores.google_ads_score) : '-'} | META: ${scores?.meta_ads_score ? Math.round(scores.meta_ads_score) : '-'} | ANALYTICS: ${scores?.analytics_score ? Math.round(scores.analytics_score) : '-'} | OVERALL: ${scores?.overall_score ? Math.round(scores.overall_score) : '-'}

── STRATEGY QUEUE ──
Pending approvals: ${(queue?.pending || []).length}
${(queue?.pending || []).map(p => `  [${p.priority}] ${p.action_area}: ${clean(p.recommendation)}`).join('\n')}
Approved running: ${(queue?.approved || []).length}
${(queue?.approved || []).map(p => `  [${p.priority}] ${p.action_area}: ${clean(p.recommendation)}`).join('\n')}
`.trim();

    // LLM Analysis Prompt
    const prompt = `Kamu adalah Digital Marketing Strategist Senior untuk Beriklan Agency.
Analisa data berikut dan jawab dengan FORMAT BERIKUT:

## DIAGNOSIS

${contextSummary}

## TUGAS

Jawab pertanyaan: "${actualQuestion}"

## FORMAT JAWABAN (WAJIB DIIKUTI)

### 1. ROOT CAUSE ANALYSIS
Identifikasi 2-3 penyebab utama masalah. Gunakan data spesifik dari diagnosis di atas.
Contoh: "CTR 0.3%是因为..." atau "Spend Rp500K tanpa konversi karena..."

### 2. CROSS-DIVISION INSIGHTS
Untuk setiap divisi, jelaskan apa data menunjukkan:

**Google Ads:**
- Campaign mana yang masalah? Berapa CTR/CPA?
- Bid strategy apa yang aktif?
- Keyword/Geo/Device yang paling boros?
- Rekomendasi teknis: ubah bidding? ubah geo? ubah device bid modifier?

**Analytics:**
- Traffic sumber mana yang berkualitas?
- Bounce rate halaman mana?
- Device/browser pengguna?
- Apakah traffic sesuai target audience?

**SEO/GSC:**
- Keyword ranking yang relevan dengan bisnis?
- Ada gap antara ads keywords dan organic queries?
- Rekomendasi konten untuk capture organic traffic?

**Landing Page:**
- Halaman mana yang bounce tinggi?
- Page speed score berapa?
- CTA ada atau tidak?
- Rekomendasi teknis: speed optimization, trust signals, CTA placement?

**Competitor:**
- Apa yang competitor lakukan yang kita belum?
- Keyword gap apa yang ada?
- Rekomendasi: apa yang perlu dipelajari dari competitor?

**Copywriting:**
- Headline yang CTR rendah perlu diganti?
- CTA tidak relevan dengan search intent?
- Rekomendasi: headline apa yang harus dibuat?

### 3. ACTIONABLE TASK PER DIVISI
Buat task list yang bisa langsung di-assign ke worker division:

**[Google Ads Worker]**
1. [TASK NAME] - [specific action dari data] - priority: high/medium
2. ...

**[SEO Worker]**
1. ...

**[Analytics Worker]**
1. ...

**[Website Worker]**
1. ...

**[Copywriting Worker]**
1. ...

### 4. WINNING STRATEGY
Apa 1 winning strategy berdasarkan data yang ada? (Dari ${client.services.join(', ')})

### 5. IMMEDIATE NEXT STEP
Apa 1 hal yang harus langsung dikerjakan HARI INI?

## ATURAN
- Pakai bahasa Indonesia + English mixed (professional)
- Selalu refer ke DATA SPESIFIK (CTR%, Rp, #position, dll)
- JANGAN konfirmasi — lansung analisis dan berikan rekomendasi
- Jika data tidak ada, bilang "TIDAK ADA DATA — perlu dilakukan [specific data collection]"
- Fokus pada ACTIONABLE, bukan narasi
`;

    try {
        const result = await optimizeRequest(prompt, { context: contextSummary }, 'diagnosis-master', {
            delta: { significant: true },
            severity: 'high',
        });

        return {
            usedLLM: result.usedLLM || false,
            analysis: result.prompt || `Analisis gagal: ${result.error || 'unknown'}`,
            rawContext: contextSummary,
        };
    } catch (err) {
        return {
            usedLLM: false,
            analysis: `LLM error: ${err.message}`,
            rawContext: contextSummary,
        };
    }
}

// ─── MAIN / CLI ─────────────────────────────────────────────────────────────
// dotenv wrapper shifts process.argv: ['node', 'foryourtrip.id', '--question', '...']
// So: argv[2] = domain, argv[3+] = flags
if (require.main === module) {
    const domainArg = process.argv[2];
    const questionIdx = process.argv.indexOf('--question');
    const focusIdx = process.argv.indexOf('--focus');
    const modeIdx = process.argv.indexOf('--mode');
    const dailyQuestion = 'Kenapa performa marketing tidak optimal? Berikan actionable recommendations per divisi.';

    const isDaily = modeIdx >= 0 && process.argv[modeIdx + 1] === 'daily';

    if (isDaily) {
        // Run for ALL active clients
        const db2 = openDb();
        db2.all(`SELECT client_id, domain FROM clients WHERE status = 'active'`, [], function(e, clients) {
            if (e) { console.error('[DiagnosisMaster] Failed to get clients:', e.message); db2.close(); process.exit(1); }
            db2.close();
            console.log(`[DiagnosisMaster] Daily mode — ${clients.length} clients to diagnose\n`);
            let completed = 0;
            let failed = 0;
            const results = [];
            for (const c of clients) {
                runMasterDiagnosis(c.domain, { question: dailyQuestion, clientId: c.client_id })
                    .then(r => {
                        completed++;
                        const preview = (typeof r.analysis === 'string' ? r.analysis : JSON.stringify(r.analysis)).slice(0, 150);
                        results.push({ domain: c.domain, ok: true, preview });
                        console.log(`✅ [${completed}/${clients.length}] ${c.domain}: ${preview.slice(0, 80)}...`);
                        saveToDb(r);
                        if (completed + failed === clients.length) {
                            console.log(`\n[DiagnosisMaster] Daily complete: ${completed} ok, ${failed} failed`);
                            process.exit(0);
                        }
                    })
                    .catch(err => {
                        failed++;
                        results.push({ domain: c.domain, ok: false, error: err.message });
                        console.error(`❌ ${c.domain}: ${err.message}`);
                        if (completed + failed === clients.length) {
                            console.log(`\n[DiagnosisMaster] Daily complete: ${completed} ok, ${failed} failed`);
                            process.exit(failed > 0 ? 1 : 0);
                        }
                    });
            }
        });
    } else {
        // Single client mode
        const clientDomain = domainArg && !domainArg.startsWith('--') ? domainArg : '';
        const question = questionIdx >= 0 ? process.argv.slice(questionIdx + 1).join(' ') : 'Kenapa Google Ads tidak ada klik? Berikan analisis menyeluruh dan actionable recommendations.';
        const focusAreas = focusIdx >= 0 ? (process.argv[focusIdx + 1] || '').split(',').filter(Boolean) : [];

        if (!clientDomain) {
            console.log('Usage: node scripts/diagnosis-master.js <domain> [--question "..."] [--focus google-ads,seo]');
            console.log('       node scripts/diagnosis-master.js --mode daily');
            console.log('\nExamples:');
            console.log('  node scripts/diagnosis-master.js foryourtrip.id');
            console.log('  node scripts/diagnosis-master.js foryourtrip.id --question "Kenapa ROAS turun?"');
            console.log('  node scripts/diagnosis-master.js --mode daily  # all clients');
            process.exit(1);
        }

        runMasterDiagnosis(clientDomain, { question, focusAreas })
            .then(r => {
                console.log('\n══════════════════════════════════════════════════════');
                console.log('MASTER DIAGNOSIS — ' + clientDomain.toUpperCase());
                console.log('══════════════════════════════════════════════════════\n');
                const analysisText = typeof r.analysis === 'string' ? r.analysis : JSON.stringify(r.analysis);
                console.log(analysisText);
                console.log('\n══════════════════════════════════════════════════════');
                saveToDb(r);
                process.exit(0);
            })
            .catch(e => { console.error('[DiagnosisMaster] Fatal:', e.message); process.exit(1); });
    }

    function saveToDb(r) {
        try {
            const db3 = openDb();
            const data = {
                timestamp: r.diagnosis.timestamp,
                analysis_preview: (typeof r.analysis === 'string' ? r.analysis : JSON.stringify(r.analysis)).slice(0, 500),
                layers_available: Object.keys(r.diagnosis.layers || {}).join(', '),
                services: r.diagnosis.client.services,
                used_llm: r.usedLLM,
            };
            db3.run(`INSERT INTO daily_activity_new (client_id, activity_date, activity_type, platform, data, status)
                     VALUES (?, ?, 'master_diagnosis', 'system', ?, datetime('now'))`,
                [r.diagnosis.client.id, todayYmd(), JSON.stringify(data)],
                function(e) { if (e) console.warn('DB save error:', e.message); db3.close(); }
            );
        } catch (saveErr) {
            console.warn('[DiagnosisMaster] DB save failed:', saveErr.message);
        }
    }
}

module.exports = { runMasterDiagnosis, generateStrategicAnalysis, diagnoseGoogleAds, diagnoseGA4, diagnoseGSC, diagnoseKeywords, diagnoseLandingPage, diagnoseCompetitors, diagnoseCopywriting, diagnoseBusinessContext, diagnoseDivisionScores };
