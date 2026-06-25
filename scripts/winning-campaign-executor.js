/**
 * winning-campaign-executor.js
 * 
 * Finds winning campaigns and executes optimizations WITHOUT budget change
 * 
 * Winning Formula: CONVERSION = (QUALITY_TRAFFIC × LP_CONVERSION) / COST
 * 
 * Actions:
 * - Level 1 (AUTO): Negative keywords, pause zero-conv keywords, bid ±10%
 * - Level 2 (APPROVAL): Bid changes >10%, new keywords, strategy changes
 * - Level 3 (BOSS): Budget changes, new campaigns, deletes
 * 
 * Usage:
 *   node scripts/winning-campaign-executor.js
 *   node scripts/winning-campaign-executor.js --client=client_1774638038094
 *   node scripts/winning-campaign-executor.js --dry-run
 */

require('dotenv').config({ override: true });
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MEMORY_TIERING = '/root/.openclaw/workspace/memory-tiering';

// Google Ads API
let adsApi = null;
try {
    const { GoogleAdsApi } = require('./middleware/skill-bridge');
    adsApi = new GoogleAdsApi();
} catch (e) {
    console.error('[WinningExecutor] GoogleAdsApi not available:', e.message);
}

// Config
const CONFIG = {
    MIN_CONVERSION_FOR_WINNING: 3,
    MAX_CPA_MULTIPLIER: 1.5,      // CPA can be 50% above target before action
    MIN_CLICKS_FOR_ZERO_CONV: 30, // Pause if 0 conv after 30+ clicks
    BID_ADJUSTMENT_PERCENT: 10,   // Auto-adjust bids within 10%
    QS_THRESHOLD: 7,              // Minimum QS for winning
    CTR_THRESHOLD: 0.02,          // Minimum 2% CTR for good ad
};

function db() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function parseArgs(argv) {
    const args = argv.slice(2);
    const options = { clientId: null, dryRun: false };
    for (const token of args) {
        if (token.startsWith('--client=')) options.clientId = token.slice(9);
        else if (token === '--dry-run') options.dryRun = true;
    }
    return options;
}

function getTargetCpa(clientId) {
    return new Promise((resolve, reject) => {
        const database = db();
        database.get(
            'SELECT kpi_targets FROM clients WHERE client_id = ?',
            [clientId],
            (err, row) => {
                if (err) return reject(err);
                try {
                    const targets = JSON.parse(row?.kpi_targets || '{}');
                    resolve(targets.target_cpa || targets.cpa || 50000);
                } catch {
                    resolve(50000);
                } finally {
                    database.close();
                }
            }
        );
    });
}

function getClients(clientId = null) {
    return new Promise((resolve, reject) => {
        const database = db();
        let sql = 'SELECT * FROM clients WHERE status = ? AND layanan LIKE ?';
        const params = ['active', '%google-ads%'];
        if (clientId) {
            sql += ' AND client_id = ?';
            params.push(clientId);
        }
        database.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows);
            database.close();
        });
    });
}

async function fetchCampaignData(customerId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status, campaign.bidding_strategy_type,
               metrics.cost_micros, metrics.impressions, metrics.clicks,
               metrics.ctr, metrics.conversions, metrics.average_cpc,
               metrics.conversions_value
        FROM campaign
        WHERE campaign.status IN ('ENABLED', 'PAUSED')
        AND segments.date DURING LAST_7_DAYS
    `;
    
    try {
        const result = await adsApi.query(customerId, query);
        return result.results || [];
    } catch (e) {
        console.error('[WinningExecutor] API Error:', e.message);
        return [];
    }
}

async function fetchKeywords(customerId, campaignId) {
    const query = `
        SELECT campaign.id, campaign.name, campaign.status,
               ad_group.id, ad_group.name,
               ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type,
               ad_group_criterion.status, ad_group_criterion.cpc_bid_micros,
               ad_group_criterion.quality_info.quality_score,
               metrics.impressions, metrics.clicks, metrics.ctr,
               metrics.conversions, metrics.cost_micros
        FROM keyword_view
        WHERE campaign.id = ${campaignId}
        AND ad_group_criterion.status IN ('ENABLED', 'PAUSED')
        AND segments.date DURING LAST_7_DAYS
    `;
    
    try {
        const result = await adsApi.query(customerId, query);
        return result.results || [];
    } catch (e) {
        console.error('[WinningExecutor] Keyword fetch error:', e.message);
        return [];
    }
}

function scoreCampaign(campaign, targetCpa) {
    const spend = (campaign.metrics?.costMicros || 0) / 1000000;
    const clicks = parseInt(campaign.metrics?.clicks || 0);
    const impressions = parseInt(campaign.metrics?.impressions || 0);
    const conversions = parseInt(campaign.metrics?.conversions || 0);
    const ctr = parseFloat(campaign.metrics?.ctr || 0);
    const cpa = conversions > 0 ? spend / conversions : 0;
    const biddingStrategy = campaign.campaign?.biddingStrategyType || 'UNKNOWN';
    
    let score = 0;
    let reasons = [];

    reasons.push(`Strategy: ${biddingStrategy}`);
    
    // CPA scoring (40%)
    if (conversions === 0 && spend > 0) {
        score -= 30;
        reasons.push('Zero conversions - wasteful');
    } else if (cpa > 0 && cpa <= targetCpa * 0.8) {
        score += 40;
        reasons.push(`Excellent CPA: Rp ${Math.round(cpa).toLocaleString()} (target: ${targetCpa.toLocaleString()})`);
    } else if (cpa > 0 && cpa <= targetCpa) {
        score += 30;
        reasons.push(`Good CPA: Rp ${Math.round(cpa).toLocaleString()}`);
    } else if (cpa > 0 && cpa <= targetCpa * 1.5) {
        score += 15;
        reasons.push(`Above target CPA: Rp ${Math.round(cpa).toLocaleString()}`);
    }
    
    // CTR scoring (30%)
    if (ctr > 0.05) {
        score += 30;
        reasons.push(`Excellent CTR: ${(ctr * 100).toFixed(1)}%`);
    } else if (ctr > 0.03) {
        score += 20;
        reasons.push(`Good CTR: ${(ctr * 100).toFixed(1)}%`);
    } else if (ctr > 0.01) {
        score += 10;
        reasons.push(`Low CTR: ${(ctr * 100).toFixed(1)}%`);
    } else {
        score -= 10;
        reasons.push(`Very low CTR: ${(ctr * 100).toFixed(1)}%`);
    }
    
    // Volume scoring (30%)
    if (conversions >= 10) {
        score += 30;
    } else if (conversions >= 5) {
        score += 20;
    } else if (conversions >= 1) {
        score += 10;
    }
    
    // Strategy & Phase Awareness
    if (biddingStrategy === 'TARGET_CPA' || biddingStrategy === 'MAXIMIZE_CONVERSIONS') {
        if (conversions === 0) {
            score -= 15;
            reasons.push(`⚠️ Data-starved Smart Bidding (Consider Manual CPC)`);
        } else if (conversions > 5) {
            score += 10;
            reasons.push(`✅ Smart Bidding optimized`);
        }
    } else if (biddingStrategy === 'MAXIMIZE_CLICKS') {
        if (clicks > 150 && conversions === 0) {
            score -= 20;
            reasons.push(`❌ Wasteful Max Clicks (Switch to Manual CPC)`);
        } else if (conversions > 10) {
            reasons.push(`💡 Ready for Smart Bidding (Target CPA)`);
        }
    } else if (biddingStrategy === 'MANUAL_CPC') {
        if (conversions >= 30) {
            reasons.push(`💡 Phase Shift: Ready for Target CPA`);
        } else {
            reasons.push(`🔒 Controlled Learning Phase`);
        }
    }
    
    return { score, reasons, spend, clicks, conversions, cpa, ctr, biddingStrategy };
}

function scoreKeyword(keyword, targetCpa) {
    const text = keyword.adGroupCriterion?.keyword?.text || 'N/A';
    const qs = keyword.adGroupCriterion?.qualityInfo?.qualityScore || 0;
    const clicks = parseInt(keyword.metrics?.clicks || 0);
    const conversions = parseInt(keyword.metrics?.conversions || 0);
    const spend = (keyword.metrics?.costMicros || 0) / 1000000;
    const ctr = parseFloat(keyword.metrics?.ctr || 0);
    const status = keyword.adGroupCriterion?.status || 'UNKNOWN';
    
    let category = 'unknown';
    let action = 'monitor';
    let priority = 'low';
    
    // WINNING: High QS, conversions, good CTR
    if (qs >= CONFIG.QS_THRESHOLD && conversions > 0 && ctr >= CONFIG.CTR_THRESHOLD) {
        category = 'winning';
        action = 'increase_bid';
        priority = 'high';
    }
    // EXCELLENT: Zero clicks but good QS - potential
    else if (qs >= CONFIG.QS_THRESHOLD && clicks === 0 && spend === 0) {
        category = 'potential';
        action = 'unpause';
        priority = 'medium';
    }
    // WASTEFUL: High spend, zero conversions
    else if (conversions === 0 && spend > 0) {
        if (clicks >= CONFIG.MIN_CLICKS_FOR_ZERO_CONV) {
            category = 'wasteful';
            action = 'pause_or_negative';
            priority = 'high';
        } else {
            category = 'learning';
            action = 'wait_more_data';
            priority = 'low';
        }
    }
    // POOR: Low QS, no conversions
    else if (qs > 0 && qs < 5 && conversions === 0 && spend > 0) {
        category = 'poor';
        action = 'review_or_negative';
        priority = 'medium';
    }
    // COLD: Zero everything
    else if (clicks === 0 && spend === 0) {
        category = 'cold';
        action = 'monitor';
        priority = 'low';
    }
    
    return { text, qs, clicks, conversions, spend, ctr, status, category, action, priority };
}

function generateActions(campaign, keywords, targetCpa) {
    const actions = {
        auto: [],      // Level 1: Can execute without approval
        approval: [],  // Level 2: Needs approval
        boss: [],      // Level 3: Needs boss confirmation
    };
    
    const winningKw = keywords.filter(k => k.category === 'winning');
    const wastefulKw = keywords.filter(k => k.category === 'wasteful');
    const potentialKw = keywords.filter(k => k.category === 'potential');
    const poorKw = keywords.filter(k => k.category === 'poor');
    
    // WINNING KEYWORDS - Auto increase bids
    for (const kw of winningKw) {
        actions.auto.push({
            type: 'bid_increase',
            keyword: kw.text,
            currentBid: 'N/A',
            suggestedIncrease: '10%',
            reason: `Winning keyword: QS${kw.qs}, ${kw.conversions} conv, ${(kw.ctr*100).toFixed(1)}% CTR`,
            priority: 'low',
            level: 1,
        });
    }
    
    // STRATEGY ACTIONS (Campaign Level)
    const strategy = campaign.campaign?.biddingStrategyType || 'UNKNOWN';
    const conv = parseInt(campaign.metrics?.conversions || 0);
    const spendCampaign = (campaign.metrics?.costMicros || 0) / 1000000;
    
    if (strategy === 'MAXIMIZE_CLICKS' && spendCampaign > 150000 && conv === 0) {
        actions.approval.push({
            type: 'change_strategy',
            campaign: campaign.campaign?.name,
            suggested: 'MANUAL_CPC',
            reason: `Max Clicks is wasting budget. Switch to Manual CPC for control.`,
            priority: 'high',
            level: 2,
        });
    } else if (strategy === 'MANUAL_CPC' && conv >= 30) {
        actions.approval.push({
            type: 'change_strategy',
            campaign: campaign.campaign?.name,
            suggested: 'TARGET_CPA',
            reason: `30+ conversions achieved. Safe to transition to Target CPA.`,
            priority: 'high',
            level: 2,
        });
    } else if (['TARGET_CPA', 'MAXIMIZE_CONVERSIONS'].includes(strategy) && conv < 3 && spendCampaign > 250000) {
        actions.approval.push({
            type: 'change_strategy',
            campaign: campaign.campaign?.name,
            suggested: 'MANUAL_CPC',
            reason: `Smart bidding with insufficient data and high spend. Fallback to Manual CPC.`,
            priority: 'medium',
            level: 2,
        });
    }
    
    // WASTEFUL KEYWORDS - Auto add negatives
    for (const kw of wastefulKw) {
        // Suggest negative keyword at ad group level
        actions.auto.push({
            type: 'add_negative',
            keyword: kw.text,
            campaign: campaign.campaign?.name,
            reason: `Zero conversions after ${kw.clicks} clicks, Rp ${kw.spend.toFixed(0)} wasted`,
            priority: 'high',
            level: 1,
        });
    }
    
    // ZERO CONV AFTER MANY CLICKS - Pause (needs approval)
    for (const kw of wastefulKw) {
        if (kw.clicks >= CONFIG.MIN_CLICKS_FOR_ZERO_CONV) {
            actions.approval.push({
                type: 'pause_keyword',
                keyword: kw.text,
                clicks: kw.clicks,
                spend: kw.spend,
                reason: `${kw.clicks} clicks, 0 conversions. Consider pausing to reallocate budget.`,
                priority: 'high',
                level: 2,
            });
        }
    }
    
    // POOR QUALITY SCORE - Review ad relevance
    for (const kw of poorKw) {
        actions.approval.push({
            type: 'review_ad_relevance',
            keyword: kw.text,
            qs: kw.qs,
            spend: kw.spend,
            reason: `Low QS (${kw.qs}) with no conversions. Check ad relevance and landing page.`,
            priority: 'medium',
            level: 2,
        });
    }
    
    // POTENTIAL KEYWORDS - Unpause
    for (const kw of potentialKw) {
        if (kw.status === 'PAUSED') {
            actions.approval.push({
                type: 'unpause_keyword',
                keyword: kw.text,
                qs: kw.qs,
                reason: `Good QS (${kw.qs}) but paused. Consider enabling.`,
                priority: 'medium',
                level: 2,
            });
        }
    }
    
    return actions;
}

function saveToMemory(clientId, clientName, results) {
    const today = new Date().toISOString().split('T')[0];
    const hotDir = path.join(MEMORY_TIERING, 'HOT');
    
    if (!fs.existsSync(hotDir)) {
        fs.mkdirSync(hotDir, { recursive: true });
    }
    
    const filename = `winning-${clientId}-${today}.md`;
    const filepath = path.join(hotDir, filename);
    
    let content = `# Winning Campaign Analysis - ${clientName}\n`;
    content += `**Date:** ${today}\n`;
    content += `**Client:** ${clientName} (${clientId})\n\n`;
    
    for (const campaign of results.campaigns) {
        content += `## ${campaign.name}\n`;
        content += `**Status:** ${campaign.campaign?.status}\n`;
        content += `**Score:** ${campaign.scoring.score}/100\n`;
        content += `**Reasons:** ${campaign.scoring.reasons.join(', ')}\n\n`;
        
        if (campaign.actions.auto.length > 0) {
            content += `### ✅ AUTO Actions (Executing)\n`;
            for (const action of campaign.actions.auto) {
                content += `- **${action.type}**: ${action.keyword || action.type}\n`;
                content += `  - Reason: ${action.reason}\n`;
            }
            content += '\n';
        }
        
        if (campaign.actions.approval.length > 0) {
            content += `### ⚠️ PENDING APPROVAL\n`;
            for (const action of campaign.actions.approval) {
                content += `- **[${action.priority.toUpperCase()}] ${action.type}**: ${action.keyword || action.type}\n`;
                content += `  - Reason: ${action.reason}\n`;
            }
            content += '\n';
        }
    }
    
    fs.writeFileSync(filepath, content);
    console.log(`[WinningExecutor] Saved to ${filepath}`);
}

async function processClient(client, options) {
    const { dryRun } = options;
    const customerId = String(client.google_ads_customer_id || '').replace(/-/g, '');
    if (!customerId) {
        console.log(`[${client.nama}] No Google Ads customer ID`);
        return null;
    }
    
    console.log(`\n${'='.repeat(60)}`);
    console.log(`Processing: ${client.nama} (${client.domain})`);
    console.log(`Customer ID: ${customerId}`);
    console.log('='.repeat(60));
    
    const targetCpa = await getTargetCpa(client.client_id);
    console.log(`Target CPA: Rp ${targetCpa.toLocaleString()}`);
    
    // Fetch campaign data
    const campaigns = await fetchCampaignData(customerId);
    console.log(`Found ${campaigns.length} campaigns`);
    
    const results = {
        clientId: client.client_id,
        clientName: client.nama,
        targetCpa,
        campaigns: [],
        summary: { winning: 0, poor: 0, wasteful: 0, potential: 0 },
    };
    
    for (const campaign of campaigns) {
        const name = campaign.campaign?.name || 'Unknown';
        const status = campaign.campaign?.status || 'UNKNOWN';
        
        console.log(`\n📊 ${name} (${status})`);
        
        const scoring = scoreCampaign(campaign, targetCpa);
        console.log(`   Score: ${scoring.score}/100`);
        console.log(`   Spend: Rp ${scoring.spend.toLocaleString()} | Conv: ${scoring.conversions} | CPA: Rp ${Math.round(scoring.cpa).toLocaleString()}`);
        console.log(`   CTR: ${(scoring.ctr * 100).toFixed(1)}%`);
        
        if (scoring.reasons.length > 0) {
            console.log(`   Reasons: ${scoring.reasons.join(', ')}`);
        }
        
        // Categorize
        if (scoring.score >= 70) results.summary.winning++;
        else if (scoring.score < 30) results.summary.wasteful++;
        else results.summary.poor++;
        
        // Fetch keywords for this campaign
        const campaignId = campaign.campaign?.id;
        if (campaignId) {
            const keywords = await fetchKeywords(customerId, campaignId);
            const scoredKeywords = keywords.map(kw => scoreKeyword(kw, targetCpa));
            
            // Show key keywords
            const winning = scoredKeywords.filter(k => k.category === 'winning');
            const wasteful = scoredKeywords.filter(k => k.category === 'wasteful');
            
            if (winning.length > 0) {
                console.log(`\n   🏆 WINNING Keywords (${winning.length}):`);
                for (const kw of winning.slice(0, 3)) {
                    console.log(`      ✅ ${kw.text} | QS:${kw.qs} | Conv:${kw.conversions} | CTR:${(kw.ctr*100).toFixed(1)}%`);
                }
            }
            
            if (wasteful.length > 0) {
                console.log(`\n   💸 WASTEFUL Keywords (${wasteful.length}):`);
                for (const kw of wasteful.slice(0, 3)) {
                    console.log(`      ❌ ${kw.text} | ${kw.clicks} clicks | Rp ${kw.spend.toFixed(0)} | 0 conv`);
                }
            }
            
            // Generate actions
            const actions = generateActions(campaign, scoredKeywords, targetCpa);
            
            // Auto-execute Level 1 actions (if not dry run)
            if (!dryRun && actions.auto.length > 0) {
                console.log(`\n   ⚡ Executing ${actions.auto.length} AUTO actions...`);
                for (const action of actions.auto) {
                    if (action.type === 'add_negative') {
                        try {
                            const resourceName = campaign.campaign?.resourceName;
                            // Ensure AI awareness by logging this decision
                            console.log(`      [-] Executing Negative Keyword: ${action.keyword} to ${resourceName}`);
                            if (adsApi && resourceName) {
                                await adsApi.addNegativeKeywords(customerId, resourceName, [action.keyword]);
                                console.log(`          ✅ Success: Added negative keyword '${action.keyword}'`);
                                
                                // Provide simple log insertion for AI Awareness
                                const database = db();
                                database.run(
                                    `INSERT INTO client_communications (client_id, source, type, summary, detail) 
                                     VALUES (?, 'System', 'log', 'Auto Negative Keyword Applied', ?)`,
                                    [client.client_id, `Campaign: ${name}. Keyword: ${action.keyword}. Reason: ${action.reason}`]
                                );
                                database.close();
                            }
                        } catch(e) {
                            console.error(`          ❌ Failed to add negative keyword: ${e.message}`);
                        }
                    } else if (action.type === 'bid_increase') {
                        console.log(`      [+] Suggesting Auto Bid Increase: ${action.keyword}`);
                        // Logic to map to changeKeywordBid in adsApi if supported soon
                    }
                }
            }
            
            results.campaigns.push({
                name,
                campaign,
                scoring,
                keywords: scoredKeywords,
                actions,
            });
        }
    }
    
    // Save to memory
    saveToMemory(client.client_id, client.nama, results);
    
    // Print summary
    console.log(`\n${'='.repeat(60)}`);
    console.log(`SUMMARY for ${client.nama}`);
    console.log('='.repeat(60));
    console.log(`Campaigns: ${results.summary.winning} winning, ${results.summary.poor} developing, ${results.summary.wasteful} poor`);
    
    let totalAuto = 0, totalApproval = 0;
    for (const c of results.campaigns) {
        totalAuto += c.actions.auto.length;
        totalApproval += c.actions.approval.length;
    }
    console.log(`Actions: ${totalAuto} auto (executed), ${totalApproval} pending approval`);
    
    return results;
}

async function main() {
    const options = parseArgs(process.argv);
    console.log('[WinningExecutor] Starting...');
    if (options.dryRun) console.log('[WinningExecutor] DRY RUN MODE - No changes will be made');
    
    // Initialize memory tiering folders
    const folders = ['HOT', 'WARM', 'COLD'];
    for (const folder of folders) {
        const dir = path.join(MEMORY_TIERING, folder);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }
    
    if (!adsApi) {
        console.error('[WinningExecutor] GoogleAdsApi not available. Check .env configuration.');
        process.exit(1);
    }
    
    try {
        const clients = await getClients(options.clientId);
        console.log(`Found ${clients.length} clients with Google Ads`);
        
        const allResults = [];
        for (const client of clients) {
            const result = await processClient(client, options);
            if (result) allResults.push(result);
        }
        
        console.log(`\n\n${'#'.repeat(60)}`);
        console.log('# WINNING EXECUTOR COMPLETE');
        console.log('#'.repeat(60));
        console.log(`Processed ${allResults.length} clients`);
        
        // Generate summary report
        const totalAuto = allResults.reduce((sum, r) => 
            sum + r.campaigns.reduce((s, c) => s + c.actions.auto.length, 0), 0);
        const totalApproval = allResults.reduce((sum, r) => 
            sum + r.campaigns.reduce((s, c) => s + c.actions.approval.length, 0), 0);
        
        console.log(`Total AUTO actions: ${totalAuto}`);
        console.log(`Total PENDING approval: ${totalApproval}`);
        
    } catch (e) {
        console.error('[WinningExecutor] Fatal error:', e.message);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { processClient, scoreCampaign, scoreKeyword, generateActions };
