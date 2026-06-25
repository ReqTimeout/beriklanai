#!/usr/bin/env node
'use strict';

/**
 * google-ads-display-campaign.js
 * Google Ads Display Campaign Management
 *
 * Uses Google Ads API to:
 * 1. Create display campaigns for brand awareness
 * 2. Manage display campaign budgets and bids
 * 3. Add display exclusions (placements, topics, audiences)
 * 4. Monitor display campaign performance
 *
 * API: https://developers.google.com/google-ads/api/docs/display/overview
 *
 * Usage: node google-ads-display-campaign.js [--client-id X] [--dry-run]
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

let db = null;
let adsApi = null;

// Display campaign channel type
const CHANNEL_TYPE_DISPLAY = 'DISPLAY';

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

// ─── Get display campaigns from API ──────────────────────────────────────────
async function getDisplayCampaigns(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               campaign.advertising_channel_type,
               campaign.bidding_strategy,
               campaign.campaign_budget,
               metrics.impressions, metrics.clicks, metrics.cost_micros,
               metrics.conversions, metrics.ctr, metrics.average_cpc
        FROM campaign
        WHERE campaign.advertising_channel_type = 'DISPLAY'
          AND campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC
    `;
    return adsApi.query(customerId, query);
}

// ─── Get all campaigns for a customer ─────────────────────────────────────────
async function getAllCampaigns(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               campaign.advertising_channel_type,
               campaign.bidding_strategy,
               campaign.campaign_budget,
               metrics.impressions, metrics.clicks, metrics.cost_micros,
               metrics.conversions
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        ORDER BY metrics.cost_micros DESC
    `;
    return adsApi.query(customerId, query);
}

// ─── Create Display Campaign ─────────────────────────────────────────────────
// Uses gRPC via customer.campaigns.create for proper channel type setting
async function createDisplayCampaign(customerId, { name, budgetMicros, cpcBidMicros }) {
    const customer = adsApi._getGrpcCustomer(customerId);

    try {
        const result = await customer.campaigns.create([{
            name: name,
            advertising_channel_type: 2, // DISPLAY
            status: 2, // PAUSED (start paused, enable after setup)
            campaign_budget: budgetMicros, // Pass amount directly
            manual_cpc: {
                cpc_bid_micros: cpcBidMicros || 500000 // Rp 500 default
            }
        }]);
        return result.results?.[0]?.resource_name;
    } catch (err) {
        console.error(`[Display] Create error: ${err.message}`);
        return null;
    }
}

// ─── Add Display Exclusions (placements, topics, audiences) ─────────────────
async function addDisplayExclusions(customerId, campaignResourceName, exclusions) {
    const cleanId = customerId.replace(/-/g, '');
    const results = [];

    for (const excl of exclusions) {
        try {
            const operation = {
                create: {
                    campaign: campaignResourceName,
                    criterion: {}
                }
            };

            if (excl.type === 'placement') {
                operation.create.criterion.placement = { url: excl.value };
            } else if (excl.type === 'topic') {
                operation.create.criterion.topic = { topic_id: excl.value };
            } else if (excl.type === 'age_range') {
                operation.create.criterion.age_range = { age_range: excl.value };
            } else if (excl.type === 'gender') {
                operation.create.criterion.gender = { gender: excl.value };
            }

            const result = await adsApi.call('google-ads', `v23/customers/${cleanId}/campaignCriteria:mutate`, 'POST', {
                operations: [operation]
            });
            results.push(result);
        } catch (err) {
            console.error(`[Display] Exclusion error: ${err.message}`);
        }
    }

    return results;
}

// ─── Get Display Performance from DB ────────────────────────────────────────
async function getDisplayPerformance(clientId) {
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
        HAVING campaign_name LIKE '%display%' OR campaign_name LIKE '%banner%' OR campaign_name LIKE '%placement%'
        ORDER BY spend DESC
    `, [clientId]);
}

// ─── Save Display Campaign Setup ─────────────────────────────────────────────
async function saveDisplaySetup({ clientId, campaignName, listName, listId, audienceSize, status, action, reason, confidence }) {
    return dbRun(`
        INSERT INTO audience_setup (
            client_id, campaign_id, list_name, list_id, audience_size,
            status, action, reason, confidence, action_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [clientId, null, listName, listId, audienceSize, status, action, reason, confidence, 'pending']);
}

// ─── Main: Analyze and setup display campaigns for a client ─────────────────
async function analyzeClientDisplay(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    if (!google_ads_customer_id) {
        console.log(`[Display] No Google Ads ID for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_ads_id' };
    }

    console.log(`\n[Display] Analyzing ${nama}...`);

    try {
        // Get all campaigns to check if display exists
        const campaigns = await getAllCampaigns(google_ads_customer_id);
        const displayCampaigns = campaigns.results?.filter(c =>
            c.campaign.advertising_channel_type === 'DISPLAY'
        ) || [];

        const hasDisplay = displayCampaigns.length > 0;
        const allCampaigns = campaigns.results || [];

        // Get performance from DB
        const performance = await getDisplayPerformance(client_id);

        const recommendation = {
            hasDisplayCampaign: hasDisplay,
            displayCampaignCount: displayCampaigns.length,
            displayCampaigns: displayCampaigns.map(c => ({
                id: c.campaign.id,
                name: c.campaign.name,
                status: c.campaign.status
            })),
            totalCampaigns: allCampaigns.length,
            suggestion: hasDisplay ? 'optimize' : 'consider_creating'
        };

        // Log notification
        if (!dryRun) {
            await logNotification({
                clientId: client_id,
                clientName: nama,
                notificationType: NOTIF_TYPES.INFO,
                level: LEVELS.INFO,
                title: `Display Campaign Analysis - ${nama}`,
                message: `Display campaigns: ${displayCampaigns.length}/${allCampaigns.length}. Suggestion: ${recommendation.suggestion}`,
                data: recommendation,
                sourceScript: 'google-ads-display-campaign'
            });
        }

        console.log(`[Display] ${nama}: ${displayCampaigns.length} display campaigns found`);
        console.log(`[Display] Suggestion: ${recommendation.suggestion}`);

        return {
            clientId: client_id,
            clientName: nama,
            status: 'success',
            ...recommendation
        };

    } catch (err) {
        console.error(`[Display] Error for ${nama}: ${err.message}`);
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
    console.log(`[Display] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[Display] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await analyzeClientDisplay(client, options);
            results.push(result);
        }

        console.log('\n========== DISPLAY CAMPAIGN SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            if (r.displayCampaignCount !== undefined) {
                console.log(`  Display: ${r.displayCampaignCount}/${r.totalCampaigns} campaigns`);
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
    analyzeClientDisplay,
    getDisplayCampaigns,
    getAllCampaigns,
    createDisplayCampaign,
    addDisplayExclusions,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('google-ads-display-campaign', 'success').catch(() => {});
            console.log('\n[Display] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('google-ads-display-campaign', 'error', e.message).catch(() => {});
            console.error('[Display] Error:', e.message); process.exit(1);
        });
}