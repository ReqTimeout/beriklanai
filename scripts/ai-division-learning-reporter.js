// scripts/ai-division-learning-reporter.js
// OpenClaw AI-Powered Proactive Division Learning Reporter
// Runs via OpenClaw cron: openclaw cron add --every 2h --announce --message ...
// AI Agent analyzes real data from all divisions and sends proactive Telegram

'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const { getDB, dbGet, dbAll } = require('./outbound/_base');
const { getQueueApprovalUrl } = require('./utils/runtime-targets');

const WORKSPACE = '/root/.openclaw/workspace';

async function analyzeGoogleAdsLearning() {
    const db = getDB();
    try {
        // Campaign performance changes
        const campaignChanges = await dbAll(db, `
            SELECT c.nama, a.campaign_name, a.spend, a.conversions, a.cpa,
                   ROUND(a.clicks * 100.0 / NULLIF(a.impressions, 0), 2) as ctr,
                   a.timestamp,
                   (a.spend / NULLIF(a.conversions, 0)) as current_cpa
            FROM ads_snapshots a
            JOIN clients c ON c.client_id = a.client_id
            WHERE date(a.timestamp) >= date('now', '-2 days')
            AND a.platform = 'google_ads'
            ORDER BY a.timestamp DESC
            LIMIT 10
        `);

        // Strategy patterns detected
        const patterns = await dbAll(db, `
            SELECT p.pattern_label as pattern_type, p.industry as client_id,
                   p.impact_score as confidence, p.status, p.first_seen_at as created_at,
                   p.pattern_signature as description, p.success_rate,
                   p.impact_score
            FROM google_ads_patterns p
            WHERE date(p.first_seen_at) >= date('now', '-7 days')
            AND p.status IN ('confirmed', 'winning')
            ORDER BY p.impact_score DESC
            LIMIT 5
        `);

        // Winning recommendations applied
        const winningApplied = await dbAll(db, `
            SELECT w.client_id, w.recommendations_json as recommendation,
                   w.applied_at as action_taken, w.status,
                   w.generated_at as created_at
            FROM winning_strategy_recommendations w
            WHERE date(w.generated_at) >= date('now', '-7 days')
            AND w.status = 'applied'
            ORDER BY w.generated_at DESC
            LIMIT 5
        `);

        // Negative keyword learning
        const negKeywords = await dbAll(db, `
            SELECT COUNT(*) as cnt, decision
            FROM negative_keyword_decision_log
            WHERE date(created_at) >= date('now', '-24 hours')
            GROUP BY decision
        `);

        // AI Learning jobs today
        const aiJobsToday = await dbGet(db, `
            SELECT COUNT(*) as cnt, SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) as success
            FROM ai_learning_jobs
            WHERE date(created_at) = date('now')
        `);

        // Worker health
        const workerHealth = await dbGet(db, `
            SELECT COUNT(*) as total,
                   SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as ok,
                   SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) as issues,
                   SUM(CASE WHEN last_run < datetime('now', '-2 hours') THEN 1 ELSE 0 END) as stale
            FROM worker_status
            WHERE key LIKE 'cron:%'
        `);

        // Data freshness - check workers not updated in 3+ hours
        const staleData = await dbAll(db, `
            SELECT key, worker_name, last_run, status,
                   ROUND((julianday('now') - julianday(last_run)) * 24) as hours_old
            FROM worker_status
            WHERE key LIKE 'cron:%'
            AND status = 'success'
            AND last_run < datetime('now', '-3 hours')
            ORDER BY last_run ASC
            LIMIT 10
        `);

        return {
            campaignChanges,
            patterns,
            winningApplied,
            negKeywords,
            aiJobsToday,
            workerHealth,
            staleData
        };
    } finally {
        db.close();
    }
}

async function analyzeSEOLearning() {
    const db = getDB();
    try {
        // Recent articles published
        const recentArticles = await dbAll(db, `
            SELECT a.keyword as keyword_title, a.client_id, a.published_at,
                   a.gsc_position as rank, c.nama as client_name
            FROM keywords a
            JOIN clients c ON c.client_id = a.client_id
            WHERE date(a.published_at) >= date('now', '-24 hours')
            AND a.published_at IS NOT NULL
            ORDER BY a.published_at DESC
            LIMIT 5
        `);

        // Keyword status
        const keywordStats = await dbGet(db, `
            SELECT
                SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) as published,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved
            FROM keywords
            WHERE date(created_at) >= date('now', '-7 days')
        `);

        // Rank changes (from rank_tracking)
        const rankChanges = await dbAll(db, `
            SELECT r.query as keyword, r.rank, r.clicks, r.ctr,
                   r.collected_at as checked_at, c.nama as client_name
            FROM rank_tracking r
            JOIN clients c ON c.client_id = r.client_id
            WHERE date(r.collected_at) >= date('now', '-1 day')
            AND r.rank > 0
            ORDER BY r.ctr DESC
            LIMIT 5
        `);

        // GSC indexing status
        const gscStatus = await dbGet(db, `
            SELECT SUM(total_submissions) as total_submitted, SUM(total_errors) as total_errors,
                   MAX(quota_exceeded_count) as quota_exceeded
            FROM gsc_quota_tracking
            WHERE date(date_key) >= date('now', '-7 days')
        `);

        return {
            recentArticles,
            keywordStats,
            rankChanges,
            gscStatus
        };
    } finally {
        db.close();
    }
}

async function analyzeAnalyticsLearning() {
    const db = getDB();
    try {
        // Recent funnel audits
        const funnelAnomalies = await dbAll(db, `
            SELECT f.client_id, f.source_medium as funnel_stage, f.sessions,
                   f.conversions, f.bounce_rate, c.nama as client_name,
                   f.audit_date
            FROM conversion_funnel_snapshots f
            JOIN clients c ON c.client_id = f.client_id
            WHERE date(f.audit_date) >= date('now', '-48 hours')
            AND f.bounce_rate > 40
            ORDER BY f.bounce_rate DESC
            LIMIT 5
        `);

        // Daily funnel audit
        const dailyFunnel = await dbAll(db, `
            SELECT d.client_id, d.sessions as total_sessions, d.conversions as total_conversions,
                   d.bounce_rate as overall_bounce_rate, d.audit_date,
                   c.nama as client_name
            FROM daily_funnel_audit d
            JOIN clients c ON c.client_id = d.client_id
            WHERE date(d.audit_date) >= date('now', '-24 hours')
            ORDER BY d.bounce_rate DESC
            LIMIT 5
        `);

        // Competitor movements
        const competitorMoves = await dbAll(db, `
            SELECT c.competitor_name, c.competitor_domain, m.movement_type,
                   m.old_value, m.new_value, m.detected_at, cr.nama as client_name
            FROM competitor_movements m
            JOIN competitor_registry c ON c.competitor_domain = m.competitor_domain
            JOIN clients cr ON cr.client_id = m.client_id
            WHERE date(m.detected_at) >= date('now', '-3 days')
            ORDER BY m.detected_at DESC
            LIMIT 5
        `);

        // Hourly metrics (most recent)
        const recentMetrics = await dbAll(db, `
            SELECT h.source, h.client_id, h.clicks, h.conversions, h.cost, h.cpa,
                   h.hour_key, h.date, c.nama as client_name
            FROM hourly_metrics h
            JOIN clients c ON c.client_id = h.client_id
            WHERE date(h.date) >= date('now', '-24 hours')
            AND h.source = 'outbound'
            ORDER BY h.recorded_at DESC
            LIMIT 10
        `);

        return {
            funnelAnomalies,
            dailyFunnel,
            competitorMoves,
            recentMetrics
        };
    } finally {
        db.close();
    }
}

async function generateProactiveReport() {
    const db = getDB();
    try {
        const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta',
            day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

        // Analyze all divisions
        const adsLearning = await analyzeGoogleAdsLearning();
        const seoLearning = await analyzeSEOLearning();
        const analyticsLearning = await analyzeAnalyticsLearning();

        // Build report sections
        const sections = [];

        // Header
        sections.push(`🤖 *DIVISION LEARNING REPORT*`);
        sections.push(`📅 ${now} WIB\n`);

        // Google Ads Section
        sections.push(`━━━━━━━━━━━━━━━━━━━`);
        sections.push(`📊 *GOOGLE ADS*`);

        if (adsLearning.workerHealth) {
            const { ok, issues, stale } = adsLearning.workerHealth;
            sections.push(`  Workers: ${ok} OK ${issues > 0 ? '⚠️ ' + issues + ' issues' : ''} ${stale > 0 ? '⏰ ' + stale + ' stale' : ''}`);
        }

        if (adsLearning.aiJobsToday) {
            sections.push(`  AI Learning: ${adsLearning.aiJobsToday.cnt} jobs today (${adsLearning.aiJobsToday.success} success)`);
        }

        if (adsLearning.negKeywords.length > 0) {
            const irrelevant = adsLearning.negKeywords.find(n => n.decision === 'learned_irrelevant');
            if (irrelevant) {
                sections.push(`  ⛔ Negative Keywords: ${irrelevant.cnt} irrelevant detected (waste prevention)`);
            }
        }

        if (adsLearning.patterns.length > 0) {
            sections.push(`  🧠 *Patterns Detected (7d):*`);
            adsLearning.patterns.slice(0, 3).forEach(p => {
                sections.push(`     • ${p.pattern_type || 'pattern'}: ${p.description?.substring(0, 60) || p.pattern_signature?.substring(0, 40) || 'pattern'} (${p.impact_score || p.confidence}% impact)`);
            });
        }

        if (adsLearning.winningApplied.length > 0) {
            sections.push(`  🏆 *Winning Applied (7d):*`);
            adsLearning.winningApplied.slice(0, 3).forEach(w => {
                const rec = typeof w.recommendation === 'string' ? w.recommendation : JSON.parse(w.recommendation || '[]');
                const recText = Array.isArray(rec) ? rec[0]?.substring(0, 50) : w.recommendation?.substring(0, 50);
                sections.push(`     • ${recText} → applied`);
            });
        }

        if (adsLearning.staleData && adsLearning.staleData.length > 0) {
            sections.push(`  ⏰ *Stale Workers (>3h):*`);
            adsLearning.staleData.slice(0, 5).forEach(s => {
                sections.push(`     • ${s.worker_name}: ${Math.round(s.hours_old)}h since last run`);
            });
        }

        // SEO Section
        sections.push(`\n━━━━━━━━━━━━━━━━━━━`);
        sections.push(`📝 *SEO*`);

        if (seoLearning.recentArticles.length > 0) {
            sections.push(`  📄 *Published (24h):*`);
            seoLearning.recentArticles.forEach(a => {
                sections.push(`     • ${a.keyword_title?.substring(0, 40)} - ${a.client_name} (rank: ${a.rank || 'N/A'})`);
            });
        } else {
            sections.push(`  📄 Published (24h): 0`);
        }

        if (seoLearning.keywordStats) {
            const { published, pending, approved } = seoLearning.keywordStats;
            sections.push(`  🔑 Keywords (7d): ${published || 0} published, ${pending || 0} pending, ${approved || 0} approved`);
        }

        if (seoLearning.rankChanges.length > 0) {
            sections.push(`  📈 *Top Performing Queries:*`);
            seoLearning.rankChanges.slice(0, 3).forEach(r => {
                sections.push(`     • ${r.keyword?.substring(0, 30)}: rank ${r.rank}, ${r.clicks} clicks, ${r.ctr}% CTR`);
            });
        }

        // Analytics Section
        sections.push(`\n━━━━━━━━━━━━━━━━━━━`);
        sections.push(`📈 *ANALYTICS*`);

        if (analyticsLearning.dailyFunnel.length > 0) {
            const latest = analyticsLearning.dailyFunnel[0];
            sections.push(`  Latest: ${latest.client_name} — ${latest.total_sessions} sessions, ${latest.total_conversions} conv`);
        }

        if (analyticsLearning.funnelAnomalies.length > 0) {
            sections.push(`  ⚠️ *High Bounce Rate:*`);
            analyticsLearning.funnelAnomalies.forEach(f => {
                sections.push(`     • ${f.client_name}: ${f.bounce_rate}% bounce, ${f.sessions} sessions, ${f.conversions} conv`);
            });
        }

        if (analyticsLearning.dailyFunnel.length > 0) {
            sections.push(`  📊 *Daily Funnel:*`);
            analyticsLearning.dailyFunnel.slice(0, 3).forEach(f => {
                sections.push(`     • ${f.client_name}: ${f.total_sessions} sessions, ${f.total_conversions} conv, ${f.overall_bounce_rate}% bounce`);
            });
        }

        if (analyticsLearning.competitorMoves.length > 0) {
            sections.push(`  🔍 *Competitor Movement:*`);
            analyticsLearning.competitorMoves.slice(0, 3).forEach(m => {
                sections.push(`     • ${m.competitor_name || m.competitor_domain}: ${m.movement_type}`);
            });
        }

        // Open Issues Section
        const openIssues = await dbGet(db, `
            SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE status = 'proposed'
        `);

        sections.push(`\n━━━━━━━━━━━━━━━━━━━`);
        sections.push(`⚡ *ACTION ITEMS*`);

        if (openIssues?.cnt > 0) {
            sections.push(`  📋 Pending Approvals: ${openIssues.cnt} items at ${getQueueApprovalUrl()}`);
        }

        // Check for credential issues
        const credIssues = await dbAll(db, `
            SELECT credential_name, is_valid FROM credential_status WHERE is_valid = 0
        `);
        if (credIssues.length > 0) {
            sections.push(`  🔑 *Credential Issues:*`);
            credIssues.forEach(c => {
                sections.push(`     • ${c.credential_name} — INVALID/EXPIRED`);
            });
        }

        // Footer
        sections.push(`\n━━━━━━━━━━━━━━━━━━━`);
        sections.push(`🤖 *Agency OS* | Proactive Learning`);
        sections.push(`⏰ Next report in 2 hours`);

        return sections.join('\n');
    } finally {
        db.close();
    }
}

module.exports = { generateProactiveReport, analyzeGoogleAdsLearning, analyzeSEOLearning, analyzeAnalyticsLearning };

// CLI mode for testing
if (require.main === module) {
    generateProactiveReport()
        .then(msg => {
            console.log(msg);
            process.exit(0);
        })
        .catch(e => {
            console.error('Error:', e.message);
            process.exit(1);
        });
}