// scripts/heartbeat-self-improving.js
// Heartbeat Self-Improving Connector
//
// Runs every 15 min (via heartbeat-monitor cron or standalone)
// Checks all system conditions and logs learnings to self-improving memory
//
// Usage:
//   node scripts/heartbeat-self-improving.js              (standalone test)
//   node scripts/heartbeat-self-improving.js --alert      (send Telegram alert if issues)
//
// Cron: Already wired via heartbeat-monitor (every 15 min)
//

'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const { getDB, dbGet, dbAll } = require('./outbound/_base');

const SI_DIR = '/root/.openclaw/workspace/memory/self-improving';
const CORRECTIONS_FILE = `${SI_DIR}/corrections.md`;
const REFLECTIONS_FILE = `${SI_DIR}/reflections.md`;
const HEARTBEAT_STATE_FILE = `${SI_DIR}/heartbeat-state.json`;
const WORKER = 'heartbeat-self-improving';

// ─── Logging helpers ─────────────────────────────────────────────────────────
function log(msg, type = 'INFO') {
    const prefix = type === 'ERROR' ? '❌' : type === 'WARN' ? '⚠️' : '✓';
    console.log(`[${WORKER}] ${prefix} ${msg}`);
}

function ts() {
    return new Date().toISOString();
}

// Ensure self-improving dir exists
function ensureDir() {
    const dir = require('path').resolve(__dirname, '..', 'memory', 'self-improving');
    if (!require('fs').existsSync(dir)) {
        require('fs').mkdirSync(dir, { recursive: true });
    }
    return dir;
}

// ─── Read/Write Heartbeat State ─────────────────────────────────────────────
function readHeartbeatState() {
    try {
        if (require('fs').existsSync(HEARTBEAT_STATE_FILE)) {
            return JSON.parse(require('fs').readFileSync(HEARTBEAT_STATE_FILE, 'utf8'));
        }
    } catch {}
    return {
        lastRun: null,
        consecutiveIssues: 0,
        totalRuns: 0,
        issues: []
    };
}

function writeHeartbeatState(state) {
    require('fs').writeFileSync(HEARTBEAT_STATE_FILE, JSON.stringify(state, null, 2));
}

// ─── Check System Conditions ─────────────────────────────────────────────────
async function checkConditions() {
    const issues = [];
    const checks = [];

    const db = getDB();

    try {
        // Check 1: Worker Health
        const workerHealth = await dbGet(db, `
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) as ok,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
            FROM worker_status
            WHERE updated_at >= datetime('now', '-30 minutes')
        `);

        if (workerHealth?.failed > 2) {
            issues.push({
                type: 'worker_failure',
                severity: 'high',
                message: `${workerHealth.failed} workers failing`,
                count: workerHealth.failed
            });
        }
        checks.push({ name: 'worker_health', ok: workerHealth?.failed <= 2, detail: workerHealth });

        // Check 2: Data Freshness (ads_snapshots)
        const staleAds = await dbGet(db, `
            SELECT COUNT(*) as c FROM ads_snapshots
            WHERE timestamp < datetime('now', '-24 hours')
        `);

        if (staleAds?.c > 0) {
            issues.push({
                type: 'data_stale',
                severity: 'medium',
                message: `${staleAds.c} stale ads_snapshots (>24h)`,
                count: staleAds.c
            });
        }
        checks.push({ name: 'ads_freshness', ok: staleAds?.c === 0, detail: staleAds });

        // Check 3: Strategy Queue Backlog
        const queueBacklog = await dbGet(db, `
            SELECT COUNT(*) as c FROM strategy_action_queue
            WHERE status = 'proposed'
        `);

        if (queueBacklog?.c > 50) {
            issues.push({
                type: 'queue_backlog',
                severity: 'high',
                message: `${queueBacklog.c} items need Boss approval`,
                count: queueBacklog.c
            });
        }
        checks.push({ name: 'queue_backlog', ok: queueBacklog?.c <= 50, detail: queueBacklog });

        // Check 4: Outbound Pipeline
        const outboundStats = await dbGet(db, `
            SELECT COUNT(*) as prospects,
                   SUM(CASE WHEN contacted = 1 THEN 1 ELSE 0 END) as contacted
            FROM prospect_database
        `);

        // Check if outbound is stagnant (no new prospects in 7 days)
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const noNewProspects = await dbGet(db, `
            SELECT COUNT(*) as c FROM scraped_prospects
            WHERE scraped_at < ?
        `, [sevenDaysAgo]);

        if (noNewProspects?.c > 0 && outboundStats?.prospects < 10) {
            issues.push({
                type: 'outbound_stagnant',
                severity: 'medium',
                message: 'Outbound pipeline needs attention',
                count: outboundStats?.prospects || 0
            });
        }
        checks.push({ name: 'outbound_pipeline', ok: outboundStats?.prospects > 10, detail: outboundStats });

        // Check 5: AI Learning Jobs (is the system learning?)
        const today = new Date().toISOString().slice(0, 10);
        const aiJobsToday = await dbGet(db, `
            SELECT COUNT(*) as c FROM ai_learning_jobs
            WHERE date(created_at) = ?
        `, [today]);

        if (aiJobsToday?.c === 0) {
            issues.push({
                type: 'no_learning',
                severity: 'low',
                message: 'No AI learning jobs processed today',
                count: 0
            });
        }
        checks.push({ name: 'ai_learning', ok: aiJobsToday?.c > 0, detail: aiJobsToday });

        // Check 6: Meta Ads (token expired?)
        const metaHealth = await dbGet(db, `
            SELECT MAX(timestamp) as last_run FROM ads_snapshots
            WHERE platform = 'meta'
        `);

        let hoursSinceMeta = null;
        if (metaHealth?.last_run) {
            hoursSinceMeta = (Date.now() - new Date(metaHealth.last_run).getTime()) / (1000 * 60 * 60);
            if (hoursSinceMeta > 24) {
                issues.push({
                    type: 'meta_token_expired',
                    severity: 'high',
                    message: 'Meta ads data stale (token likely expired)',
                    count: Math.floor(hoursSinceMeta)
                });
            }
        }
        checks.push({ name: 'meta_ads', ok: !hoursSinceMeta || hoursSinceMeta <= 24, detail: { hours: hoursSinceMeta } });

    } finally {
        db.close();
    }

    return { issues, checks };
}

// ─── Log Issues to Self-Improving ────────────────────────────────────────────
function logIssues(issues) {
    ensureDir();
    const fs = require('fs');

    for (const issue of issues) {
        const entry = [
            `## [${ts()}] ${issue.type}`,
            `CONTEXT: ${issue.message}`,
            `LESSON: Detected during heartbeat check — ${issue.severity} severity`,
            `SEVERITY: ${issue.severity}`,
            `ACTION: ${issue.severity === 'high' ? 'Requires immediate attention' : 'Monitor'}`,
            `---`
        ].join('\n') + '\n';

        fs.appendFileSync(CORRECTIONS_FILE, entry);
    }

    return issues.length;
}

// ─── Update Heartbeat State ────────────────────────────────────────────────────
function updateState(issues, results) {
    const state = readHeartbeatState();
    const newState = {
        lastRun: ts(),
        totalRuns: (state.totalRuns || 0) + 1,
        consecutiveIssues: issues.length > 0 ? (state.consecutiveIssues || 0) + 1 : 0,
        lastIssues: issues.map(i => i.type),
        checksSummary: {
            ok: results.checks.filter(c => c.ok).length,
            failed: results.checks.filter(c => !c.ok).length
        }
    };
    writeHeartbeatState(newState);
    return newState;
}

// ─── Send Telegram Alert (if high severity issues) ───────────────────────────
async function sendAlertIfNeeded(issues, state) {
    const highSeverity = issues.filter(i => i.severity === 'high');
    if (highSeverity.length === 0) return;

    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_OWNER_ID || '1474849212';

    if (!token) {
        log('Telegram not configured, skipping alert', 'WARN');
        return;
    }

    const message = [
        `🔴 *HEARTBEAT ALERT*`,
        ``,
        `⚠️ *${highSeverity.length} high-severity issues detected*`,
        ``,
        ...highSeverity.map(i => `• ${i.message}`),
        ``,
        `Run: ${state.lastRun}`,
        `🤖 *Agency OS* | Heartbeat Monitor`
    ].join('\n');

    try {
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'Markdown' })
        });
        log('Alert sent to Telegram', 'INFO');
    } catch (e) {
        log(`Telegram alert failed: ${e.message}`, 'ERROR');
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    const sendAlert = process.argv.includes('--alert');
    const testMode = process.argv.includes('--test');

    log(`\n💓 HEARTBEAT SELF-IMPROVING`);
    log(`   Mode: ${testMode ? 'TEST' : 'LIVE'}`);
    log(`   Alert on high severity: ${sendAlert ? 'YES' : 'NO'}\n`);

    // Run checks
    const { issues, checks } = await checkConditions();

    // Log to self-improving
    const logged = logIssues(issues);
    log(`Logged ${logged} issues to self-improving`);

    // Update state
    const state = updateState(issues, { checks });
    log(`State: ${state.checksSummary.ok}/${checks.length} checks OK, ${issues.length} issues`);

    // Send alert if needed
    if (sendAlert && issues.length > 0) {
        await sendAlertIfNeeded(issues, state);
    }

    // Summary
    log(`\n${'═'.repeat(50)}`);
    log(`📊 HEARTBEAT SUMMARY`);
    log(`   Total runs: ${state.totalRuns}`);
    log(`   Consecutive issues: ${state.consecutiveIssues}`);
    log(`   Checks: ${state.checksSummary.ok} OK / ${state.checksSummary.failed} failed`);
    log(`   Issues logged: ${issues.length}`);

    if (issues.length > 0) {
        log(`\n⚠️ ISSUES:`);
        issues.forEach(i => log(`   • [${i.severity.toUpperCase()}] ${i.message}`, i.severity === 'high' ? 'ERROR' : 'WARN'));
    }

    log(`${'═'.repeat(50)}\n`);

    // Cleanup state file if it gets too big
    try {
        const stateContent = require('fs').readFileSync(HEARTBEAT_STATE_FILE, 'utf8');
        if (stateContent.length > 10000) {
            const trimmed = {
                lastRun: state.lastRun,
                totalRuns: state.totalRuns,
                consecutiveIssues: state.consecutiveIssues,
                note: 'Trimmed old state'
            };
            require('fs').writeFileSync(HEARTBEAT_STATE_FILE, JSON.stringify(trimmed, null, 2));
            log('State file trimmed (was too large)', 'INFO');
        }
    } catch {}

    return { issues, state, checks };
}

// ─── Module exports ───────────────────────────────────────────────────────────
module.exports = { checkConditions, logIssues, updateState, main };

if (require.main === module) {
    main().then(r => {
        console.log('\n✅ Heartbeat self-improving complete');
        process.exit(r.issues.filter(i => i.severity === 'high').length > 0 ? 1 : 0);
    }).catch(e => {
        console.error('❌ Fatal:', e.message);
        process.exit(1);
    });
}
