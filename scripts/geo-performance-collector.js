/**
 * geo-performance-collector.js
 * Collects geographic and keyword performance data from Google Ads API
 * and populates ads_geo_breakdown and ads_keyword_performance tables
 *
 * Usage: node scripts/geo-performance-collector.js [--client-id=xxx]
 *        node scripts/geo-performance-collector.js --all-clients
 *
 * Cron: Daily 08:30 WIB
 */

'use strict';

require('dotenv').config();
const Database = require('better-sqlite3');
const path = require('path');

const { GoogleAdsApi } = require('./middleware/skill-bridge.js');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';

const CLIENT_ID = (process.argv.find(a => a.startsWith('--client-id=')) || '').split('=')[1]
                  || process.env.GOOGLE_ADS_CLIENT_ID
                  || null;
const ALL_CLIENTS = process.argv.includes('--all-clients');
const DRY_RUN = process.argv.includes('--dry-run');

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

function log(msg) {
    console.log(`[GEO-COLLECTOR] ${new Date().toISOString()} | ${msg}`);
}

// ─── Google Ads API ─────────────────────────────────────────────────────────────

const adsApi = new GoogleAdsApi();

async function queryGeoData(customerId) {
    // geographic_view only provides campaign.id + metrics + geographicView.resourceName
    // Cannot filter by campaign.status or get location details via API
    const query = `
        SELECT
            campaign.id,
            campaign.name,
            metrics.impressions,
            metrics.clicks,
            metrics.cost_micros,
            metrics.conversions
        FROM geographic_view
        WHERE metrics.impressions > 0
        ORDER BY metrics.cost_micros DESC
        LIMIT 1000
    `;

    try {
        const result = await adsApi.query(customerId, query);
        return result?.results || result || [];
    } catch (e) {
        log(`Geo query failed for ${customerId}: ${e.message}`);
        return [];
    }
}

async function queryKeywordData(customerId) {
    const query = `
        SELECT
            campaign.id,
            ad_group.id,
            ad_group_criterion.keyword.text,
            ad_group_criterion.keyword.match_type,
            metrics.impressions,
            metrics.clicks,
            metrics.cost_micros,
            metrics.conversions
        FROM keyword_view
        WHERE metrics.impressions > 0
        AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC
        LIMIT 5000
    `;

    try {
        const result = await adsApi.query(customerId, query);
        return result?.results || result || [];
    } catch (e) {
        log(`Keyword query failed for ${customerId}: ${e.message}`);
        return [];
    }
}

// ─── DB Operations ────────────────────────────────────────────────────────────

function insertGeoBreakdown(db, clientId, row, dateYmd) {
    try {
        db.prepare(`
            INSERT OR REPLACE INTO ads_geo_breakdown
            (client_id, campaign_id, campaign_name, country, region, city,
             clicks, impressions, spend, conversions, ctr, cpa, date_ymd)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            clientId,
            row.campaign?.id || '',
            row.campaign?.name || '',
            'ID',  // Default to Indonesia - geographic_view doesn't provide country details
            'Unknown',  // Region unknown via API
            'Unknown',  // City unknown via API
            Number(row.metrics?.clicks || 0),
            Number(row.metrics?.impressions || 0),
            (Number(row.metrics?.costMicros || row.metrics?.cost_micros || 0)) / 1000000,
            Number(row.metrics?.conversions || 0),
            metricsCtr(row.metrics),
            metricsCpa(row.metrics),
            dateYmd
        );
        return true;
    } catch (e) {
        return false;
    }
}

function insertKeywordPerformance(db, clientId, row) {
    const sql = `INSERT OR REPLACE INTO ads_keyword_performance
        (client_id, campaign_id, keyword, match_type, clicks, impressions, cost, conversions)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

    const costMicros = Number(row.metrics?.costMicros || row.metrics?.cost_micros || 0);
    const conversions = Number(row.metrics?.conversions || 0);

    const values = [
        clientId,
        String(row.campaign?.id || ''),
        String(row.adGroupCriterion?.keyword?.text || ''),
        String(row.adGroupCriterion?.keyword?.matchType || ''),
        Number(row.metrics?.clicks || 0),
        Number(row.metrics?.impressions || 0),
        costMicros / 1000000,
        conversions
    ];

    try {
        db.prepare(sql).run(...values);
        return true;
    } catch (e) {
        log(`Keyword insert error: ${e.message}`);
        return false;
    }
}

function metricsCtr(metrics) {
    const clicks = Number(metrics?.clicks || 0);
    const impressions = Number(metrics?.impressions || 0);
    return impressions > 0 ? (clicks / impressions) * 100 : 0;
}

function metricsCpa(metrics) {
    const cost = Number(metrics?.cost_micros || 0) / 1000000;
    const conversions = Number(metrics?.conversions || 0);
    return conversions > 0 ? cost / conversions : 0;
}

// ─── Client Processing ────────────────────────────────────────────────────────

async function processClient(client) {
    const { client_id, nama, google_ads_customer_id } = client;
    if (!google_ads_customer_id) {
        log(`No Google Ads customer ID for ${nama}`);
        return { client_id, geo: 0, keywords: 0, status: 'skip_no_customer_id' };
    }

    const today = new Date().toISOString().slice(0, 10);
    log(`Processing ${nama} (${google_ads_customer_id})`);

    const db = getDb();
    let geoCount = 0, kwCount = 0;

    // Collect geo data
    try {
        const geoData = await queryGeoData(google_ads_customer_id);
        for (const row of geoData) {
            if (insertGeoBreakdown(db, client_id, row, today)) geoCount++;
        }
        log(`  Geo: ${geoCount} rows inserted`);
    } catch (e) {
        log(`  Geo error: ${e.message}`);
    }

    // Collect keyword data
    try {
        const kwData = await queryKeywordData(google_ads_customer_id);
        for (const row of kwData) {
            if (insertKeywordPerformance(db, client_id, row)) kwCount++;
        }
        log(`  Keywords: ${kwCount} rows inserted`);
    } catch (e) {
        log(`  Keyword error: ${e.message}`);
    }

    db.close();
    return { client_id, nama, geo: geoCount, keywords: kwCount, status: 'ok' };
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
    log('Starting geo + keyword performance collection');
    const db = getDb();

    let clients;
    if (ALL_CLIENTS) {
        clients = db.prepare(`
            SELECT client_id, nama, domain, google_ads_customer_id
            FROM clients WHERE status = 'active' AND google_ads_customer_id IS NOT NULL
        `).all();
    } else if (CLIENT_ID) {
        const c = db.prepare(`
            SELECT client_id, nama, domain, google_ads_customer_id
            FROM clients WHERE client_id = ?
        `).get(CLIENT_ID);
        clients = c ? [c] : [];
    } else {
        log('Usage: --all-clients or --client-id=xxx');
        db.close();
        return;
    }

    db.close();

    const results = [];
    for (const client of clients) {
        const result = await processClient(client);
        results.push(result);
    }

    log('=== SUMMARY ===');
    results.forEach(r => {
        log(`${r.nama}: geo=${r.geo}, keywords=${r.keywords}, status=${r.status}`);
    });

    // Final count
    const finalDb = getDb();
    const geoTotal = finalDb.prepare('SELECT COUNT(*) as c FROM ads_geo_breakdown').get().c;
    const kwTotal = finalDb.prepare('SELECT COUNT(*) as c FROM ads_keyword_performance').get().c;
    log(`Total rows: ads_geo_breakdown=${geoTotal}, ads_keyword_performance=${kwTotal}`);
    finalDb.close();
}

main().catch(e => {
    console.error('[GEO-COLLECTOR] Fatal:', e.message);
    process.exit(1);
});
