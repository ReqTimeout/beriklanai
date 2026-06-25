#!/usr/bin/env node
'use strict';

/**
 * conversion-optimizer.js
 * Conversion Rate Optimizer
 *
 * Analyzes conversion data to identify:
 * 1. Best/worst performing keywords by CVR
 * 2. Device and location conversion patterns
 * 3. Time-of-day conversion patterns
 * 4. Landing page performance correlation
 * 5. Bid adjustments to improve CVR
 *
 * Output: Recommendations to strategy_action_queue
 *
 * Usage: node conversion-optimizer.js [--client-id X] [--dry-run]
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

// ─── Get Keyword CVR Analysis ──────────────────────────────────────────────
async function getKeywordCvrAnalysis(clientId) {
    return dbAll(`
        SELECT
            search_term as keyword_text,
            campaign_name,
            SUM(clicks) as clicks,
            SUM(impressions) as impressions,
            SUM(conversions) as conversions,
            SUM(spend) as spend,
            CASE WHEN SUM(clicks) > 0
                 THEN CAST(SUM(conversions) AS FLOAT) / SUM(clicks) * 100
                 ELSE 0 END as cvr,
            CASE WHEN SUM(conversions) > 0
                 THEN SUM(spend) / SUM(conversions)
                 ELSE 0 END as cpa
        FROM ads_search_terms
        WHERE client_id = ?
          AND clicks > 0
          AND DATE(timestamp) >= DATE('now', '-14 days')
        GROUP BY keyword_text, campaign_name
        HAVING SUM(clicks) >= 10
        ORDER BY cvr DESC
    `, [clientId]);
}

// ─── Get Device CVR Analysis ────────────────────────────────────────────────
async function getDeviceCvrAnalysis(clientId) {
    return dbAll(`
        SELECT
            device,
            SUM(clicks) as clicks,
            SUM(conversions) as conversions,
            SUM(spend) as spend,
            CASE WHEN SUM(clicks) > 0
                 THEN CAST(SUM(conversions) AS FLOAT) / SUM(clicks) * 100
                 ELSE 0 END as cvr
        FROM ads_device_breakdown
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-14 days')
        GROUP BY device
        HAVING SUM(clicks) >= 10
        ORDER BY cvr DESC
    `, [clientId]);
}

// ─── Get Geo CVR Analysis ─────────────────────────────────────────────────
async function getGeoCvrAnalysis(clientId) {
    return dbAll(`
        SELECT
            region,
            SUM(clicks) as clicks,
            SUM(conversions) as conversions,
            SUM(spend) as spend,
            CASE WHEN SUM(clicks) > 0
                 THEN CAST(SUM(conversions) AS FLOAT) / SUM(clicks) * 100
                 ELSE 0 END as cvr
        FROM ads_geo_breakdown
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-14 days')
        GROUP BY region
        HAVING SUM(clicks) >= 10
        ORDER BY cvr DESC
    `, [clientId]);
}

// ─── Get Hourly CVR Analysis ───────────────────────────────────────────────
async function getHourlyCvrAnalysis(clientId) {
    return dbAll(`
        SELECT
            strftime('%H', timestamp) as hour,
            SUM(clicks) as clicks,
            SUM(conversions) as conversions,
            CASE WHEN SUM(clicks) > 0
                 THEN CAST(SUM(conversions) AS FLOAT) / SUM(clicks) * 100
                 ELSE 0 END as cvr
        FROM ads_snapshots
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-14 days')
        GROUP BY hour
        ORDER BY cvr DESC
    `, [clientId]);
}

// ─── Get Ad Group CVR ─────────────────────────────────────────────────────
async function getAdGroupCvr(clientId) {
    return dbAll(`
        SELECT
            campaign_name,
            ad_group_name,
            SUM(clicks) as clicks,
            SUM(conversions) as conversions,
            SUM(spend) as spend,
            CASE WHEN SUM(clicks) > 0
                 THEN CAST(SUM(conversions) AS FLOAT) / SUM(clicks) * 100
                 ELSE 0 END as cvr
        FROM ads_snapshots
        WHERE client_id = ?
          AND DATE(timestamp) >= DATE('now', '-14 days')
        GROUP BY campaign_name, ad_group_name
        HAVING SUM(clicks) >= 20
        ORDER BY cvr ASC
    `, [clientId]);
}

// ─── Save CVR Recommendation ───────────────────────────────────────────────
async function saveRecommendation({ clientId, recommendationType, target, currentValue, recommendedValue, reason, priority }) {
    return dbRun(`
        INSERT INTO conversion_recommendations (
            client_id, recommendation_type, target,
            current_value, recommended_value, reason, priority, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
    `, [clientId, recommendationType, target, currentValue, recommendedValue, reason, priority]);
}

// ─── Calculate bid modifiers based on CVR data ─────────────────────────────
function calculateBidModifier(currentCvr, bestCvr) {
    if (bestCvr === 0) return 0;
    const ratio = currentCvr / bestCvr;
    // If CVR is 50% of best, reduce bid by 25%
    // If CVR is 75% of best, reduce bid by 12%
    // If CVR is equal/better than best, increase by 10%
    if (ratio >= 1.0) return 0.10; // +10%
    if (ratio >= 0.75) return -0.12; // -12%
    if (ratio >= 0.5) return -0.25; // -25%
    return -0.40; // -40%
}

// ─── Main: Optimize conversion for a client ────────────────────────────────
async function optimizeForClient(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    if (!google_ads_customer_id) {
        console.log(`[CVR] No Google Ads ID for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_ads_id' };
    }

    console.log(`\n[CVR] Analyzing ${nama}...`);

    try {
        // Get all CVR analyses
        const [keywords, devices, geos, hours, adGroups] = await Promise.all([
            getKeywordCvrAnalysis(client_id),
            getDeviceCvrAnalysis(client_id),
            getGeoCvrAnalysis(client_id),
            getHourlyCvrAnalysis(client_id),
            getAdGroupCvr(client_id)
        ]);

        const recommendations = [];

        // 1. Keyword recommendations
        const topKeywords = keywords.slice(0, 5);
        const worstKeywords = keywords.filter(k => k.cvr < (topKeywords[0]?.cvr || 0) * 0.3).slice(0, 5);

        for (const kw of worstKeywords) {
            recommendations.push({
                type: 'keyword_cvr',
                target: kw.keyword_text,
                campaign: kw.campaign_name,
                currentCvr: kw.cvr.toFixed(2),
                currentCpa: Math.round(kw.cpa),
                action: 'reduce_bid',
                reason: `Low CVR ${kw.cvr.toFixed(2)}% vs best ${(topKeywords[0]?.cvr || 0).toFixed(2)}%`
            });
        }

        // 2. Device recommendations
        if (devices.length > 1) {
            const bestDevice = devices[0];
            const worstDevice = devices[devices.length - 1];

            if (bestDevice.device !== worstDevice.device) {
                const modifier = calculateBidModifier(worstDevice.cvr, bestDevice.cvr);
                recommendations.push({
                    type: 'device_bid',
                    target: worstDevice.device,
                    bestDevice: bestDevice.device,
                    currentCvr: worstDevice.cvr.toFixed(2),
                    bestCvr: bestDevice.cvr.toFixed(2),
                    modifier: modifier,
                    action: modifier > 0 ? 'increase_bid' : 'decrease_bid',
                    reason: `${worstDevice.device} CVR ${worstDevice.cvr.toFixed(2)}% vs ${bestDevice.device} ${bestDevice.cvr.toFixed(2)}%`
                });
            }
        }

        // 3. Geo recommendations
        if (geos.length > 1) {
            const bestGeo = geos[0];
            const worstGeos = geos.filter(g => g.cvr < bestGeo.cvr * 0.5).slice(0, 3);

            for (const geo of worstGeos) {
                recommendations.push({
                    type: 'geo_exclusion',
                    target: geo.region,
                    currentCvr: geo.cvr.toFixed(2),
                    bestCvr: bestGeo.cvr.toFixed(2),
                    action: 'reduce_bid_or_exclude',
                    reason: `Low CVR ${geo.cvr.toFixed(2)}% in ${geo.region}`
                });
            }
        }

        // 4. Time recommendations
        if (hours.length > 0) {
            const peakHours = hours.slice(0, 2);
            const offHours = hours.filter(h => h.cvr < (peakHours[0]?.cvr || 0) * 0.3);

            if (offHours.length > 0) {
                recommendations.push({
                    type: 'dayparting',
                    target: 'off_peak_hours',
                    offHours: offHours.map(h => h.hour).join(', '),
                    peakHours: peakHours.map(h => h.hour).join(', '),
                    action: 'schedule_reduction',
                    reason: `Off-hours ${offHours[0]?.hour}:00 CVR ${offHours[0]?.cvr.toFixed(2)}% vs peak ${peakHours[0]?.hour}:00 CVR ${peakHours[0]?.cvr.toFixed(2)}%`
                });
            }
        }

        // 5. Ad group recommendations
        const worstAdGroups = adGroups.slice(0, 3);
        for (const ag of worstAdGroups) {
            recommendations.push({
                type: 'ad_group_review',
                target: `${ag.campaign_name} > ${ag.ad_group_name}`,
                currentCvr: ag.cvr.toFixed(2),
                currentCpa: Math.round(ag.cpa),
                action: 'pause_or_optimize',
                reason: `Low CVR ${ag.cvr.toFixed(2)}%, CPA Rp ${Math.round(ag.cpa)}`
            });
        }

        // Save recommendations
        for (const rec of recommendations) {
            if (!dryRun) {
                await saveRecommendation({
                    clientId: client_id,
                    recommendationType: rec.type,
                    target: rec.target,
                    currentValue: rec.currentCvr || rec.modifier || '',
                    recommendedValue: rec.action,
                    reason: rec.reason,
                    priority: rec.type.includes('keyword') ? 'high' : 'medium'
                });
            }
        }

        // Log notification
        if (!dryRun && recommendations.length > 0) {
            await logNotification({
                clientId: client_id,
                clientName: nama,
                notificationType: NOTIF_TYPES.INFO,
                level: LEVELS.INFO,
                title: `CVR Optimization - ${nama}`,
                message: `${recommendations.length} CVR recommendations generated`,
                data: { recommendations: recommendations.length },
                sourceScript: 'conversion-optimizer'
            });
        }

        console.log(`[CVR] ${nama}: ${recommendations.length} recommendations`);
        console.log(`[CVR]   Keywords: ${keywords.length}, Devices: ${devices.length}, Geos: ${geos.length}`);

        return {
            clientId: client_id,
            clientName: nama,
            status: 'success',
            recommendations: recommendations.length,
            details: recommendations
        };

    } catch (err) {
        console.error(`[CVR] Error for ${nama}: ${err.message}`);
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
    console.log(`[CVR] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[CVR] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await optimizeForClient(client, options);
            results.push(result);
        }

        console.log('\n========== CVR OPTIMIZATION SUMMARY ==========');
        let totalRecs = 0;
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            if (r.recommendations !== undefined) {
                console.log(`  Recommendations: ${r.recommendations}`);
                totalRecs += r.recommendations;
            }
            if (r.error) console.log(`  Error: ${r.error}`);
        }
        console.log(`\nTotal recommendations: ${totalRecs}`);

        return results;
    } finally {
        closeDb();
    }
}

module.exports = {
    optimizeForClient,
    getKeywordCvrAnalysis,
    getDeviceCvrAnalysis,
    getGeoCvrAnalysis,
    getHourlyCvrAnalysis,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('conversion-optimizer', 'success').catch(() => {});
            console.log('\n[CVR] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('conversion-optimizer', 'error', e.message).catch(() => {});
            console.error('[CVR] Error:', e.message); process.exit(1);
        });
}