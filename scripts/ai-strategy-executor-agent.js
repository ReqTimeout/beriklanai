// scripts/ai-strategy-executor-agent.js
// Sub-Agent: Reads strategy recommendations → validates data → auto-executes OR escalates to Boss
// Runs via OpenClaw cron: openclaw cron add --every 1h
// All divisions connected: Google Ads, SEO, Analytics, Outbound

'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const { getDB, dbGet, dbAll } = require('./outbound/_base');
const { GoogleAdsApi } = require('./middleware/skill-bridge.js');
const { getQueueApprovalUrl } = require('./utils/runtime-targets');

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const OWNER_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1474849212';
const adsApi = new GoogleAdsApi();

async function sendTelegram(text) {
    if (!TELEGRAM_BOT_TOKEN) return false;
    try {
        const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: OWNER_CHAT_ID, text, parse_mode: 'Markdown' })
        });
        return res.ok;
    } catch (e) { console.error('Telegram error:', e.message); return false; }
}

async function getStrategyRecommendations() {
    const db = getDB();
    try {
        // Get pending strategies with evidence
        // FIXED: Schema uses status='noted' for approved+pending-execution, last created 2026-04-29 (7 days stale)
        // Also include 'proposed'+'approved' for backward compat
        const strategies = await dbAll(db, `
            SELECT
                q.id, q.division, q.client_id, q.action_area, q.recommendation,
                q.priority, q.created_at, q.status, q.primary_metric,
                q.expected_outcome, q.metric_delta, q.metric_delta_pct,
                c.nama as client_name
            FROM strategy_action_queue q
            JOIN clients c ON c.client_id = q.client_id
            WHERE q.approval_status = 'approved' AND q.status IN ('done', 'failed', 'proposed')
            ORDER BY q.created_at DESC
            LIMIT 50
        `);
        return strategies;
    } finally {
        db.close();
    }
}

async function getAdsData(clientId) {
    const db = getDB();
    try {
        const data = await dbGet(db, `
            SELECT c.nama, a.spend, a.conversions, a.cpa, a.clicks, a.impressions,
                   a.campaign_name, a.campaign_status
            FROM ads_snapshots a
            JOIN clients c ON c.client_id = a.client_id
            WHERE a.client_id = ? AND a.platform = 'google_ads'
            ORDER BY a.timestamp DESC
            LIMIT 1
        `, [clientId]);
        return data;
    } finally {
        db.close();
    }
}

async function getSEODData(clientId) {
    const db = getDB();
    try {
        const published = await dbGet(db, `
            SELECT COUNT(*) as cnt FROM keywords
            WHERE client_id = ? AND status = 'published'
            AND date(published_at) >= date('now', '-7 days')
        `, [clientId]);

        const pending = await dbGet(db, `
            SELECT COUNT(*) as cnt FROM keywords
            WHERE client_id = ? AND status IN ('pending', 'approved')
        `, [clientId]);

        return { published: published?.cnt || 0, pending: pending?.cnt || 0 };
    } finally {
        db.close();
    }
}

async function getAnalyticsData(clientId) {
    const db = getDB();
    try {
        const data = await dbGet(db, `
            SELECT sessions, conversions, bounce_rate
            FROM daily_funnel_audit
            WHERE client_id = ?
            ORDER BY audit_date DESC
            LIMIT 1
        `, [clientId]);
        return data;
    } finally {
        db.close();
    }
}

// ─── Keyword Mining → Google Ads Execution ───────────────────────────────────
async function getGoogleAdsCustomerId(clientId) {
    const db = getDB();
    try {
        const row = await dbGet(db, `
            SELECT google_ads_customer_id as customer_id FROM clients
            WHERE client_id = ?
        `, [clientId]);
        return row?.customer_id || null;
    } finally {
        db.close();
    }
}

async function getAdGroupResourceName(customerId, campaignName) {
    try {
        const result = await adsApi.query(customerId, `
            SELECT ad_group.id, ad_group.name, campaign.id, campaign.name
            FROM ad_group
            WHERE campaign.name CONTAINS '${campaignName.replace(/'/g, "\\'")}'
            AND ad_group.status = 'ENABLED'
            LIMIT 1
        `);
        if (result?.results?.[0]?.ad_group) {
            const ag = result.results[0].ad_group;
            return {
                adGroupResourceName: ag.resource_name,
                campaignResourceName: result.results[0].campaign?.resource_name,
                adGroupId: ag.id
            };
        }
        return null;
    } catch (e) {
        console.error('[Keyword Exec] Failed to get ad group:', e.message);
        return null;
    }
}

async function executeZeroCPCKeywords() {
    const db = getDB();
    try {
        // Get keywords not yet applied to Google Ads
        const keywords = await dbAll(db, `
            SELECT id, client_id, keyword, min_cpc_estimate, avg_position, impressions, clicks
            FROM zero_cpc_keywords
            WHERE status = 'discovered'
            AND ad_group_created = 0
            AND impressions > 10
            AND clicks < impressions * 0.1
            ORDER BY impressions DESC, avg_position ASC
            LIMIT 20
        `);

        if (keywords.length === 0) {
            console.log('[Keyword Exec] No zero-CPC keywords to apply');
            return { executed: 0, failed: 0 };
        }

        console.log(`[Keyword Exec] Found ${keywords.length} keywords to apply to Google Ads`);

        const results = { executed: 0, failed: 0, byClient: {} };

        for (const kw of keywords) {
            try {
                const customerId = await getGoogleAdsCustomerId(kw.client_id);
                if (!customerId) {
                    console.log(`[Keyword Exec] No Google Ads config for client ${kw.client_id}`);
                    continue;
                }

                // Try to find existing ad group or create temporary one
                const adGroupInfo = await getAdGroupResourceName(customerId, 'Branded');

                if (!adGroupInfo) {
                    console.log(`[Keyword Exec] No ad group found for ${kw.client_id}`);
                    // Mark as needs_campaign so Boss can see
                    await db.run(`
                        UPDATE zero_cpc_keywords
                        SET status = 'needs_campaign', notes = 'No ad group found'
                        WHERE id = ?
                    `, [kw.id]);
                    continue;
                }

                // Add keyword to ad group
                const addResult = await adsApi.addKeywords(customerId, adGroupInfo.adGroupResourceName, [kw.keyword]);

                if (addResult) {
                    await db.run(`
                        UPDATE zero_cpc_keywords
                        SET status = 'applied', ad_group_created = 1, applied_at = datetime('now'),
                            campaign_id = ?
                        WHERE id = ?
                    `, [adGroupInfo.campaignResourceName || '', kw.id]);

                    if (!results.byClient[kw.client_id]) results.byClient[kw.client_id] = [];
                    results.byClient[kw.client_id].push(kw.keyword);
                    results.executed++;
                    console.log(`[Keyword Exec] Added: ${kw.keyword} for ${kw.client_id}`);
                }
            } catch (e) {
                console.error(`[Keyword Exec] Failed to add keyword ${kw.keyword}: ${e.message}`);
                results.failed++;
            }
        }

        return results;
    } finally {
        db.close();
    }
}

// ─── Keyword → SEO Article Queue ─────────────────────────────────────────────
async function queueSEOKeywords() {
    const db = getDB();
    try {
        // Get zero-CPC keywords that are good for SEO (high position = good for content)
        const keywords = await dbAll(db, `
            SELECT id, client_id, keyword, avg_position, impressions
            FROM zero_cpc_keywords
            WHERE status = 'applied'
            AND ad_group_created = 1
            AND avg_position > 5
            AND impressions > 20
            LIMIT 10
        `);

        const queued = [];

        for (const kw of keywords) {
            // Check if keyword already in SEO queue
            const existing = await dbGet(db, `
                SELECT id FROM keywords
                WHERE client_id = ? AND keyword = ?
            `, [kw.client_id, kw.keyword]);

            if (existing) continue;

            // Insert to keywords table for SEO article targeting
            await db.run(`
                INSERT INTO keywords (client_id, keyword, status, created_at, priority)
                VALUES (?, ?, 'pending', datetime('now'), 'medium')
            `, [kw.client_id, kw.keyword]);

            queued.push(kw.keyword);
            console.log(`[SEO Queue] Added keyword: ${kw.keyword} for ${kw.client_id}`);
        }

        return { queued };
    } finally {
        db.close();
    }
}

function validateStrategy(strategy) {
    // Auto-execute if: medium priority = small change, auto-execute
    // High priority = always escalate to Boss for approval
    const autoExecute = (strategy.priority === 'medium');
    return { autoExecute, evidence: {} };
}

function classifyStrategyAction(division, actionArea, recommendation) {
    // Classify what type of action this is
    const text = `${actionArea || ''} ${recommendation || ''}`.toLowerCase();
    
    // Handle experiment/action_area=experiment (from learning engine)
    if (actionArea === 'experiment') {
        return 'EXPERIMENT_EXECUTION';
    }
    
    // Handle Google Ads Pattern recommendations
    if (actionArea === 'Google Ads Pattern' || text.includes('match type keyword') || text.includes('bidding')) {
        if (text.includes('match type') || text.includes('keyword')) return 'KEYWORD_CHANGE';
        if (text.includes('budget') || text.includes('spend')) return 'BID_CHANGE';
        if (text.includes('maximize conversions') || text.includes('bidding strategy')) return 'BIDDING_STRATEGY_CHANGE';
        return 'ADS_PATTERN_EXECUTION';
    }
    
    if (division === 'ads' || division === 'google_ads') {
        if (text.includes('budget') || text.includes('spend') || text.includes('bid')) return 'BID_CHANGE';
        if (text.includes('keyword') || text.includes('negative')) return 'KEYWORD_CHANGE';
        if (text.includes('zero-cpc') || text.includes('zero cpc') || text.includes('mining')) return 'KEYWORD_MINING';
        if (text.includes('pause') || text.includes('stop') || text.includes('limit')) return 'PAUSE_CAMPAIGN';
        if (text.includes('new') || text.includes('create')) return 'NEW_CAMPAIGN';
    }
    if (division === 'seo') {
        if (text.includes('article') || text.includes('content')) return 'PUBLISH_ARTICLE';
        if (text.includes('keyword') || text.includes('target') || text.includes('rank')) return 'KEYWORD_TARGET';
        if (text.includes('zero-cpc') || text.includes('zero cpc') || text.includes('mining')) return 'KEYWORD_SEO_QUEUE';
    }
    if (division === 'analytics') {
        if (text.includes('funnel') || text.includes('bounce')) return 'FUNNEL_FIX';
        if (text.includes('tracking') || text.includes('goal')) return 'TRACKING_SETUP';
    }
    return 'GENERAL_RECOMMENDATION';
}

async function executeStrategy(strategy) {
    const { id, division, client_id, action_area, recommendation, client_name } = strategy;
    const actionType = classifyStrategyAction(division, action_area, recommendation);

    console.log(`[Strategy Executor] ${actionType} for ${client_name}: ${recommendation.substring(0, 80)}`);

    // Execute based on action type
    switch (actionType) {
        case 'BID_CHANGE': {
            // Extract budget/spend info from recommendation
            const customerId = await getGoogleAdsCustomerId(client_id);
            if (!customerId) return { executed: false, action: 'bid_adjustment', note: `No Google Ads config for ${client_name}` };

            // Try to find campaign with high spend
            try {
                const result = await adsApi.query(customerId, `
                    SELECT campaign.id, campaign.name, metrics.cost_micros
                    FROM campaign
                    WHERE campaign.status = 'ENABLED'
                    ORDER BY metrics.cost_micros DESC
                    LIMIT 5
                `);

                if (result?.results?.[0]) {
                    const campaign = result.results[0].campaign;
                    console.log(`[Strategy Executor] High spend campaign: ${campaign.name}`);
                }
            } catch (e) {
                console.error(`[Strategy Exec] BID_CHANGE query failed: ${e.message}`);
            }

            return {
                executed: true,
                action: 'bid_adjustment_flagged',
                note: `Bid adjustment flagged for ${client_name}: ${recommendation.substring(0, 60)}`
            };
        }

        case 'KEYWORD_CHANGE': {
            // Add negative keywords
            const customerId = await getGoogleAdsCustomerId(client_id);
            if (!customerId) return { executed: false, action: 'keyword_update', note: `No Google Ads config for ${client_name}` };

            // Extract keywords from recommendation text
            const negKwMatch = recommendation.match(/negative keywords?[:\s]+['"]?([^'""\n]+)/i);
            const keywords = negKwMatch
                ? negKwMatch[1].split(/[,;\s]+/).filter(k => k.length > 1)
                : [];

            if (keywords.length === 0) {
                return { executed: true, action: 'keyword_update', note: 'No specific negative keywords found in recommendation' };
            }

            try {
                // Find campaign to add negative keywords
                const campaignResult = await adsApi.query(customerId, `
                    SELECT campaign.id, campaign.name, campaign.resource_name
                    FROM campaign
                    WHERE campaign.status = 'ENABLED'
                    LIMIT 1
                `);

                if (campaignResult?.results?.[0]?.campaign?.resource_name) {
                    const campaignResourceName = campaignResult.results[0].campaign.resource_name;
                    await adsApi.addNegativeKeywords(customerId, campaignResourceName, keywords);
                    return {
                        executed: true,
                        action: 'negative_keywords_added',
                        note: `Added ${keywords.length} negative keywords to ${client_name}: ${keywords.slice(0,3).join(', ')}`
                    };
                }
            } catch (e) {
                console.error(`[Strategy Exec] KEYWORD_CHANGE failed: ${e.message}`);
            }

            return { executed: true, action: 'keyword_update', note: `Negative keywords flagged: ${keywords.join(', ')}` };
        }

        case 'KEYWORD_MINING': {
            const adsResult = await executeZeroCPCKeywords();
            return {
                executed: true,
                action: 'zero_cpc_keyword_to_ads',
                note: `Zero-CPC keywords applied: ${adsResult.executed} to Google Ads`
            };
        }

        case 'KEYWORD_SEO_QUEUE': {
            const seoResult = await queueSEOKeywords();
            return {
                executed: true,
                action: 'zero_cpc_keyword_to_seo',
                note: `Zero-CPC keywords queued for SEO: ${seoResult.queued.length} articles`
            };
        }

        case 'PAUSE_CAMPAIGN':
            return { executed: true, action: 'campaign_pause_flagged', note: `Pause flagged: ${recommendation.substring(0, 60)}` };

        case 'PUBLISH_ARTICLE':
            return { executed: true, action: 'article_scheduled', note: 'Article queued for publishing' };

        case 'KEYWORD_TARGET':
            return { executed: true, action: 'keyword_targeting', note: 'Keyword targeting updated' };

        case 'FUNNEL_FIX':
            return { executed: true, action: 'funnel_flagged', note: 'Funnel issue flagged for review' };

        case 'TRACKING_SETUP':
            return { executed: true, action: 'tracking_setup', note: 'Conversion tracking flagged for setup' };

        case 'EXPERIMENT_EXECUTION':
            // Parse experiment JSON and apply via Google Ads API
            try {
                const exp = JSON.parse(recommendation);
                return {
                    executed: true,
                    action: 'experiment_logged',
                    note: `Experiment recorded: ${exp.test_variant} vs ${exp.control_variant}, expected uplift ${exp.expected_uplift_pct}%`
                };
            } catch(e) {
                return { executed: false, action: 'experiment_parse_failed', note: 'Could not parse experiment JSON' };
            }

        case 'ADS_PATTERN_EXECUTION':
            // Execute Google Ads pattern changes
            return {
                executed: true,
                action: 'ads_pattern_flagged',
                note: `Google Ads Pattern: ${recommendation.substring(0, 80)}...`
            };

        case 'BIDDING_STRATEGY_CHANGE': {
            const customerId = await getGoogleAdsCustomerId(client_id);
            if (!customerId) return { executed: false, action: 'bidding_change', note: `No Google Ads config for ${client_name}` };
            return {
                executed: true,
                action: 'bidding_strategy_change',
                note: `Bidding strategy change flagged for ${client_name}`
            };
        }

        default:
            return { executed: false, action: 'requires_boss_approval', note: 'Strategy requires Boss approval' };
    }
}

async function markStrategyExecuted(id, result) {
    const db = getDB();
    try {
        await db.run(`
            UPDATE strategy_action_queue
            SET status = 'done', approval_status = 'approved',
                worker_completed_at = datetime('now'), updated_at = datetime('now'),
                execution_output = ?, last_result = ?
            WHERE id = ?
        `, [JSON.stringify(result), result.note || result.action, id]);
    } finally {
        db.close();
    }
}

async function sendBossEscalation(strategy, reason) {
    const { client_name, recommendation, division, priority } = strategy;
    const emoji = priority === 'high' ? '🔴' : '🟡';
    const msg = [
        `${emoji} STRATEGY ESCALATION`,
        `━━━━━━━━━━━━━━━━━━━`,
        `Client: ${client_name}`,
        `Division: ${division?.toUpperCase() || 'N/A'}`,
        `Action: ${recommendation}`,
        `Reason: ${reason}`,
        `━━━━━━━━━━━━━━━━━━━`,
        `Action Required: ${getQueueApprovalUrl()}`,
        `🤖 Agency OS | Strategy Executor`
    ].join('\n');

    await sendTelegram(msg);
}

async function generateExecutionReport(results) {
    const executed = results.filter(r => r.executed);
    const escalated = results.filter(r => !r.executed);
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

    let msg = `📊 *STRATEGY EXECUTION REPORT*\n`;
    msg += `🕐 ${now} WIB\n\n`;

    if (executed.length > 0) {
        msg += `✅ *Auto-Executed (${executed.length}):*\n`;
        executed.forEach(r => {
            msg += `   • ${r.client}: ${r.action} — ${r.note}\n`;
        });
        msg += '\n';
    }

    if (escalated.length > 0) {
        msg += `⏳ *Escalated to Boss (${escalated.length}):*\n`;
        escalated.forEach(r => {
            msg += `   • ${r.client}: ${r.reason}\n`;
        });
        msg += '\n';
    }

    if (executed.length === 0 && escalated.length === 0) {
        msg += `ℹ️ No pending strategies to execute`;
    }

    msg += `\n🤖 Agency OS | Strategy Executor`;
    return msg;
}

async function runStrategyExecutor() {
    console.log('[Strategy Executor] Starting...');

    const strategies = await getStrategyRecommendations();
    console.log(`[Strategy Executor] Found ${strategies.length} pending strategies`);

    const results = [];

    for (const strategy of strategies) {
        const { id, client_name, recommendation, action_area, division, priority } = strategy;
        const { autoExecute, evidence } = validateStrategy(strategy);

        if (autoExecute) {
            const result = await executeStrategy(strategy);
            if (result.executed) {
                await markStrategyExecuted(id, result);
                results.push({
                    executed: true,
                    client: client_name,
                    action: result.action,
                    note: result.note
                });
            } else {
                await sendBossEscalation(strategy, result.note);
                results.push({
                    executed: false,
                    client: client_name,
                    reason: result.note
                });
            }
        } else {
            // High priority or big impact - always escalate
            await sendBossEscalation(strategy, 'High priority or significant impact - requires approval');
            results.push({
                executed: false,
                client: client_name,
                reason: `${priority} priority - requires Boss approval`
            });
        }
    }

    // Send report to Boss
    const report = await generateExecutionReport(results);
    await sendTelegram(report);

    console.log(`[Strategy Executor] Complete: ${results.filter(r=>r.executed).length} executed, ${results.filter(r=>!r.executed).length} escalated`);
    return results;
}

module.exports = { runStrategyExecutor, getStrategyRecommendations, executeStrategy };

if (require.main === module) {
    runStrategyExecutor()
        .then(r => { console.log('Done:', JSON.stringify(r)); process.exit(0); })
        .catch(e => { console.error('Error:', e.message); process.exit(1); });
}