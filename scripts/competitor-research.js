#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function parseJsonSafe(value, fallback) {
    if (!value) return fallback;
    try {
        return JSON.parse(value);
    } catch (_) {
        return fallback;
    }
}

async function ensureCompetitorResearchTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS competitor_research (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            niche TEXT,
            research_date DATE,
            data_json TEXT NOT NULL,
            summary TEXT,
            recommendations_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_competitor_research_client_date
        ON competitor_research(client_id, research_date DESC)
    `);
}

// ─── Google Ads Auction Insights ─────────────────────────────────────────────────

async function ensureAuctionInsightsTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS auction_insights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            customer_id TEXT,
            campaign_id TEXT,
            campaign_name TEXT,
            competitor_domain TEXT,
            impressions INTEGER DEFAULT 0,
            clicks INTEGER DEFAULT 0,
            avg_cpc REAL DEFAULT 0,
            impression_share REAL DEFAULT 0,
            avg_position REAL DEFAULT 0,
            collected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(client_id, campaign_id, competitor_domain, collected_at)
        )
    `);
}

async function fetchGoogleAdsAuctionInsights(customerId, campaignId, campaignName) {
    const { GoogleAdsApi } = require('./middleware/skill-bridge');

    try {
        const adsApi = new GoogleAdsApi();
        // Note: auction_insight_domain requires querying auction_insight_segment resource
        // and cannot be mixed with metrics in SELECT. This is a Google Ads API constraint.
        // To get full auction insights, need to query auction_insight_segment with date segments.
        const query = `
            SELECT
                campaign.id,
                campaign.name,
                segments.auction_insight_domain
            FROM campaign
            WHERE campaign.id = ${campaignId}
        `;

        const response = await adsApi.query(customerId, query);
        const results = response?.results || [];
        return results
            .map(r => ({
                campaign_id: campaignId,
                campaign_name: campaignName,
                competitor_domain: r.segments?.auctionInsightDomain || '',
                impressions: 0,
                clicks: 0,
                avg_cpc: 0,
                impression_share: 0,
                avg_position: 0
            }))
            .filter(r => r.competitor_domain); // Only return rows with actual competitor domain
    } catch (e) {
        console.error(`[competitor-research] Auction insights error for campaign ${campaignId}:`, e.message);
        return [];
    }
}

async function getActiveGoogleAdsCampaigns(customerId) {
    const { GoogleAdsApi } = require('./middleware/skill-bridge');

    try {
        const adsApi = new GoogleAdsApi();
        const query = `
            SELECT campaign.id, campaign.name, campaign.status
            FROM campaign
            WHERE campaign.status = 'ENABLED'
              AND campaign.advertising_channel_type = 'SEARCH'
        `;

        const response = await adsApi.query(customerId, query);
        return (response?.results || []).map(r => ({
            id: r.campaign?.id,
            name: r.campaign?.name,
            status: r.campaign?.status
        }));
    } catch (e) {
        console.error(`[competitor-research] Failed to get campaigns:`, e.message);
        return [];
    }
}

async function runAuctionInsightsForClient(client) {
    const customerId = String(client.google_ads_customer_id || '').replace(/-/g, '');
    if (!customerId) return { client_id: client.client_id, campaigns: 0, competitors: 0 };

    const campaigns = await getActiveGoogleAdsCampaigns(customerId);
    let totalCompetitors = 0;

    for (const campaign of campaigns) {
        const insights = await fetchGoogleAdsAuctionInsights(customerId, campaign.id, campaign.name);

        for (const insight of insights) {
            await dbRun(`
                INSERT OR REPLACE INTO auction_insights
                (client_id, customer_id, campaign_id, campaign_name, competitor_domain,
                 impressions, clicks, avg_cpc, impression_share, avg_position, collected_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
            `, [
                client.client_id,
                customerId,
                insight.campaign_id,
                insight.campaign_name,
                insight.competitor_domain,
                insight.impressions,
                insight.clicks,
                insight.avg_cpc,
                insight.impression_share,
                insight.avg_position
            ]);
            totalCompetitors++;
        }
    }

    return { client_id: client.client_id, campaigns: campaigns.length, competitors: totalCompetitors };
}

async function runGoogleAdsAuctionInsights() {
    await ensureAuctionInsightsTable();

    const clients = await dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id
        FROM clients c
        JOIN service_sheets s ON c.client_id = s.client_id
        WHERE s.service = 'google-ads'
          AND c.status = 'active'
          AND c.google_ads_customer_id IS NOT NULL
    `);

    console.log(`[competitor-research] Running Google Ads Auction Insights for ${clients.length} clients...`);

    const results = [];
    for (const client of clients) {
        const result = await runAuctionInsightsForClient(client);
        results.push(result);
    }

    return { clients: clients.length, results };
}

function buildRecommendations(keywordGaps, metricsRows) {
    const recs = [];

    if (keywordGaps.length > 0) {
        const top = keywordGaps.slice(0, 3).map((g) => g.keyword).filter(Boolean);
        recs.push({
            type: 'keyword-gap',
            action: `Target keyword gap prioritas: ${top.join(', ')}`,
            priority: 'high',
        });
    }

    const avgGap = metricsRows.length > 0
        ? metricsRows.reduce((acc, r) => acc + Number(r.gap_score_total || 0), 0) / metricsRows.length
        : 0;

    if (avgGap > 20) {
        recs.push({
            type: 'content-gap',
            action: 'Percepat konten komparasi + use case dengan intent tinggi.',
            priority: 'high',
        });
    }

    if (recs.length === 0) {
        recs.push({
            type: 'monitoring',
            action: 'Lanjutkan monitoring mingguan, belum ada gap kritikal.',
            priority: 'medium',
        });
    }

    return recs;
}

async function runResearchForClient(client) {
    const competitors = await dbAll(
        `SELECT competitor_domain, competitor_name, notes
         FROM competitor_registry
         WHERE client_id = ? AND is_active = 1
         ORDER BY created_at DESC
         LIMIT 15`,
        [client.client_id]
    );

    const metricsRows = await dbAll(
        `SELECT competitor_domain, metric_date, keyword_overlap,
                avg_our_position, avg_comp_position, gap_score_total,
                opportunity_score, keywords_we_win, keywords_they_win
         FROM competitor_metrics
         WHERE client_id = ?
         ORDER BY metric_date DESC
         LIMIT 50`,
        [client.client_id]
    );

    const keywordGaps = await dbAll(
        `SELECT keyword, gap_score, competitor_domain, our_position, competitor_position
         FROM competitor_snapshots
         WHERE client_id = ?
         ORDER BY gap_score DESC
         LIMIT 20`,
        [client.client_id]
    ).catch(() => []);

    const recommendations = buildRecommendations(keywordGaps, metricsRows);

    const niche = String(client.layanan || 'general');
    const today = new Date().toISOString().slice(0, 10);

    const data = {
        client_id: client.client_id,
        client_name: client.nama,
        niche,
        scan_date: today,
        competitors,
        metrics: metricsRows,
        keyword_gaps: keywordGaps,
        recommendations,
    };

    const summary = `Research ${today}: competitors=${competitors.length}, keyword_gaps=${keywordGaps.length}, recommendations=${recommendations.length}`;

    await dbRun(
        `INSERT INTO competitor_research
         (client_id, niche, research_date, data_json, summary, recommendations_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
            client.client_id,
            niche,
            today,
            JSON.stringify(data),
            summary,
            JSON.stringify(recommendations),
        ]
    );

    return {
        client_id: client.client_id,
        niche,
        competitors: competitors.length,
        keyword_gaps: keywordGaps.length,
        recommendations: recommendations.length,
        summary,
    };
}

async function runCompetitorResearch(options = {}) {
    await ensureCompetitorResearchTable();

    const whereClient = options.clientId ? 'AND client_id = ?' : '';
    const params = options.clientId ? [options.clientId] : [];

    const clients = await dbAll(
        `SELECT client_id, nama, layanan
         FROM clients
         WHERE status IN ('active', 'pending-data') ${whereClient}
         ORDER BY client_id`,
        params
    );

    const results = [];
    for (const client of clients) {
        const result = await runResearchForClient(client);
        results.push(result);
    }

    return {
        total: clients.length,
        results,
        generated_at: new Date().toISOString(),
    };
}

async function getMarketResearchSummary(clientId, limit = 5) {
    const rows = await dbAll(
        `SELECT id, client_id, niche, research_date, summary, recommendations_json, created_at
         FROM competitor_research
         WHERE client_id = ?
         ORDER BY datetime(COALESCE(research_date, created_at)) DESC
         LIMIT ?`,
        [clientId, Math.max(1, Number(limit || 5))]
    ).catch(() => []);

    const latest = rows[0] || null;
    const recent = rows.map((row) => {
        const recs = parseJsonSafe(row.recommendations_json, []);
        return {
            id: row.id,
            client_id: row.client_id,
            niche: row.niche,
            research_date: row.research_date || row.created_at,
            summary: row.summary || '',
            recommendations_count: Array.isArray(recs) ? recs.length : 0,
            recommendations: Array.isArray(recs) ? recs.slice(0, 3) : [],
            created_at: row.created_at,
        };
    });

    const topRecommendations = recent
        .flatMap((row) => row.recommendations || [])
        .slice(0, 5);

    return {
        client_id: clientId,
        latest: recent[0] || null,
        total_reports: rows.length,
        recent,
        top_recommendations: topRecommendations,
    };
}

async function main() {
    const args = process.argv.slice(2);
    const clientIdIdx = args.indexOf('--client-id');
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : null;
    const summaryOnly = args.includes('--summary');
    const auctionInsightsOnly = args.includes('--auction-insights');

    if (auctionInsightsOnly) {
        const result = await runGoogleAdsAuctionInsights();
        console.log(JSON.stringify(result, null, 2));
        return;
    }

    const result = summaryOnly
        ? await getMarketResearchSummary(clientId)
        : await runCompetitorResearch({ clientId });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[competitor-research] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    runCompetitorResearch,
    getMarketResearchSummary,
};
