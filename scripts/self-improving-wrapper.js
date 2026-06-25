// scripts/self-improving-wrapper.js
// Wrapper untuk workers memanggil self-improving loop
// Setiap worker HARUS memanggil ini setelah aksi/error

'use strict';

const fs = require('fs');
const path = require('path');

const SELF_IMPROVING_DIR = '/root/.openclaw/workspace/memory/self-improving';
const CORRECTIONS_FILE = path.join(SELF_IMPROVING_DIR, 'corrections.md');
const REFLECTIONS_FILE = path.join(SELF_IMPROVING_DIR, 'reflections.md');
const HOT_MEMORY_FILE = path.join(SELF_IMPROVING_DIR, 'hot.md');
const HEARTBEAT_STATE_FILE = path.join(SELF_IMPROVING_DIR, 'heartbeat-state.md');

const WORKER = 'self-improving-wrapper';

// Ensure directory exists
function ensureDir() {
    if (!fs.existsSync(SELF_IMPROVING_DIR)) {
        fs.mkdirSync(SELF_IMPROVING_DIR, { recursive: true });
    }
}

// ─── Log Correction (when user corrects or error occurs) ────────────────────────
async function logCorrection(type, context, lesson, details = {}) {
    ensureDir();
    const entry = [
        `## [${timestamp()}] ${type}`,
        `CONTEXT: ${context}`,
        `LESSON: ${lesson}`,
        details.error ? `ERROR: ${details.error}` : '',
        details.action ? `ACTION: ${details.action}` : '',
        `---`
    ].filter(Boolean).join('\n') + '\n';

    fs.appendFileSync(CORRECTIONS_FILE, entry);
    console.log(`[${WORKER}] 📝 Correction logged: ${type} → ${lesson}`);
    return entry;
}

// ─── Self-Reflect (after completing task) ─────────────────────────────────────
async function selfReflect(task, outcome, improvement, metrics = {}) {
    ensureDir();
    const entry = [
        `## [${timestamp()}] ${task}`,
        `OUTCOME: ${outcome}`,
        `IMPROVEMENT: ${improvement}`,
        metrics.successRate ? `SUCCESS_RATE: ${metrics.successRate}` : '',
        metrics.count ? `COUNT: ${metrics.count}` : '',
        `---`
    ].filter(Boolean).join('\n') + '\n';

    fs.appendFileSync(REFLECTIONS_FILE, entry);
    console.log(`[${WORKER}] 🤔 Self-reflect: ${task} → ${improvement}`);
    return entry;
}

// ─── Log Successful Pattern (after 3+ successful actions) ──────────────────────
async function logWinningPattern(pattern, evidence, clientId = 'system') {
    ensureDir();
    const entry = [
        `## [${timestamp()}] WINNING PATTERN`,
        `PATTERN: ${pattern}`,
        `EVIDENCE: ${evidence}`,
        `CLIENT: ${clientId}`,
        `CONFIDENCE: confirmed`,
        `---`
    ].join('\n') + '\n';

    fs.appendFileSync(HOT_MEMORY_FILE, entry);
    console.log(`[${WORKER}] 🏆 Winning pattern logged: ${pattern}`);
    return entry;
}

// ─── Update Heartbeat State ───────────────────────────────────────────────────
async function updateHeartbeatState(state) {
    ensureDir();
    const current = readHeartbeatState();
    const updated = {
        ...current,
        lastRun: timestamp(),
        consecutiveIssues: state.consecutiveIssues ?? current.consecutiveIssues,
        actionsTaken: state.actionsTaken ?? [],
        pendingReviews: state.pendingReviews ?? [],
        ...state
    };
    fs.writeFileSync(HEARTBEAT_STATE_FILE, JSON.stringify(updated, null, 2));
    return updated;
}

function readHeartbeatState() {
    ensureDir();
    try {
        if (fs.existsSync(HEARTBEAT_STATE_FILE)) {
            return JSON.parse(fs.readFileSync(HEARTBEAT_STATE_FILE, 'utf8'));
        }
    } catch {}
    return {
        lastRun: null,
        consecutiveIssues: 0,
        actionsTaken: [],
        pendingReviews: []
    };
}

// ─── Check Heartbeat Conditions ─────────────────────────────────────────────────
async function checkHeartbeatConditions() {
    const state = readHeartbeatState();
    const checks = [];

    const { getDB, dbGet } = require('./outbound/_base');

    // Check 1: Worker health
    let db = getDB();
    try {
        const failures = await dbGet(db, 'SELECT COUNT(*) as c FROM worker_status WHERE status = ? AND updated_at < datetime("now", "-1 hour")', ['failed']);
        if (failures > 2) {
            checks.push({ type: 'worker_failure', severity: 'high', message: `${failures} workers failing` });
        }
    } finally {
        db.close();
    }

    // Check 2: Data freshness
    db = getDB();
    try {
        const stale = await dbGet(db, 'SELECT COUNT(*) as c FROM ads_snapshots WHERE timestamp < datetime("now", "-24 hours")');
        if (stale > 0) {
            checks.push({ type: 'data_stale', severity: 'medium', message: `${stale} stale ads_snapshots` });
        }
    } finally {
        db.close();
    }

    // Check 3: Strategy queue backlog
    db = getDB();
    try {
        const proposed = await dbGet(db, 'SELECT COUNT(*) as c FROM strategy_action_queue WHERE status = ?', ['proposed']);
        if (proposed > 50) {
            checks.push({ type: 'queue_backlog', severity: 'high', message: `${proposed} items need Boss approval` });
        }
    } finally {
        db.close();
    }

    return checks;
}

// ─── Auto-invoke self-improvement (core loop) ─────────────────────────────────
async function autoImprove(clientId, actionType, context, result, details = {}) {
    ensureDir();

    // Log the action
    await logCorrection(actionType, context, result, details);

    // Check if pattern (3+ similar = winning pattern)
    const recentCorrections = getRecentCorrections(actionType);
    if (recentCorrections >= 3) {
        await logWinningPattern(
            `${actionType}: ${context}`,
            `Occurred ${recentCorrections}+ times`,
            clientId
        );
    }

    // Update heartbeat state
    await updateHeartbeatState({
        actionsTaken: [`${actionType}: ${result}`],
        lastImprovement: timestamp()
    });
}

function getRecentCorrections(type) {
    ensureDir();
    try {
        if (fs.existsSync(CORRECTIONS_FILE)) {
            const content = fs.readFileSync(CORRECTIONS_FILE, 'utf8');
            const matches = content.match(new RegExp(`## \\[.*\\] ${type}`, 'g'));
            return matches ? matches.length : 0;
        }
    } catch {}
    return 0;
}

function timestamp() {
    return new Date().toISOString();
}

// ─── Module exports ────────────────────────────────────────────────────────────
module.exports = {
    logCorrection,
    selfReflect,
    logWinningPattern,
    updateHeartbeatState,
    checkHeartbeatConditions,
    autoImprove,
    CORRECTIONS_FILE,
    REFLECTIONS_FILE,
    HOT_MEMORY_FILE,
    HEARTBEAT_STATE_FILE
};

if (require.main === module) {
    // Test
    console.log('\n🧠 Self-Improving Wrapper Test\n');

    logCorrection('bid_adjust', 'increased bid 10% on campaign X', 'cpa improved 20% next day', { action: 'bid_increase' })
        .then(() => selfReflect('optimize-bid', 'cpa reduced from 80k to 65k', 'use conversion value not raw clicks', { successRate: 0.2 }))
        .then(() => updateHeartbeatState({ consecutiveIssues: 0, actionsTaken: ['bid_adjust test'] }))
        .then(() => checkHeartbeatConditions())
        .then(checks => {
            console.log('\n📊 Heartbeat checks:', JSON.stringify(checks, null, 2));
            console.log('\n✅ Self-improving wrapper working');
        })
        .catch(e => console.error('❌ Error:', e.message));
}
