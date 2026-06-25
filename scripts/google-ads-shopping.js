#!/usr/bin/env node
'use strict';

/**
 * google-ads-shopping.js
 * Google Ads Shopping Campaign Management
 *
 * Uses Google Ads API to:
 * 1. Create and manage Shopping campaigns (Products)
 * 2. Manage product inventory via Merchant Center
 * 3. Optimize Shopping ad performance
 * 4. Create product segments and bidding groups
 *
 * API: https://developers.google.com/google-ads/api/docs/shopping/overview
 *
 * Note: Shopping campaigns require Google Merchant Center integration
 *
 * Usage: node google-ads-shopping.js [--client-id X] [--dry-run]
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

// ─── Get Shopping campaigns from API ────────────────────────────────────────
async function getShoppingCampaigns(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               campaign.advertising_channel_type,
               metrics.impressions, metrics.clicks, metrics.cost_micros,
               metrics.conversions, metrics.ctr, metrics.average_cpc,
               campaign.shopping_settings.merchant_id
        FROM campaign
        WHERE campaign.advertising_channel_type = 'SHOPPING'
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

// ─── Create Shopping Campaign ───────────────────────────────────────────────
// Uses gRPC via customer.campaigns.create for proper SHOPPING channel type
async function createShoppingCampaign(customerId, { name, budgetMicros, merchantId, countryCode = 'ID' }) {
    const customer = adsApi._getGrpcCustomer(customerId);

    try {
        const result = await customer.campaigns.create([{
            name: name,
            advertising_channel_type: 3, // SHOPPING
            status: 2, // PAUSED
            campaign_budget: budgetMicros,
            shopping_settings: {
                merchant_id: merchantId,
                sales_country: countryCode,
                campaign_priority: 0,
                enable_local: true,
                enable_global: true
            },
            // Shopping uses Smart Shopping or Standard Shopping
            maximize_conversions: {}
        }]);
        return result.results?.[0]?.resource_name;
    } catch (err) {
        console.error(`[Shopping] Create error: ${err.message}`);
        return null;
    }
}

// ─── Create Product Group hierarchy ────────────────────────────────────────
async function createProductGroups(customerId, adGroupResourceName, productGroupData) {
    const cleanId = customerId.replace(/-/g, '');
    const results = [];

    for (const group of productGroupData) {
        try {
            const result = await adsApi.call('google-ads', `v23/customers/${cleanId}/adGroupCriteria:mutate`, 'POST', {
                operations: [{
                    create: {
                        ad_group: adGroupResourceName,
                        criterion: {
                            product_group: {
                                value: group.value || 'ALL',
                                type: group.type || 'BREADCRUMB'
                            },
                            bid_modifier: group.bidModifier || 1.0
                        }
                    }
                }]
            });
            results.push(result);
        } catch (err) {
            console.error(`[Shopping] Product group error: ${err.message}`);
        }
    }

    return results;
}

// ─── Get Shopping Performance from DB ──────────────────────────────────────
async function getShoppingPerformance(clientId) {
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
        HAVING campaign_name LIKE '%shopping%' OR campaign_name LIKE '%product%' OR campaign_name LIKE '%merchant%'
        ORDER BY spend DESC
    `, [clientId]);
}

// ─── Get Product Performance from DB ────────────────────────────────────────
async function getProductPerformance(clientId) {
    return dbAll(`
        SELECT search_term, campaign_name,
               SUM(impressions) as impressions,
               SUM(clicks) as clicks,
               SUM(spend) as spend,
               SUM(conversions) as conversions
        FROM ads_search_terms
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-7 days')
          AND conversions > 0
        GROUP BY search_term
        ORDER BY conversions DESC
        LIMIT 20
    `, [clientId]);
}

// ─── Main: Analyze shopping campaigns for a client ───────────────────────────
async function analyzeClientShopping(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    if (!google_ads_customer_id) {
        console.log(`[Shopping] No Google Ads ID for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_ads_id' };
    }

    console.log(`\n[Shopping] Analyzing ${nama}...`);

    try {
        // Get all campaigns to check if shopping exists
        const campaigns = await getAllCampaigns(google_ads_customer_id);
        const shoppingCampaigns = campaigns.results?.filter(c =>
            c.campaign.advertising_channel_type === 'SHOPPING'
        ) || [];

        const hasShopping = shoppingCampaigns.length > 0;
        const allCampaigns = campaigns.results || [];

        // Get performance from DB
        const performance = await getShoppingPerformance(client_id);
        const topProducts = await getProductPerformance(client_id);

        const recommendation = {
            hasShoppingCampaign: hasShopping,
            shoppingCampaignCount: shoppingCampaigns.length,
            shoppingCampaigns: shoppingCampaigns.map(c => ({
                id: c.campaign.id,
                name: c.campaign.name,
                status: c.campaign.status,
                merchantId: c.campaign.shopping_settings?.merchant_id
            })),
            totalCampaigns: allCampaigns.length,
            topProducts: topProducts.slice(0, 5),
            suggestion: hasShopping ? 'optimize' : 'requires_merchant_center'
        };

        // Log notification
        if (!dryRun) {
            await logNotification({
                clientId: client_id,
                clientName: nama,
                notificationType: NOTIF_TYPES.INFO,
                level: LEVELS.INFO,
                title: `Shopping Campaign Analysis - ${nama}`,
                message: `Shopping campaigns: ${shoppingCampaigns.length}/${allCampaigns.length}. ${hasShopping ? 'Top products: ' + topProducts.length : 'Requires Merchant Center setup'}`,
                data: recommendation,
                sourceScript: 'google-ads-shopping'
            });
        }

        console.log(`[Shopping] ${nama}: ${shoppingCampaigns.length} shopping campaigns found`);
        console.log(`[Shopping] Suggestion: ${recommendation.suggestion}`);
        if (topProducts.length > 0) {
            console.log(`[Shopping] Top products: ${topProducts.length}`);
        }

        return {
            clientId: client_id,
            clientName: nama,
            status: 'success',
            ...recommendation
        };

    } catch (err) {
        console.error(`[Shopping] Error for ${nama}: ${err.message}`);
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
    console.log(`[Shopping] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[Shopping] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await analyzeClientShopping(client, options);
            results.push(result);
        }

        console.log('\n========== SHOPPING CAMPAIGN SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            if (r.shoppingCampaignCount !== undefined) {
                console.log(`  Shopping: ${r.shoppingCampaignCount}/${r.totalCampaigns} campaigns`);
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
    analyzeClientShopping,
    getShoppingCampaigns,
    getAllCampaigns,
    createShoppingCampaign,
    createProductGroups,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('google-ads-shopping', 'success').catch(() => {});
            console.log('\n[Shopping] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('google-ads-shopping', 'error', e.message).catch(() => {});
            console.error('[Shopping] Error:', e.message); process.exit(1);
        });
}