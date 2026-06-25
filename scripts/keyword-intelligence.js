#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve) => db.close(() => resolve()));
}

function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function safeDivide(num, den) {
    const numerator = toNumber(num, 0);
    const denominator = toNumber(den, 0);
    if (denominator <= 0) return 0;
    return numerator / denominator;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, toNumber(value, min)));
}

function normalizeText(value, maxLen = 200) {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, Math.max(1, Number(maxLen || 200)));
}

function parseJsonArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw === null || raw === undefined) return [];
    const text = String(raw || '').trim();
    if (!text) return [];
    try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return text
            .split(',')
            .map((item) => String(item || '').trim())
            .filter(Boolean);
    }
}

function hasGoogleAdsService(layananRaw) {
    const items = parseJsonArray(layananRaw).map((item) => String(item || '').toLowerCase().trim());
    if (items.some((item) => ['google-ads', 'google_ads', 'googleads'].includes(item))) return true;

    const text = String(layananRaw || '').toLowerCase();
    if (!text) return false;
    return text.includes('google-ads') || text.includes('google_ads') || text.includes('google ads');
}

function priorityRank(priority) {
    const map = {
        critical: 4,
        high: 3,
        medium: 2,
        low: 1,
    };
    return map[String(priority || '').toLowerCase()] || 0;
}

function isInformationalIntent(term = '') {
    return /(how to|what is|tutorial|guide|panduan|cara|apa itu|tips|strategy|strategies|tools)/i.test(term);
}

function isPriceShoppingIntent(term = '') {
    return /(murah|cheap|cheapest|harga|price|promo|diskon|compare price|termurah)/i.test(term);
}

function isNoiseKeyword(term = '') {
    const t = String(term || '').toLowerCase();
    if (!t) return true;
    return t.includes('sitemap url') || t === 'homepage' || t === 'sitemap';
}

async function tableExists(db, tableName) {
    const row = await dbGet(
        db,
        `SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
        [tableName]
    );
    return Boolean(row && row.ok === 1);
}

async function ensureKeywordIntelligenceTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS keyword_intelligence (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT,
            keyword_id TEXT,
            keyword_text TEXT NOT NULL,
            match_type TEXT NOT NULL,
            category TEXT,
            source TEXT,
            priority TEXT,
            source_ref TEXT,
            evidence_json TEXT,
            reason TEXT,
            status TEXT DEFAULT 'pending',
            approval_status TEXT DEFAULT 'pending',
            approved_at DATETIME,
            approved_by TEXT,
            applied_at DATETIME,
            result_feedback TEXT,
            result_score REAL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_keyword_intelligence_status
         ON keyword_intelligence(status, approval_status, created_at DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_keyword_intelligence_client_created
         ON keyword_intelligence(client_id, created_at DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_keyword_intelligence_campaign
         ON keyword_intelligence(client_id, campaign_id, created_at DESC)`
    );
}

async function getPrimaryCampaign(db, clientId, lookbackDays) {
    return dbGet(
        db,
        `SELECT
            COALESCE(NULLIF(TRIM(campaign_id), ''), '') AS campaign_id,
            COALESCE(NULLIF(TRIM(campaign_name), ''), '') AS campaign_name,
            SUM(COALESCE(impressions, 0)) AS impressions,
            SUM(COALESCE(clicks, 0)) AS clicks
         FROM ads_snapshots
         WHERE client_id = ?
           AND LOWER(COALESCE(platform, '')) IN ('google_ads', 'google-ads', 'googleads')
           AND datetime(timestamp) >= datetime('now', ?)
         GROUP BY COALESCE(NULLIF(TRIM(campaign_id), ''), ''), COALESCE(NULLIF(TRIM(campaign_name), ''), '')
         ORDER BY impressions DESC, clicks DESC
         LIMIT 1`,
        [clientId, `-${lookbackDays} day`]
    );
}

async function collectSearchTermAggregates(db, clientId, lookbackDays, fallbackCampaignId) {
    const rows = await dbAll(
        db,
        `SELECT
            MIN(id) AS source_id,
            COALESCE(NULLIF(TRIM(campaign_id), ''), ?) AS campaign_id,
            COALESCE(NULLIF(TRIM(campaign_name), ''), '') AS campaign_name,
            LOWER(TRIM(search_term)) AS keyword_text,
            UPPER(COALESCE(NULLIF(TRIM(match_type), ''), 'UNKNOWN')) AS match_type,
            SUM(COALESCE(impressions, 0)) AS impressions,
            SUM(COALESCE(clicks, 0)) AS clicks,
            SUM(COALESCE(spend, 0)) AS spend,
            SUM(COALESCE(conversions, 0)) AS conversions
         FROM ads_search_terms
         WHERE client_id = ?
           AND datetime(timestamp) >= datetime('now', ?)
           AND TRIM(COALESCE(search_term, '')) != ''
         GROUP BY
            COALESCE(NULLIF(TRIM(campaign_id), ''), ?),
            COALESCE(NULLIF(TRIM(campaign_name), ''), ''),
            LOWER(TRIM(search_term)),
            UPPER(COALESCE(NULLIF(TRIM(match_type), ''), 'UNKNOWN'))
         ORDER BY clicks DESC, impressions DESC`,
        [fallbackCampaignId || '', clientId, `-${lookbackDays} day`, fallbackCampaignId || '']
    );

    return rows.map((row) => {
        const impressions = Math.max(0, toNumber(row.impressions, 0));
        const clicks = Math.max(0, toNumber(row.clicks, 0));
        const spend = Math.max(0, toNumber(row.spend, 0));
        const conversions = Math.max(0, toNumber(row.conversions, 0));
        return {
            sourceId: row.source_id,
            campaignId: normalizeText(row.campaign_id, 120) || null,
            campaignName: normalizeText(row.campaign_name, 220) || null,
            keywordText: normalizeText(row.keyword_text, 180),
            matchType: normalizeText(row.match_type, 30) || 'UNKNOWN',
            impressions,
            clicks,
            spend,
            conversions,
            ctr: safeDivide(clicks, impressions),
            cvr: safeDivide(conversions, clicks),
            cpa: conversions > 0 ? safeDivide(spend, conversions) : 0,
        };
    });
}

async function collectGscKeywordRows(db, clientId) {
    const keywordsExists = await tableExists(db, 'keywords');
    if (!keywordsExists) return [];

    return dbAll(
        db,
        `SELECT
            id AS source_id,
            TRIM(COALESCE(keyword, '')) AS keyword_text,
            COALESCE(gsc_position, 0) AS gsc_position,
            COALESCE(gsc_clicks_30d, 0) AS gsc_clicks_30d,
            COALESCE(gsc_impressions_30d, 0) AS gsc_impressions_30d
         FROM keywords
         WHERE client_id = ?
           AND COALESCE(gsc_impressions_30d, 0) > 0
           AND TRIM(COALESCE(keyword, '')) != ''
         ORDER BY gsc_position ASC, gsc_clicks_30d DESC`,
        [clientId]
    );
}

async function collectLatestCompetitorMetric(db, clientId) {
    const competitorMetricsExists = await tableExists(db, 'competitor_metrics');
    if (!competitorMetricsExists) return null;

    return dbGet(
        db,
        `SELECT
            id,
            competitor_domain,
            metric_date,
            keyword_overlap,
            avg_our_position,
            avg_comp_position,
            keywords_we_win,
            keywords_they_win,
            gap_score_total,
            opportunity_score
         FROM competitor_metrics
         WHERE client_id = ?
         ORDER BY date(metric_date) DESC, datetime(created_at) DESC
         LIMIT 1`,
        [clientId]
    );
}

function buildSearchTermsRecommendations(rows = [], config = {}) {
    const recs = [];

    for (const row of rows) {
        if (!row.keywordText) continue;

        const keyword = row.keywordText;
        const impressions = row.impressions;
        const clicks = row.clicks;
        const spend = row.spend;
        const conversions = row.conversions;
        const ctr = row.ctr;

        // Discovery from engaged search terms.
        if (
            clicks >= config.minDiscoveryClicks
            && impressions >= config.minDiscoveryImpressions
            && ctr >= config.minDiscoveryCtr
            && spend <= config.maxDiscoverySpend
            && !isInformationalIntent(keyword)
        ) {
            recs.push({
                clientId: config.clientId,
                campaignId: row.campaignId,
                keywordId: null,
                keywordText: keyword,
                matchType: ctr >= 0.3 ? 'exact' : 'phrase',
                category: 'discovery',
                source: 'search_terms',
                priority: clicks >= 4 ? 'high' : 'medium',
                sourceRef: `ads_search_terms:${row.sourceId}`,
                evidence: {
                    impressions,
                    clicks,
                    spend,
                    conversions,
                    ctr,
                    cvr: row.cvr,
                    cpa: row.cpa,
                    rule: 'search_terms_engaged',
                },
                reason: `Search term engagement tinggi (clicks=${clicks}, CTR=${(ctr * 100).toFixed(2)}%).`,
                autoApproved: false,
            });
        }

        // Negative keywords from waste terms.
        if (conversions <= 0 && spend >= config.wasteSpendThreshold) {
            recs.push({
                clientId: config.clientId,
                campaignId: row.campaignId,
                keywordId: null,
                keywordText: keyword,
                matchType: 'negative',
                category: 'negative',
                source: 'search_terms',
                priority: spend >= config.criticalWasteSpend ? 'critical' : 'high',
                sourceRef: `ads_search_terms:${row.sourceId}`,
                evidence: {
                    impressions,
                    clicks,
                    spend,
                    conversions,
                    ctr,
                    rule: 'waste_spend_no_conversion',
                },
                reason: `Spend Rp ${Math.round(spend)} tanpa konversi pada lookback aktif.`,
                autoApproved: false,
            });
        }

        // Informational intent negatives (low risk can auto-approve).
        if (isInformationalIntent(keyword) && conversions <= 0) {
            const auto = spend <= config.autoApproveMaxSpend;
            recs.push({
                clientId: config.clientId,
                campaignId: row.campaignId,
                keywordId: null,
                keywordText: keyword,
                matchType: 'negative',
                category: 'negative',
                source: 'search_terms',
                priority: 'high',
                sourceRef: `ads_search_terms:${row.sourceId}`,
                evidence: {
                    impressions,
                    clicks,
                    spend,
                    conversions,
                    ctr,
                    rule: 'informational_intent',
                },
                reason: 'Intent keyword informational, bukan transactional.',
                autoApproved: auto,
            });
        }

        // Price shopping negatives (manual review).
        if (isPriceShoppingIntent(keyword) && conversions <= 0 && clicks >= 2) {
            recs.push({
                clientId: config.clientId,
                campaignId: row.campaignId,
                keywordId: null,
                keywordText: keyword,
                matchType: 'negative',
                category: 'negative',
                source: 'search_terms',
                priority: 'medium',
                sourceRef: `ads_search_terms:${row.sourceId}`,
                evidence: {
                    impressions,
                    clicks,
                    spend,
                    conversions,
                    ctr,
                    rule: 'price_shopping_no_conversion',
                },
                reason: 'Keyword cenderung price-shopping tanpa konversi, perlu review pricing intent.',
                autoApproved: false,
            });
        }

        // Match type recommendation from broad/unknown with weak efficiency.
        const mt = String(row.matchType || '').toUpperCase();
        if ((mt === 'BROAD' || mt === 'UNKNOWN') && clicks >= 2 && conversions <= 0 && spend >= config.matchTypeSpendThreshold) {
            recs.push({
                clientId: config.clientId,
                campaignId: row.campaignId,
                keywordId: null,
                keywordText: keyword,
                matchType: 'phrase',
                category: 'match_type_change',
                source: 'search_terms',
                priority: 'medium',
                sourceRef: `ads_search_terms:${row.sourceId}`,
                evidence: {
                    current_match_type: mt,
                    suggested_match_type: 'PHRASE',
                    impressions,
                    clicks,
                    spend,
                    conversions,
                    ctr,
                    rule: 'broad_or_unknown_to_phrase',
                },
                reason: `Match type ${mt} belum efisien (spend Rp ${Math.round(spend)} tanpa konversi), sarankan PHRASE.`,
                autoApproved: false,
            });
        }
    }

    return recs;
}

function buildGscRecommendations(rows = [], config = {}) {
    const recs = [];
    const seen = new Set();

    for (const row of rows) {
        const keyword = normalizeText(row.keyword_text, 180).toLowerCase();
        if (!keyword || isNoiseKeyword(keyword)) continue;
        if (seen.has(keyword)) continue;

        const impressions = Math.max(0, toNumber(row.gsc_impressions_30d, 0));
        const clicks = Math.max(0, toNumber(row.gsc_clicks_30d, 0));
        const position = Math.max(0, toNumber(row.gsc_position, 0));

        if (impressions < config.minGscImpressions) continue;
        if (position <= 0 || position > config.maxGscPosition) continue;

        seen.add(keyword);

        recs.push({
            clientId: config.clientId,
            campaignId: config.defaultCampaignId,
            keywordId: String(row.source_id || ''),
            keywordText: keyword,
            matchType: clicks >= 20 ? 'exact' : 'phrase',
            category: 'discovery',
            source: 'gsc',
            priority: clicks >= 20 ? 'high' : 'medium',
            sourceRef: `keywords:${row.source_id}`,
            evidence: {
                gsc_position: position,
                gsc_clicks_30d: clicks,
                gsc_impressions_30d: impressions,
                rule: 'organic_to_paid_gap',
            },
            reason: `Keyword organik kuat (pos ${position.toFixed(1)}, impr ${impressions}) layak diuji di Ads.`,
            approvalPreset: (clicks >= 20 && position <= 8) ? 'approved' : 'pending',
            autoApproved: false,
        });

        if (recs.length >= config.maxGscRecommendations) break;
    }

    return recs;
}

function buildCompetitorRecommendations(metric, anchorKeywords = [], config = {}) {
    if (!metric) return [];

    const opportunityScore = Math.max(0, toNumber(metric.opportunity_score, 0));
    const avgOurPos = Math.max(0, toNumber(metric.avg_our_position, 0));
    const avgCompPos = Math.max(0, toNumber(metric.avg_comp_position, 0));

    if (opportunityScore < config.minCompetitorOpportunity && avgOurPos < config.maxOurPositionForCompetitorPush) {
        return [];
    }

    const anchors = anchorKeywords
        .map((kw) => normalizeText(kw, 180).toLowerCase())
        .filter((kw) => kw && !isNoiseKeyword(kw));

    const selectedAnchors = anchors.slice(0, config.maxCompetitorRecommendations);
    if (selectedAnchors.length === 0) return [];

    return selectedAnchors.map((keyword, idx) => ({
        clientId: config.clientId,
        campaignId: config.defaultCampaignId,
        keywordId: null,
        keywordText: keyword,
        matchType: 'phrase',
        category: 'discovery',
        source: 'competitor',
        priority: idx === 0 ? 'high' : 'medium',
        sourceRef: `competitor_metrics:${metric.id}`,
        evidence: {
            competitor_domain: metric.competitor_domain,
            metric_date: metric.metric_date,
            opportunity_score: opportunityScore,
            avg_our_position: avgOurPos,
            avg_comp_position: avgCompPos,
            keywords_they_win: toNumber(metric.keywords_they_win, 0),
            keywords_we_win: toNumber(metric.keywords_we_win, 0),
            rule: 'competitor_gap_priority_keyword',
        },
        reason: `Kompetitor ${metric.competitor_domain} memberi tekanan (opportunity_score ${opportunityScore.toFixed(1)}), keyword diprioritaskan untuk defense/expansion.`,
        autoApproved: false,
    }));
}

function pickBestRecommendation(existing, incoming) {
    if (!existing) return incoming;
    const existingRank = priorityRank(existing.priority);
    const incomingRank = priorityRank(incoming.priority);
    if (incomingRank > existingRank) return incoming;

    const existingAuto = existing.autoApproved ? 1 : 0;
    const incomingAuto = incoming.autoApproved ? 1 : 0;
    if (incomingAuto > existingAuto) return incoming;

    return existing;
}

function dedupeRecommendations(recommendations = []) {
    const byKey = new Map();

    for (const rec of recommendations) {
        const key = [
            rec.clientId || '',
            rec.campaignId || '',
            String(rec.keywordText || '').toLowerCase(),
            rec.category || '',
            rec.source || '',
            rec.matchType || '',
        ].join('||');

        const chosen = pickBestRecommendation(byKey.get(key), rec);
        byKey.set(key, chosen);
    }

    return [...byKey.values()];
}

async function upsertRecommendation(db, rec, dryRun = false) {
    const existing = await dbGet(
        db,
        `SELECT id, status, approval_status
         FROM keyword_intelligence
         WHERE client_id = ?
           AND COALESCE(campaign_id, '') = COALESCE(?, '')
           AND LOWER(keyword_text) = LOWER(?)
           AND category = ?
           AND source = ?
           AND match_type = ?
           AND date(created_at) = date('now')
         ORDER BY id DESC
         LIMIT 1`,
        [
            rec.clientId,
            rec.campaignId || null,
            rec.keywordText,
            rec.category,
            rec.source,
            rec.matchType,
        ]
    );

    const preset = String(rec.approvalPreset || '').toLowerCase();
    const autoApproved = Boolean(rec.autoApproved);
    let approvalStatus = 'pending';
    let status = 'pending';
    let approvedAt = null;
    let approvedBy = null;

    if (preset === 'approved') {
        approvalStatus = 'approved';
        status = 'approved';
        approvedAt = new Date().toISOString();
        approvedBy = 'system:gsc-high-confidence';
    } else if (autoApproved) {
        approvalStatus = 'auto_approved';
        status = 'auto_approved';
        approvedAt = new Date().toISOString();
        approvedBy = 'system:auto';
    }

    if (existing && existing.id) {
        if (dryRun) {
            return { action: 'update', id: existing.id };
        }

        const keepApproved = String(existing.approval_status || '').toLowerCase() === 'approved';
        await dbRun(
            db,
            `UPDATE keyword_intelligence
             SET keyword_id = ?,
                 priority = ?,
                 source_ref = ?,
                 evidence_json = ?,
                 reason = ?,
                 status = CASE WHEN ? THEN status ELSE ? END,
                 approval_status = CASE WHEN ? THEN approval_status ELSE ? END,
                 approved_at = CASE WHEN ? THEN approved_at ELSE ? END,
                 approved_by = CASE WHEN ? THEN approved_by ELSE ? END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
                rec.keywordId || null,
                rec.priority,
                rec.sourceRef,
                JSON.stringify(rec.evidence || {}),
                rec.reason,
                keepApproved ? 1 : 0,
                status,
                keepApproved ? 1 : 0,
                approvalStatus,
                keepApproved ? 1 : 0,
                approvedAt,
                keepApproved ? 1 : 0,
                approvedBy,
                existing.id,
            ]
        );
        return { action: 'update', id: existing.id };
    }

    if (dryRun) {
        return { action: 'insert', id: null };
    }

    const result = await dbRun(
        db,
        `INSERT INTO keyword_intelligence (
            client_id,
            campaign_id,
            keyword_id,
            keyword_text,
            match_type,
            category,
            source,
            priority,
            source_ref,
            evidence_json,
            reason,
            status,
            approval_status,
            approved_at,
            approved_by,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        [
            rec.clientId,
            rec.campaignId || null,
            rec.keywordId || null,
            rec.keywordText,
            rec.matchType,
            rec.category,
            rec.source,
            rec.priority,
            rec.sourceRef,
            JSON.stringify(rec.evidence || {}),
            rec.reason,
            status,
            approvalStatus,
            approvedAt,
            approvedBy,
        ]
    );

    return { action: 'insert', id: result.lastID || null };
}

async function runKeywordIntelligence(options = {}) {
    const db = openDb();

    const lookbackDays = Math.max(1, Math.min(30, toNumber(options.lookbackDays, 7)));
    const dryRun = Boolean(options.dryRun);

    const config = {
        minDiscoveryClicks: 2,
        minDiscoveryImpressions: 4,
        minDiscoveryCtr: 0.15,
        maxDiscoverySpend: 5000,
        wasteSpendThreshold: 7000,
        criticalWasteSpend: 12000,
        autoApproveMaxSpend: 5000,
        matchTypeSpendThreshold: 3000,
        minGscImpressions: 100,
        maxGscPosition: 12,
        maxGscRecommendations: 5,
        minCompetitorOpportunity: 20,
        maxOurPositionForCompetitorPush: 25,
        maxCompetitorRecommendations: 2,
    };

    try {
        await ensureKeywordIntelligenceTable(db);

        const whereClient = options.clientId ? 'AND c.client_id = ?' : '';
        const params = options.clientId ? [String(options.clientId).trim()] : [];

        const clients = await dbAll(
            db,
            `SELECT
                c.client_id,
                c.nama,
                c.layanan
             FROM clients c
             WHERE c.status IN ('active', 'pending-data') ${whereClient}
             ORDER BY c.client_id`,
            params
        );

        const googleAdsClients = clients.filter((client) => hasGoogleAdsService(client.layanan));

        const summary = {
            dryRun,
            lookbackDays,
            clientsScanned: clients.length,
            clientsWithGoogleAds: googleAdsClients.length,
            clientsProcessed: 0,
            clientsSkippedNoSources: 0,
            recommendationsTotal: 0,
            inserted: 0,
            updated: 0,
            byCategory: {
                discovery: 0,
                negative: 0,
                match_type_change: 0,
            },
            bySource: {
                search_terms: 0,
                gsc: 0,
                competitor: 0,
            },
            generatedAt: new Date().toISOString(),
            details: [],
        };

        for (const client of googleAdsClients) {
            const clientId = String(client.client_id || '').trim();
            if (!clientId) continue;

            const primaryCampaign = await getPrimaryCampaign(db, clientId, lookbackDays);
            const fallbackCampaignId = normalizeText(primaryCampaign?.campaign_id, 120) || null;

            const searchRows = await collectSearchTermAggregates(db, clientId, lookbackDays, fallbackCampaignId);
            const gscRows = await collectGscKeywordRows(db, clientId);
            const competitorMetric = await collectLatestCompetitorMetric(db, clientId);

            let recs = [];

            const searchRecs = buildSearchTermsRecommendations(searchRows, {
                ...config,
                clientId,
            });
            recs = recs.concat(searchRecs);

            const gscRecs = buildGscRecommendations(gscRows, {
                ...config,
                clientId,
                defaultCampaignId: fallbackCampaignId,
            });
            recs = recs.concat(gscRecs);

            const anchorKeywords = [
                ...gscRecs.map((rec) => rec.keywordText),
                ...searchRecs
                    .filter((rec) => rec.category === 'discovery')
                    .map((rec) => rec.keywordText),
            ];

            const competitorRecs = buildCompetitorRecommendations(competitorMetric, anchorKeywords, {
                ...config,
                clientId,
                defaultCampaignId: fallbackCampaignId,
            });
            recs = recs.concat(competitorRecs);

            recs = dedupeRecommendations(recs);

            if (recs.length === 0) {
                summary.clientsSkippedNoSources += 1;
                summary.details.push({
                    clientId,
                    clientName: client.nama || null,
                    recommendations: 0,
                    inserted: 0,
                    updated: 0,
                    skipped: true,
                    reason: 'no_recommendation_candidates',
                });
                continue;
            }

            let insertedForClient = 0;
            let updatedForClient = 0;

            for (const rec of recs) {
                const writeResult = await upsertRecommendation(db, rec, dryRun);
                if (writeResult.action === 'insert') insertedForClient += 1;
                if (writeResult.action === 'update') updatedForClient += 1;

                summary.recommendationsTotal += 1;
                summary.byCategory[rec.category] = (summary.byCategory[rec.category] || 0) + 1;
                summary.bySource[rec.source] = (summary.bySource[rec.source] || 0) + 1;
            }

            summary.inserted += insertedForClient;
            summary.updated += updatedForClient;
            summary.clientsProcessed += 1;

            summary.details.push({
                clientId,
                clientName: client.nama || null,
                recommendations: recs.length,
                inserted: insertedForClient,
                updated: updatedForClient,
                skipped: false,
                sources: {
                    search_terms: recs.filter((r) => r.source === 'search_terms').length,
                    gsc: recs.filter((r) => r.source === 'gsc').length,
                    competitor: recs.filter((r) => r.source === 'competitor').length,
                },
            });
        }

        return summary;
    } finally {
        await closeDb(db);
    }
}

function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = {
        clientId: null,
        lookbackDays: 7,
        dryRun: false,
    };

    for (let i = 0; i < args.length; i += 1) {
        const token = args[i];
        if (token === '--client-id' && args[i + 1]) {
            options.clientId = String(args[i + 1]).trim();
            i += 1;
            continue;
        }
        if (token === '--lookback-days' && args[i + 1]) {
            options.lookbackDays = toNumber(args[i + 1], options.lookbackDays);
            i += 1;
            continue;
        }
        if (token === '--dry-run') {
            options.dryRun = true;
        }
    }

    return options;
}

async function main() {
    const options = parseArgs(process.argv);
    try {
        const result = await runKeywordIntelligence(options);
        await updateWorkerStatus('keyword-intelligence', 'success').catch(() => {});
        console.log(JSON.stringify({ ok: true, mode: 'keyword-intelligence', result }, null, 2));
    } catch (err) {
        await updateWorkerStatus('keyword-intelligence', 'error', err.message).catch(() => {});
        throw err;
    }
}

module.exports = {
    runKeywordIntelligence,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[keyword-intelligence] fatal:', err.message);
        process.exit(1);
    });
}
