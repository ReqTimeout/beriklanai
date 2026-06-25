const crypto = require('crypto');
const { logLearning } = require('./self-improving');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 30000);
db.exec('PRAGMA busy_timeout = 30000; PRAGMA journal_mode = WAL;');
const { sendAlert, sendAlertToChat } = require('./middleware/alert');
const { adsPatrolSuccess } = require('./system-notification-standard');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { resolveCampaignMapping, getAdsConfig } = require('./utils/domain-resolver');
const domainResolver = require('./utils/domain-resolver');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { appendRowsToSheet, addSheet, syncClientStorage, uploadArticle, createSheet } = require('./middleware/drive-manager');
const { optimizeRequest } = require('./middleware/token-optimizer');
const { trackActivity } = require('./middleware/activity-tracker');
const { validateAndFormatRow } = require('./middleware/data-validator');
const { processNegativeKeywordControlForClient } = require('./negative-keyword-controller');
const { ensureDecisionLogTable, logNegativeKeywordDecision } = require('./negative-keyword-log');
const { ensureQueueTable: ensureNegativeKeywordQueueTable } = require('./negative-keyword-approval');
const { buildClientNegativeKeywordContext, classifyNegativeKeywordRows } = require('./utils/negative-keyword-policy');
const { logCronExecution } = require('./middleware/cron-watcher');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
require('dotenv').config();

const adsApi = new GoogleAdsApi();
// Re-instantiate drive if needed, or pass it, but for now, let's fix the scope
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();

db.run('ALTER TABLE ads_snapshots ADD COLUMN campaign_status TEXT', () => {});

// Queue success notifications for batching
async function queueSuccess(clientName, message) {
    return new Promise((resolve) => {
        db.run("INSERT INTO notification_queue (client_name, message) VALUES (?, ?)", [clientName, message], () => resolve());
    });
}

// ─── Cross-Channel API Clients (lazy, non-fatal) ──────────────────────────────
let _googleAnalyticsClient = null;
let _googleWebmastersClient = null;

function getGoogleApiClients() {
    if (_googleAnalyticsClient && _googleWebmastersClient) {
        return { analyticsdata: _googleAnalyticsClient, webmasters: _googleWebmastersClient };
    }
    try {
        const { google } = require('googleapis');
        const nodePath = require('path');
        const saPath = nodePath.resolve(__dirname, '..', 'config', 'service_account.json');
        const auth = new google.auth.GoogleAuth({
            keyFile: saPath,
            scopes: [
                'https://www.googleapis.com/auth/analytics.readonly',
                'https://www.googleapis.com/auth/webmasters.readonly',
            ],
        });
        _googleAnalyticsClient = google.analyticsdata({ version: 'v1beta', auth });
        _googleWebmastersClient = google.webmasters({ version: 'v3', auth });
        return { analyticsdata: _googleAnalyticsClient, webmasters: _googleWebmastersClient };
    } catch {
        return null;
    }
}

async function fetchGA4WeeklyData(ga4PropertyId) {
    if (!ga4PropertyId) return null;
    try {
        const clients = getGoogleApiClients();
        if (!clients) return null;
        const { analyticsdata } = clients;
        const endDate = new Date();
        endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - 7);
        const fmt = (date) => date.toISOString().split('T')[0];
        const resp = await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                metrics: [
                    { name: 'activeUsers' },
                    { name: 'sessions' },
                    { name: 'conversions' },
                    { name: 'bounceRate' },
                ],
                dimensions: [{ name: 'sessionDefaultChannelGrouping' }],
            },
        });
        const rows = resp.data.rows || [];
        let totalUsers = 0;
        let sessions = 0;
        let conversions = 0;
        let bounceSum = 0;
        const channelMap = {};
        for (const row of rows) {
            const channel = row.dimensionValues?.[0]?.value || 'Unknown';
            const [users, sessionCount, conversionCount, bounceRate] = row.metricValues.map((metric) => Number(metric.value || 0));
            totalUsers += users;
            sessions += sessionCount;
            conversions += conversionCount;
            bounceSum += bounceRate * sessionCount;
            channelMap[channel] = (channelMap[channel] || 0) + sessionCount;
        }
        const topChannel = Object.entries(channelMap).sort((left, right) => right[1] - left[1])[0]?.[0] || 'Unknown';
        const organic = channelMap['Organic Search'] || 0;
        const paid = (channelMap['Paid Search'] || 0) + (channelMap.Display || 0);
        return {
            totalUsers,
            sessions,
            conversions,
            bounceRate: sessions > 0 ? bounceSum / sessions : 0,
            topChannel,
            organic,
            paid,
        };
    } catch {
        return null;
    }
}

async function fetchGSCWeeklyData(gscSiteUrl) {
    if (!gscSiteUrl) return null;
    try {
        const clients = getGoogleApiClients();
        if (!clients) return null;
        const { webmasters } = clients;
        const endDate = new Date();
        endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - 7);
        const fmt = (date) => date.toISOString().split('T')[0];
        const resp = await webmasters.searchanalytics.query({
            siteUrl: gscSiteUrl,
            requestBody: {
                startDate: fmt(startDate),
                endDate: fmt(endDate),
                dimensions: ['query'],
                rowLimit: 10,
            },
        });

        const rows = resp.data.rows || [];
        return {
            clicks: rows.reduce((sum, row) => sum + (row.clicks || 0), 0),
            impressions: rows.reduce((sum, row) => sum + (row.impressions || 0), 0),
            avgPosition: rows.length > 0 ? rows.reduce((sum, row) => sum + (row.position || 0), 0) / rows.length : 0,
            topQueries: rows.slice(0, 3).map((row) => row.keys?.[0]).filter(Boolean).join(', '),
        };
    } catch {
        return null;
    }
}

async function fetchBacklinkWeeklyData(clientId, sinceIso) {
    try {
        const summary = await get(
            `SELECT
                COUNT(*) as total,
                SUM(CASE WHEN verification_status='verified' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN verification_status='failed' THEN 1 ELSE 0 END) as failed
             FROM backlink_submissions
             WHERE client_id = ? AND created_at >= ?`,
            [clientId, sinceIso]
        );
        return summary && summary.total > 0 ? summary : null;
    } catch {
        return null;
    }
}

const DAILY_HEADERS = [
    'Tanggal',
    'Campaign ID',
    'Campaign',
    'Impressions',
    'Clicks',
    'CTR',
    'Spend (Rp)',
    'Conversions',
    'CPA (Rp)',
    'Waste (Rp)',
    'Health',
    'Manager Analysis',
    'Delta Spend',
    'Delta Clicks',
    'Delta Conv',
    'Snapshot Time',
];

const DAILY_SOP_HEADERS = [
    'Tanggal',
    'Tayangan',
    'Klik',
    'Konversi',
    'Keyword Konversi',
    'Ad Spend (Rp)',
    'Waste (Zero Conv)',
    'CPA (Rp)',
    'Status Kesehatan',
    'Analisis Manager',
    'TOTAL IMPR',
    'TOTAL CLICKS',
    'TOTAL CONV',
    'TOTAL SPEND',
    'OVERALL CPA',
    'TOTAL WASTE',
];

const MASTER_HEADERS = [
    'BULAN TANGGAL',
    'TOTAL SPEND',
    'TOTAL CONV',
    'AVG CPA',
    'TOP KEYWORD',
    'TOP CHANNEL',
    'STRATEGY DAILY',
    'KPI WORKER STATUS',
];

const NEGATIVE_HEADERS = ['Date', 'Search Term', 'Clicks', 'Spend', 'Reason (Waste)'];

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

async function ensureReportCacheTable() {
    await run(`CREATE TABLE IF NOT EXISTS report_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        report_type TEXT,
        period_key TEXT,
        payload_hash TEXT,
        payload_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, report_type, period_key)
    )`);
}

async function ensureSheetWriteAuditTable() {
    await run(`CREATE TABLE IF NOT EXISTS sheet_write_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        service TEXT NOT NULL,
        sheet_id TEXT,
        status TEXT NOT NULL,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
}

async function ensureNegativeKeywordApprovalTable() {
    await ensureNegativeKeywordQueueTable(db);
}

let _adsLearningTableReady = false;
async function ensureAdsLearningTable() {
    if (_adsLearningTableReady) return;
    await run(`CREATE TABLE IF NOT EXISTS ads_daily_learning (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        date_ymd TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'google_ads',
        payload_json TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, date_ymd, source)
    )`);
    _adsLearningTableReady = true;
}

let _composioQuotaTableReady = false;
async function ensureComposioQuotaTables() {
    // Legacy compatibility only: OpenClaw now runs direct Google Ads API path.
    // Keep this function as a no-op to avoid breaking old callers.
    _composioQuotaTableReady = true;
}

function toMonthKey(date = new Date()) {
    const d = new Date(date);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}`;
}

// Per-client API quota tracking for Google Ads
const _clientApiCallCount = new Map(); // `${clientId}:${platform}:${dateKey}` → count

async function ensureApiQuotaTable() {
    await run(`CREATE TABLE IF NOT EXISTS api_daily_quota (
        client_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        date_key TEXT NOT NULL,
        call_count INTEGER DEFAULT 0,
        last_call_at TEXT,
        PRIMARY KEY (client_id, platform, date_key)
    )`);
}

function getDateKey(d = new Date()) {
    return d.toISOString().split('T')[0];
}

async function recordApiCall(clientId, platform = 'google-ads') {
    if (!clientId) return;
    try {
        await ensureApiQuotaTable();
        const key = getDateKey();
        await run(`INSERT INTO api_daily_quota (client_id, platform, date_key, call_count, last_call_at)
            VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
            ON CONFLICT(client_id, platform, date_key)
            DO UPDATE SET call_count = call_count + 1, last_call_at = CURRENT_TIMESTAMP`,
            [clientId, platform, key]);
    } catch {
        // non-critical
    }
}

async function getApiCallCount(clientId, platform = 'google-ads', lookbackDays = 7) {
    if (!clientId) return 0;
    try {
        const result = await get(`SELECT SUM(call_count) as total FROM api_daily_quota
            WHERE client_id = ? AND platform = ? AND date_key >= date('now', '-${lookbackDays} days')`,
            [clientId, platform]);
        return Number(result?.total || 0);
    } catch {
        return 0;
    }
}

async function getComposioQuotaStatus(clientId = null, monthKey = toMonthKey(new Date())) {
    // Real quota: track actual Google Ads API calls per client per day
    if (clientId) {
        const todayCalls = await getApiCallCount(clientId, 'google-ads', 1);
        const weekCalls = await getApiCallCount(clientId, 'google-ads', 7);
        return {
            monthKey,
            clientId,
            provider: 'google-ads-direct',
            enabled: true,
            note: 'Direct Google Ads API with per-client tracking.',
            dailyCalls: todayCalls,
            weeklyCalls: weekCalls,
            dailyLimit: 1000, // conservative estimate
        };
    }
    return {
        monthKey,
        clientId: null,
        provider: 'google-ads-direct',
        enabled: false,
        note: 'Legacy Composio quota path is disabled. Use direct Google Ads API.',
    };
}

async function reserveComposioCalls(clientId, requestedCalls = 1, purpose = 'history-backfill', meta = {}) {
    const quota = await getComposioQuotaStatus(clientId);
    return {
        allowed: false,
        reason: 'legacy-composio-path-disabled',
        quota,
        requestedCalls: Math.max(1, Number(requestedCalls || 1)),
        purpose,
        meta,
    };
}

async function upsertAdsDailyLearning(clientId, dateYmd, payload, source = 'google_ads') {
    if (!clientId || !dateYmd) return;
    await ensureAdsLearningTable();
    await run(
        `INSERT INTO ads_daily_learning (client_id, date_ymd, source, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT(client_id, date_ymd, source)
         DO UPDATE SET payload_json = excluded.payload_json,
                       updated_at = CURRENT_TIMESTAMP`,
        [clientId, dateYmd, source, JSON.stringify(payload || {})]
    );
}

async function recordSheetWriteAudit(clientId, service, sheetId, status, note = '') {
    try {
        await ensureSheetWriteAuditTable();
        await run(
            `INSERT INTO sheet_write_audit (client_id, service, sheet_id, status, note)
             VALUES (?, ?, ?, ?, ?)`,
            [clientId || null, service, sheetId || null, status, String(note || '').slice(0, 500)]
        );
    } catch {
        // telemetry only
    }
}

function stableHash(input) {
    return crypto.createHash('sha1').update(JSON.stringify(input || {})).digest('hex');
}

async function getReportCache(clientId, reportType, periodKey) {
    return get(
        `SELECT * FROM report_cache
         WHERE client_id = ? AND report_type = ? AND period_key = ?
         LIMIT 1`,
        [clientId, reportType, periodKey]
    );
}

async function upsertReportCache(clientId, reportType, periodKey, hash, payload) {
    await run(
        `INSERT INTO report_cache (client_id, report_type, period_key, payload_hash, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT(client_id, report_type, period_key)
         DO UPDATE SET payload_hash = excluded.payload_hash,
                       payload_json = excluded.payload_json,
                       updated_at = CURRENT_TIMESTAMP`,
        [clientId, reportType, periodKey, hash, JSON.stringify(payload || {})]
    );
}

function parseCachePayload(cacheRow) {
    if (!cacheRow?.payload_json) return {};
    try {
        return JSON.parse(cacheRow.payload_json);
    } catch {
        return {};
    }
}

function parseStoredKeywordList(raw) {
    if (Array.isArray(raw)) {
        return raw.map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
    }
    const text = String(raw || '').trim();
    if (!text) return [];
    try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
            return parsed.map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
        }
    } catch {
        // fall through to CSV mode
    }
    return text.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
}

function normalizeTerm(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function containsHighIntentSignals(searchTerm) {
    const norm = normalizeTerm(searchTerm);
    if (!norm) return false;
    const signals = [
        'jasa', 'harga', 'biaya', 'paket', 'promo', 'beli', 'order', 'booking',
        'vendor', 'supplier', 'resmi', 'terdekat', 'company', 'service', 'tour',
    ];
    return signals.some((kw) => norm.includes(kw));
}

function termContainsProtectedKeyword(searchTerm, protectedKeywords) {
    const normTerm = normalizeTerm(searchTerm);
    if (!normTerm || !Array.isArray(protectedKeywords) || protectedKeywords.length === 0) return null;
    for (const keyword of protectedKeywords) {
        const normKw = normalizeTerm(keyword);
        if (!normKw) continue;
        if (normTerm.includes(normKw)) return keyword;
    }
    return null;
}

async function getClientProtectedKeywords(clientId) {
    if (!clientId) return [];
    try {
        const row = await get(
            `SELECT protected_keywords
             FROM client_ads_profile
             WHERE client_id = ?
             LIMIT 1`,
            [clientId]
        );
        return parseStoredKeywordList(row?.protected_keywords);
    } catch {
        return [];
    }
}

function enforceProtectedNegativeKeywords(rows, protectedKeywords) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return { allowedRows: [], blockedRows: [] };
    }

    const allowedRows = [];
    const blockedRows = [];

    for (const row of rows) {
        const matchedKeyword = termContainsProtectedKeyword(row.searchTerm, protectedKeywords);
        if (matchedKeyword) {
            blockedRows.push({
                ...row,
                blockedBy: matchedKeyword,
                reason: `BLOCKED protected keyword: ${matchedKeyword}`,
            });
            continue;
        }
        allowedRows.push(row);
    }

    return { allowedRows, blockedRows };
}

function splitAmbiguousNegativeKeywordRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return { clearRows: [], ambiguousRows: [] };
    }
    const clearRows = [];
    const ambiguousRows = [];

    for (const row of rows) {
        const clicks = Number(row.clicks || 0);
        const spend = Number(row.spend || 0);
        const lowEvidence = spend < 30000 || clicks <= 2;

        if (lowEvidence) {
            ambiguousRows.push({
                ...row,
                reason: `${row.reason}; queued approval (low evidence)`,
            });
            continue;
        }
        clearRows.push(row);
    }

    return { clearRows, ambiguousRows };
}

async function wasNegativeAppliedRecently(clientId, searchTerm, lookbackDays = 30) {
    const normalized = normalizeTerm(searchTerm);
    if (!clientId || !normalized) return false;
    try {
        const row = await get(
            `SELECT id
             FROM negative_keyword_decision_log
             WHERE client_id = ?
               AND lower(search_term) = ?
                             AND decision = 'applied_campaign_negative'
               AND datetime(created_at) >= datetime('now', ?)
             ORDER BY id DESC
             LIMIT 1`,
            [clientId, normalized, `-${Math.max(1, Number(lookbackDays || 30))} days`]
        );
        return Boolean(row?.id);
    } catch {
        return false;
    }
}

async function applyCampaignNegativeKeywords(customerId, clientId, rows) {
    if (!Array.isArray(rows) || rows.length === 0) return { applied: 0, skipped: 0, failed: 0 };
    const cleanCustomerId = String(customerId || '').replace(/-/g, '');
    if (!cleanCustomerId) return { applied: 0, skipped: rows.length, failed: 0 };

    const grouped = new Map();
    for (const row of rows) {
        const campaignId = String(row.campaignId || '').trim();
        if (!campaignId) continue;
        if (!grouped.has(campaignId)) grouped.set(campaignId, []);
        grouped.get(campaignId).push(row);
    }

    let applied = 0;
    let skipped = 0;
    let failed = 0;

    for (const [campaignId, campaignRows] of grouped.entries()) {
        const ready = [];
        for (const row of campaignRows) {
            const duplicate = await wasNegativeAppliedRecently(clientId, row.searchTerm, 30);
            if (duplicate) {
                skipped += 1;
                continue;
            }
            ready.push(row);
        }

        if (ready.length === 0) continue;

        const terms = [...new Set(ready.map((r) => String(r.searchTerm || '').trim()).filter(Boolean))];
        if (terms.length === 0) continue;

        try {
            await adsApi.addNegativeKeywords(
                cleanCustomerId,
                `customers/${cleanCustomerId}/campaigns/${campaignId}`,
                terms
            );

            applied += terms.length;
            await Promise.all(
                ready.map((item) =>
                    logNegativeKeywordDecision({
                        clientId,
                        dateYmd: toJakartaYmd(new Date()),
                        searchTerm: item.searchTerm,
                        decision: 'applied_campaign_negative',
                        reason: `${item.reason}; auto-apply campaign=${campaignId}`,
                        source: 'ads-patrol-auto-apply',
                        clicks: item.clicks,
                        spend: item.spend,
                        note: `campaignId=${campaignId}`,
                    }).catch(() => null)
                )
            );
        } catch (err) {
            failed += terms.length;
            console.warn(`[Ads-Patrol] Auto apply negative keyword failed for campaign ${campaignId}: ${err.message}`);
        }
    }

    return { applied, skipped, failed };
}

async function queueHighRiskNegativeKeywords(clientId, dayYmd, rows) {
    if (!clientId || !Array.isArray(rows) || rows.length === 0) return [];
    await ensureNegativeKeywordApprovalTable();

    const insertedItems = [];
    for (const item of rows) {
        const campaignId = String(item.campaignId || '').trim();
        const campaignName = String(item.campaignName || '').trim();
        const existing = await get(
            `SELECT id
             FROM negative_keyword_approval_queue
             WHERE client_id = ?
               AND date_ymd = ?
               AND search_term = ?
               AND COALESCE(campaign_id, '') = COALESCE(?, '')
               AND status IN ('pending', 'approved', 'applied')
             LIMIT 1`,
            [clientId, dayYmd, item.searchTerm, campaignId]
        );
        if (existing?.id) continue;

        const result = await run(
            `INSERT INTO negative_keyword_approval_queue
             (client_id, date_ymd, campaign_id, campaign_name, search_term, clicks, spend, reason, risk_level, risk_reason, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            [
                clientId,
                dayYmd,
                campaignId || null,
                campaignName || null,
                item.searchTerm,
                Math.round(Number(item.clicks || 0)),
                Number(item.spend || 0),
                String(item.reason || ''),
                String(item.riskLevel || 'high'),
                String(item.riskReason || ''),
            ]
        );
        if (result?.lastID) {
            insertedItems.push({ id: result.lastID, item });
        }
    }
    return insertedItems;
}

function mergeDecisionNotes(...parts) {
    return parts
        .map((part) => String(part || '').trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 1000);
}

async function getClientNegativeKeywordRiskContext(client = {}) {
    const clientId = String(client.client_id || client.clientId || '').trim();
    if (!clientId) {
        return buildClientNegativeKeywordContext({
            clientName: client.nama || client.clientName || '',
            clientDomain: client.domain || '',
        });
    }

    const profile = await get(
        `SELECT protected_keywords, competitor_domains, produk
         FROM client_ads_profile
         WHERE client_id = ?
         LIMIT 1`,
        [clientId]
    ).catch(() => null);

    return buildClientNegativeKeywordContext({
        clientName: client.nama || client.clientName || '',
        clientDomain: client.domain || '',
        product: profile?.produk || '',
        protectedKeywords: profile?.protected_keywords || '',
        competitorDomains: profile?.competitor_domains || '',
    });
}

async function resolveQueuedNegativeKeywordCampaignId(clientId, queueRow) {
    const directCampaignId = String(queueRow?.campaign_id || queueRow?.campaignId || '').trim();
    if (directCampaignId) return directCampaignId;

    const campaignName = String(queueRow?.campaign_name || queueRow?.campaignName || '').trim();
    if (!clientId || !campaignName) return '';

    try {
        const row = await get(
            `SELECT campaign_id
             FROM ads_snapshots
             WHERE client_id = ?
               AND campaign_name = ?
               AND COALESCE(campaign_id, '') <> ''
             ORDER BY timestamp DESC
             LIMIT 1`,
            [clientId, campaignName]
        );
        return String(row?.campaign_id || '').trim();
    } catch {
        return '';
    }
}

async function applyApprovedQueuedNegativeKeywords(customerId, clientId) {
    if (!clientId) {
        return { processed: 0, applied: 0, skipped: 0, failed: 0 };
    }

    await ensureNegativeKeywordApprovalTable();
    const approvedRows = await all(
        `SELECT *
         FROM negative_keyword_approval_queue
         WHERE client_id = ? AND status = 'approved'
         ORDER BY COALESCE(approved_at, requested_at) ASC, id ASC
         LIMIT 50`,
        [clientId]
    );

    if (approvedRows.length === 0) {
        return { processed: 0, applied: 0, skipped: 0, failed: 0 };
    }

    const cleanCustomerId = String(customerId || '').replace(/-/g, '');
    if (!cleanCustomerId) {
        return { processed: approvedRows.length, applied: 0, skipped: approvedRows.length, failed: 0 };
    }

    let applied = 0;
    let skipped = 0;
    let failed = 0;

    for (const row of approvedRows) {
        const queueId = Number(row.id || 0);
        const campaignId = await resolveQueuedNegativeKeywordCampaignId(clientId, row);
        const searchTerm = String(row.search_term || '').trim();
        const nextApprovedNote = mergeDecisionNotes(row.decision_note, 'Hourly controller processed approved queue');

        if (!campaignId || !searchTerm) {
            failed += 1;
            await run(
                `UPDATE negative_keyword_approval_queue
                 SET apply_error = ?,
                     decision_note = ?
                 WHERE id = ?`,
                ['campaign_id_missing', nextApprovedNote, queueId]
            );
            continue;
        }

        const duplicate = await wasNegativeAppliedRecently(clientId, searchTerm, 30);
        if (duplicate) {
            skipped += 1;
            await run(
                `UPDATE negative_keyword_approval_queue
                 SET status = 'applied',
                     campaign_id = COALESCE(campaign_id, ?),
                     applied_at = CURRENT_TIMESTAMP,
                     resolved_at = CURRENT_TIMESTAMP,
                     apply_error = NULL,
                     decision_note = ?
                 WHERE id = ?`,
                [campaignId, mergeDecisionNotes(nextApprovedNote, 'Skipped duplicate apply: already applied recently'), queueId]
            );
            continue;
        }

        try {
            await adsApi.addNegativeKeywords(
                cleanCustomerId,
                `customers/${cleanCustomerId}/campaigns/${campaignId}`,
                [searchTerm]
            );

            applied += 1;
            await run(
                `UPDATE negative_keyword_approval_queue
                 SET status = 'applied',
                     campaign_id = COALESCE(campaign_id, ?),
                     applied_at = CURRENT_TIMESTAMP,
                     resolved_at = CURRENT_TIMESTAMP,
                     apply_error = NULL,
                     decision_note = ?
                 WHERE id = ?`,
                [campaignId, mergeDecisionNotes(nextApprovedNote, 'Applied automatically by hourly controller'), queueId]
            );

            await logNegativeKeywordDecision({
                clientId,
                dateYmd: row.date_ymd,
                searchTerm,
                decision: 'applied_campaign_negative',
                reason: row.reason,
                source: 'ads-approved-queue-auto-apply',
                queueId,
                clicks: row.clicks,
                spend: row.spend,
                byChatId: row.approved_by_chat_id || '',
                note: `campaignId=${campaignId}; approvedQueue=1`,
            }).catch(() => null);
        } catch (err) {
            failed += 1;
            await run(
                `UPDATE negative_keyword_approval_queue
                 SET campaign_id = COALESCE(campaign_id, ?),
                     apply_error = ?,
                     decision_note = ?
                 WHERE id = ?`,
                [
                    campaignId,
                    String(err.message || 'apply_failed').slice(0, 500),
                    mergeDecisionNotes(nextApprovedNote, 'Retry pending after apply failure'),
                    queueId,
                ]
            );
        }
    }

    return {
        processed: approvedRows.length,
        applied,
        skipped,
        failed,
    };
}

async function runNegativeKeywordControl(client, options = {}) {
    const clientId = String(client?.client_id || client?.clientId || '').trim();
    const customerId = String(options.customerId || client?.google_ads_customer_id || '').replace(/-/g, '');
    const sheetId = options.sheetId || client?.sheet_id || '';
    const clientName = client?.nama || client?.clientName || client?.domain || clientId;
    const dayYmd = String(options.dateYmd || toJakartaYmd(new Date()));
    const dryRun = Boolean(options.dryRun);
    const skipExecution = Boolean(options.skipExecution);

    const summary = {
        clientId,
        dayYmd,
        detected: 0,
        autoApplyCandidates: 0,
        highRiskQueued: 0,
        monitorOnly: 0,
        applied: 0,
        skipped: 0,
        failed: 0,
        approvedProcessed: 0,
        approvedApplied: 0,
        approvedSkipped: 0,
        approvedFailed: 0,
    };

    if (!clientId || !customerId) {
        return summary;
    }

    const negativeRowsRaw = await fetchNegativeSearchTermsForDate(customerId, dayYmd);
    summary.detected = negativeRowsRaw.length;

    const riskContext = await getClientNegativeKeywordRiskContext(client);
    const { autoApplyRows, approvalRows, observeRows } = classifyNegativeKeywordRows(negativeRowsRaw, riskContext);

    summary.autoApplyCandidates = autoApplyRows.length;
    summary.monitorOnly = observeRows.length;

    if (dryRun || skipExecution) {
        summary.highRiskQueued = approvalRows.length;
        return summary;
    }

    const queuedItems = await queueHighRiskNegativeKeywords(clientId, dayYmd, approvalRows);
    summary.highRiskQueued = queuedItems.length;

    if (queuedItems.length > 0) {
        const queuedIds = queuedItems.map((item) => item.id);
        const preview = approvalRows.slice(0, 3).map((item) => item.searchTerm).join(' | ');
        await sendAlert(
            'WARNING',
            'NEGATIVE_KW_APPROVAL_REQUIRED',
            clientName,
            `Negative keyword high-risk butuh approval manual (${queuedIds.length} item).`,
            `Date: ${dayYmd}\nQueue IDs: ${queuedIds.join(', ')}\nTerms: ${preview}`,
            'Review queue high-risk sebelum term di-apply ke campaign.'
        );

        // Log to DB for AI learning
        await logNotification({
            clientId: clientId,
            clientName: clientName,
            notificationType: NOTIF_TYPES.QUEUE_REMINDER,
            level: LEVELS.HIGH,
            title: `Negative Keyword Approval Required - ${queuedIds.length} items`,
            message: `Negative keyword high-risk butuh approval manual (${queuedIds.length} item). Date: ${dayYmd}`,
            data: { queueIds: queuedIds, preview, dayYmd },
            sourceScript: 'ads-monitor'
        }).catch(() => {});

        await Promise.all(
            queuedItems.map((queued) =>
                logNegativeKeywordDecision({
                    clientId,
                    dateYmd: dayYmd,
                    searchTerm: queued.item.searchTerm,
                    decision: 'queued_approval',
                    reason: queued.item.reason,
                    source: 'ads-patrol',
                    queueId: queued.id,
                    clicks: queued.item.clicks,
                    spend: queued.item.spend,
                    note: `campaignId=${queued.item.campaignId || ''}; risk=${queued.item.riskLevel || 'high'}`,
                }).catch(() => null)
            )
        );

        await recordSheetWriteAudit(
            clientId,
            'ads-negative-keyword-approval-queue',
            sheetId,
            'success',
            `queued=${queuedIds.length}; ids=${queuedIds.join(',')}`
        );
    }

    if (autoApplyRows.length > 0) {
        await Promise.all(
            autoApplyRows.map((item) =>
                logNegativeKeywordDecision({
                    clientId,
                    dateYmd: dayYmd,
                    searchTerm: item.searchTerm,
                    decision: 'auto_listed',
                    reason: item.reason,
                    source: 'ads-patrol',
                    clicks: item.clicks,
                    spend: item.spend,
                    note: `campaignId=${item.campaignId || ''}`,
                }).catch(() => null)
            )
        );

        await upsertNegativeKeywordRows(sheetId, dayYmd, autoApplyRows);
        const applyResult = await applyCampaignNegativeKeywords(customerId, clientId, autoApplyRows);
        summary.applied = Number(applyResult.applied || 0);
        summary.skipped = Number(applyResult.skipped || 0);
        summary.failed = Number(applyResult.failed || 0);

        // Send per-client notification when negatives applied
        if (summary.applied > 0) {
            const appliedTerms = autoApplyRows.slice(0, 5).map(r => r.searchTerm);
            const totalSpend = autoApplyRows.reduce((sum, r) => sum + (r.spend || 0), 0);
            const { sendAlertToChat } = require('./middleware/alert');
            const { getOwnerTelegramChatId } = require('./utils/runtime-targets');
            const chatId = getOwnerTelegramChatId();
            const termsList = appliedTerms.map(t => `• ${t}`).join('\n');
            const moreText = autoApplyRows.length > 5 ? `\n• ...dan ${autoApplyRows.length - 5} lainnya` : '';
            const message = `🔕 <b>Negative Keywords Applied</b>

🏢 <b>${clientName}</b>
⏰ ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB

✅ <b>${summary.applied} keyword</b> di-negative kan:

${termsList}${moreText}

💰 Hemat diperkirakan: <b>Rp ${formatCurrency(totalSpend)}</b>`;
            try { await sendAlertToChat(chatId, message); } catch(e) {}
        }
    }

    const approvedApplyResult = await applyApprovedQueuedNegativeKeywords(customerId, clientId);
    summary.approvedProcessed = Number(approvedApplyResult.processed || 0);
    summary.approvedApplied = Number(approvedApplyResult.applied || 0);
    summary.approvedSkipped = Number(approvedApplyResult.skipped || 0);
    summary.approvedFailed = Number(approvedApplyResult.failed || 0);

    return summary;
}

function formatCurrency(value) {
    return Math.round(Number(value) || 0).toLocaleString('id-ID');
}

function sanitizeSensitiveError(raw) {
    const message = String(raw || 'unknown error');
    return message
        .replace(/Unrecognized API key:\s*`[^`]+`/gi, 'Unrecognized API key: [REDACTED]')
        .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED]')
        .replace(/(OPENCLAW_TOKEN|OPENCLAW_ACCESS_TOKEN|API[_-]?KEY)\s*[=:]\s*[^\s]+/gi, '$1=[REDACTED]');
}

function isAuthGatewayError(raw) {
    const text = String(raw || '').toLowerCase();
    return text.includes('unrecognized api key')
        || text.includes('401')
        || text.includes('403')
        || text.includes('missing gateway token')
        || text.includes('api key format is not recognized');
}

function formatCurrencyCell(value) {
    return `Rp. ${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
}

function formatConversionCount(value) {
    const numeric = Number(value || 0);
    if (!Number.isFinite(numeric)) return '0';
    if (Number.isInteger(numeric)) return String(numeric);
    return numeric.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function getMonthTabName(date = new Date()) {
    const label = date.toLocaleDateString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    }).replace(/\s+/g, '_');

    return `Ads_${label}`;
}

function getDailyLogTabName(date = new Date()) {
    const label = date.toLocaleDateString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    }).replace(/\s+/g, '_');

    return `Ads_Log_${label}`;
}

function getEnglishMonthTabName(date = new Date()) {
    return date.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    });
}

function getGoogleAdsMonthlyTabName(date = new Date()) {
    const label = getEnglishMonthTabName(date).replace(/\s+/g, '_');
    return `Google Ads_${label}`;
}

function toJakartaYmd(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

function toJakartaDisplayDate(date = new Date()) {
    // Build from YMD to avoid host-locale differences.
    const ymd = toJakartaYmd(date);
    const [year, month, day] = String(ymd).split('-');
    return `${day}/${month}/${year}`;
}

function parseYmdToDate(ymd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) {
        throw new Error(`Format tanggal tidak valid: ${ymd}. Gunakan YYYY-MM-DD`);
    }
    return new Date(`${ymd}T00:00:00+07:00`);
}

function addDays(date, days) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
}

function getNowWib() {
    return new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
}

function startOfLocalDayIso(daysAgo = 0) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - daysAgo);
    return date.toISOString();
}

function startOfLocalMonthIso() {
    const date = new Date();
    date.setDate(1);
    date.setHours(0, 0, 0, 0);
    return date.toISOString();
}

async function ensureTab(sheetId, tabName) {
    try {
        await addSheet(sheetId, tabName);
    } catch (error) {
        const message = String(error?.message || error).toLowerCase();
        if (message.includes('already exists') || message.includes('duplicate') || message.includes('sudah ada')) return;
        throw error;
    }
}

async function listSheetTabs(sheetId) {
    const meta = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}`, 'GET');
    return (meta.sheets || []).map((sheet) => String(sheet.properties?.title || '').trim()).filter(Boolean);
}

async function resolveExistingTabName(sheetId, candidates, fallback) {
    try {
        const tabs = await listSheetTabs(sheetId);
        for (const candidate of candidates) {
            if (tabs.includes(candidate)) return candidate;
        }
    } catch {
        // fallback below
    }
    return fallback;
}

async function resolveDailyLogTabName(sheetId, date = new Date()) {
    const standard = getGoogleAdsMonthlyTabName(date);
    const legacy = getDailyLogTabName(date);
    const oldEnglish = getEnglishMonthTabName(date);
    return resolveExistingTabName(sheetId, [standard, legacy, oldEnglish], standard);
}

async function resolveMasterAnalysisTabName(sheetId) {
    return resolveExistingTabName(sheetId, ['Master Analysis', 'Master Analisis'], 'Master Analysis');
}

async function ensureHeaders(sheetId, tabName, headers) {
    await ensureTab(sheetId, tabName);
    const range = `${tabName}!A1:${String.fromCharCode(64 + headers.length)}1`;
    const encodedRange = encodeURIComponent(range);
    const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${encodedRange}`, 'GET');
    if (!res.values || res.values.length === 0) {
        await appendRowsToSheet(sheetId, `${tabName}!A1`, headers);
    }
}

// Cache: track tabs whose headers have already been written this process session
const _headerWrittenCache = new Set();

async function ensureHeadersStrict(sheetId, tabName, headers) {
    const cacheKey = `${sheetId}::${tabName}`;
    if (_headerWrittenCache.has(cacheKey)) return;
    await ensureTab(sheetId, tabName);
    const col = String.fromCharCode(64 + headers.length);
    const range = `${tabName}!A1:${col}1`;
    const encodedRange = encodeURIComponent(range);
    await drive.call(
        'google-sheets',
        `v4/spreadsheets/${sheetId}/values/${encodedRange}?valueInputOption=USER_ENTERED`,
        'PUT',
        { values: [headers] }
    );
    _headerWrittenCache.add(cacheKey);
}

function parseMetricNumber(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeCampaignRow(row) {
    const metrics = row.metrics || {};
    const campaignId = String(row.campaign?.id || row.campaignId || '');
    const campaignName = row.campaign?.name || row.campaignName || 'Unknown Campaign';
    const campaignStatus = row.campaign?.status || row.campaignStatus || 'UNKNOWN';
    const impressions = parseMetricNumber(metrics.impressions);
    const clicks = parseMetricNumber(metrics.clicks);
    const rawConv = parseMetricNumber(metrics.conversions);
    const allConv = parseMetricNumber(metrics.allConversions ?? metrics.all_conversions);
    const conversions = Math.max(rawConv, allConv);
    const spend = parseMetricNumber(metrics.costMicros ?? metrics.cost_micros) / 1000000;
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const waste = conversions > 0 ? 0 : spend;
    const cpa = conversions > 0 ? spend / conversions : spend;
    const health = getHealthStatus({
        impressions,
        clicks,
        conversions,
        spend,
        waste,
        ctr,
    });

    return {
        campaignId,
        campaignName,
        campaignStatus,
        impressions,
        clicks,
        conversions,
        spend,
        ctr,
        waste,
        cpa,
        health,
        analysis: getManagerAnalysis({ impressions, clicks, conversions, spend, ctr, waste, cpa }),
    };
}

function summarizeAggregate(rows) {
    let impressions = 0, clicks = 0, conversions = 0, spend = 0, waste = 0;

    for (const row of rows) {
        const metrics = row.metrics || {};
        const imp = parseMetricNumber(metrics.impressions ?? row.impressions);
        const clk = parseMetricNumber(metrics.clicks ?? row.clicks);
        const rawConv = parseMetricNumber(metrics.conversions ?? row.conversions);
        const allConv = parseMetricNumber(metrics.allConversions ?? metrics.all_conversions ?? 0);
        const conv = Math.max(rawConv, allConv);
        // spend: API rows have cost_micros; DB rows have spend already in Rp
        const sp = row.metrics
            ? parseMetricNumber(metrics.costMicros ?? metrics.cost_micros ?? 0) / 1000000
            : parseMetricNumber(row.spend ?? 0);

        impressions += imp;
        clicks += clk;
        conversions += conv;
        spend += sp;
        // Per-campaign waste: if this campaign had 0 conversions, its spend is waste
        if (conv <= 0) waste += sp;
    }

    const ctr = impressions > 0 ? clicks / impressions : 0;
    const cpa = conversions > 0 ? spend / conversions : spend;
    const health = getHealthStatus({ impressions, clicks, conversions, spend, ctr, waste });
    const analysis = getManagerAnalysis({ impressions, clicks, conversions, spend, ctr, waste, cpa });

    return { impressions, clicks, conversions, spend, ctr, waste, cpa, health, analysis };
}

function summarizeKeywordConversions(rows) {
    const keywordMap = new Map();

    rows.forEach((row) => {
            const keyword = row.adGroupCriterion?.keyword?.text
                || row.keyword?.text
                || row.keywordText
                || row.segments?.keyword?.text
                || '';
            const conv = parseMetricNumber(row.metrics?.conversions ?? row.conversions);
            if (!keyword || conv <= 0) return;
            keywordMap.set(keyword, (keywordMap.get(keyword) || 0) + conv);
        });

    const formatted = [...keywordMap.entries()]
        .sort((left, right) => right[1] - left[1])
        .slice(0, 5)
        .map(([keyword]) => `${keyword}`);

    return formatted.length > 0 ? formatted.join(', ') : '-';
}

function getSopHealthBadge(summary) {
    if (summary.conversions > 0) return '✅ GOOD';
    if (summary.spend > 0 || summary.impressions > 0 || summary.clicks > 0) return '🚨 BAD';
    return '🚨 BAD';
}

function getDailyManagerAnalysis(summary, keywordSummary, campaignSummary) {
    if (summary.conversions > 0 && summary.cpa > 0 && summary.cpa <= 150000) {
        return 'Ada konversi. Pertahankan campaign efisien dan tambah budget bertahap.';
    }
    if (summary.conversions > 0 && summary.cpa > 150000) {
        return 'Ada konversi tapi CPA tinggi. Audit keyword, audience, dan landing page.';
    }
    if (summary.spend > 0 && summary.conversions <= 0) {
        return keywordSummary && keywordSummary !== '-'
            ? 'Spend jalan tanpa hasil. Review keyword konversi dan kampanye penyumbang spend.'
            : 'Spend jalan tanpa konversi. Audit search term, audience, dan landing page.';
    }
    if (summary.clicks === 0 && summary.impressions > 0) {
        return 'Impresi ada tapi klik nol. Perbaiki ad copy, asset, dan relevansi keyword.';
    }
    if (summary.impressions === 0) {
        return campaignSummary && campaignSummary !== '-'
            ? 'Campaign ada tapi tidak tayang. Cek bid, budget, status, dan eligibility.'
            : 'Tidak ada traffic. Cek budget, bid, dan setup campaign.';
    }
    return 'Pantau kampanye utama dan lanjutkan optimasi harian.';
}

async function getDailyManagerAnalysisLLM(client, summary, keywordSummary) {
    const fallback = getDailyManagerAnalysis(summary);
    try {
        const response = await optimizeRequest(
            `Buat analisis manager Google Ads harian super singkat (maks 1 kalimat), wajib pakai 1 emoji, bahasa Indonesia, actionable.`,
            {
                client: client?.nama,
                domain: client?.domain,
                impressions: summary.impressions,
                clicks: summary.clicks,
                conversions: summary.conversions,
                spend: summary.spend,
                cpa: summary.cpa,
                waste: summary.waste,
                keyword_conversion: keywordSummary,
            },
            'ads-daily-analysis',
            { delta: { significant: true }, severity: summary.conversions > 0 ? 'warning' : 'critical' }
        );
        if (!response?.usedLLM) return fallback;
        const text = cleanInsightText(response.prompt, fallback).split('\n')[0].trim();
        return text || fallback;
    } catch {
        return fallback;
    }
}

function compactAnalysisMetrics(summary) {
    return {
        impressions: Math.round(Number(summary?.impressions || 0)),
        clicks: Math.round(Number(summary?.clicks || 0)),
        conversions: Number(summary?.conversions || 0),
        spend: Math.round(Number(summary?.spend || 0)),
        cpa: Math.round(Number(summary?.cpa || 0)),
        waste: Math.round(Number(summary?.waste || 0)),
    };
}

function toJakartaWeekKey(date = new Date()) {
    const base = new Date(date);
    const jakartaLocal = new Date(
        base.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' })
    );
    const localDay = jakartaLocal.getDay();
    const distanceToMonday = (localDay + 6) % 7;
    const monday = addDays(base, -distanceToMonday);
    return toJakartaYmd(monday);
}

async function getDailyManagerAnalysisSmart(client, dailySummary, weekSummary, monthSummary, keywordSummary, dayYmd, campaignSummary) {
    const fallback = getDailyManagerAnalysis(dailySummary, keywordSummary, campaignSummary);
    const useLlm = String(process.env.OPENCLAW_USE_FREE_LLM || '').trim() === '1';
    if (!useLlm) {
        return fallback;
    }

    const reportType = 'ads-daily-analysis-weekly';
    const periodKey = `week-${toJakartaWeekKey(parseYmdToDate(dayYmd))}`;

    await ensureReportCacheTable();
    const cached = await getReportCache(client.client_id, reportType, periodKey);
    const cachedPayload = parseCachePayload(cached);
    if (cachedPayload?.analysis && String(cachedPayload.analysis).trim()) {
        return String(cachedPayload.analysis).trim();
    }

    const promptPayload = {
        client: client?.nama,
        domain: client?.domain,
        day: compactAnalysisMetrics(dailySummary),
        rolling7d: compactAnalysisMetrics(weekSummary),
        monthToDate: compactAnalysisMetrics(monthSummary),
        keyword_conversion: keywordSummary,
        campaigns: campaignSummary,
    };

    let analysis = fallback;
    const response = await optimizeRequest(
        'Buat analisis manager Google Ads sangat singkat, 1 kalimat saja, bahasa Indonesia, actionable, tanpa basa-basi.',
        promptPayload,
        'ads-daily-analysis',
        { delta: { significant: true }, severity: dailySummary.conversions > 0 ? 'warning' : 'critical' }
    ).catch(() => null);

    if (response?.usedLLM) {
        const text = cleanInsightText(response.prompt, fallback).split('\n')[0].trim();
        if (text) analysis = text;
        const payloadHash = stableHash({ promptPayload, analysis });
        await upsertReportCache(client.client_id, reportType, periodKey, payloadHash, {
            analysis,
            fallbackUsed: false,
            generatedAt: new Date().toISOString(),
            dayYmd,
            promptPayload,
        });
        logLearning(`Ads Daily Analysis Weekly - ${client.nama}`, analysis.slice(0, 300));
    }

    return analysis;
}

async function fetchTopKeywordForRange(customerId, startYmd, endYmd) {
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT ad_group_criterion.keyword.text, metrics.conversions
             FROM keyword_view
             WHERE segments.date BETWEEN '${startYmd}' AND '${endYmd}'
             AND metrics.conversions > 0
             ORDER BY metrics.conversions DESC
             LIMIT 1`
        );
        const first = asArrayRows(rows)[0] || null;
        return first?.adGroupCriterion?.keyword?.text || first?.keyword?.text || first?.keywordText || '-';
    } catch {
        return '-';
    }
}

async function summarizeWorkerKpiStatus(clientId) {
    try {
        const row = await get(
            `SELECT
                SUM(CASE WHEN status IN ('proposed','queued') THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN status IN ('running','in_progress') THEN 1 ELSE 0 END) AS running,
                SUM(CASE WHEN status IN ('done','completed','executed') THEN 1 ELSE 0 END) AS done,
                SUM(CASE WHEN status IN ('failed','error') THEN 1 ELSE 0 END) AS failed
             FROM strategy_action_queue
             WHERE client_id = ?`,
            [clientId]
        );
        const pending = Number(row?.pending || 0);
        const running = Number(row?.running || 0);
        const done = Number(row?.done || 0);
        const failed = Number(row?.failed || 0);
        return `pending:${pending} | running:${running} | done:${done} | failed:${failed}`;
    } catch {
        return 'pending:0 | running:0 | done:0 | failed:0';
    }
}

async function fetchNegativeSearchTermsForDate(customerId, dateYmd) {
    const convertedTerms = await fetchConvertedSearchTermsWindow(customerId, 90);
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, search_term_view.search_term, metrics.clicks, metrics.cost_micros, metrics.conversions
         FROM search_term_view
         WHERE segments.date = '${dateYmd}'
         AND metrics.clicks > 0
         ORDER BY metrics.cost_micros DESC
         LIMIT 100`
    );

    return asArrayRows(rows)
        .map((row) => {
            const campaignId = String(row.campaign?.id || row.campaignId || '').trim();
            const campaignName = row.campaign?.name || row.campaignName || '';
            const searchTerm = row.searchTermView?.searchTerm || row.search_term_view?.search_term || row.searchTerm || row.search_term || '';
            const normalizedTerm = normalizeTerm(searchTerm);
            const clicks = parseMetricNumber(row.metrics?.clicks ?? row.clicks);
            const spend = parseMetricNumber(row.metrics?.costMicros ?? row.metrics?.cost_micros ?? row.spend) / 1000000;
            const conv = parseMetricNumber(row.metrics?.conversions ?? row.conversions);
            if (!searchTerm || clicks <= 0) return null;
            if (conv > 0) return null;
            if (normalizedTerm && convertedTerms.has(normalizedTerm)) return null;
            if (spend < 15000) return null;
            return {
                campaignId,
                campaignName,
                searchTerm,
                clicks,
                spend,
                reason: 'Waste: clicks/spend tanpa konversi',
            };
        })
        .filter(Boolean)
        .slice(0, 30);
}

async function fetchConvertedSearchTermsWindow(customerId, lookbackDays = 90) {
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT search_term_view.search_term, metrics.conversions
             FROM search_term_view
             WHERE segments.date DURING LAST_${Math.max(7, Number(lookbackDays || 90))}_DAYS
             AND metrics.conversions > 0
             ORDER BY metrics.conversions DESC
             LIMIT 2000`
        );

        const set = new Set();
        for (const row of asArrayRows(rows)) {
            const term = row.searchTermView?.searchTerm || row.search_term_view?.search_term || row.searchTerm || row.search_term || '';
            const conv = parseMetricNumber(row.metrics?.conversions ?? row.conversions);
            const normalized = normalizeTerm(term);
            if (normalized && conv > 0) set.add(normalized);
        }
        return set;
    } catch {
        return new Set();
    }
}

async function upsertNegativeKeywordRows(sheetId, dateYmd, rows) {
    if (!rows || rows.length === 0) return 0;
    const tab = 'NEGATIVE_KEYWORDS_LIST';
    await ensureHeadersStrict(sheetId, tab, NEGATIVE_HEADERS);

    const existingRange = encodeURIComponent(`${tab}!A2:B`);
    const existing = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${existingRange}`, 'GET');
    const values = Array.isArray(existing?.values) ? existing.values : [];
    const existingMap = new Map(values.map((row, idx) => [`${row?.[0] || ''}::${row?.[1] || ''}`, idx + 2]));
    let inserted = 0;

    for (const item of rows) {
        const key = `${dateYmd}::${item.searchTerm}`;
        const payload = [[dateYmd, item.searchTerm, Math.round(item.clicks), item.spend, item.reason]];
        if (existingMap.has(key)) {
            const rowNum = existingMap.get(key);
            const updateRange = encodeURIComponent(`${tab}!A${rowNum}:E${rowNum}`);
            await drive.call(
                'google-sheets',
                `v4/spreadsheets/${sheetId}/values/${updateRange}?valueInputOption=USER_ENTERED`,
                'PUT',
                { values: payload }
            );
        } else {
            await drive.appendRowsToSheet(sheetId, `${tab}!A1:E`, payload);
            inserted += 1;
        }
    }
    return inserted;
}

async function fetchFirstAdDate(customerId) {
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT segments.date, metrics.impressions
             FROM campaign
             WHERE metrics.impressions > 0
             AND segments.date DURING ALL_TIME
             ORDER BY segments.date ASC
             LIMIT 1`
        );
        const first = asArrayRows(rows)[0] || null;
        const val = first?.segments?.date || first?.date || '';
        return /^\d{4}-\d{2}-\d{2}$/.test(String(val)) ? String(val) : null;
    } catch {
        return null;
    }
}

async function fetchSearchTermConversionsForDate(customerId, dateYmd, client = null, campaignIdSet = null) {
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, search_term_view.search_term, metrics.conversions
         FROM search_term_view
         WHERE segments.date = '${dateYmd}'
         AND metrics.conversions > 0
         ORDER BY metrics.conversions DESC`
    );

    const scopedRows = client ? filterRowsByClientScope(rows, client, campaignIdSet) : asArrayRows(rows);
    const terms = asArrayRows(scopedRows)
        .map((row) => {
            const term = row.searchTermView?.searchTerm
                || row.search_term_view?.search_term
                || row.searchTerm
                || row.search_term
                || '';
            const conv = parseMetricNumber(row.metrics?.conversions ?? row.conversions);
            if (!term || conv <= 0) return null;
            return `${term} (${formatConversionCount(conv)})`;
        })
        .filter(Boolean)
        .slice(0, 5);

    return terms.length > 0 ? terms.join(', ') : '-';
}

async function fetchGoogleAdsSummaryForDate(customerId, dateYmd, client = null, campaignIdSet = null) {
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
         FROM campaign
         WHERE segments.date = '${dateYmd}'`
    );
        const scopedRows = client ? filterRowsByClientScope(rows, client, campaignIdSet) : asArrayRows(rows);
        const campaignIds = campaignIdSet ? Array.from(campaignIdSet) : [];
    return summarizeAggregate(asArrayRows(scopedRows));
}

async function fetchGoogleAdsSummaryForRange(customerId, startYmd, endYmd, client = null, campaignIdSet = null) {
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
         FROM campaign
         WHERE segments.date BETWEEN '${startYmd}' AND '${endYmd}'`
    );
        const scopedRows = client ? filterRowsByClientScope(rows, client, campaignIdSet) : asArrayRows(rows);
        const campaignIds = campaignIdSet ? Array.from(campaignIdSet) : [];
    return summarizeAggregate(asArrayRows(scopedRows));
}

async function fetchKeywordConversionsForDate(customerId, dateYmd, client = null, campaignIdSet = null) {
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, ad_group_criterion.keyword.text, metrics.conversions
         FROM keyword_view
         WHERE segments.date = '${dateYmd}'
         AND metrics.conversions > 0
         ORDER BY metrics.conversions DESC
         LIMIT 25`
    );
    const scopedRows = client ? filterRowsByClientScope(rows, client, campaignIdSet) : asArrayRows(rows);
    return summarizeKeywordConversions(asArrayRows(scopedRows));
}

async function fetchCampaignSummaryForDate(customerId, dateYmd, client = null, campaignIdSet = null) {
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, campaign.status,
                metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
         FROM campaign
         WHERE segments.date = '${dateYmd}'
         ORDER BY metrics.cost_micros DESC`
    );

    const scopedRows = client ? filterRowsByClientScope(rows, client, campaignIdSet) : asArrayRows(rows);
    const campaigns = asArrayRows(scopedRows)
        .map((row) => normalizeCampaignRow(row))
        .filter((campaign) => campaign.campaignId)
        .sort((left, right) => right.spend - left.spend);

    return campaigns;
}

function buildCampaignCell(campaigns) {
    if (!Array.isArray(campaigns) || campaigns.length === 0) return '-';
    return campaigns
        .map((campaign) => `${campaign.campaignName} [${campaign.campaignStatus}]`)
        .join(' | ');
}

function formatSopCurrency(value) {
    return `Rp ${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
}

function buildDailySopFormattedRow(rowValues) {
    // 16 columns: Tanggal, Tayangan, Klik, Konversi, Keyword Konversi,
    //             Ad Spend, Waste, CPA, Status, Analisis,
    //             TOTAL IMPR, TOTAL CLICKS, TOTAL CONV, TOTAL SPEND, OVERALL CPA, TOTAL WASTE
    return [
        String(rowValues[0] || '-'),              // Tanggal
        Math.round(Number(rowValues[1] || 0)),    // Tayangan
        Math.round(Number(rowValues[2] || 0)),    // Klik
        formatConversionCount(rowValues[3] || 0), // Konversi
        String(rowValues[4] || '-'),              // Keyword Konversi
        formatSopCurrency(rowValues[5] || 0),     // Ad Spend (Rp)
        formatSopCurrency(rowValues[6] || 0),     // Waste (Zero Conv)
        formatSopCurrency(rowValues[7] || 0),     // CPA (Rp)
        String(rowValues[8] || '🚨 BAD'),         // Status Kesehatan
        String(rowValues[9] || '-'),              // Analisis Manager
        Math.round(Number(rowValues[10] || 0)),   // TOTAL IMPR
        Math.round(Number(rowValues[11] || 0)),   // TOTAL CLICKS
        formatConversionCount(rowValues[12] || 0),// TOTAL CONV
        formatSopCurrency(rowValues[13] || 0),    // TOTAL SPEND
        formatSopCurrency(rowValues[14] || 0),    // OVERALL CPA
        formatSopCurrency(rowValues[15] || 0),    // TOTAL WASTE
    ];
}

function normalizeSheetDateToYmd(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) {
        const dd = m[1].padStart(2, '0');
        const mm = m[2].padStart(2, '0');
        const yyyy = m[3];
        return `${yyyy}-${mm}-${dd}`;
    }
    return '';
}

async function upsertDailySopRow(sheetId, targetDate, rowValues) {
    const tabName = await resolveDailyLogTabName(sheetId, targetDate);
    const displayDate = toJakartaDisplayDate(targetDate);
    const targetYmd = toJakartaYmd(targetDate);
    await ensureHeadersStrict(sheetId, tabName, DAILY_SOP_HEADERS);

    const formattedRow = buildDailySopFormattedRow(rowValues);

    const colEnd = String.fromCharCode(64 + DAILY_SOP_HEADERS.length);
    const existingRange = encodeURIComponent(`${tabName}!A2:A`);
    const existing = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${existingRange}`, 'GET');
    const rows = Array.isArray(existing?.values) ? existing.values : [];
    const rowIndex = rows.findIndex((row) => normalizeSheetDateToYmd(row?.[0]) === targetYmd);

    if (rowIndex >= 0) {
        const rowNumber = rowIndex + 2;
        const updateRange = encodeURIComponent(`${tabName}!A${rowNumber}:${colEnd}${rowNumber}`);
        await drive.call(
            'google-sheets',
            `v4/spreadsheets/${sheetId}/values/${updateRange}?valueInputOption=USER_ENTERED`,
            'PUT',
            { values: [formattedRow] }
        );
        return { tabName, mode: 'updated' };
    }

    await drive.appendToSheet(sheetId, `${tabName}!A1`, formattedRow);
    return { tabName, mode: 'inserted' };
}

/**
 * Fetch and build the daily SOP row values for a client+date WITHOUT writing to Sheets.
 * Returns { rowValues, formattedRow, tabName, sheetId, dayYmd } or null if client is not eligible.
 */
async function fetchClientDailySopRowValues(client, targetDate) {
    const { google_ads_customer_id: customerId, sheet_id: sheetId } = client;
    if (!customerId || !sheetId) return null;

    const dayYmd = toJakartaYmd(targetDate);
    const monthStartYmd = `${dayYmd.slice(0, 8)}01`;
    const rollingWeekStart = toJakartaYmd(addDays(parseYmdToDate(dayYmd), -6));
    const [dailySummary, weekSummary, monthSummary, keywordSummaryRaw, searchTermSummary, campaigns] = await Promise.all([
        fetchGoogleAdsSummaryForDate(customerId, dayYmd),
        fetchGoogleAdsSummaryForRange(customerId, rollingWeekStart, dayYmd),
        fetchGoogleAdsSummaryForRange(customerId, monthStartYmd, dayYmd),
        fetchKeywordConversionsForDate(customerId, dayYmd),
        fetchSearchTermConversionsForDate(customerId, dayYmd),
        fetchCampaignSummaryForDate(customerId, dayYmd),
    ]);

    let keywordSummary = keywordSummaryRaw;
    if (keywordSummary === '-' && Number(dailySummary.conversions || 0) > 0) {
        keywordSummary = searchTermSummary;
    }
    if (keywordSummary === '-' && Number(dailySummary.conversions || 0) > 0) {
        keywordSummary = 'Google Ads tidak mengembalikan keyword/search term konversi';
    }

    const campaignSummary = buildCampaignCell(campaigns);
    const managerAnalysis = await getDailyManagerAnalysisSmart(
        client, dailySummary, weekSummary, monthSummary, keywordSummary, dayYmd, campaignSummary
    );

    const rowValues = [
        toJakartaDisplayDate(targetDate),
        Math.round(dailySummary.impressions),
        Math.round(dailySummary.clicks),
        dailySummary.conversions || 0,
        keywordSummary,
        dailySummary.spend,
        dailySummary.waste,
        dailySummary.cpa,
        getSopHealthBadge(dailySummary),
        managerAnalysis,
        Math.round(monthSummary.impressions),
        Math.round(monthSummary.clicks),
        monthSummary.conversions || 0,
        monthSummary.spend,
        monthSummary.cpa,
        monthSummary.waste,
    ];

    const tabName = getGoogleAdsMonthlyTabName(targetDate);
    return { rowValues, formattedRow: buildDailySopFormattedRow(rowValues), tabName, sheetId, dayYmd };
}

async function writeClientDailySopLog(client, targetDate = new Date()) {
    const { client_id: clientId, google_ads_customer_id: customerId, sheet_id: sheetId } = client;
    if (!customerId) {
        return { skipped: true, reason: 'missing-customer-id' };
    }
    if (!sheetId) {
        console.log(`[writeClientDailySopLog] Skipping sheet log for ${client.nama} (no sheet_id)`);
        return { skipped: true, reason: 'missing-sheet-id' };
    }

    const dayYmd = toJakartaYmd(targetDate);
    const monthStartYmd = `${dayYmd.slice(0, 8)}01`;
    const rollingWeekStart = toJakartaYmd(addDays(parseYmdToDate(dayYmd), -6));
    const campaignIdSet = await getClientCampaignIdScope(customerId, client);
    const [dailySummary, weekSummary, monthSummary, keywordSummaryRaw, searchTermSummary, campaigns] = await Promise.all([
        fetchGoogleAdsSummaryForDate(customerId, dayYmd, client, campaignIdSet),
        fetchGoogleAdsSummaryForRange(customerId, rollingWeekStart, dayYmd, client, campaignIdSet),
        fetchGoogleAdsSummaryForRange(customerId, monthStartYmd, dayYmd, client, campaignIdSet),
        fetchKeywordConversionsForDate(customerId, dayYmd, client, campaignIdSet),
        fetchSearchTermConversionsForDate(customerId, dayYmd, client, campaignIdSet),
        fetchCampaignSummaryForDate(customerId, dayYmd, client, campaignIdSet),
    ]);

    let keywordSummary = keywordSummaryRaw;
    if (keywordSummary === '-' && Number(dailySummary.conversions || 0) > 0) {
        keywordSummary = searchTermSummary;
    }
    if (keywordSummary === '-' && Number(dailySummary.conversions || 0) > 0) {
        keywordSummary = 'Google Ads tidak mengembalikan keyword/search term konversi';
    }

    const campaignSummary = buildCampaignCell(campaigns);
    const managerAnalysis = await getDailyManagerAnalysisSmart(
        client,
        dailySummary,
        weekSummary,
        monthSummary,
        keywordSummary,
        dayYmd,
        campaignSummary
    );

    const rowValues = [
        toJakartaDisplayDate(targetDate),  // [0]  Tanggal
        Math.round(dailySummary.impressions), // [1]  Tayangan
        Math.round(dailySummary.clicks),      // [2]  Klik
        dailySummary.conversions || 0,        // [3]  Konversi
        keywordSummary,                       // [4]  Keyword Konversi
        dailySummary.spend,                   // [5]  Ad Spend (Rp)
        dailySummary.waste,                   // [6]  Waste (Zero Conv)
        dailySummary.cpa,                     // [7]  CPA (Rp)
        getSopHealthBadge(dailySummary),      // [8]  Status Kesehatan
        managerAnalysis,                      // [9]  Analisis Manager
        Math.round(monthSummary.impressions), // [10] TOTAL IMPR
        Math.round(monthSummary.clicks),      // [11] TOTAL CLICKS
        monthSummary.conversions || 0,        // [12] TOTAL CONV
        monthSummary.spend,                   // [13] TOTAL SPEND
        monthSummary.cpa,                     // [14] OVERALL CPA
        monthSummary.waste,                   // [15] TOTAL WASTE
    ];

    await upsertAdsDailyLearning(client.client_id, dayYmd, {
        date: dayYmd,
        tabName: getGoogleAdsMonthlyTabName(targetDate),
        metrics: {
            daily: dailySummary,
            weekly: weekSummary,
            monthly: monthSummary,
        },
        keywordSummary,
        campaignSummary,
        managerAnalysis,
        rowValues,
    }, 'google_ads_live');

    let upsert;
    try {
        try {
            upsert = await upsertDailySopRow(sheetId, targetDate, rowValues);
        } catch (err) {
            const msg = String(err?.message || '');
            const isAuthTransient = msg.includes('missing required authentication credential') || msg.includes('Expected OAuth 2 access token');
            if (!isAuthTransient) throw err;
            await new Promise((resolve) => setTimeout(resolve, 1200));
            upsert = await upsertDailySopRow(sheetId, targetDate, rowValues);
        }
    } catch (err) {
        try {
            await recordSheetWriteAudit(clientId, 'ads', sheetId, 'failed', `ads daily SOP log failed (${dayYmd}): ${String(err?.message || err).slice(0, 320)}`);
        } catch (auditErr) {
            console.warn(`[writeClientDailySopLog] Failed to record audit for ${client.nama}: ${auditErr.message}`);
        }
        throw err;
    }

    try {
        await recordSheetWriteAudit(clientId, 'ads', sheetId, 'success', `ads daily SOP log ${upsert.mode} (${upsert.tabName}, ${dayYmd})`);
    } catch (auditErr) {
        console.warn(`[writeClientDailySopLog] Failed to record audit for ${client.nama}: ${auditErr.message}`);
    }

    return {
        skipped: false,
        tabName: upsert.tabName,
        mode: upsert.mode,
        date: dayYmd,
        statusLabel: getSopHealthBadge(dailySummary),
    };
}

async function maybeNotifyDailyHealthTransition(client, dayYmd, currentStatusLabel) {
    const cache = await getReportCache(client.client_id, 'ads-daily-health-state', dayYmd);
    const previousPayload = parseCachePayload(cache);
    const previousStatus = String(previousPayload.statusLabel || '').trim();

    const currentPayload = { statusLabel: currentStatusLabel };
    const currentHash = stableHash(currentPayload);
    await upsertReportCache(
        client.client_id,
        'ads-daily-health-state',
        dayYmd,
        currentHash,
        currentPayload
    );

    // Alert jika status berubah, ATAU jika statusnya NO TRAFFIC (ingatkan terus)
    if (previousStatus === currentStatusLabel && !currentStatusLabel.includes('NO TRAFFIC')) {
        return;
    }

    const isBad = currentStatusLabel.includes('BAD') || currentStatusLabel.includes('NO TRAFFIC');
    // Queue success instead of direct send
    if (!isBad) {
        await queueSuccess(client.nama, `Status Kesehatan Ads tanggal ${dayYmd}: ${currentStatusLabel}`);
    } else {
        await sendAlert(
            'WARNING',
            'ADS_DAILY_HEALTH_CHANGE',
            client.nama,
            `Status Kesehatan Ads tanggal ${dayYmd}: ${currentStatusLabel}`,
            `Status sebelumnya: ${previousStatus || 'N/A'}`,
            isBad
                ? 'Cek status campaign/bidding. Segera perbaiki agar traffic/konversi berjalan.'
                : 'Status normal/membaik.'
        );
    }
}

function buildDelta(current, previous) {
    if (!previous) {
        return {
            spend: current.spend,
            clicks: current.clicks,
            conversions: current.conversions,
            impressions: current.impressions,
            significant: true,
        };
    }

    const spend = current.spend - previous.spend;
    const clicks = current.clicks - previous.clicks;
    const conversions = current.conversions - previous.conversions;
    const impressions = current.impressions - previous.impressions;
    // Low-volume accounts still need telemetry updates. Treat any metric movement as significant.
    const significant = (
        Math.abs(spend) > 0 ||
        Math.abs(clicks) > 0 ||
        Math.abs(conversions) > 0 ||
        Math.abs(impressions) > 0
    );

    return { spend, clicks, conversions, impressions, significant };
}

function getHealthStatus(data) {
    if (data.conversions === 0 && data.spend >= 50000) {
        return { severity: 'critical', label: 'KRITIS - Spend tanpa konversi' };
    }

    if (data.ctr > 0 && data.ctr < 0.01 && data.spend >= 25000) {
        return { severity: 'warning', label: 'WARNING - CTR rendah' };
    }

    if (data.waste > 0 && data.spend > 0 && data.waste / data.spend >= 0.5) {
        return { severity: 'critical', label: 'KRITIS - Waste > 50%' };
    }

    if (data.conversions > 0 && data.ctr >= 0.02) {
        return { severity: 'healthy', label: 'SEHAT - Performa bagus' };
    }

    return { severity: 'normal', label: 'NORMAL - Pantau' };
}

function getManagerAnalysis(data) {
    const insights = [];

    if (data.conversions === 0 && data.spend >= 50000) insights.push('Review landing page dan intent keyword');
    if (data.ctr > 0 && data.ctr < 0.01) insights.push('Perkuat ad copy dan relevansi audience');
    if (data.conversions > 0 && data.cpa > 0 && data.cpa > 150000) insights.push('Turunkan CPA dengan audit search terms');
    if (data.conversions > 0 && data.ctr >= 0.02) insights.push('Campaign layak dipertahankan dan di-scale bertahap');

    return insights.join(' | ') || 'Tidak ada anomali signifikan';
}

async function fetchAdsClients() {
    const rows = await all(
        `SELECT c.*, s.sheet_id
         FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE s.service = 'google-ads' AND c.status = 'active' AND COALESCE(c.ads_paused, 0) = 0`
    );

    return rows
        .map((client) => {
            const adsConfig = getAdsConfig(client.domain) || null;
            const mappedCustomerId = String(
                adsConfig?.customer_id || client.google_ads_customer_id || ''
            ).replace(/-/g, '');
            const mappedLoginCustomerId = String(
                adsConfig?.login_customer_id || ''
            ).replace(/-/g, '');

            return {
                ...client,
                google_ads_customer_id: mappedCustomerId || client.google_ads_customer_id,
                ads_login_customer_id: mappedLoginCustomerId || null,
                ads_campaign_prefixes: Array.isArray(adsConfig?.campaign_prefixes)
                    ? adsConfig.campaign_prefixes
                    : [],
            };
        })
        .filter((client) => String(client.google_ads_customer_id || '').replace(/-/g, '').length > 0);
}

// ─── Campaign-Client Domain Filter ────────────────────────────────────────────
// Build a set of lowercase keywords from a client's domain + business name
// to match against campaign names returned by the Ads API.
// Generic short words that appear in many client names and cause false matches — never use as keywords.
const CAMPAIGN_KEYWORD_BLOCKLIST = new Set(['for', 'the', 'dan', 'dan', 'you', 'your', 'dan', 'and', 'our', 'pro', 'ads', 'top', 'new', 'old', 'big', 'all', 'one']);

function getClientCampaignKeywords(client) {
    const words = new Set();
    // from domain e.g. "bestproperty.biz" → "bestproperty", "best", "property"
    const domainRoot = (client.domain || '').split('.')[0].toLowerCase();
    if (domainRoot) {
        words.add(domainRoot); // always add full domain root (e.g. "foryoutour") — most specific
        // split on hyphens / underscores only — use >= 5 chars to avoid generic short words
        domainRoot.split(/[-_]/).forEach((w) => {
            if (w.length >= 5 && !CAMPAIGN_KEYWORD_BLOCKLIST.has(w)) words.add(w);
        });
    }
    // from business name — only include words >= 5 chars to avoid generic "for", "you", "tour" etc.
    (client.nama || '').toLowerCase().split(/\s+/).forEach((w) => {
        if (w.length >= 5 && !CAMPAIGN_KEYWORD_BLOCKLIST.has(w)) words.add(w);
    });
    return words;
}

// Returns true if this campaign plausibly belongs to this client.
// Strategy: campaign name must contain at least one keyword from this client,
// AND must NOT contain a keyword that exclusively matches another active client.
let _allClientsKeywordCache = null;
let _allClientsKeywordCacheTime = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

async function getAllClientKeywords() {
    const now = Date.now();
    if (_allClientsKeywordCache && (now - _allClientsKeywordCacheTime) < CACHE_TTL_MS) return _allClientsKeywordCache;
    const allClients = await all(`SELECT client_id, domain, nama FROM clients WHERE status = 'active' AND COALESCE(ads_paused, 0) = 0`);
    _allClientsKeywordCache = allClients.map((c) => ({
        client_id: c.client_id,
        keywords: getClientCampaignKeywords(c),
    }));
    _allClientsKeywordCacheTime = now;
    return _allClientsKeywordCache;
}

async function campaignMatchesClient(campaignName, client) {
    const cNameLower = (campaignName || '').toLowerCase().replace(/[_\-]/g, ' ');
    const cNameNoSpaces = cNameLower.replace(/\s+/g, '');
    const myKeywords = getClientCampaignKeywords(client);

    // Check if ANY of our keywords appear in the campaign name
    // Also check against a space-stripped version (e.g. "For Your Trip" vs domain "foryourtrip")
    const hasMyKeyword = [...myKeywords].some((kw) => cNameLower.includes(kw) || cNameNoSpaces.includes(kw));
    if (!hasMyKeyword) {
        // If NO match → reject (likely belongs to another client)
        console.log(`[Ads-Patrol] Campaign "${campaignName}" skipped for ${client.domain} — no keyword match`);
        return false;
    }
    return true;
}

// Cache domain-scoped campaign IDs from final URLs to avoid repeated heavy GAQL calls.
const _campaignIdScopeCache = new Map();

function normalizeDomain(value) {
    return String(value || '')
        .toLowerCase()
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0];
}

function rowCampaignId(row) {
    return String(row?.campaign?.id || row?.campaignId || '');
}

function rowCampaignName(row) {
    return String(row?.campaign?.name || row?.campaignName || '');
}

// Lazy client loading — stream clients instead of loading all into memory
const _lazyClientCache = new Map();
const LAZY_CLIENT_TTL_MS = 60_000;

function invalidateLazyClientCache() {
    _lazyClientCache.clear();
}

async function getActiveClientsChunked(cursorId = null, chunkSize = 20) {
    const cacheKey = `chunk:${cursorId ?? 'null'}`;
    const cached = _lazyClientCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < LAZY_CLIENT_TTL_MS) {
        return cached.data;
    }
    const rows = await all(
        `SELECT c.client_id, c.google_ads_customer_id, c.sheet_id, c.nama, c.domain, c.ads_paused, s.service, s.sheet_id as svc_sheet_id
         FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id AND s.service = 'google-ads'
         WHERE c.status = 'active' AND COALESCE(c.ads_paused, 0) = 0
         ORDER BY c.client_id ASC
         LIMIT ?${cursorId ? ' AND c.client_id > ?' : ''}`,
        cursorId ? [chunkSize, cursorId] : [chunkSize]
    );
    _lazyClientCache.set(cacheKey, { data: rows, ts: Date.now() });
    return rows;
}

function filterRowsByClientScope(rows, client, campaignIdSet) {
    const list = asArrayRows(rows);
    if (campaignIdSet && campaignIdSet.size > 0) {
        return list.filter((row) => campaignIdSet.has(rowCampaignId(row)));
    }

    // Fallback if no URL mapping exists: keyword-based campaign-name match.
    const keywords = [...getClientCampaignKeywords(client)];
    if (keywords.length === 0) return list;
    return list.filter((row) => {
        const name = rowCampaignName(row).toLowerCase();
        if (!name) return true;
        return keywords.some((kw) => name.includes(kw));
    });
}

async function getClientCampaignIdScope(customerId, client) {
    const clientDomain = normalizeDomain(client?.domain || '');
    if (!clientDomain) return null;
    const cacheKey = `${customerId}::${clientDomain}`;
    const now = Date.now();
    const cached = _campaignIdScopeCache.get(cacheKey);
    if (cached && (now - cached.ts) < 6 * 60 * 60 * 1000) {
        return cached.ids;
    }

    const domainRoot = clientDomain.split('.')[0];
    const ids = new Set();
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT campaign.id, ad_group_ad.ad.final_urls
             FROM ad_group_ad
             WHERE ad_group_ad.status != 'REMOVED'
             AND campaign.status != 'REMOVED'`
        );

        for (const row of asArrayRows(rows)) {
            const campaignId = rowCampaignId(row);
            if (!campaignId) continue;
            const urls = row?.adGroupAd?.ad?.finalUrls || row?.ad_group_ad?.ad?.final_urls || [];
            const firstUrl = Array.isArray(urls) ? urls[0] : (typeof urls === 'string' ? urls : '');
            if (!firstUrl) continue;
            try {
                const host = normalizeDomain(new URL(firstUrl).hostname);
                if (!host) continue;
                if (host === clientDomain || host.endsWith(`.${clientDomain}`) || host.includes(domainRoot)) {
                    ids.add(campaignId);
                }
            } catch {
                // ignore invalid URL
            }
        }
    } catch (err) {
        console.warn(`[Ads-Scope] final_urls mapping gagal untuk ${client?.nama || customerId}: ${err.message}`);
    }

    _campaignIdScopeCache.set(cacheKey, { ts: now, ids });
    return ids;
}

// Fetch active campaigns WITH budget for a customer
async function fetchActiveCampaignsWithBudget(customerId) {
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros
             FROM campaign
             WHERE campaign.status = 'ENABLED'`
        );
        return asArrayRows(rows).map((row) => ({
            campaignId: String(row.campaign?.id || ''),
            campaignName: row.campaign?.name || 'Unknown',
            status: row.campaign?.status || 'UNKNOWN',
            budgetMicros: Number(row.campaign_budget?.amount_micros || row.campaignBudget?.amountMicros || 0),
            budgetRp: Number(row.campaign_budget?.amount_micros || row.campaignBudget?.amountMicros || 0) / 1_000_000,
        }));
    } catch (e) {
        console.warn(`[Ads-Patrol] fetchActiveCampaignsWithBudget error: ${e.message}`);
        return [];
    }
}

async function getLatestCampaignSnapshot(clientId, campaignId) {
    return get(
        `SELECT * FROM ads_snapshots
         WHERE client_id = ? AND platform = 'google_ads' AND campaign_id = ?
         ORDER BY timestamp DESC LIMIT 1`,
        [clientId, campaignId]
    );
}

async function insertSnapshot(clientId, campaign) {
    await run(
        `INSERT INTO ads_snapshots (
            client_id, platform, campaign_id, campaign_name, clicks,
            impressions, spend, conversions, cpa, timestamp, campaign_status
        ) VALUES (?, 'google_ads', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            clientId,
            campaign.campaignId,
            campaign.campaignName,
            campaign.clicks,
            campaign.impressions,
            campaign.spend,
            campaign.conversions,
            campaign.cpa,
            new Date().toISOString(),
            campaign.campaignStatus || 'UNKNOWN',
        ]
    );
}

async function fetchSnapshotsSince(clientId, sinceIso) {
    return all(
        `SELECT * FROM ads_snapshots
         WHERE client_id = ? AND platform = 'google_ads' AND timestamp >= ?
         ORDER BY timestamp DESC`,
        [clientId, sinceIso]
    );
}

function getLatestRowsPerCampaign(rows) {
    const latest = new Map();
    for (const row of rows) {
        if (!latest.has(row.campaign_id)) latest.set(row.campaign_id, row);
    }
    return [...latest.values()];
}

function aggregateSnapshotRows(rows) {
    const latestRows = getLatestRowsPerCampaign(rows);
    const totals = latestRows.reduce((acc, row) => {
        acc.impressions += parseMetricNumber(row.impressions);
        acc.clicks += parseMetricNumber(row.clicks);
        acc.conversions += parseMetricNumber(row.conversions);
        acc.spend += parseMetricNumber(row.spend);
        return acc;
    }, { impressions: 0, clicks: 0, conversions: 0, spend: 0 });

    const ctr = totals.impressions > 0 ? totals.clicks / totals.impressions : 0;
    const cpa = totals.conversions > 0 ? totals.spend / totals.conversions : totals.spend;
    const waste = totals.conversions > 0 ? 0 : totals.spend;
    const topCampaign = latestRows
        .slice()
        .sort((left, right) => parseMetricNumber(right.conversions) - parseMetricNumber(left.conversions) || parseMetricNumber(right.spend) - parseMetricNumber(left.spend))[0];
    const health = getHealthStatus({ ...totals, ctr, waste });

    return {
        ...totals,
        ctr,
        cpa,
        waste,
        roas: totals.spend > 0 && totals.conversions > 0 ? (totals.conversions / totals.spend).toFixed(2) : '0.00',
        topCampaignName: topCampaign?.campaign_name || '-',
        health,
        recommendation: getManagerAnalysis({ ...totals, ctr, waste, cpa }),
    };
}

async function appendPatrolRow(sheetId, tabName, campaign, delta) {
    const formattedRow = validateAndFormatRow([
        new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }),
        campaign.campaignId,
        campaign.campaignName,
        campaign.impressions,
        campaign.clicks,
        `${(campaign.ctr * 100).toFixed(2)}%`,
        campaign.spend,
        campaign.conversions,
        campaign.cpa,
        campaign.waste,
        campaign.health.label,
        campaign.analysis,
        delta.spend,
        delta.clicks,
        delta.conversions,
        getNowWib(),
    ], ['string', 'string', 'string', 'number', 'number', 'string', 'currency', 'number', 'currency', 'currency', 'string', 'string', 'currency', 'number', 'number', 'string']);
    await drive.appendToSheet(sheetId, `${tabName}!A1`, formattedRow);
}

async function appendMasterAnalysisRow(sheetId, summary, insight, periodLabel) {
    const masterTab = await resolveMasterAnalysisTabName(sheetId);
    const formattedRow = validateAndFormatRow([
        periodLabel,
        summary.spend,
        summary.conversions,
        summary.cpa,
        summary.topKeyword || '-',
        summary.topChannel || 'Google Ads',
        insight,
        summary.workerStatus || 'pending:0 | running:0 | done:0 | failed:0',
    ], ['string', 'currency', 'number', 'currency', 'string', 'string', 'string', 'string']);
    await ensureHeadersStrict(sheetId, masterTab, MASTER_HEADERS);
    await drive.appendToSheet(sheetId, `${masterTab}!A1`, formattedRow);
}

function asArrayRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.results)) return payload.results;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.data?.results)) return payload.data.results;
    if (Array.isArray(payload?.data?.data)) return payload.data.data;
    return [];
}

function cleanInsightText(text, fallback) {
    const raw = String(text || '').trim();
    if (!raw) return fallback;
    return raw
        .replace(/\*\*/g, '')
        .replace(/\*/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

async function buildWeeklyInsight(client, summary, crossChannel = null) {
    const fallback = `${summary.health.label}. Fokus minggu depan: ${summary.recommendation}. Top campaign: ${summary.topCampaignName}.`;

    const response = await optimizeRequest(
        `Buat insight mingguan Google Ads super singkat dan rapi untuk client ${client.nama}. Maksimal 3 kalimat. Tanpa markdown, tanpa tanda bintang, tanpa bullet berlebihan.`,
        {
            client: client.nama,
            domain: client.domain,
            spend: summary.spend,
            conversions: summary.conversions,
            ctr: summary.ctr,
            cpa: summary.cpa,
            topCampaign: summary.topCampaignName,
            health: summary.health.label,
            recommendation: summary.recommendation,
            ...(crossChannel || {}),
        },
        'ads-weekly-insight',
        {
            delta: { significant: true },
            severity: summary.health.severity === 'critical' ? 'critical' : 'warning',
        }
    );

    if (!response.usedLLM) return fallback;
    return cleanInsightText(response.prompt, fallback);
}

async function batchAppendPatrolRows(sheetId, tabName, rows) {
    if (!rows || rows.length === 0) return;
    const formatted = rows.map(({ campaign, delta }) => validateAndFormatRow([
        new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }),
        campaign.campaignId,
        campaign.campaignName,
        campaign.impressions,
        campaign.clicks,
        `${(campaign.ctr * 100).toFixed(2)}%`,
        campaign.spend,
        campaign.conversions,
        campaign.cpa,
        campaign.waste,
        campaign.health.label,
        campaign.analysis,
        delta.spend,
        delta.clicks,
        delta.conversions,
        getNowWib(),
    ], ['string', 'string', 'string', 'number', 'number', 'string', 'currency', 'number', 'currency', 'currency', 'string', 'string', 'currency', 'number', 'number', 'string']));
    await drive.appendRowsToSheet(sheetId, `${tabName}!A1`, formatted);
}

async function runAdsPatrol() {
    console.log('[Ads-Patrol] Starting run...');
    await jobStarted('ADS', 'System');
    await ensureReportCacheTable();
    await ensureSheetWriteAuditTable();
    await ensureNegativeKeywordApprovalTable();
    await ensureDecisionLogTable();
    await ensureAdsLearningTable();
    const clients = await fetchAdsClients();
    const patrolStats = {
        clientsTotal: clients.length,
        processed: 0,
        skippedMissingConfig: 0,
        noCampaignData: 0,
        snapshotUpdates: 0,
        alertsRaised: 0,
        errors: 0,
    };

    if (clients.length === 0) {
        await sendAlert(
            'WARNING',
            'ADS_PATROL_NO_ACTIVE_CLIENTS',
            'System',
            'Ads Patrol tidak menemukan client aktif dengan konfigurasi Google Ads.',
            'Cek tabel service_sheets (service=google-ads), client status, dan customer_id.',
            'Lengkapi konfigurasi client agar SOP harian Ads bisa berjalan.'
        );
        await logCronExecution('Ads-Patrol', 'PARTIAL_SUCCESS', 'no active google-ads clients');
        return;
    }

    const maxClientJitterMs = Math.max(0, Number(process.env.ADS_PATROL_CLIENT_JITTER_MS || 1200));
    // Stagger by client_id hash — deterministic spread, same client always gets same delay slot
    const staggerSlot = (clientId) => {
        const hash = crypto.createHash('md5').update(String(clientId || '')).digest()[0];
        return (hash / 255) * maxClientJitterMs;
    };

    for (const client of clients) {
        if (maxClientJitterMs > 0) {
            const jitter = staggerSlot(client.client_id);
            await new Promise((resolve) => setTimeout(resolve, jitter));
        }
        
        const { client_id: clientId, google_ads_customer_id: customerId, sheet_id: sheetId, nama } = client;
        // Track API call for quota
        await recordApiCall(clientId, 'google-ads');
        if (!customerId) {
            patrolStats.skippedMissingConfig += 1;
            await recordSheetWriteAudit(
                clientId,
                'ads',
                sheetId,
                'failed',
                'missing-customer-id'
            );
            await sendAlert(
                'WARNING',
                'ADS_PATROL_MISSING_CONFIG',
                nama || 'Unknown Client',
                'Patrol Ads dilewati karena customerId belum ada.',
                `client_id=${clientId || 'unknown'} | customer_id=${customerId || '-'}`,
                'Lengkapi customer Google Ads ID agar SOP bisa berjalan.'
            );
            continue;
        }
        const hasSheetId = !!sheetId;

        try {
            patrolStats.processed += 1;
            
            const monthTab = getMonthTabName();
            if (hasSheetId) {
                await ensureHeaders(sheetId, monthTab, DAILY_HEADERS);
                const masterTab = await resolveMasterAnalysisTabName(sheetId);
                await ensureHeadersStrict(sheetId, masterTab, MASTER_HEADERS);
            }

            try {
                const sopLog = await writeClientDailySopLog(client, new Date());
                if (!sopLog.skipped) {
                    await maybeNotifyDailyHealthTransition(client, sopLog.date, sopLog.statusLabel);
                    await queueSuccess(nama, `Update SOP Daily: ${sopLog.statusLabel} (${sopLog.mode})`);
                }
            } catch (sopError) {
                console.error(`[Ads-Patrol] SOP Log Error for ${nama}:`, sopError.message);
                await sendAlert(
                    'WARNING',
                    'ADS_DAILY_LOG_SHEET_ERROR',
                    nama,
                    `Gagal update row SOP Ads harian (patrol tetap lanjut): ${sanitizeSensitiveError(sopError.message)}`,
                    'Cek akses Google Sheets dan tab log bulanan.',
                    'Perbaiki sheet access agar log harian tidak tertinggal.'
                );
            }

            try {
                const negativeControl = await runNegativeKeywordControl(client);
                if (negativeControl.detected > 0 || negativeControl.approvedProcessed > 0) {
                    console.log(
                        `[Ads-Patrol] Negative keyword control for ${nama}:` +
                        ` detected=${negativeControl.detected},` +
                        ` queued=${negativeControl.highRiskQueued},` +
                        ` autoApplied=${negativeControl.applied},` +
                        ` approvedApplied=${negativeControl.approvedApplied},` +
                        ` monitorOnly=${negativeControl.monitorOnly},` +
                        ` failed=${negativeControl.failed + negativeControl.approvedFailed}`
                    );
                }
            } catch (negativeErr) {
                console.warn(`[Ads-Patrol] Negative keyword log error for ${nama}: ${negativeErr.message}`);
            }

            const rows = await adsApi.query(
                customerId,
                `SELECT campaign.id, campaign.name, campaign.status, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.all_conversions
                 FROM campaign
                 WHERE segments.date DURING LAST_7_DAYS`
            );

            const results = asArrayRows(rows);
            const campaignIdSet = await getClientCampaignIdScope(customerId, client);
            console.log(`[Ads-Patrol] ${nama}: raw=${results.length} campaigns from API, campaignIdSet size=${campaignIdSet?.size || 0}`);
            const scopedRows = filterRowsByClientScope(results, client, campaignIdSet);
            const campaigns = asArrayRows(scopedRows)
                .map(normalizeCampaignRow)
                .filter((row) => row.campaignId);
            console.log(`[Ads-Patrol] ${nama}: after filter=${campaigns.length} campaigns`);
            if (campaigns.length === 0) {
                patrolStats.noCampaignData += 1;
                await recordSheetWriteAudit(
                    clientId,
                    'ads',
                    sheetId,
                    'failed',
                    `no-campaign-data-after-client-filter total=${results.length} scoped=${asArrayRows(scopedRows).length}`
                );
                await sendAlert(
                    'WARNING',
                    'ADS_PATROL_NO_CAMPAIGN_DATA',
                    nama,
                    'Patrol Ads tidak menemukan campaign yang match untuk client ini.',
                    `Campaign raw=${results.length}, scoped=${asArrayRows(scopedRows).length}. Cek pemetaan domain final URL dan keyword fallback.`,
                    'Cek domain mapping, campaign naming, dan customer_id supaya SOP tetap terisi.'
                );
                continue;
            }

            const alerts = [];
            const rowsToBatch = [];
            console.log(`[Ads-Patrol] Debug: ${campaigns.length} campaigns after filter for ${nama}`);
            for (const campaign of campaigns) {
                const previous = await getLatestCampaignSnapshot(clientId, campaign.campaignId);
                const delta = buildDelta(campaign, previous);
                console.log(`[Ads-Patrol] Campaign ${campaign.campaignId}: previous=${previous ? 'exists' : 'null'}, delta.significant=${delta.significant}`);

                // Diff-first snapshot: simpan hanya jika ini snapshot awal atau ada perubahan signifikan
                if (!previous || delta.significant) {
                    await insertSnapshot(clientId, campaign);
                    patrolStats.snapshotUpdates += 1;
                    console.log(`[Ads-Patrol] Inserted snapshot for campaign ${campaign.campaignId}: clicks=${campaign.clicks}, impressions=${campaign.impressions}`);
                    if (campaign.campaignStatus === 'ENABLED') {
                        rowsToBatch.push({ campaign, delta });
                    }
                }

                // Always insert conversion record if conversions > 0 (regardless of snapshot)
                if (campaign.conversions > 0) {
                    const today = new Date().toISOString().split('T')[0];
                    await run(
                        `INSERT INTO conversions (
                            client_id, date, event_action, conversions, value, source, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        [
                            clientId,
                            today,
                            campaign.campaignName || 'google_ads_campaign',
                            campaign.conversions,
                            0,
                            'google_ads',
                            new Date().toISOString(),
                        ]
                    );
                }

                if (campaign.campaignStatus === 'ENABLED' && (campaign.health.severity === 'critical' || campaign.health.severity === 'warning')) {
                    alerts.push(
                        `• ${campaign.campaignName}: ${campaign.health.label} | Spend Rp${formatCurrency(campaign.spend)} | Conv ${campaign.conversions}`
                    );
                }
            }

            if (rowsToBatch.length > 0 && hasSheetId) {
                await batchAppendPatrolRows(sheetId, monthTab, rowsToBatch);
            } else if (rowsToBatch.length > 0) {
                console.log(`[Ads-Patrol] Skipping sheet write for ${nama} (no sheet_id configured)`);
            }

            await trackActivity('ads', campaigns.length);

            if (alerts.length > 0) {
                patrolStats.alertsRaised += alerts.length;
                await sendAlert(
                    'WARNING',
                    'ADS_PATROL_ALERT',
                    nama,
                    `Terdeteksi ${alerts.length} campaign butuh perhatian.`,
                    alerts.slice(0, 4).join('\n'),
                    'Audit search terms, bid pressure, dan landing page relevance.'
                );
            }

            await recordSheetWriteAudit(clientId, 'ads', sheetId, 'success', `ads patrol ok (${campaigns.length} campaign rows)`);
        } catch (error) {
            const safeMessage = sanitizeSensitiveError(error.message);
            console.error(`[Ads-Patrol] Error for ${nama}:`, safeMessage);
            patrolStats.errors += 1;
            await recordSheetWriteAudit(clientId, 'ads', sheetId, 'failed', safeMessage);
            await sendAlert(
                isAuthGatewayError(safeMessage) ? 'CRITICAL' : 'WARNING',
                isAuthGatewayError(safeMessage) ? 'API_KEY_EXPIRED' : 'ADS_PATROL_ERROR',
                nama,
                `Patrol Ads gagal: ${safeMessage}`,
                isAuthGatewayError(safeMessage)
                    ? 'Autentikasi gateway/API invalid. Cek OPENCLAW_TOKEN dan route gateway.'
                    : 'Cek konfigurasi Ads client dan koneksi gateway.',
                'Lakukan recovery kredensial atau retry setelah dependency sehat.'
            );
        }
    }

    const statusMessage = `Ads Patrol selesai: clients=${patrolStats.clientsTotal}, processed=${patrolStats.processed}, missing_config=${patrolStats.skippedMissingConfig}, no_campaign=${patrolStats.noCampaignData}, errors=${patrolStats.errors}`;
    await queueSuccess('System', statusMessage);
    
    // Log to cron watcher for monitoring
    const hasSoftFailure = patrolStats.skippedMissingConfig > 0 || patrolStats.noCampaignData > 0;
    await logCronExecution(
        'Ads-Patrol',
        patrolStats.errors === 0 && !hasSoftFailure ? 'SUCCESS' : 'PARTIAL_SUCCESS',
        patrolStats.errors > 0
            ? `${patrolStats.errors} clients failed`
            : hasSoftFailure
                ? `missing_config=${patrolStats.skippedMissingConfig}; no_campaign=${patrolStats.noCampaignData}`
                : null
    );

    // FIX-003: Send SUCCESS notification only if ALL clients had campaigns (not paused, no data issues)
    if (patrolStats.errors === 0 && patrolStats.clientsTotal > 0 && patrolStats.noCampaignData === 0) {
        await adsPatrolSuccess('All Clients', patrolStats.processed, 0, 0).catch(() => {});
    }
    // Send job completed notification
    if (patrolStats.errors === 0 && !hasSoftFailure) {
        await jobCompleted('ADS', 'System', `Processed ${patrolStats.processed}/${patrolStats.clientsTotal} clients${patrolStats.noCampaignData > 0 ? ` (${patrolStats.noCampaignData} had no campaigns)` : ''}`);
    }
}

async function runAdsDailyReport() {
    console.log('[Ads-Daily] Starting report...');
    const clients = await fetchAdsClients();
    const sinceIso = startOfLocalDayIso();
    const periodKey = toJakartaYmd(new Date());
    await ensureReportCacheTable();

    for (const client of clients) {
        try {
            await writeClientDailySopLog(client, new Date());
        } catch (logError) {
            await sendAlert(
                'WARNING',
                'ADS_DAILY_LOG_SHEET_ERROR',
                client.nama,
                `Gagal menulis log harian Ads ke sheet: ${logError.message}`,
                'Worker lanjut untuk daily report agar tidak stop total.',
                'Cek akses Google Sheets, format tab bulanan, dan validitas customer ID.'
            );
        }

        const rows = await fetchSnapshotsSince(client.client_id, sinceIso);
        if (rows.length === 0) continue;

        const summary = aggregateSnapshotRows(rows);
        const keyPayload = {
            spend: Math.round(summary.spend),
            conversions: Number(summary.conversions || 0),
            ctr: Number((summary.ctr || 0).toFixed(4)),
            cpa: Math.round(summary.cpa || 0),
            top: summary.topCampaignName,
            health: summary.health?.label,
        };
        const hash = stableHash(keyPayload);
        const cache = await getReportCache(client.client_id, 'ads-daily-report', periodKey);
        if (cache && cache.payload_hash === hash) {
            continue; // Tidak ada perubahan signifikan: skip alert untuk hemat token/noise
        }

        await queueSuccess(client.nama, `Report Harian: Spend Rp${formatCurrency(summary.spend)} | Conv ${summary.conversions}`);

        await upsertReportCache(client.client_id, 'ads-daily-report', periodKey, hash, keyPayload);
    }
}

async function runAdsDailyLogBackfill(options = {}) {
    let fromDate = options.fromDate || '';
    const toDate = options.toDate || toJakartaYmd(new Date());
    const filterClientId = options.clientId || null;
    const filterDomain = String(options.clientDomain || '').toLowerCase();

    let clients = await fetchAdsClients();
    if (filterClientId) {
        clients = clients.filter((client) => client.client_id === filterClientId);
    }
    if (filterDomain) {
        clients = clients.filter((client) => String(client.domain || '').toLowerCase().includes(filterDomain));
    }

    if (!fromDate) {
        if (clients.length === 1 && options.fromFirstAd !== false) {
            fromDate = await fetchFirstAdDate(clients[0].google_ads_customer_id) || toDate;
        } else {
            fromDate = toDate;
        }
    }

    const start = parseYmdToDate(fromDate);
    const end = parseYmdToDate(toDate);
    if (start > end) {
        throw new Error(`Rentang tanggal tidak valid: ${fromDate} > ${toDate}`);
    }

    let cursor = new Date(start);
    let successRows = 0;
    let failedRows = 0;
    const touchedTabs = new Set();
    // Delay between writes: default 1.2s to stay within Sheets API write quota
    const rowDelay = typeof options.delay === 'number' ? options.delay : 1200;

    while (cursor <= end) {
        for (const client of clients) {
            try {
                const result = await writeClientDailySopLog(client, cursor);
                if (!result.skipped) {
                    successRows += 1;
                    touchedTabs.add(`${client.nama}:${result.tabName}`);
                }
            } catch (error) {
                failedRows += 1;
                console.error(`[Ads-Backfill] ${client.nama} ${toJakartaYmd(cursor)} gagal: ${error.message}`);
            }
        }
        if (rowDelay > 0) await new Promise(r => setTimeout(r, rowDelay));
        cursor = addDays(cursor, 1);
    }

    return {
        clientsProcessed: clients.length,
        fromDate,
        toDate,
        successRows,
        failedRows,
        tabs: [...touchedTabs],
    };
}

/**
 * Batch backfill — fetches all data in 3 bulk Ads API queries per client,
 * then writes entire month tabs in a single batchWriteSheetValues call.
 * Total API calls: ~4 (Ads) + 6–12 (Sheets) instead of ~912 (Ads) + 152 (Sheets).
 * Domain tracking: uses actual ad final_urls to map campaigns to clients — not campaign name guessing.
 */
async function runAdsDailyLogBackfillBatch(options = {}) {
    let fromDate = options.fromDate || '';
    const toDate = options.toDate || toJakartaYmd(new Date());
    const filterClientId = options.clientId || null;
    const filterDomain = String(options.clientDomain || '').toLowerCase();

    let clients = await fetchAdsClients();
    if (filterClientId) clients = clients.filter((c) => c.client_id === filterClientId);
    if (filterDomain) clients = clients.filter((c) => String(c.domain || '').toLowerCase().includes(filterDomain));

    if (!fromDate) {
        if (clients.length === 1 && options.fromFirstAd !== false) {
            fromDate = await fetchFirstAdDate(clients[0].google_ads_customer_id) || toDate;
        } else {
            fromDate = toDate;
        }
    }

    const start = parseYmdToDate(fromDate);
    const end = parseYmdToDate(toDate);
    if (start > end) throw new Error(`Rentang tanggal tidak valid: ${fromDate} > ${toDate}`);

    await ensureAdsLearningTable();

    const tabMap = new Map(); // tabKey → {client, tabName, sheetId, rows: formattedRow[]}
    let fetchOk = 0;
    let fetchFail = 0;

    // Group clients by customerId — multiple clients may share one Ads account
    const customerGroups = new Map(); // customerId → [client, ...]
    for (const client of clients) {
        const cid = client.google_ads_customer_id;
        if (!cid || !client.sheet_id) continue;
        if (!customerGroups.has(cid)) customerGroups.set(cid, []);
        customerGroups.get(cid).push(client);
    }

    // ── Phase 1: Bulk fetch — 4 API calls per customer ID, 0 per date ───────
    for (const [customerId, clientGroup] of customerGroups) {
        const groupNames = clientGroup.map((c) => c.nama).join(', ');
        console.log(`[Ads-Backfill-Batch] Customer ${customerId} (${groupNames}): bulk query ${fromDate}…${toDate}`);

        let campaignRows = [], keywordRows = [], searchTermRows = [];
        const campaignDomainMap = new Map(); // campaignId → domain from actual ad final_urls

        // Query 1: campaign metrics per date
        try {
            const rawCampaign = await adsApi.query(customerId,
                `SELECT campaign.id, campaign.name, campaign.status, segments.date,
                        metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
                 FROM campaign
                 WHERE segments.date BETWEEN '${fromDate}' AND '${toDate}'
                 ORDER BY segments.date`
            );
            campaignRows = asArrayRows(rawCampaign);
        } catch (err) {
            console.error(`[Ads-Backfill-Batch] Customer ${customerId} campaign query gagal: ${err.message}`);
        }

        // Query 2: actual ad final_urls → build campaignId→domain map (domain tracking)
        try {
            const rawAds = await adsApi.query(customerId,
                `SELECT campaign.id, ad_group_ad.ad.final_urls
                 FROM ad_group_ad
                 WHERE ad_group_ad.status != 'REMOVED'
                 AND campaign.status != 'REMOVED'`
            );
            for (const row of asArrayRows(rawAds)) {
                const campId = String(row.campaign?.id || '');
                if (!campId || campaignDomainMap.has(campId)) continue;
                const urls = row.adGroupAd?.ad?.finalUrls || row.ad_group_ad?.ad?.final_urls || [];
                const firstUrl = Array.isArray(urls) ? urls[0] : (typeof urls === 'string' ? urls : '');
                if (!firstUrl) continue;
                try {
                    const domain = new URL(firstUrl).hostname.replace(/^www\./, '');
                    campaignDomainMap.set(campId, domain);
                } catch { /* invalid URL — skip */ }
            }
            console.log(`[Ads-Backfill-Batch] Customer ${customerId}: ${campaignDomainMap.size} campaign domain mapping dari final_urls`);
        } catch (err) {
            console.warn(`[Ads-Backfill-Batch] Customer ${customerId} final_urls query gagal (fallback name-match): ${err.message}`);
        }

        // Query 3: keyword conversions
        try {
            const rawKw = await adsApi.query(customerId,
                `SELECT campaign.id, campaign.name, segments.date, ad_group_criterion.keyword.text, metrics.conversions
                 FROM keyword_view
                 WHERE segments.date BETWEEN '${fromDate}' AND '${toDate}'
                 AND metrics.conversions > 0
                 ORDER BY metrics.conversions DESC`
            );
            keywordRows = asArrayRows(rawKw);
        } catch (err) {
            console.warn(`[Ads-Backfill-Batch] Customer ${customerId} keyword query gagal: ${err.message}`);
        }

        // Query 4: search term conversions
        try {
            const rawSt = await adsApi.query(customerId,
                `SELECT campaign.id, campaign.name, segments.date, segments.keyword.text, metrics.conversions
                 FROM search_term_view
                 WHERE segments.date BETWEEN '${fromDate}' AND '${toDate}'
                 AND metrics.conversions > 0
                 ORDER BY metrics.conversions DESC`
            );
            searchTermRows = asArrayRows(rawSt);
        } catch (err) {
            console.warn(`[Ads-Backfill-Batch] Customer ${customerId} search_term query gagal: ${err.message}`);
        }

        console.log(`[Ads-Backfill-Batch] Customer ${customerId}: ${campaignRows.length} campaign rows, ${campaignDomainMap.size} dengan domain`);

        // ── Per-client filtering by domain ───────────────────────────────────
        for (const client of clientGroup) {
            if (!client.sheet_id) continue;

            const clientDomain = (client.domain || '').toLowerCase().replace(/^www\./, '');
            const domainRoot = clientDomain.split('.')[0]; // e.g. "bestproperty"
            const singleClient = clientGroup.length === 1;

            // Build set of campaign IDs that belong to this client
            const clientCampaignIds = new Set();
            const allCampaignIds = new Set(campaignRows.map((r) => String(r.campaign?.id || '')).filter(Boolean));

            for (const campId of allCampaignIds) {
                const mappedDomain = campaignDomainMap.get(campId);
                if (mappedDomain) {
                    // final_url domain match — most reliable
                    if (mappedDomain === clientDomain || mappedDomain.endsWith(`.${clientDomain}`) || mappedDomain.includes(domainRoot)) {
                        clientCampaignIds.add(campId);
                    }
                } else if (singleClient) {
                    // No URL mapping + single client for account → all campaigns belong here
                    clientCampaignIds.add(campId);
                } else {
                    // Multi-client account, no URL → fallback to name-keyword match
                    const campRow = campaignRows.find((r) => String(r.campaign?.id || '') === campId);
                    const campName = (campRow?.campaign?.name || '').toLowerCase();
                    if ([...getClientCampaignKeywords(client)].some((kw) => campName.includes(kw))) {
                        clientCampaignIds.add(campId);
                    }
                }
            }

            console.log(`[Ads-Backfill-Batch] ${client.nama} (${clientDomain}): ${clientCampaignIds.size}/${allCampaignIds.size} campaign`);

            const clientCampaignRows = campaignRows.filter((r) => clientCampaignIds.has(String(r.campaign?.id || '')));
            const clientKeywordRows = keywordRows.filter((r) => clientCampaignIds.has(String(r.campaign?.id || '')));
            const clientSearchTermRows = searchTermRows.filter((r) => clientCampaignIds.has(String(r.campaign?.id || '')));

            // Group by date
            const campaignsByDate = new Map();
            for (const row of clientCampaignRows) {
                const d = row.segments?.date || '';
                if (!d) continue;
                if (!campaignsByDate.has(d)) campaignsByDate.set(d, []);
                campaignsByDate.get(d).push(row);
            }
            const keywordsByDate = new Map();
            for (const row of clientKeywordRows) {
                const d = row.segments?.date || '';
                if (!d) continue;
                if (!keywordsByDate.has(d)) keywordsByDate.set(d, []);
                keywordsByDate.get(d).push(row);
            }
            const searchTermsByDate = new Map();
            for (const row of clientSearchTermRows) {
                const d = row.segments?.date || '';
                if (!d) continue;
                if (!searchTermsByDate.has(d)) searchTermsByDate.set(d, []);
                searchTermsByDate.get(d).push(row);
            }

            let cursor = new Date(start);
            while (cursor <= end) {
                const dayYmd = toJakartaYmd(cursor);
                try {
                    const monthStartYmd = `${dayYmd.slice(0, 7)}-01`;
                    const rollingWeekStart = toJakartaYmd(addDays(parseYmdToDate(dayYmd), -6));

                    const dailyRows = campaignsByDate.get(dayYmd) || [];
                    const dailySummary = summarizeAggregate(dailyRows);

                    const monthRows = [];
                    for (const [d, rows] of campaignsByDate) {
                        if (d >= monthStartYmd && d <= dayYmd) monthRows.push(...rows);
                    }
                    const monthSummary = summarizeAggregate(monthRows);

                    const weekRows = [];
                    for (const [d, rows] of campaignsByDate) {
                        if (d >= rollingWeekStart && d <= dayYmd) weekRows.push(...rows);
                    }
                    const weekSummary = summarizeAggregate(weekRows);

                    const kwRows = keywordsByDate.get(dayYmd) || [];
                    let keywordSummary = summarizeKeywordConversions(kwRows);
                    if (keywordSummary === '-' && Number(dailySummary.conversions || 0) > 0) {
                        keywordSummary = summarizeKeywordConversions(searchTermsByDate.get(dayYmd) || []);
                    }
                    if (keywordSummary === '-' && Number(dailySummary.conversions || 0) > 0) {
                        keywordSummary = 'Google Ads tidak mengembalikan keyword/search term konversi';
                    }

                    const campaigns = dailyRows
                        .map(normalizeCampaignRow)
                        .filter((c) => c.campaignId)
                        .sort((a, b) => b.spend - a.spend);
                    const campaignSummary = buildCampaignCell(campaigns);
                    const managerAnalysis = getDailyManagerAnalysis(dailySummary, keywordSummary, campaignSummary);

                    const rowValues = [
                        toJakartaDisplayDate(cursor),
                        Math.round(dailySummary.impressions),
                        Math.round(dailySummary.clicks),
                        dailySummary.conversions || 0,
                        keywordSummary,
                        dailySummary.spend,
                        dailySummary.waste,
                        dailySummary.cpa,
                        getSopHealthBadge(dailySummary),
                        managerAnalysis,
                        Math.round(monthSummary.impressions),
                        Math.round(monthSummary.clicks),
                        monthSummary.conversions || 0,
                        monthSummary.spend,
                        monthSummary.cpa,
                        monthSummary.waste,
                    ];

                    await upsertAdsDailyLearning(client.client_id, dayYmd, {
                        date: dayYmd,
                        tabName: getGoogleAdsMonthlyTabName(cursor),
                        metrics: {
                            daily: dailySummary,
                            weekly: weekSummary,
                            monthly: monthSummary,
                        },
                        keywordSummary,
                        campaignSummary,
                        managerAnalysis,
                        rowValues,
                    }, 'google_ads_backfill');

                    const tabName = getGoogleAdsMonthlyTabName(cursor);
                    const formattedRow = buildDailySopFormattedRow(rowValues);
                    const tabKey = `${client.sheet_id}::${tabName}`;
                    if (!tabMap.has(tabKey)) tabMap.set(tabKey, { client, tabName, sheetId: client.sheet_id, rows: [] });
                    tabMap.get(tabKey).rows.push(formattedRow);
                    fetchOk++;
                } catch (err) {
                    fetchFail++;
                    console.error(`[Ads-Backfill-Batch] ${client.nama} ${dayYmd} build gagal: ${err.message}`);
                }
                cursor = addDays(cursor, 1);
            }
            console.log(`[Ads-Backfill-Batch] ${client.nama}: ${fetchOk} baris siap, ${fetchFail} gagal`);
        }
    }

    console.log(`[Ads-Backfill-Batch] Fetch selesai. Mulai batch write ke ${tabMap.size} tab...`);

    // ── Phase 2: Batch write — clear then write entire tab at once ──────────
    const colEnd = String.fromCharCode(64 + DAILY_SOP_HEADERS.length);
    let writeOk = 0;
    let writeFail = 0;

    // Group tabs by spreadsheetId so all tabs in one sheet = one batchWriteSheetValues call
    const sheetGroups = new Map();
    for (const [, entry] of tabMap) {
        if (!sheetGroups.has(entry.sheetId)) sheetGroups.set(entry.sheetId, []);
        sheetGroups.get(entry.sheetId).push({ client: entry.client, tabName: entry.tabName, rows: entry.rows });
    }

    for (const [sheetId, tabs] of sheetGroups) {
        // Ensure tab headers (cached after first write per session)
        for (const { tabName } of tabs) {
            try {
                await ensureHeadersStrict(sheetId, tabName, DAILY_SOP_HEADERS);
            } catch (err) {
                console.error(`[Ads-Backfill-Batch] ensureHeaders ${tabName} gagal: ${err.message}`);
            }
        }

        // Clear existing data rows in each tab (keep row 1 = header)
        for (const { tabName } of tabs) {
            try {
                await drive.clearSheetRange(sheetId, `${tabName}!A2:${colEnd}9999`);
                console.log(`[Ads-Backfill-Batch] Cleared ${tabName}`);
            } catch (err) {
                console.error(`[Ads-Backfill-Batch] Clear ${tabName} gagal: ${err.message}`);
            }
        }

        // One batchWriteSheetValues call for ALL tabs in this spreadsheet
        const batchData = tabs
            .filter(({ rows }) => rows.length > 0)
            .map(({ tabName, rows }) => ({
                range: `${tabName}!A2:${colEnd}${rows.length + 1}`,
                values: rows,
            }));

        if (batchData.length === 0) {
            console.log(`[Ads-Backfill-Batch] Sheet ${sheetId}: tidak ada baris untuk ditulis.`);
            continue;
        }

        try {
            await drive.batchWriteSheetValues(sheetId, batchData);
            const rowCount = batchData.reduce((s, d) => s + d.values.length, 0);
            console.log(`[Ads-Backfill-Batch] Sheet ${sheetId}: ${rowCount} baris → ${batchData.length} tab dalam 1 API call.`);
            writeOk += rowCount;
        } catch (err) {
            writeFail += batchData.reduce((s, d) => s + d.values.length, 0);
            console.error(`[Ads-Backfill-Batch] batchWrite sheet ${sheetId} gagal: ${err.message}`);
        }
    }

    return {
        clientsProcessed: clients.length,
        fromDate,
        toDate,
        fetchOk,
        fetchFail,
        writeOk,
        writeFail,
        tabs: [...tabMap.keys()],
    };
}

async function runAdsWeeklyInsight() {
    console.log('[Ads-Weekly] Starting insight...');
    const clients = await fetchAdsClients();
    const sinceIso = startOfLocalDayIso(7);
    const periodKey = `${new Date().getFullYear()}-W${Math.ceil(new Date().getDate() / 7)}`;
    await ensureReportCacheTable();

    for (const client of clients) {
        if (!client.sheet_id) continue;

        try {
            const masterTab = await resolveMasterAnalysisTabName(client.sheet_id);
            await ensureHeadersStrict(client.sheet_id, masterTab, MASTER_HEADERS);

            let rows = await fetchSnapshotsSince(client.client_id, sinceIso);
            if (rows.length === 0 && client.google_ads_customer_id) {
                const liveRows = await adsApi.query(
                    client.google_ads_customer_id,
                    `SELECT campaign.id, campaign.name, campaign.status, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.all_conversions
                     FROM campaign
                     WHERE segments.date DURING LAST_7_DAYS`
                );
                rows = asArrayRows(liveRows).map((row) => {
                    const campaign = normalizeCampaignRow(row);
                    return {
                        campaign_id: campaign.campaignId,
                        campaign_name: campaign.campaignName,
                        impressions: campaign.impressions,
                        clicks: campaign.clicks,
                        spend: campaign.spend,
                        conversions: campaign.conversions,
                    };
                });
            }

            if (rows.length === 0) continue;

            const summary = aggregateSnapshotRows(rows);

            // Fetch cross-channel data (GA4, GSC, Backlink) — semua non-fatal
            const [ga4Data, gscData, backlinkData] = await Promise.all([
                fetchGA4WeeklyData(client.ga4_property_id),
                fetchGSCWeeklyData(client.gsc_site_url),
                fetchBacklinkWeeklyData(client.client_id, sinceIso),
            ]);
            
            const weeklyKey = stableHash({
                spend: Math.round(summary.spend),
                conversions: summary.conversions,
                ctr: Number((summary.ctr || 0).toFixed(4)),
                top: summary.topCampaignName,
            });
            const cached = await getReportCache(client.client_id, 'ads-weekly-insight', periodKey);
            if (cached && cached.payload_hash === weeklyKey) {
                continue; // Insight minggu ini belum berubah material
            }

            const insight = await buildWeeklyInsight(client, summary, { ga4: ga4Data, gsc: gscData, backlink: backlinkData });
            const now = new Date();
            const monthStart = `${toJakartaYmd(new Date(now.getFullYear(), now.getMonth(), 1))}`;
            const monthEnd = toJakartaYmd(now);
            const topKeyword = await fetchTopKeywordForRange(client.google_ads_customer_id, monthStart, monthEnd);
            const workerStatus = await summarizeWorkerKpiStatus(client.client_id);
            
            // Format for master analysis using validator
            const formattedMasterRow = validateAndFormatRow([
                `${toJakartaDisplayDate(now)} (7 Hari Terakhir)`,
                summary.spend,
                summary.conversions,
                summary.cpa,
                topKeyword,
                ga4Data?.topChannel || 'Google Ads',
                insight,
                workerStatus,
            ], ['string', 'currency', 'number', 'currency', 'string', 'string', 'string', 'string']);
            
            await drive.appendToSheet(client.sheet_id, `${masterTab}!A1`, formattedMasterRow);
            logLearning(`Google Ads Weekly Insight - ${client.nama}`, insight.substring(0, 300));
            
            await queueSuccess(client.nama, `Weekly Insight: ${insight}`);
            await upsertReportCache(client.client_id, 'ads-weekly-insight', periodKey, weeklyKey, { insight, summary });
        } catch (error) {
            console.error(`[Ads-Weekly] Error for ${client.nama}:`, error.message);
            await sendAlert('WARNING', 'ADS_WEEKLY_ERROR', client.nama, `Weekly insight Ads gagal: ${error.message}`);
        }
    }
}

// ─── HISTORICAL SYNC: Pull all past ads data into ads_snapshots DB ─────────────
// Uses GAQL DURING periods (LAST_7_DAYS, LAST_30_DAYS, etc.) which work
// reliably via direct Google Ads API, unlike BETWEEN date format.
const SYNC_PERIODS = [
    { label: 'LAST_7_DAYS', days: 7 },
    { label: 'LAST_14_DAYS', days: 14 },
    { label: 'LAST_30_DAYS', days: 30 },
    { label: 'THIS_MONTH', days: 31 },
    { label: 'LAST_MONTH', days: 62 },
];

async function syncHistoricalAdsData(options = {}) {
    const filterClientId = options.clientId || null;
    const daysBack = options.daysBack || 365; // controls which DURING periods to use
    const syncSheets = options.syncSheets || false; // sheet backfill is slow, off by default
    const endYmd = toJakartaYmd(new Date());
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - Math.max(1, Number(daysBack || 365)) + 1);
    const startYmd = toJakartaYmd(startDate);

    // Use broader client query - any client with google_ads_customer_id (not paused)
    let clients = await all(
        `SELECT * FROM clients WHERE status = 'active' AND google_ads_customer_id IS NOT NULL AND google_ads_customer_id != '' AND COALESCE(ads_paused, 0) = 0`
    );
    if (filterClientId) {
        clients = clients.filter((c) => c.client_id === filterClientId);
    }

    const results = [];

    // Choose which DURING periods to fetch based on daysBack
    const periodsToFetch = SYNC_PERIODS.filter((p) => p.days <= daysBack);
    // Always include at least LAST_30_DAYS
    if (periodsToFetch.length === 0) periodsToFetch.push(SYNC_PERIODS[2]);

    for (const client of clients) {
        const { client_id: clientId, google_ads_customer_id: customerId, nama } = client;
        if (!customerId) {
            results.push({ clientId, nama, status: 'skipped', reason: 'no google_ads_customer_id' });
            continue;
        }

        try {
            console.log(`[Ads-Sync] ${nama}: syncing with ${periodsToFetch.length} period(s)...`);

            // Collect all rows across DURING periods, dedup by date+campaign
            const allRowsMap = new Map(); // key: "date|campaignId"

            for (const period of periodsToFetch) {
                try {
                    const rows = await adsApi.query(
                        customerId,
                        `SELECT segments.date, campaign.id, campaign.name, campaign.status,
                                metrics.impressions, metrics.clicks, metrics.cost_micros,
                                metrics.conversions, metrics.all_conversions
                         FROM campaign
                         WHERE segments.date DURING ${period.label}`
                    );

                    const parsed = asArrayRows(rows);
                    for (const row of parsed) {
                        const dateVal = row.segments?.date || '';
                        const campId = row.campaign?.id || '';
                        if (dateVal && campId) {
                            const key = `${dateVal}|${campId}`;
                            if (!allRowsMap.has(key)) allRowsMap.set(key, row);
                        }
                    }
                    console.log(`[Ads-Sync] ${nama}: ${period.label} → ${parsed.length} rows (total unique: ${allRowsMap.size})`);
                } catch (periodErr) {
                    console.warn(`[Ads-Sync] ${nama}: ${period.label} failed: ${periodErr.message.substring(0, 100)}`);
                }
            }

            if (allRowsMap.size === 0) {
                results.push({ clientId, nama, status: 'ok', inserted: 0, reason: 'no data from Google Ads' });
                continue;
            }

            // Filter campaigns belonging to this client
            const matchCache = new Map();
            const filteredRows = [];
            for (const row of allRowsMap.values()) {
                const campName = row.campaign?.name || '';
                if (!matchCache.has(campName)) {
                    matchCache.set(campName, await campaignMatchesClient(campName, client));
                }
                if (matchCache.get(campName)) filteredRows.push(row);
            }

            // Insert into DB, skip duplicates
            let inserted = 0;
            let skippedDup = 0;

            for (const row of filteredRows) {
                const campaign = normalizeCampaignRow(row);
                const dateVal = row.segments?.date || '';
                if (!campaign.campaignId || !dateVal) continue;

                // Check if already exists for this date
                const existing = await get(
                    `SELECT id FROM ads_snapshots
                     WHERE client_id = ? AND campaign_id = ? AND platform = 'google_ads'
                     AND DATE(timestamp) = ?
                     LIMIT 1`,
                    [clientId, campaign.campaignId, dateVal]
                );

                if (existing) {
                    skippedDup++;
                    continue;
                }

                await run(
                    `INSERT INTO ads_snapshots (
                        client_id, platform, campaign_id, campaign_name, clicks,
                        impressions, spend, conversions, cpa, timestamp, campaign_status
                    ) VALUES (?, 'google_ads', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        clientId,
                        campaign.campaignId,
                        campaign.campaignName,
                        campaign.clicks,
                        campaign.impressions,
                        campaign.spend,
                        campaign.conversions,
                        campaign.cpa,
                        `${dateVal}T23:59:00.000Z`,
                        campaign.campaignStatus || 'UNKNOWN',
                    ]
                );
                inserted++;
            }

            console.log(`[Ads-Sync] ${nama}: inserted ${inserted}, skipped ${skippedDup} duplicates`);
            results.push({ clientId, nama, status: 'ok', inserted, skippedDup, totalApiRows: allRowsMap.size, matchedRows: filteredRows.length });

            // Optionally also backfill Google Sheets (slow, requires many API calls)
            if (syncSheets) {
                try {
                    await runAdsDailyLogBackfill({ clientId, fromDate: startYmd, toDate: endYmd });
                    console.log(`[Ads-Sync] ${nama}: sheet backfill complete`);
                } catch (sheetErr) {
                    console.warn(`[Ads-Sync] ${nama}: sheet backfill failed: ${sheetErr.message}`);
                }
            }

        } catch (err) {
            const safeMsg = sanitizeSensitiveError(err.message);
            console.error(`[Ads-Sync] Error for ${nama}:`, safeMsg);
            results.push({ clientId, nama, status: 'error', error: safeMsg });
        }
    }

    return { syncedAt: new Date().toISOString(), clients: results };
}

/**
 * Called when a new Google Ads client is onboarded.
 * Automatically backfills the last 90 days into their sheet.
 * Safe to call multiple times — uses upsert, no duplicate rows.
 */
async function triggerAdsOnboardBackfill(clientId) {
    const toDate = toJakartaYmd(new Date());
    const start = new Date();
    start.setDate(start.getDate() - 90);
    const fromDate = toJakartaYmd(start);
    console.log(`[Ads-Onboard] Memulai backfill 90 hari untuk client ${clientId} (${fromDate} → ${toDate})`);
    return runAdsDailyLogBackfillBatch({ clientId, fromDate, toDate });
}

/**
 * Unified historical backfill entrypoint.
 * Always uses direct Google Ads API path (legacy composio provider is ignored).
 */
async function runAdsHistoricalBackfillSmart(options = {}) {
    const provider = String(options.provider || 'google-ads').toLowerCase();
    const clientId = String(options.clientId || '').trim();
    if (!clientId) throw new Error('clientId wajib diisi untuk historical backfill');

    if (provider !== 'google-ads') {
        console.warn(`[Ads-Backfill-Smart] provider '${provider}' diabaikan. OpenClaw pakai direct Google Ads API.`);
    }

    return runAdsDailyLogBackfillBatch({ ...options, provider: 'google-ads' });
}

module.exports = {
    runAdsPatrol,
    runAdsDailyReport,
    runAdsWeeklyInsight,
    runNegativeKeywordControl,
    runAdsDailyLogBackfill,
    runAdsDailyLogBackfillBatch,
    runAdsHistoricalBackfillSmart,
    syncHistoricalAdsData,
    triggerAdsOnboardBackfill,
    getComposioQuotaStatus,
};

if (require.main === module) {
    // Support: node ads-monitor.js --sync [--client <id>] [--days <n>]
    const args = process.argv.slice(2);
    if (args.includes('--sync')) {
        const clientIdx = args.indexOf('--client');
        const daysIdx = args.indexOf('--days');
        syncHistoricalAdsData({
            clientId: clientIdx >= 0 ? args[clientIdx + 1] : null,
            daysBack: daysIdx >= 0 ? parseInt(args[daysIdx + 1], 10) : 365,
        }).then((r) => {
            console.log(JSON.stringify(r, null, 2));
            process.exit(0);
        }).catch((e) => {
            console.error(e);
            process.exit(1);
        });
    } else {
        runAdsPatrol()
            .then(async () => {
                try {
                    const { runKeywordMiner } = require('./keyword-miner');
                    if (typeof runKeywordMiner !== 'function') {
                        console.warn('[Ads-Patrol] keyword-miner loaded but runKeywordMiner() is missing; skipping follow-up mining step.');
                        return;
                    }
                    await runKeywordMiner();
                } catch (err) {
                    const isMissingKeywordMiner = err && err.code === 'MODULE_NOT_FOUND' && String(err.message || '').includes("'./keyword-miner'");
                    if (isMissingKeywordMiner) {
                        console.warn('[Ads-Patrol] keyword-miner module not found; skipping follow-up mining step.');
                        return;
                    }
                    console.error('[Ads-Patrol] keyword-miner follow-up failed:', err.message || err);
                }
            })
            .catch(e => console.error(e));
    }
}