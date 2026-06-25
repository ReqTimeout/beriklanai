#!/usr/bin/env node
'use strict';

/**
 * google-ads-video-campaign.js
 * Google Ads Video Campaign Management
 *
 * Uses Google Ads API to:
 * 1. Create and manage video campaigns (YouTube ads)
 * 2. Manage video ad groups and targeting
 * 3. Optimize video campaign performance
 * 4. Track video engagement metrics
 *
 * API: https://developers.google.com/google-ads/api/docs/video/overview
 *
 * Usage: node google-ads-video-campaign.js [--client-id X] [--dry-run]
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

let db = null;
let adsApi = null;

function openDb() {
    if (!db) {
        db = new sqlite3.Database(DB_PATH);
        db.configure('busyTimeout', 30000);
        db.exec('PRAGMA busy_timeout = 30000; PRAGMA journal_mode = WAL;');
    }
    return db;
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        openDb().run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        openDb().all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        openDb().get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function closeDb() {
    if (db) { db.close(); db = null; }
}

// ─── Get Google Ads clients ─────────────────────────────────────────────────
async function getGoogleAdsClients() {
    return dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id
        FROM clients c
        WHERE c.status = 'active'
          AND c.layanan LIKE '%google-ads%'
        ORDER BY c.nama
    `);
}

// ─── Get Video campaigns from API ──────────────────────────────────────────
async function getVideoCampaigns(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               metrics.impressions, metrics.clicks, metrics.cost_micros,
               metrics.conversions, metrics.video_views,
               metrics.ctr, metrics.average_cpc
        FROM campaign
        WHERE campaign.advertising_channel_type = 'VIDEO'
          AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC
    `;
    return adsApi.query(customerId, query);
}

// ─── Get all campaigns for a customer ───────────────────────────────────────
async function getAllCampaigns(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               campaign.advertising_channel_type,
               campaign.bidding_strategy,
               metrics.impressions, metrics.clicks, metrics.cost_micros,
               metrics.conversions
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC
    `;
    return adsApi.query(customerId, query);
}

// ─── Create Video Campaign ─────────────────────────────────────────────────
// Uses gRPC via customer.campaigns.create for proper VIDEO channel type
async function createVideoCampaign(customerId, { name, budgetMicros, cpvBidMicros }) {
    const customer = adsApi._getGrpcCustomer(customerId);

    try {
        const result = await customer.campaigns.create([{
            name: name,
            advertising_channel_type: 5, // VIDEO
            status: 2, // PAUSED
            campaign_budget: budgetMicros,
            // Video campaigns typically use CPV bidding
            manual_cpv: {
                cpv_bid_micros: cpvBidMicros || 100000 // Rp 100 default
            }
        }]);
        return result.results?.[0]?.resource_name;
    } catch (err) {
        console.error(`[Video] Create error: ${err.message}`);
        return null;
    }
}

// ─── Add Video Ad Group ─────────────────────────────────────────────────────
async function createVideoAdGroup(customerId, campaignResourceName, { name, cpvBidMicros }) {
    const customer = adsApi._getGrpcCustomer(customerId);

    try {
        const result = await customer.adGroups.create([{
            campaign: campaignResourceName,
            name: name,
            status: 2, // ENABLED
            cpv_bid_micros: cpvBidMicros || 100000
        }]);
        return result.results?.[0]?.resource_name;
    } catch (err) {
        console.error(`[Video] Ad group error: ${err.message}`);
        return null;
    }
}

// ─── Create Video Ad (YouTube) ──────────────────────────────────────────────
async function createVideoAd(customerId, adGroupResourceName, { videoId, displayUrl, finalUrl, headline }) {
    const cleanId = customerId.replace(/-/g, '');

    try {
        const result = await adsApi.call('google-ads', `v23/customers/${cleanId}/campaignAds:mutate`, 'POST', {
            operations: [{
                create: {
                    ad_group: adGroupResourceName,
                    ad: {
                        video_ads: {
                            video_id: videoId,
                            display_url: displayUrl,
                            final_urls: [finalUrl],
                            headline: headline
                        }
                    }
                }
            }]
        });
        return result;
    } catch (err) {
        console.error(`[Video] Ad creation error: ${err.message}`);
        return null;
    }
}

// ─── Get Video Performance from DB ─────────────────────────────────────────
async function getVideoPerformance(clientId) {
    return dbAll(`
        SELECT campaign_name, campaign_id,
               SUM(impressions) as impressions,
               SUM(clicks) as clicks,
               SUM(spend) as spend,
               SUM(conversions) as conversions
        FROM ads_snapshots
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-7 days')
        GROUP BY campaign_id
        HAVING campaign_name LIKE '%video%' OR campaign_name LIKE '%youtube%'
        ORDER BY spend DESC
    `, [clientId]);
}

// ─── Main: Analyze video campaigns for a client ────────────────────────────
async function analyzeClientVideo(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    if (!google_ads_customer_id) {
        console.log(`[Video] No Google Ads ID for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_ads_id' };
    }

    console.log(`\n[Video] Analyzing ${nama}...`);

    try {
        // Get all campaigns to check if video exists
        const campaigns = await getAllCampaigns(google_ads_customer_id);
        const videoCampaigns = campaigns.results?.filter(c =>
            c.campaign.advertising_channel_type === 'VIDEO'
        ) || [];

        const hasVideo = videoCampaigns.length > 0;
        const allCampaigns = campaigns.results || [];

        // Get performance from DB
        const performance = await getVideoPerformance(client_id);

        const recommendation = {
            hasVideoCampaign: hasVideo,
            videoCampaignCount: videoCampaigns.length,
            videoCampaigns: videoCampaigns.map(c => ({
                id: c.campaign.id,
                name: c.campaign.name,
                status: c.campaign.status,
                impressions: c.metrics?.impressions || 0
            })),
            totalCampaigns: allCampaigns.length,
            suggestion: hasVideo ? 'optimize' : 'consider_creating'
        };

        // Log notification
        if (!dryRun) {
            await logNotification({
                clientId: client_id,
                clientName: nama,
                notificationType: NOTIF_TYPES.INFO,
                level: LEVELS.INFO,
                title: `Video Campaign Analysis - ${nama}`,
                message: `Video campaigns: ${videoCampaigns.length}/${allCampaigns.length}. Suggestion: ${recommendation.suggestion}`,
                data: recommendation,
                sourceScript: 'google-ads-video-campaign'
            });
        }

        console.log(`[Video] ${nama}: ${videoCampaigns.length} video campaigns found`);
        console.log(`[Video] Suggestion: ${recommendation.suggestion}`);

        return {
            clientId: client_id,
            clientName: nama,
            status: 'success',
            ...recommendation
        };

    } catch (err) {
        console.error(`[Video] Error for ${nama}: ${err.message}`);
        return { clientId: client_id, clientName: nama, status: 'error', error: err.message };
    }
}

// ─── CLI Parser ──────────────────────────────────────────────────────────────
function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = { clientId: null, dryRun: false };

    for (let i = 0; i < args.length; i++) {
        const token = args[i];
        if (token === '--client-id' && args[i + 1]) {
            options.clientId = args[i + 1];
            i++;
        } else if (token === '--dry-run') {
            options.dryRun = true;
        }
    }
    return options;
}

// ─── Main ───────────────────────────────────────────────────────────────────
async function main() {
    const options = parseArgs(process.argv);
    console.log(`[Video] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[Video] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await analyzeClientVideo(client, options);
            results.push(result);
        }

        console.log('\n========== VIDEO CAMPAIGN SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            if (r.videoCampaignCount !== undefined) {
                console.log(`  Video: ${r.videoCampaignCount}/${r.totalCampaigns} campaigns`);
                console.log(`  Suggestion: ${r.suggestion}`);
            }
            if (r.error) console.log(`  Error: ${r.error}`);
        }

        return results;
    } finally {
        closeDb();
    }
}

module.exports = {
    analyzeClientVideo,
    getVideoCampaigns,
    getAllCampaigns,
    createVideoCampaign,
    createVideoAdGroup,
    createVideoAd,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('google-ads-video-campaign', 'success').catch(() => {});
            console.log('\n[Video] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('google-ads-video-campaign', 'error', e.message).catch(() => {});
            console.error('[Video] Error:', e.message); process.exit(1);
        });
}