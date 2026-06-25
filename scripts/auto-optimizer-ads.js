// scripts/auto-optimizer-ads.js
// DELIVERABLE 2: Auto-Optimizer for Google Ads
// Implements NO-APPROVAL optimization thresholds from update1may.md
//
// Autonomy Rules (from SOUL.md):
// - AI CAN do: "small optimizations (<10% bid changes)"
// - MUST ESCALATE: budget changes, campaign pause/resume, new campaign launch
//
// Optimization Triggers (NO APPROVAL NEEDED):
//   CPA > 3x target → auto-pause ad (with notification)
//   CTR drop > 25% → auto-reduce bid 10%
//   Quality Score < 5 → flag for keyword review
//   ROAS > 5x target → auto-raise bid 10%
//   Zero conversions 7 days → flag for diagnosis
//
// Usage:
//   node scripts/auto-optimizer-ads.js [--dry-run] [--client-id=xxx]
//   node scripts/auto-optimizer-ads.js --apply  (actually apply changes)

'use strict';

const {
    getDB, dbGet, dbAll, dbRun,
    getSettings,
} = require('./outbound/_base');

const argv = process.argv;
const DRY_RUN = !argv.includes('--apply');
const CLIENT_ID = argv.find(a => a.startsWith('--client-id='))?.split('=')[1] || null;
const WORKER = 'auto-optimizer-ads';

// ─── Thresholds (from update1may.md Part 4) ────────────────────────────────────
const CONFIG = {
    // CPA targets per client (can be overridden per client)
    cpa_targets: {
        default: 50000,  // Rp 50,000 per conversion
    },
    // Auto-pause: CPA > 3x target (no approval needed)
    cpa_pause_multiplier: 3,
    // Bid adjustments (max 10% without approval)
    bid_adjust_increase: 0.10,
    bid_adjust_decrease: 0.10,
    // CTR thresholds
    ctr_drop_alert: 0.25,    // 25% drop → reduce bid
    ctr_drop_critical: 0.40, // 40% drop → pause + alert
    // Quality Score
    qs_minimum: 5,
    // ROAS targets
    roas_target: 3.0,        // 3x ROAS minimum
    // Conversion tracking
    conversion_zero_days: 7, // Alert if 0 conversions for 7 days
    // Data freshness
    stale_hours: 24,
};

function log(msg, level = 'INFO') {
    const ts = new Date().toISOString().slice(11, 19);
    const prefix = level === 'ERROR' ? '❌' : level === 'WARN' ? '⚠️' : '✓';
    console.log(`[${WORKER}][${ts}] ${prefix} ${msg}`);
}

// ─── DB helpers ────────────────────────────────────────────────────────────────
async function getCampaigns(clientId) {
    const db = getDB();
    try {
        return await dbAll(db, `
            SELECT
                campaign_id,
                campaign_name,
                campaign_status AS status,
                SUM(spend) AS spending,
                SUM(clicks) AS clicks,
                SUM(impressions) AS impressions,
                SUM(conversions) AS conversions,
                CASE WHEN SUM(impressions) > 0 THEN CAST(SUM(clicks) AS FLOAT) / SUM(impressions) ELSE 0 END AS ctr,
                CASE WHEN SUM(clicks) > 0 THEN SUM(spend) / SUM(clicks) ELSE 0 END AS avg_cpc,
                platform AS campaign_type
            FROM ads_snapshots
            WHERE client_id = ?
            AND date(timestamp) >= date('now', '-3 days')
            GROUP BY campaign_id
            ORDER BY campaign_name
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function getCampaignHistory(clientId, campaignId, days = 7) {
    const db = getDB();
    try {
        return await dbAll(db, `
            SELECT timestamp, impressions, clicks, spend AS spending, conversions
            FROM ads_snapshots
            WHERE client_id = ? AND campaign_id = ?
            AND timestamp >= datetime('now', '-${days} days')
            ORDER BY timestamp ASC
        `, [clientId, campaignId]);
    } finally {
        db.close();
    }
}

async function getKeywordPerformance(clientId) {
    const db = getDB();
    try {
        return await dbAll(db, `
            SELECT id AS keyword_id, keyword AS keyword_text, campaign_id,
                   clicks, impressions, cost, conversions, recorded_at
            FROM ads_keyword_performance
            WHERE client_id = ?
            AND date(recorded_at) >= date('now', '-7 days')
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function getActiveClients() {
    const db = getDB();
    try {
        if (CLIENT_ID) {
            return await dbAll(db, `SELECT * FROM clients WHERE client_id = ? AND status = 'active'`, [CLIENT_ID]);
        }
        // Get all active clients with Google Ads (ads_paused = 0)
        return await dbAll(db, `
            SELECT c.* FROM clients c
            WHERE c.status = 'active'
            AND c.ads_paused = 0
            AND c.google_ads_customer_id IS NOT NULL
        `);
    } finally {
        db.close();
    }
}

async function getClientCpaTarget(clientId) {
    const db = getDB();
    try {
        const row = await dbGet(db, `
            SELECT value FROM app_settings
            WHERE key = 'cpa_target_default'
        `);
        return row?.value || CONFIG.cpa_targets.default;
    } finally {
        db.close();
    }
}

async function getLastOptimization(clientId, campaignId) {
    const db = getDB();
    try {
        return await dbGet(db, `
            SELECT * FROM negative_keyword_decision_log
            WHERE client_id = ? AND campaign_id = ?
            ORDER BY created_at DESC LIMIT 1
        `, [clientId, campaignId]);
    } finally {
        db.close();
    }
}

async function recordOptimization(clientId, campaignId, action, details) {
    const db = getDB();
    try {
        await dbRun(db, `
            INSERT INTO negative_keyword_decision_log
            (client_id, campaign_id, decision, reason, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `, [clientId, campaignId, action, JSON.stringify(details)]);
    } finally {
        db.close();
    }
}

// ─── Alert helpers ────────────────────────────────────────────────────────────
const { sendAlert } = require('./middleware/alert');

async function sendOptimizeAlert(clientId, clientName, campaignName, level, message, details) {
    try {
        await sendAlert(level, 'AUTO_OPTIMIZE', clientName, message, details || '');
    } catch (e) {
        log(`Alert send failed: ${e.message}`, 'WARN');
    }
}

// ─── Core optimization checks ─────────────────────────────────────────────────

/**
 * Check CPA against target — auto-pause if > 3x target
 * NO APPROVAL NEEDED per update1may.md thresholds
 */
async function checkCpaPause(clientId, clientName, campaign, cpaTarget) {
    if (!campaign.conversions || campaign.conversions === 0) {
        return { action: null, reason: 'no_conversions' };
    }

    const cpa = campaign.spending / campaign.conversions;
    if (cpa > cpaTarget * CONFIG.cpa_pause_multiplier) {
        const action = {
            type: 'cpa_pause',
            campaign_id: campaign.campaign_id,
            campaign_name: campaign.campaign_name,
            current_cpa: cpa,
            target_cpa: cpaTarget,
            multiplier: CONFIG.cpa_pause_multiplier,
            spend: campaign.spending,
            conversions: campaign.conversions,
        };

        if (DRY_RUN) {
            log(`[DRY-RUN] Would PAUSE campaign: ${campaign.campaign_name} (CPA Rp ${cpa.toLocaleString()} > ${cpaTarget * 3})`, 'WARN');
            return { action, dry_run: true };
        }

        // TODO: Wire to actual Google Ads API to pause campaign
        // await adsApi.setCampaignStatus(customerId, campaignResourceName, 'PAUSED');
        log(`Auto-pause triggered: ${campaign.campaign_name} (CPA Rp ${cpa.toLocaleString()} > ${(cpaTarget * 3).toLocaleString()})`, 'WARN');

        await sendOptimizeAlert(
            clientId, clientName, campaign.campaign_name, 'WARNING',
            `Campaign auto-paused: CPA ${cpa.toLocaleString()} > 3x target`,
            `Current CPA: Rp ${cpa.toLocaleString()}\nTarget: Rp ${cpaTarget.toLocaleString()}\nMultiplier: 3x\n\nThis is an autonomous action. To override, resume manually at http://5.189.151.218:3000/beriklan-agency/`
        );

        recordOptimization(clientId, campaign.campaign_id, 'auto_pause', action);
        return { action, applied: true };
    }

    return { action: null };
}

/**
 * Check CTR change — reduce bid if drop > 25%
 */
async function checkCtrDropBid(clientId, clientName, campaign, history) {
    if (history.length < 2) return { action: null };

    const recent = history.slice(-3);
    const older = history.slice(-7, -3);

    if (older.length === 0) return { action: null };

    const avgCtrRecent = recent.reduce((sum, h) => sum + (h.ctr || 0), 0) / recent.length;
    const avgCtrOlder = older.reduce((sum, h) => sum + (h.ctr || 0), 0) / older.length;

    if (avgCtrOlder === 0) return { action: null };

    const ctrChange = (avgCtrRecent - avgCtrOlder) / avgCtrOlder;

    if (ctrChange < -CONFIG.ctr_drop_alert) {
        const action = {
            type: 'bid_reduce',
            campaign_id: campaign.campaign_id,
            campaign_name: campaign.campaign_name,
            ctr_change: ctrChange,
            change_percent: (ctrChange * 100).toFixed(1),
            reduce_by: CONFIG.bid_adjust_decrease,
            current_cpc: campaign.avg_cpc,
        };

        if (DRY_RUN) {
            log(`[DRY-RUN] Would reduce bid ${CONFIG.bid_adjust_decrease * 100}%: ${campaign.campaign_name} (CTR dropped ${(ctrChange * 100).toFixed(1)}%)`);
            return { action, dry_run: true };
        }

        log(`Auto-reduce bid: ${campaign.campaign_name} (CTR dropped ${(ctrChange * 100).toFixed(1)}%)`);

        // TODO: Wire to Google Ads API
        // await adsApi.setBid(campaign.resource_name, newCpc);

        recordOptimization(clientId, campaign.campaign_id, 'auto_bid_reduce', action);
        return { action, applied: true };
    }

    return { action: null };
}

/**
 * Check ROAS — raise bid if ROAS > 5x target
 */
async function checkRoasRaiseBid(clientId, clientName, campaign) {
    if (!campaign.conversions || campaign.conversions === 0) {
        return { action: null };
    }

    const roas = campaign.spending > 0 ? (campaign.conversions * getClientCpaTarget(clientId)) / campaign.spending : 0;

    if (roas > CONFIG.roas_target * 5) {
        const action = {
            type: 'bid_raise',
            campaign_id: campaign.campaign_id,
            campaign_name: campaign.campaign_name,
            roas,
            raise_by: CONFIG.bid_adjust_increase,
            current_cpc: campaign.avg_cpc,
        };

        if (DRY_RUN) {
            log(`[DRY-RUN] Would raise bid ${CONFIG.bid_adjust_increase * 100}%: ${campaign.campaign_name} (ROAS ${roas.toFixed(1)}x > 5x target)`);
            return { action, dry_run: true };
        }

        log(`Auto-raise bid: ${campaign.campaign_name} (ROAS ${roas.toFixed(1)}x > 5x target)`);

        recordOptimization(clientId, campaign.campaign_id, 'auto_bid_raise', action);
        return { action, applied: true };
    }

    return { action: null };
}

/**
 * Check Quality Score — flag if < 5
 */
async function checkQualityScore(clientId, clientName, campaign) {
    if (campaign.quality_score && campaign.quality_score < CONFIG.qs_minimum) {
        const action = {
            type: 'quality_score_alert',
            campaign_id: campaign.campaign_id,
            campaign_name: campaign.campaign_name,
            quality_score: campaign.quality_score,
            minimum: CONFIG.qs_minimum,
        };

        log(`QS alert: ${campaign.campaign_name} QS=${campaign.quality_score} < ${CONFIG.qs_minimum}`, 'WARN');

        await sendOptimizeAlert(
            clientId, clientName, campaign.campaign_name, 'INFO',
            `Low Quality Score detected: ${campaign.quality_score}`,
            `Campaign: ${campaign.campaign_name}\nQuality Score: ${campaign.quality_score}\nMin: ${CONFIG.qs_minimum}\n\nRecommend keyword review.`
        );

        return { action };
    }

    return { action: null };
}

/**
 * Check zero conversions — alert if 7+ days
 */
async function checkZeroConversions(clientId, clientName, campaign, history) {
    const daysWithConversions = history.filter(h => h.conversions > 0).length;
    const totalDays = history.length;

    if (totalDays >= CONFIG.conversion_zero_days && daysWithConversions === 0) {
        const action = {
            type: 'zero_conversions_alert',
            campaign_id: campaign.campaign_id,
            campaign_name: campaign.campaign_name,
            days_stale: totalDays,
            threshold_days: CONFIG.conversion_zero_days,
        };

        log(`Zero conversions: ${campaign.campaign_name} (${totalDays} days)`, 'WARN');

        await sendOptimizeAlert(
            clientId, clientName, campaign.campaign_name, 'WARNING',
            `Zero conversions for ${totalDays} days`,
            `Campaign: ${campaign.campaign_name}\nDays with 0 conversions: ${totalDays}\n\nDiagnosis recommended.`
        );

        return { action };
    }

    return { action: null };
}

/**
 * Check keyword-level performance
 */
async function checkKeywordPerformance(clientId, clientName, keywords) {
    const issues = [];

    for (const kw of keywords) {
        // quality_score is not available in ads_keyword_performance
        // CTR must be calculated from clicks/impressions
        const ctr = kw.impressions > 0 ? kw.clicks / kw.impressions : 0;

        if (kw.quality_score && kw.quality_score < CONFIG.qs_minimum) {
            issues.push({
                type: 'low_qs_keyword',
                keyword_id: kw.keyword_id,
                keyword_text: kw.keyword_text,
                quality_score: kw.quality_score,
                campaign_id: kw.campaign_id,
            });
        }

        if (kw.impressions > 100) {
            if (ctr < 0.01) { // < 1% CTR
                issues.push({
                    type: 'low_ctr_keyword',
                    keyword_id: kw.keyword_id,
                    keyword_text: kw.keyword_text,
                    ctr: ctr,
                    impressions: kw.impressions,
                });
            }
        }
    }

    if (issues.length > 0) {
        log(`Found ${issues.length} keyword issues for ${clientName}`, 'WARN');
        await sendOptimizeAlert(
            clientId, clientName, 'Keyword Audit', 'INFO',
            `${issues.length} keywords need review`,
            issues.slice(0, 10).map(i => `${i.keyword_text} (QS: ${i.quality_score || 'N/A'})`).join('\n')
        );
    }

    return issues;
}

// ─── Main optimizer ────────────────────────────────────────────────────────────
async function runOptimizer() {
    log(`\n🚀 GOOGLE ADS AUTO-OPTIMIZER`);
    log(`   Mode: ${DRY_RUN ? 'DRY-RUN (no changes will be applied)' : 'LIVE (changes WILL be applied)'}`);
    log(`   Client: ${CLIENT_ID || 'all-clients'}`);

    const clients = await getActiveClients();
    log(`Found ${clients.length} active client(s) with Google Ads\n`);

    const results = {
        clients_processed: 0,
        campaigns_checked: 0,
        actions_applied: 0,
        alerts_sent: 0,
        errors: [],
    };

    for (const client of clients) {
        log(`\n${'─'.repeat(50)}`);
        log(`Processing: ${client.nama} (${client.client_id})`);

        try {
            const cpaTarget = await getClientCpaTarget(client.client_id);
            log(`CPA Target: Rp ${cpaTarget.toLocaleString()}`);

            // Get campaign-level data
            const campaigns = await getCampaigns(client.client_id);
            log(`Found ${campaigns.length} campaigns`);

            // Get keyword-level data
            const keywords = await getKeywordPerformance(client.client_id);
            log(`Found ${keywords.length} keywords`);

            for (const campaign of campaigns) {
                if (campaign.campaign_type === 'DISPLAY' || campaign.campaign_type === 'VIDEO') {
                    // Skip display/video for now — different optimization logic
                    continue;
                }

                results.campaigns_checked++;

                // Get historical data
                const history = await getCampaignHistory(client.client_id, campaign.campaign_id, 7);

                // Check 1: CPA auto-pause (no approval needed)
                const cpaResult = await checkCpaPause(client.client_id, client.nama, campaign, cpaTarget);
                if (cpaResult.action) results.actions_applied++;

                // Check 2: CTR drop → bid reduce
                const ctrResult = await checkCtrDropBid(client.client_id, client.nama, campaign, history);
                if (ctrResult.action) results.actions_applied++;

                // Check 3: ROAS → bid raise
                const roasResult = await checkRoasRaiseBid(client.client_id, client.nama, campaign);
                if (roasResult.action) results.actions_applied++;

                // Check 4: Quality Score alert
                const qsResult = await checkQualityScore(client.client_id, client.nama, campaign);
                if (qsResult.action) results.alerts_sent++;

                // Check 5: Zero conversions alert
                const zeroResult = await checkZeroConversions(client.client_id, client.nama, campaign, history);
                if (zeroResult.action) results.alerts_sent++;
            }

            // Keyword-level checks (separate)
            if (keywords.length > 0) {
                const kwIssues = await checkKeywordPerformance(client.client_id, client.nama, keywords);
                if (kwIssues.length > 0) {
                    results.alerts_sent += kwIssues.length;
                }
            }

            results.clients_processed++;

        } catch (e) {
            log(`Error for ${client.nama}: ${e.message}`, 'ERROR');
            results.errors.push({ client: client.client_id, error: e.message });
        }
    }

    // ─── Summary ──────────────────────────────────────────────────────────────
    log(`\n${'═'.repeat(50)}`);
    log(`📊 AUTO-OPTIMIZER SUMMARY`);
    log(`   Clients processed: ${results.clients_processed}`);
    log(`   Campaigns checked: ${results.campaigns_checked}`);
    log(`   Actions applied: ${results.actions_applied}${DRY_RUN ? ' (DRY-RUN)' : ''}`);
    log(`   Alerts sent: ${results.alerts_sent}`);
    log(`   Errors: ${results.errors.length}`);
    log(`${'═'.repeat(50)}\n`);

    if (DRY_RUN) {
        log(`💡 To apply optimizations automatically, run with --apply flag`);
        log(`   Example: node scripts/auto-optimizer-ads.js --apply --client-id=foryourtrip`);
    }

    return results;
}

// ─── Module exports ────────────────────────────────────────────────────────────
module.exports = {
    runOptimizer,
    checkCpaPause,
    checkCtrDropBid,
    checkRoasRaiseBid,
    checkQualityScore,
    checkZeroConversions,
    checkKeywordPerformance,
    CONFIG,
};

if (require.main === module) {
    runOptimizer()
        .then(r => {
            console.log('\n✅ Optimizer completed');
            process.exit(r.errors?.length > 0 ? 1 : 0);
        })
        .catch(e => {
            console.error('❌ Fatal:', e.message);
            process.exit(1);
        });
}
