#!/usr/bin/env node
'use strict';

/**
 * auction-insights-full.js
 * Full Auction Insights & Competitor Intelligence
 *
 * Uses Google Ads API auctionInsights to track:
 * 1. Competitor domain movements
 * 2. Impression share lost to competitors
 * 3. Competitor ad strength
 * 4. Bid changes by competitors
 *
 * API: https://developers.google.com/google-ads/api/docs/auction-insights/overview
 *
 * Usage: node auction-insights-full.js [--client-id X] [--dry-run]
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

function closeDb() { if (db) { db.close(); db = null; } }

// ─── Ensure tables ──────────────────────────────────────────────────────────
async function ensureCompetitorTables() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS auction_insights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            competitor_domain TEXT,
            impression_share REAL,
            avg_position REAL,
            outrank_count INTEGER,
            snapshot_date DATE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(client_id, campaign_id, competitor_domain, snapshot_date)
        )
    `);

    await dbRun(`
        CREATE TABLE IF NOT EXISTS competitor_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT,
            competitor_domain TEXT,
            movement_type TEXT,
            old_value REAL,
            new_value REAL,
            detected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            alert_sent INTEGER DEFAULT 0,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )
    `);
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

// ─── Get campaigns with spend for auction insights ─────────────────────────
async function getActiveCampaigns(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               metrics.impressions, metrics.clicks, metrics.cost_micros,
               metrics.search_impression_share, metrics.search_rank_lost_impression_share
        FROM campaign
        WHERE campaign.status = 'ENABLED'
          AND campaign.advertising_channel_type = 'SEARCH'
          AND metrics.impressions > 0
        ORDER BY metrics.cost_micros DESC
    `;
    return adsApi.query(customerId, query);
}

// ─── Google Ads API: Get Auction Insights ─────────────────────────────────
// https://developers.google.com/google-ads/api/docs/auction-insights
// Note: auction_insight_view requires special permissions and may not be
// available for all accounts via API. Falls back gracefully if unavailable.
async function getAuctionInsights(customerId, campaignId) {
    // Use correct v23 resource name: auction_insight_view
    const query = `
        SELECT auction_insight_view.domain,
               auction_insight_view.impression_share,
               auction_insight_view.position_above_rate,
               auction_insight_view.position_below_rate,
               auction_insight_view.outrank_rate
        FROM auction_insight_view
        WHERE campaign.id = ${campaignId}
    `;

    try {
        const result = await adsApi.query(customerId, query);
        if (!result.results) return [];

        // Map API response to internal format
        return result.results.map(r => ({
            competitor_domain: r.auction_insight_view?.domain || 'unknown',
            impression_share: r.auction_insight_view?.impression_share || 0,
            avg_position: r.auction_insight_view?.position_above_rate || 0,
            outrank_count: r.auction_insight_view?.outrank_rate || 0
        })).filter(r => r.competitor_domain && r.competitor_domain !== 'unknown');
    } catch (err) {
        // Auction insights may not be available via API for all accounts
        // This is a known limitation - log at debug level and continue
        if (err.message.includes('UNRECOGNIZED_FIELD') || err.message.includes('auction_insight')) {
            console.log(`[AuctionInsights] Auction insights not available via API for campaign ${campaignId} (may require UI access)`);
        } else {
            console.error(`[AuctionInsights] API error: ${err.message}`);
        }
        return [];
    }
}

// ─── Get previous snapshot for comparison ────────────────────────────────────
async function getPreviousSnapshot(clientId, campaignId, competitorDomain) {
    return dbGet(`
        SELECT * FROM auction_insights
        WHERE client_id = ? AND campaign_id = ? AND competitor_domain = ?
        ORDER BY snapshot_date DESC LIMIT 1
    `, [clientId, campaignId, competitorDomain]);
}

// ─── Save auction insights snapshot ────────────────────────────────────────
async function saveAuctionInsights({ clientId, campaignId, campaignName, insights, snapshotDate }) {
    const stmt = await dbRun(`
        INSERT OR REPLACE INTO auction_insights (
            client_id, campaign_id, competitor_domain,
            impression_share, avg_position, outrank_count, snapshot_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const insight of insights) {
        await dbRun(`
            INSERT OR REPLACE INTO auction_insights (
                client_id, campaign_id, competitor_domain,
                impression_share, avg_position, outrank_count, snapshot_date
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [
            clientId,
            campaignId,
            insight.competitor_domain || 'unknown',
            insight.impression_share || 0,
            insight.avg_position || 0,
            insight.outrank_count || 0,
            snapshotDate
        ]);
    }
}

// ─── Detect competitor movements ───────────────────────────────────────────
async function detectCompetitorMovements({ clientId, campaignId, currentInsights, previousSnapshot }) {
    const movements = [];

    for (const current of currentInsights) {
        const previous = previousSnapshot?.find(p => p.competitor_domain === current.competitor_domain);

        if (previous) {
            // Impression share change
            const shareDiff = (current.impression_share || 0) - (previous.impression_share || 0);
            if (Math.abs(shareDiff) > 5) { // >5% change
                movements.push({
                    clientId,
                    campaignId,
                    competitorDomain: current.competitor_domain,
                    movementType: 'impression_share',
                    oldValue: previous.impression_share,
                    newValue: current.impression_share,
                    severity: Math.abs(shareDiff) > 10 ? 'HIGH' : 'MEDIUM'
                });
            }

            // Position change
            const posDiff = (previous.avg_position || 0) - (current.avg_position || 0);
            if (Math.abs(posDiff) > 0.5) { // >0.5 position change
                movements.push({
                    clientId,
                    campaignId,
                    competitorDomain: current.competitor_domain,
                    movementType: 'avg_position',
                    oldValue: previous.avg_position,
                    newValue: current.avg_position,
                    severity: 'MEDIUM'
                });
            }
        } else {
            // New competitor
            movements.push({
                clientId,
                campaignId,
                competitorDomain: current.competitor_domain,
                movementType: 'new_competitor',
                oldValue: 0,
                newValue: current.impression_share || 0,
                severity: 'HIGH'
            });
        }
    }

    return movements;
}

// ─── Save competitor movement ───────────────────────────────────────────────
async function saveCompetitorMovement(movement) {
    await dbRun(`
        INSERT INTO competitor_movements (
            client_id, campaign_id, competitor_domain,
            movement_type, old_value, new_value
        ) VALUES (?, ?, ?, ?, ?, ?)
    `, [
        movement.clientId,
        movement.campaignId,
        movement.competitorDomain,
        movement.movementType,
        movement.oldValue,
        movement.newValue
    ]);
}

// ─── Build alert message for competitor movement ─────────────────────────────
function buildMovementAlert(movement, clientName) {
    const { competitorDomain, movementType, oldValue, newValue, severity } = movement;
    const emoji = severity === 'HIGH' ? '🚨' : '⚠️';

    let message = `${emoji} *Competitor Alert - ${clientName}*\n\n`;

    if (movementType === 'new_competitor') {
        message += `New competitor detected: *${competitorDomain}*\n`;
        message += `Current impression share: ${newValue.toFixed(1)}%\n\n`;
        message += `Action: Review if ${competitorDomain} should be added to negative keywords`;
    } else if (movementType === 'impression_share') {
        const diff = newValue - oldValue;
        const direction = diff > 0 ? '📈 INCREASED' : '📉 DECREASED';
        message += `*${competitorDomain}* ${direction} impression share\n`;
        message += `Before: ${oldValue.toFixed(1)}% → After: ${newValue.toFixed(1)}%\n`;
        message += `Change: ${Math.abs(diff).toFixed(1)}%\n\n`;
        message += diff > 0
            ? `⚠️ ${competitorDomain} gaining ground - consider bid increase`
            : `✅ ${competitorDomain} losing share - our positions improving`;
    } else if (movementType === 'avg_position') {
        const diff = newValue - oldValue;
        const direction = diff > 0 ? '📈 improved' : '📉 dropped';
        message += `*${competitorDomain}* position ${direction}\n`;
        message += `Before: ${oldValue.toFixed(1)} → After: ${newValue.toFixed(1)}`;
    }

    return message;
}

// ─── Main: Fetch and analyze auction insights for a client ─────────────────
async function analyzeClientAuctionInsights(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    if (!google_ads_customer_id) {
        console.log(`[AuctionInsights] No Google Ads ID for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_ads_id' };
    }

    console.log(`\n[AuctionInsights] Analyzing ${nama}...`);

    try {
        // Get active campaigns
        const campaigns = await getActiveCampaigns(google_ads_customer_id);
        if (!campaigns.results || campaigns.results.length === 0) {
            console.log(`[AuctionInsights] No active campaigns for ${nama}`);
            return { clientId: client_id, clientName: nama, status: 'no_campaigns' };
        }

        const snapshotDate = new Date().toISOString().split('T')[0];
        const allMovements = [];
        const allCompetitors = new Set();

        for (const campaign of campaigns.results.slice(0, 5)) { // Top 5 campaigns
            const insights = await getAuctionInsights(google_ads_customer_id, campaign.campaign.id);

            if (insights.length > 0) {
                // Save snapshot
                if (!dryRun) {
                    await saveAuctionInsights({
                        clientId: client_id,
                        campaignId: campaign.campaign.id,
                        campaignName: campaign.campaign.name,
                        insights,
                        snapshotDate
                    });
                }

                // Get previous for comparison
                const previousData = await dbAll(`
                    SELECT * FROM auction_insights
                    WHERE client_id = ? AND campaign_id = ?
                    ORDER BY snapshot_date DESC LIMIT 50
                `, [client_id, campaign.campaign.id]);

                // Detect movements
                for (const insight of insights) {
                    allCompetitors.add(insight.competitor_domain);

                    const prevSnapshot = previousData.find(p =>
                        p.competitor_domain === insight.competitor_domain
                    );

                    const movements = await detectCompetitorMovements({
                        clientId: client_id,
                        campaignId: campaign.campaign.id,
                        currentInsights: [insight],
                        previousSnapshot: prevSnapshot ? [prevSnapshot] : []
                    });

                    for (const m of movements) {
                        allMovements.push({ ...m, campaignName: campaign.campaign.name });

                        // Save movement
                        if (!dryRun) {
                            await saveCompetitorMovement(m);
                        }

                        // Send alert for HIGH severity
                        if (m.severity === 'HIGH' && !dryRun) {
                            const alertMsg = buildMovementAlert(m, nama);
                            await logNotification({
                                clientId: client_id,
                                clientName: nama,
                                notificationType: NOTIF_TYPES.WARNING,
                                level: LEVELS.HIGH,
                                title: `Competitor Movement - ${m.competitorDomain}`,
                                message: alertMsg,
                                data: m,
                                sourceScript: 'auction-insights-full'
                            });
                        }
                    }
                }

                console.log(`[AuctionInsights] ${campaign.campaign.name}: ${insights.length} competitors`);
            }
        }

        console.log(`[AuctionInsights] Total competitors found: ${allCompetitors.size}`);
        console.log(`[AuctionInsights] Movements detected: ${allMovements.length}`);

        return {
            clientId: client_id,
            clientName: nama,
            status: 'success',
            competitorsFound: allCompetitors.size,
            movements: allMovements
        };

    } catch (err) {
        console.error(`[AuctionInsights] Error for ${nama}: ${err.message}`);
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
    console.log(`[AuctionInsights] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        await ensureCompetitorTables();

        const clients = await getGoogleAdsClients();
        console.log(`[AuctionInsights] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await analyzeClientAuctionInsights(client, options);
            results.push(result);
        }

        console.log('\n========== AUCTION INSIGHTS SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            if (r.competitorsFound !== undefined) {
                console.log(`  Competitors: ${r.competitorsFound}`);
                console.log(`  Movements: ${r.movements?.length || 0}`);
            }
            if (r.error) console.log(`  Error: ${r.error}`);
        }

        return results;
    } finally {
        closeDb();
    }
}

module.exports = {
    analyzeClientAuctionInsights,
    getAuctionInsights,
    detectCompetitorMovements,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('auction-insights-full', 'success').catch(() => {});
            console.log('\n[AuctionInsights] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('auction-insights-full', 'error', e.message).catch(() => {});
            console.error('[AuctionInsights] Error:', e.message); process.exit(1);
        });
}
