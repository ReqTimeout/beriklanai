/**
 * SUBAGENT DISPATCHER
 *
 * Async non-blocking dispatcher for Gemini-powered analysis jobs.
 * Fires tasks in the background without blocking the caller (cron or API handler).
 *
 * Architecture: 90% JS Crons (data collection) + 10% Gemini Subagents (analysis)
 *
 * Usage:
 *   const dispatcher = require('./subagent-dispatcher');
 *
 *   // Fire-and-forget (non-blocking):
 *   dispatcher.dispatchStrategy('bestproperty.biz');
 *   dispatcher.dispatchLearning('foryourtrip.id');
 *
 *   // Run for all active clients (blocking — use in cron workers):
 *   await dispatcher.runStrategyAll();
 *   await dispatcher.runLearningAll();
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])))
    );
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        })
    );
}

/** Ensure dispatch_log table exists for tracking */
async function ensureDispatchLog() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS subagent_dispatch_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_name TEXT NOT NULL,
            client_id TEXT,
            status TEXT DEFAULT 'dispatched',
            started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            finished_at DATETIME,
            error TEXT,
            duration_ms INTEGER
        )
    `);
}

async function logDispatch(taskName, clientId, status, error = null, startedAt = null, durationMs = null) {
    try {
        if (status === 'dispatched') {
            await dbRun(
                `INSERT INTO subagent_dispatch_log (task_name, client_id, status, started_at) VALUES (?, ?, 'dispatched', datetime('now'))`,
                [taskName, clientId]
            );
        } else {
            await dbRun(
                `UPDATE subagent_dispatch_log
                 SET status = ?, finished_at = datetime('now'), error = ?, duration_ms = ?
                 WHERE task_name = ? AND client_id = ? AND status = 'dispatched'
                   AND started_at >= datetime('now', '-1 hour')`,
                [status, error || null, durationMs || null, taskName, clientId]
            );
        }
    } catch (e) {
        console.warn('[Dispatcher] Log write failed:', e.message);
    }
}

/**
 * Fire a strategy composition job for one client — non-blocking.
 * Uses setImmediate to run after the current call-stack clears.
 */
function dispatchStrategy(clientId) {
    console.log(`[Dispatcher] Strategy dispatch queued: ${clientId}`);
    setImmediate(async () => {
        const t0 = Date.now();
        try {
            await ensureDispatchLog();
            await logDispatch('strategy-composer', clientId, 'dispatched');

            const { StrategyComposer } = require('./subagent-strategy-composer');
            const composer = new StrategyComposer();
            await composer.composeStrategy(clientId);

            const duration = Date.now() - t0;
            await logDispatch('strategy-composer', clientId, 'success', null, null, duration);
            console.log(`[Dispatcher] Strategy done: ${clientId} (${duration}ms)`);
        } catch (err) {
            const duration = Date.now() - t0;
            await logDispatch('strategy-composer', clientId, 'error', err.message, null, duration);
            console.error(`[Dispatcher] Strategy failed: ${clientId}`, err.message);
        }
    });

    return { dispatched: true, task: 'strategy-composer', clientId };
}

/**
 * Fire an AI learning job for one client — non-blocking.
 */
function dispatchLearning(clientId) {
    console.log(`[Dispatcher] Learning dispatch queued: ${clientId}`);
    setImmediate(async () => {
        const t0 = Date.now();
        try {
            await ensureDispatchLog();
            await logDispatch('ai-learning', clientId, 'dispatched');

            const { runClientAILearning } = require('./middleware/ai-learning-engine');
            await runClientAILearning(clientId, 'subagent-dispatcher', { blocking: true });

            const duration = Date.now() - t0;
            await logDispatch('ai-learning', clientId, 'success', null, null, duration);
            console.log(`[Dispatcher] Learning done: ${clientId} (${duration}ms)`);
        } catch (err) {
            const duration = Date.now() - t0;
            await logDispatch('ai-learning', clientId, 'error', err.message, null, duration);
            console.error(`[Dispatcher] Learning failed: ${clientId}`, err.message);
        }
    });

    return { dispatched: true, task: 'ai-learning', clientId };
}

/**
 * Run strategy composition for ALL active clients sequentially (blocking).
 * For use as a standalone cron worker.
 *
 * Runs sequentially (not parallel) to avoid hammering Gemini API.
 */
async function runStrategyAll() {
    await ensureDispatchLog();
    const clients = await dbAll(
        `SELECT client_id, nama FROM clients WHERE status = 'active' ORDER BY client_id`
    );

    console.log(`[Dispatcher:StrategyAll] Running for ${clients.length} clients...`);

    for (const client of clients) {
        const t0 = Date.now();
        await logDispatch('strategy-composer', client.client_id, 'dispatched');
        try {
            const { StrategyComposer } = require('./subagent-strategy-composer');
            const composer = new StrategyComposer();
            await composer.composeStrategy(client.client_id);

            const duration = Date.now() - t0;
            await logDispatch('strategy-composer', client.client_id, 'success', null, null, duration);
            console.log(`[Dispatcher:StrategyAll] ✅ ${client.client_id} (${duration}ms)`);
        } catch (err) {
            const duration = Date.now() - t0;
            await logDispatch('strategy-composer', client.client_id, 'error', err.message, null, duration);
            console.error(`[Dispatcher:StrategyAll] ❌ ${client.client_id}:`, err.message);
        }

        // 3-second gap between clients to respect Gemini rate limits
        await new Promise(r => setTimeout(r, 3000));
    }

    console.log('[Dispatcher:StrategyAll] All clients processed.');
}

/**
 * Run AI learning for ALL active clients sequentially (blocking).
 * For use as a standalone cron worker.
 */
async function runLearningAll() {
    await ensureDispatchLog();
    const clients = await dbAll(
        `SELECT client_id, nama FROM clients WHERE status = 'active' ORDER BY client_id`
    );

    console.log(`[Dispatcher:LearningAll] Running for ${clients.length} clients...`);

    for (const client of clients) {
        const t0 = Date.now();
        await logDispatch('ai-learning', client.client_id, 'dispatched');
        try {
            const { runClientAILearning } = require('./middleware/ai-learning-engine');
            await runClientAILearning(client.client_id, 'subagent-dispatcher-batch', { blocking: true });

            const duration = Date.now() - t0;
            await logDispatch('ai-learning', client.client_id, 'success', null, null, duration);
            console.log(`[Dispatcher:LearningAll] ✅ ${client.client_id} (${duration}ms)`);
        } catch (err) {
            const duration = Date.now() - t0;
            await logDispatch('ai-learning', client.client_id, 'error', err.message, null, duration);
            console.error(`[Dispatcher:LearningAll] ❌ ${client.client_id}:`, err.message);
        }

        await new Promise(r => setTimeout(r, 3000));
    }

    console.log('[Dispatcher:LearningAll] All clients processed.');
}

module.exports = {
    dispatchStrategy,
    dispatchLearning,
    runStrategyAll,
    runLearningAll,
};

// CLI entrypoint: node subagent-dispatcher.js [strategy|learning]
if (require.main === module) {
    const task = process.argv[2] || 'strategy';
    (async () => {
        if (task === 'strategy') {
            await runStrategyAll();
        } else if (task === 'learning') {
            await runLearningAll();
        } else {
            console.error('Usage: node subagent-dispatcher.js [strategy|learning]');
            process.exit(1);
        }
        process.exit(0);
    })().catch(err => {
        console.error('[Dispatcher] Fatal:', err.message);
        process.exit(1);
    });
}
