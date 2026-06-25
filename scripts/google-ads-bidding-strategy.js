#!/usr/bin/env node
'use strict';

/**
 * google-ads-bidding-strategy.js
 * Google Ads Smart Bidding Strategy Management
 *
 * Uses Google Ads API to:
 * 1. Create and manage bidding strategies (TCPA, ROAS, Maximize Conversions)
 * 2. Apply bid adjustments based on device/location/time
 * 3. Monitor bidding performance
 * 4. Auto-optimize based on campaign phase
 *
 * API: https://developers.google.com/google-ads/api/docs/bidding/overview
 *
 * Usage: node google-ads-bidding-strategy.js [--client-id X] [--dry-run]
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

let db = null;
let adsApi = null;

// Bidding strategy types
const BIDDING_STRATEGIES = {
    MAXIMIZE_CONVERSIONS: 'MAXIMIZE_CONVERSIONS',
    MAXIMIZE_CONVERSIONS_VALUE: 'MAXIMIZE_CONVERSIONS_VALUE',
    TARGET_CPA: 'TARGET_CPA',
    TARGET_ROAS: 'TARGET_ROAS',
    TARGET_SPEND: 'TARGET_SPEND',
    CPC: 'MANUAL_CPC',
    CPM: 'MANUAL_CPM'
};

// Campaign phases
const PHASES = {
    TESTING: 'testing',      // Learning phase, maximize clicks
    OPTIMIZING: 'optimizing', // Building data, target CPA
    SCALING: 'scaling',      // Mature, maximize ROAS
    MAINTAINING: 'maintaining' // Stable, maintain performance
};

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

// ─── Get campaign performance data ──────────────────────────────────────────
async function getCampaignPerformance(clientId) {
    return dbAll(`
        SELECT campaign_name, campaign_id,
               SUM(clicks) as clicks,
               SUM(impressions) as impressions,
               SUM(spend) as spend,
               SUM(conversions) as conversions
        FROM ads_snapshots
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-7 days')
        GROUP BY campaign_id
        ORDER BY spend DESC
    `, [clientId]);
}

// ─── Get campaign phase tracking ─────────────────────────────────────────────
async function getCampaignPhase(clientId, campaignId) {
    const phase = await dbGet(`
        SELECT phase, readiness, bid_mode, target_cpa, can_budget_change
        FROM campaign_phase_tracking
        WHERE client_id = ? AND campaign_id = ?
        ORDER BY updated_at DESC LIMIT 1
    `, [clientId, campaignId]);
    return phase;
}

// ─── Get device breakdown ───────────────────────────────────────────────────
async function getDeviceBreakdown(clientId) {
    return dbAll(`
        SELECT device, SUM(clicks) as clicks, SUM(conversions) as conversions,
               SUM(spend) as spend
        FROM ads_device_breakdown
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-7 days')
        GROUP BY device
    `, [clientId]);
}

// ─── Get geo breakdown ───────────────────────────────────────────────────────
async function getGeoBreakdown(clientId) {
    return dbAll(`
        SELECT region, city, SUM(clicks) as clicks, SUM(conversions) as conversions,
               SUM(spend) as spend
        FROM ads_geo_breakdown
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-7 days')
        GROUP BY region, city
        ORDER BY spend DESC
        LIMIT 20
    `, [clientId]);
}

// ─── Save bidding recommendation ───────────────────────────────────────────
async function saveBiddingRecommendation({
    clientId,
    campaignName,
    phase,
    readiness,
    bidMode,
    targetCpa,
    cpaActual,
    ctr,
    canBudgetChange,
    recommendations
}) {
    return dbRun(`
        INSERT INTO bidding_recommendations (
            client_id, campaign_name, phase, readiness, bid_mode,
            target_cpa, cpa_actual, ctr, can_budget_change, recommendations
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        clientId, campaignName, phase, readiness, bidMode,
        targetCpa, cpaActual, ctr, canBudgetChange ? 1 : 0,
        JSON.stringify(recommendations)
    ]);
}

// ─── Determine campaign phase ───────────────────────────────────────────────
function determinePhase({ clicks, conversions, daysActive = 7 }) {
    if (clicks < 100) return { phase: PHASES.TESTING, readiness: 0.2 };
    if (clicks < 500 || conversions < 10) return { phase: PHASES.OPTIMIZING, readiness: 0.5 };
    if (conversions >= 20) return { phase: PHASES.SCALING, readiness: 0.8 };
    return { phase: PHASES.MAINTAINING, readiness: 0.95 };
}

// ─── Determine bidding strategy by phase ───────────────────────────────────
function getBiddingStrategyForPhase(phase, targetCpa = null, targetRoas = null) {
    switch (phase) {
        case PHASES.TESTING:
            return {
                type: BIDDING_STRATEGIES.MAXIMIZE_CONVERSIONS,
                settings: {
                    maximize_conversions: {
                        cpc_bid_ceiling_micros: 500000 // Rp500 max CPC
                    }
                }
            };
        case PHASES.OPTIMIZING:
            return {
                type: BIDDING_STRATEGIES.TARGET_CPA,
                settings: {
                    target_cpa: {
                        cpc_bid_ceiling_micros: targetCpa ? targetCpa * 1000000 : undefined,
                        target_cpa_micros: targetCpa ? targetCpa * 1000000 : undefined
                    }
                }
            };
        case PHASES.SCALING:
            return {
                type: BIDDING_STRATEGIES.TARGET_ROAS,
                settings: {
                    target_roas: {
                        target_roas: targetRoas || 3.0 // 300% ROAS
                    }
                }
            };
        case PHASES.MAINTAINING:
        default:
            return {
                type: BIDDING_STRATEGIES.MAXIMIZE_CONVERSIONS_VALUE,
                settings: {
                    maximize_conversions_value: {
                        target_return_on_ad_spend: targetRoas || 2.0
                    }
                }
            };
    }
}

// ─── Calculate device bid modifiers ─────────────────────────────────────────
function calculateDeviceBidModifiers(deviceData) {
    if (!deviceData || deviceData.length === 0) return null;

    const modifiers = {};
    const totals = { mobile: 0, desktop: 0, tablet: 0 };

    for (const d of deviceData) {
        const device = (d.device || '').toLowerCase();
        if (device.includes('mobile')) totals.mobile += d.conversions || 0;
        else if (device.includes('tablet')) totals.tablet += d.conversions || 0;
        else totals.desktop += d.conversions || 0;
    }

    const maxConv = Math.max(...Object.values(totals));
    if (maxConv === 0) return null;

    // Mobile: best converting = 0% (keep bid), others increase
    if (totals.mobile === maxConv) {
        modifiers.mobile = 0;      // Keep bid
        modifiers.tablet = -10;   // Reduce 10%
        modifiers.desktop = -20;  // Reduce 20%
    } else if (totals.desktop === maxConv) {
        modifiers.mobile = 30;    // Increase 30%
        modifiers.tablet = 10;  // Increase 10%
        modifiers.desktop = 0;   // Keep bid
    } else {
        modifiers.mobile = 10;
        modifiers.tablet = 0;
        modifiers.desktop = 10;
    }

    return modifiers;
}

// ─── Calculate geo bid modifiers ────────────────────────────────────────────
function calculateGeoBidModifiers(geoData) {
    if (!geoData || geoData.length === 0) return null;

    // Find top performing regions
    const sortedByConv = [...geoData].sort((a, b) => (b.conversions || 0) - (a.conversions || 0));
    const topRegions = sortedByConv.slice(0, 3).map(g => g.region);

    const modifiers = {};
    for (const g of geoData) {
        const isTop = topRegions.includes(g.region);
        modifiers[g.region] = isTop ? 0 : -15; // Reduce 15% for non-top regions
    }

    return modifiers;
}

// ─── Calculate dayparting schedule ──────────────────────────────────────────
function calculateDaypartingSchedule() {
    // Return ad schedule for peak hours based on typical B2B patterns
    return [
        { dayOfWeek: 'MONDAY', startHour: 9, endHour: 17 },
        { dayOfWeek: 'TUESDAY', startHour: 9, endHour: 17 },
        { dayOfWeek: 'WEDNESDAY', startHour: 9, endHour: 17 },
        { dayOfWeek: 'THURSDAY', startHour: 9, endHour: 17 },
        { dayOfWeek: 'FRIDAY', startHour: 9, endHour: 17 },
        // Evening focus for B2C
        { dayOfWeek: 'SATURDAY', startHour: 10, endHour: 20 },
        { dayOfWeek: 'SUNDAY', startHour: 10, endHour: 20 }
    ];
}

// ─── Google Ads API: Create Bidding Strategy ────────────────────────────────
// https://developers.google.com/google-ads/api/docs/bidding/samples
// Note: Uses adsApi.call directly for correct REST API format
async function createBiddingStrategy(customerId, { name, strategyType, settings }) {
    const cleanId = customerId.replace(/-/g, '');
    const response = await adsApi.call('google-ads', `v23/customers/${cleanId}/biddingStrategies:mutate`, 'POST', {
        operations: [{
            create: {
                name: name,
                [strategyType]: settings
            }
        }]
    });
    return response.results?.[0]?.resource_name;
}

// ─── Google Ads API: Update Campaign Bidding ────────────────────────────────
// Note: Uses adsApi.call directly for correct REST API format
async function setCampaignBiddingStrategy(customerId, campaignResourceName, biddingStrategyResourceName) {
    const cleanId = customerId.replace(/-/g, '');
    const response = await adsApi.call('google-ads', `v23/customers/${cleanId}/campaigns:mutate`, 'POST', {
        operations: [{
            update: {
                resource_name: campaignResourceName,
                bidding_strategy: biddingStrategyResourceName
            },
            update_mask: { paths: ['bidding_strategy'] }
        }]
    });
    return response;
}

// ─── Google Ads API: Set Bid Modifiers ─────────────────────────────────────
// Note: Uses adsApi.call directly for correct REST API format
async function setBidModifiers(customerId, campaignResourceName, modifiers) {
    const cleanId = customerId.replace(/-/g, '');
    // Device modifiers
    if (modifiers.devices) {
        for (const [device, modifier] of Object.entries(modifiers.devices)) {
            await adsApi.call('google-ads', `v23/customers/${cleanId}/campaignCriteria:mutate`, 'POST', {
                operations: [{
                    create: {
                        campaign: campaignResourceName,
                        criterion: {
                            device: { type: device.toUpperCase() },
                            bid_modifier: modifier
                        }
                    }
                }]
            });
        }
    }
}

// ─── Google Ads API: Set Ad Schedule (Dayparting) ──────────────────────────
// Note: Uses adsApi.call directly for correct REST API format
async function setAdSchedule(customerId, campaignResourceName, schedule) {
    const cleanId = customerId.replace(/-/g, '');
    for (const s of schedule) {
        await adsApi.call('google-ads', `v23/customers/${cleanId}/campaignCriteria:mutate`, 'POST', {
            operations: [{
                create: {
                    campaign: campaignResourceName,
                    criterion: {
                        ad_schedule: {
                            day_of_week: s.dayOfWeek.toUpperCase(),
                            start_hour: s.startHour,
                            end_hour: s.endHour
                        }
                    }
                }
            }]
        });
    }
}

// ─── Google Ads API: Get Campaign Bidding Info ──────────────────────────────
async function getCampaignBiddingInfo(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.bidding_strategy,
               campaign.bidding_strategy_type
        FROM campaign
        WHERE campaign.status != 'REMOVED'
    `;
    return adsApi.query(customerId, query);
}

// ─── Main: Analyze and recommend bidding for a client ────────────────────────
async function analyzeClientBidding(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    // Get target CPA from app_settings if available
    let targetCpa = null;
    try {
        const settings = await dbGet(`
            SELECT target_cpa FROM app_settings
            WHERE client_id = ? LIMIT 1
        `, [client_id]);
        targetCpa = settings?.target_cpa || 50000; // Default Rp50k
    } catch (_) {
        targetCpa = 50000;
    }

    console.log(`\n[BiddingStrategy] Analyzing ${nama}...`);

    const campaigns = await getCampaignPerformance(client_id);
    if (campaigns.length === 0) {
        console.log(`[BiddingStrategy] No campaign data for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_data' };
    }

    const results = {
        clientId: client_id,
        clientName: nama,
        campaigns: []
    };

    for (const campaign of campaigns) {
        const { clicks, conversions, spend } = campaign;
        const cpa = conversions > 0 ? spend / conversions : 0;
        const ctr = campaign.impressions > 0 ? (clicks / campaign.impressions) * 100 : 0;

        // Determine phase
        const { phase, readiness } = determinePhase({ clicks, conversions });

        // Get recommended strategy
        const strategy = getBiddingStrategyForPhase(phase, targetCpa, null);

        // Calculate device modifiers
        const deviceData = await getDeviceBreakdown(client_id);
        const deviceModifiers = calculateDeviceBidModifiers(deviceData);

        // Calculate geo modifiers
        const geoData = await getGeoBreakdown(client_id);
        const geoModifiers = calculateGeoBidModifiers(geoData);

        // Calculate dayparting
        const dayparting = calculateDaypartingSchedule();

        const recommendation = {
            campaignName: campaign.campaign_name,
            phase,
            readiness,
            currentCpa: cpa,
            targetCpa: targetCpa,
            recommendedStrategy: strategy.type,
            deviceModifiers,
            geoModifiers,
            dayparting,
            canBudgetChange: phase === PHASES.TESTING || phase === PHASES.OPTIMIZING,
            confidence: readiness
        };

        // Save to DB
        if (!dryRun) {
            await saveBiddingRecommendation({
                clientId: client_id,
                campaignName: campaign.campaign_name,
                phase,
                readiness,
                bidMode: strategy.type,
                targetCpa: targetCpa,
                cpaActual: cpa,
                ctr,
                canBudgetChange: recommendation.canBudgetChange,
                recommendations: recommendation
            });
        }

        console.log(`[BiddingStrategy] ${campaign.campaign_name}:`);
        console.log(`  Phase: ${phase} (${(readiness * 100).toFixed(0)}% ready)`);
        console.log(`  CPA: Rp${Math.round(cpa)} / Target: Rp${targetCpa || 'N/A'}`);
        console.log(`  Strategy: ${strategy.type}`);

        results.campaigns.push(recommendation);
    }

    // Log notification
    if (!dryRun) {
        await logNotification({
            clientId: client_id,
            clientName: nama,
            notificationType: NOTIF_TYPES.INFO,
            level: LEVELS.INFO,
            title: `Bidding Strategy Analyzed - ${results.campaigns.length} campaigns`,
            message: `Analyzed bidding strategies for ${nama}: ${results.campaigns.length} campaigns`,
            data: { campaigns: results.campaigns.length },
            sourceScript: 'google-ads-bidding-strategy'
        });
    }

    return results;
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
    console.log(`[BiddingStrategy] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[BiddingStrategy] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await analyzeClientBidding(client, options);
            results.push(result);
        }

        console.log('\n========== BIDDING STRATEGY SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            for (const c of r.campaigns || []) {
                console.log(`  ${c.campaignName}: ${c.phase} → ${c.recommendedStrategy}`);
            }
        }

        return results;
    } finally {
        closeDb();
    }
}

module.exports = {
    analyzeClientBidding,
    determinePhase,
    getBiddingStrategyForPhase,
    calculateDeviceBidModifiers,
    calculateGeoBidModifiers,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('google-ads-bidding-strategy', 'success').catch(() => {});
            console.log('\n[BiddingStrategy] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('google-ads-bidding-strategy', 'error', e.message).catch(() => {});
            console.error('[BiddingStrategy] Error:', e.message); process.exit(1);
        });
}
