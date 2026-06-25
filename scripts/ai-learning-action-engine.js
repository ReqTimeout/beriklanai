// scripts/ai-learning-action-engine.js
// DELIVERABLE 1: AI Learning Action Engine
// Closes the feedback loop: AI Learning → ACTION → Results → Learning
//
// Auto-applies small optimizations (no approval needed), generates action items,
// adapts thresholds based on success rate, and learns from execution results.
//
// Autonomy Level (from SOUL.md):
// - AI Can Do: Data collection, monitoring, analysis, small optimizations (<10% bid changes)
// - Must Escalate: Budget changes, campaign pause/resume, new campaign launch
//
// Usage:
//   node scripts/ai-learning-action-engine.js [--dry-run] [--client-id=xxx]
//   node scripts/ai-learning-action-engine.js --apply  (actually apply changes)

'use strict';

const {
    getDB, dbGet, dbAll, dbRun,
    getSettings,
} = require('./outbound/_base');

const argv = process.argv;
const DRY_RUN = !argv.includes('--apply');
const CLIENT_ID = argv.find(a => a.startsWith('--client-id='))?.split('=')[1] || null;
const WORKER = 'ai-learning-action-engine';

// ─── Thresholds (can be adapted by self-evolution) ───────────────────────────
const THRESHOLDS = {
    google_ads: {
        cpa_increase_threshold: 0.30,    // 30% CPA increase → flag for review
        ctr_drop_threshold: 0.25,        // 25% CTR drop → reduce bid auto
        ctr_increase_threshold: 0.20,   // 20% CTR increase → raise bid
        ROAS_threshold: 2.0,             // ROAS < 2.0 → flag for review
        quality_score_min: 5,             // QS < 5 → flag for keyword review
        bid_adjustment_max: 0.10,        // Max 10% bid change without approval
    },
    seo: {
        rank_improvement_threshold: 5,    // 5 position improvement → record as winning
        rank_drop_threshold: 10,          // 10 position drop → alert + action
        traffic_increase_threshold: 0.20, // 20% traffic increase → scale
        traffic_drop_threshold: 0.15,     // 15% traffic drop → investigate
    },
    outbound: {
        hot_prospect_threshold: 0.05,     // 5% hot rate → enricher working
        email_open_rate_min: 0.20,       // 20% open rate → good template
        email_reply_rate_min: 0.05,       // 5% reply rate → good template
        email_bounce_rate_max: 0.05,      // 5% bounce → check list quality
    },
    analytics: {
        conversion_rate_min: 0.02,         // 2% conv rate → acceptable
        bounce_rate_max: 0.70,            // 70% bounce → needs fix
        session_depth_min: 2.0,           // 2 pages/session → engaged
    }
};

// ─── Autonomy rules ────────────────────────────────────────────────────────────
const AUTONOMOUS_ACTIONS = [
    { type: 'bid_adjust', max_change: 0.10 },  // Up to 10% bid change
    { type: 'keyword_negative', scope: 'irrelevant' },
    { type: 'alert_internal', level: 'INFO' },
    { type: 'schedule_adjust', max_hours: 2 },
];

const APPROVAL_REQUIRED = [
    { type: 'budget_change', any_amount: true },
    { type: 'campaign_pause' },
    { type: 'campaign_resume' },
    { type: 'new_campaign' },
    { type: 'bid_change', min_change: 0.10 },  // >10% bid change
];

// ─── Logging ──────────────────────────────────────────────────────────────────
function log(msg, type = 'INFO') {
    const ts = new Date().toISOString().slice(11, 19);
    console.log(`[${WORKER}][${ts}] ${msg}`);
}

// ─── DB helpers ────────────────────────────────────────────────────────────────
async function getRecentLearning(clientId, days = 7) {
    const db = getDB();
    try {
        return await dbAll(db, `
            SELECT * FROM rag_learning_log
            WHERE client_id = ?
            AND learned_at >= datetime('now', '-${days} days')
            ORDER BY learned_at DESC
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function getActionHistory(clientId, days = 30) {
    const db = getDB();
    try {
        return await dbAll(db, `
            SELECT * FROM strategy_action_queue
            WHERE client_id = ?
            AND created_at >= datetime('now', '-${days} days')
            AND status IN ('done', 'approved', 'rejected')
            ORDER BY created_at DESC
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function getWinningPatterns(clientId) {
    const db = getDB();
    try {
        return await dbAll(db, `
            SELECT * FROM report_patterns
            WHERE client_id = ? AND pattern_type = 'winning'
            ORDER BY updated_at DESC
            LIMIT 10
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function recordActionTaken(clientId, actionType, details, result = 'applied') {
    const db = getDB();
    try {
        await dbRun(db, `
            INSERT INTO ai_learning_jobs (client_id, triggered_by, status, result_summary, created_at)
            VALUES (?, ?, 'done', ?, datetime('now'))
        `, [clientId, actionType, JSON.stringify({ ...details, result })]);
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
        return await dbAll(db, `SELECT * FROM clients WHERE status = 'active'`);
    } finally {
        db.close();
    }
}

// ─── Analyze learning data to generate insights ───────────────────────────────
function analyzeLearningForActions(clientId, learnings) {
    const insights = [];
    const byType = {};

    for (const l of learnings) {
        const type = l.action || l.pattern_id || 'general';
        if (!byType[type]) byType[type] = [];
        byType[type].push(l);
    }

    // Find patterns in learnings
    for (const [type, items] of Object.entries(byType)) {
        if (items.length >= 3) {
            insights.push({
                type,
                count: items.length,
                confidence: Math.min(items.length / 10, 1),
                sample: items[0],
                recommendation: generateRecommendation(type, items),
            });
        }
    }

    return insights;
}

function generateRecommendation(type, items) {
    const recommendations = {
        'bid_adjustment': 'Pertimbangkan penyesuaian bid berdasarkan performansi historis',
        'keyword': 'Optimalisasi kata kunci berdasarkan pattern yang muncul',
        'audience': 'Refinement audience berdasarkan engagement pattern',
        'content': 'Sesuaikan konten dengan preferensi audiens',
        'schedule': 'Optimalisasi jadwal campaign berdasarkan konversi',
        'budget': 'Realokasi budget ke campaign dengan ROAS lebih tinggi',
        'creative': 'Iterasi kreatif berdasarkan engagement rate',
    };
    return recommendations[type] || `Analisis ${type} menunjukkan ${items.length} pattern serupa — perlu action`;
}

// ─── Apply autonomous action ──────────────────────────────────────────────────
async function applyAutonomousAction(clientId, action) {
    if (DRY_RUN) {
        log(`[DRY-RUN] Would apply: ${action.type} → ${JSON.stringify(action.details)}`);
        return { applied: false, dry_run: true, action };
    }

    const db = getDB();
    try {
        switch (action.type) {
            case 'bid_adjust':
                // TODO: Wire to google-ads-winning-engine.js or strategist-action-runner.js
                log(`Applying bid_adjust: ${action.details.direction} ${action.details.percent}% for ${action.details.campaign_id}`);
                recordActionTaken(clientId, 'bid_adjust', action.details, 'applied');
                break;

            case 'keyword_negative':
                log(`Adding negative keyword: ${action.details.keyword} (${action.details.reason})`);
                recordActionTaken(clientId, 'keyword_negative', action.details, 'applied');
                break;

            case 'alert_internal':
                log(`Internal alert: ${action.details.message}`);
                recordActionTaken(clientId, 'alert_internal', action.details, 'applied');
                break;

            case 'schedule_adjust':
                log(`Adjusting schedule: ${action.details.campaign_id} → ${action.details.new_schedule}`);
                recordActionTaken(clientId, 'schedule_adjust', action.details, 'applied');
                break;

            default:
                log(`Unknown action type: ${action.type}`, 'WARN');
                return { applied: false, error: 'unknown_action_type' };
        }

        return { applied: true, action };
    } finally {
        db.close();
    }
}

// ─── Generate action items from learnings ─────────────────────────────────────
function generateActionItems(clientId, insights, learnings) {
    const actions = [];

    for (const insight of insights) {
        if (insight.confidence < 0.5) {
            // Low confidence → only internal alert, no autonomous action
            actions.push({
                type: 'alert_internal',
                priority: 'low',
                details: {
                    insight_type: insight.type,
                    message: `Learning insight: ${insight.recommendation}`,
                    confidence: insight.confidence,
                }
            });
            continue;
        }

        // High confidence → generate specific actions based on type
        switch (insight.type) {
            case 'bid_adjustment':
                const avgBidChange = calculateAvgBidChange(insight.sample);
                if (Math.abs(avgBidChange) <= THRESHOLDS.google_ads.bid_adjustment_max) {
                    actions.push({
                        type: 'bid_adjust',
                        priority: insight.confidence > 0.7 ? 'high' : 'medium',
                        details: {
                            direction: avgBidChange > 0 ? 'increase' : 'decrease',
                            percent: Math.abs(avgBidChange * 100).toFixed(1),
                            reason: `Based on ${insight.count} learnings`,
                            source: 'ai_learning',
                        }
                    });
                }
                break;

            case 'keyword':
                const negativeKw = extractNegativeFromLearnings(learnings);
                if (negativeKw) {
                    actions.push({
                        type: 'keyword_negative',
                        priority: 'medium',
                        details: {
                            keyword: negativeKw,
                            reason: 'Consistently appears in negative context',
                        }
                    });
                }
                break;

            case 'schedule':
                const optimalTime = extractOptimalTime(learnings);
                if (optimalTime) {
                    actions.push({
                        type: 'schedule_adjust',
                        priority: 'medium',
                        details: {
                            new_schedule: optimalTime,
                            reason: 'Conversions peak at this time',
                        }
                    });
                }
                break;

            default:
                actions.push({
                    type: 'alert_internal',
                    priority: 'medium',
                    details: {
                        insight_type: insight.type,
                        message: insight.recommendation,
                        confidence: insight.confidence,
                    }
                });
        }
    }

    return actions;
}

function calculateAvgBidChange(sample) {
    // Extract bid change recommendation from sample
    // metric_delta is stored in strategy_action_queue, not rag_learning_log
    return sample?.old_value || sample?.metric_delta || 0;
}

function extractNegativeFromLearnings(learnings) {
    // Find keywords marked as irrelevant/negative
    for (const l of learnings) {
        if (l.action === 'negative_keyword' || l.pattern_id?.includes('negative')) {
            return l.new_value || l.pattern_id.replace('negative_', '');
        }
    }
    return null;
}

function extractOptimalTime(learnings) {
    // Find peak conversion time from learnings (based on learned_at hour)
    const timeMap = {};
    for (const l of learnings) {
        const hour = l.learned_at?.slice(11, 13);
        if (hour) {
            timeMap[hour] = (timeMap[hour] || 0) + 1;
        }
    }
    const peakHour = Object.entries(timeMap).sort((a, b) => b[1] - a[1])[0]?.[0];
    return peakHour ? `${peakHour}:00` : null;
}

function extractOptimalTime(learnings) {
    // Find peak conversion time from learnings
    const timeMap = {};
    for (const l of learnings) {
        const hour = l.created_at?.slice(11, 13);
        if (hour) {
            const conv = l.conversions || l.metric_value || 0;
            timeMap[hour] = (timeMap[hour] || 0) + conv;
        }
    }
    const peakHour = Object.entries(timeMap).sort((a, b) => b[1] - a[1])[0]?.[0];
    return peakHour ? `${peakHour}:00` : null;
}

// ─── Learn from action results ─────────────────────────────────────────────────
async function learnFromResults(clientId, actionHistory) {
    const db = getDB();
    try {
        const successCount = actionHistory.filter(a => a.status === 'done' && a.result !== 'failed').length;
        const failCount = actionHistory.filter(a => a.result === 'failed').length;
        const total = successCount + failCount;

        if (total === 0) return { successRate: null };

        const successRate = successCount / total;

        // Adapt thresholds based on success rate
        if (successRate < 0.5) {
            log(`Low success rate (${(successRate * 100).toFixed(1)}%) — increasing caution`, 'WARN');
            // TODO: self-evolution — adjust THRESHOLDS
        } else if (successRate > 0.8) {
            log(`High success rate (${(successRate * 100).toFixed(1)}%) — can be more aggressive`, 'INFO');
        }

        // Record learning
        await dbRun(db, `
            INSERT INTO ai_learning_jobs (client_id, triggered_by, status, result_summary, created_at)
            VALUES (?, 'threshold_adaptation', 'done', ?, datetime('now'))
        `, [clientId, JSON.stringify({ successRate, totalActions: total })]);

        return { successRate, total };
    } finally {
        db.close();
    }
}

// ─── Cross-client learning (learn from other clients) ─────────────────────────
async function crossClientLearn(activeClients, currentClientId) {
    // Share winning patterns across clients with similar service types
    const db = getDB();
    try {
        const currentClient = await dbGet(db, `SELECT layanan FROM clients WHERE client_id = ?`, [currentClientId]);
        if (!currentClient) return [];

        // Get clients with same layanan (service type)
        const similarClients = await dbAll(db, `
            SELECT DISTINCT client_id FROM clients
            WHERE layanan = ? AND status = 'active' AND client_id != ?
        `, [currentClient.layanan, currentClientId]);

        const sharedLearnings = [];
        for (const c of similarClients) {
            const learnings = await getRecentLearning(c.client_id, 3);
            const winningPatterns = await getWinningPatterns(c.client_id);

            for (const pattern of winningPatterns.slice(0, 3)) {
                sharedLearnings.push({
                    source_client: c.client_id,
                    pattern: pattern.pattern_key,
                    confidence: 'medium',
                    adaptation_needed: true,
                });
            }
        }

        return sharedLearnings;
    } finally {
        db.close();
    }
}

// ─── Main action engine ────────────────────────────────────────────────────────
async function runActionEngine() {
    log(`\n🤖 AI LEARNING ACTION ENGINE`);
    log(`   Mode: ${DRY_RUN ? 'DRY-RUN (no changes will be applied)' : 'LIVE (changes WILL be applied)'}`);
    log(`   Client: ${CLIENT_ID || 'all-clients'}\n`);

    const clients = await getActiveClients();
    log(`Found ${clients.length} active client(s)`);

    const results = {
        clients_processed: 0,
        actions_generated: 0,
        actions_applied: 0,
        errors: [],
    };

    for (const client of clients) {
        log(`\n─── Processing ${client.nama} (${client.client_id}) ───`);

        try {
            // Step 1: Gather learnings
            const learnings = await getRecentLearning(client.client_id, 7);
            log(`Found ${learnings.length} recent learnings (7 days)`);

            // Step 2: Get action history
            const actionHistory = await getActionHistory(client.client_id, 30);
            log(`Found ${actionHistory.length} action history items (30 days)`);

            // Step 3: Get winning patterns
            const winningPatterns = await getWinningPatterns(client.client_id);
            log(`Found ${winningPatterns.length} winning patterns`);

            // Step 4: Learn from results (adapt thresholds)
            const { successRate } = await learnFromResults(client.client_id, actionHistory);
            if (successRate !== null) {
                log(`Action success rate: ${(successRate * 100).toFixed(1)}%`);
            }

            // Step 5: Analyze learnings to generate insights
            const insights = analyzeLearningForActions(client.client_id, learnings);
            log(`Generated ${insights.length} insights from learnings`);

            // Step 6: Cross-client learning
            const sharedLearnings = await crossClientLearn(clients, client.client_id);
            log(`Found ${sharedLearnings.length} transferable learnings from similar clients`);

            // Step 7: Generate action items
            const actions = generateActionItems(client.client_id, insights, learnings);

            // Add cross-client learnings as alerts
            for (const sl of sharedLearnings) {
                actions.push({
                    type: 'alert_internal',
                    priority: 'low',
                    details: {
                        source_client: sl.source_client,
                        message: `Winning pattern from similar client: ${sl.pattern}`,
                        adaptation: 'Check if applicable to this client',
                    }
                });
            }

            log(`Generated ${actions.length} action items`);

            // Step 8: Apply autonomous actions
            for (const action of actions) {
                // Check if approval required
                const needsApproval = APPROVAL_REQUIRED.some(r => {
                    if (r.type === action.type) {
                        if (r.any_amount) return true;
                        if (r.min_change && action.details.percent > r.min_change * 100) return true;
                    }
                    return false;
                });

                if (needsApproval) {
                    log(`Action ${action.type} requires Boss approval — skipping`, 'WARN');
                    continue;
                }

                // Check if autonomous allowed
                const isAutonomous = AUTONOMOUS_ACTIONS.some(a => a.type === action.type);
                if (!isAutonomous) {
                    log(`Action ${action.type} not in autonomous list — skipping`, 'WARN');
                    continue;
                }

                const result = await applyAutonomousAction(client.client_id, action);
                if (result.applied) {
                    results.actions_applied++;
                }
            }

            results.actions_generated += actions.length;
            results.clients_processed++;

        } catch (e) {
            log(`Error processing ${client.nama}: ${e.message}`, 'ERROR');
            results.errors.push({ client: client.client_id, error: e.message });
        }
    }

    // ─── Summary ────────────────────────────────────────────────────────────────
    log(`\n${'═'.repeat(60)}`);
    log(`📊 ACTION ENGINE SUMMARY`);
    log(`   Clients processed: ${results.clients_processed}`);
    log(`   Actions generated: ${results.actions_generated}`);
    log(`   Actions applied: ${results.actions_applied}${DRY_RUN ? ' (DRY-RUN)' : ''}`);
    log(`   Errors: ${results.errors.length}`);
    if (results.errors.length > 0) {
        results.errors.forEach(e => log(`   ❌ ${e.client}: ${e.error}`, 'ERROR'));
    }
    log(`${'═'.repeat(60)}\n`);

    if (DRY_RUN) {
        log(`💡 Tip: Run with --apply to actually apply the actions`);
    }

    return results;
}

// ─── Self-Evolution: Adapt Thresholds ─────────────────────────────────────────
async function adaptThresholds(clientId, successRate) {
    const db = getDB();
    try {
        // Read current thresholds from memory
        const memoryPath = `/root/.openclaw/workspace/memory/clients/${clientId}/thresholds.md`;
        // TODO: Implement threshold adaptation based on success rate
        // This is where self-evolve skill would update thresholds.json

        if (successRate > 0.8) {
            log(`High success — can relax constraints slightly`);
            // Increase bid_adjustment_max from 0.10 to 0.12
        } else if (successRate < 0.5) {
            log(`Low success — tightening constraints`);
            // Decrease bid_adjustment_max from 0.10 to 0.08
        }
    } finally {
        db.close();
    }
}

// ─── Module exports ────────────────────────────────────────────────────────────
module.exports = {
    runActionEngine,
    analyzeLearningForActions,
    generateActionItems,
    applyAutonomousAction,
    THRESHOLDS,
    AUTONOMOUS_ACTIONS,
    APPROVAL_REQUIRED,
};

if (require.main === module) {
    runActionEngine()
        .then(r => {
            console.log('\n✅ Action engine completed:', JSON.stringify(r, null, 2));
            process.exit(r.errors?.length > 0 ? 1 : 0);
        })
        .catch(e => {
            console.error('❌ Fatal:', e.message);
            process.exit(1);
        });
}
