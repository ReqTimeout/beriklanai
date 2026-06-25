#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const { execFile } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

const MAX_CONCURRENT = Number(process.env.SUBAGENT_POOL_MAX_CONCURRENT || 5);
const MAX_RUNTIME_MINUTES = Number(process.env.SUBAGENT_POOL_MAX_RUNTIME_MINUTES || 10);
const DEFAULT_MAX_RETRIES = 1;

const TASK_TYPES = {
    'strategy-analyze': { skill: 'strategy-brain', parallel: false, priority: 'high' },
    'market-research': { skill: 'market-research', parallel: true, priority: 'medium' },
    'competitor-analysis': { skill: 'competitor-watch', parallel: true, priority: 'medium' },
    'conversion-audit': { skill: 'analytics', parallel: false, priority: 'high' },
    'seo-write-article': { skill: 'seo-writer', parallel: true, priority: 'medium' },
    'lp-audit': { skill: 'landing-page', parallel: true, priority: 'medium' },
    'pattern-learn': { skill: 'ai-learning', parallel: false, priority: 'high' },
    'playbook-generate': { skill: 'ai-learning', parallel: false, priority: 'high' },
};

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 };

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function execFileAsync(bin, args, options = {}) {
    return new Promise((resolve) => {
        execFile(bin, args, { timeout: options.timeout || 45000 }, (error, stdout, stderr) => {
            resolve({
                ok: !error,
                error: error ? String(error.message || error) : null,
                stdout: String(stdout || ''),
                stderr: String(stderr || ''),
            });
        });
    });
}

function parseJsonLoose(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch (_) {
        const first = text.indexOf('{');
        const last = text.lastIndexOf('}');
        if (first >= 0 && last > first) {
            try {
                return JSON.parse(text.slice(first, last + 1));
            } catch (_) {}
        }
    }
    return null;
}

function sanitizeLabel(input) {
    const base = String(input || 'subagent-task').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    return base.slice(0, 80) || `subagent-${Date.now()}`;
}

function normalizePriority(priority) {
    const p = String(priority || 'medium').toLowerCase();
    return PRIORITY_ORDER[p] === undefined ? 'medium' : p;
}

async function ensureSchema() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS subagent_pool_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_action_id INTEGER,
            task_type TEXT NOT NULL,
            client_id TEXT,
            task_text TEXT NOT NULL,
            label TEXT NOT NULL,
            priority TEXT DEFAULT 'medium',
            status TEXT DEFAULT 'pending',
            retry_count INTEGER DEFAULT 0,
            max_retries INTEGER DEFAULT 1,
            next_run_at DATETIME,
            session_id TEXT,
            started_at DATETIME,
            finished_at DATETIME,
            result_json TEXT,
            error_message TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_subagent_queue_status_priority
        ON subagent_pool_queue(status, priority, created_at)
    `);

    await dbRun(`
        CREATE TABLE IF NOT EXISTS subagent_pool_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            queue_id INTEGER NOT NULL,
            session_id TEXT,
            label TEXT,
            status TEXT,
            started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            ended_at DATETIME,
            metadata_json TEXT,
            FOREIGN KEY(queue_id) REFERENCES subagent_pool_queue(id)
        )
    `);
}

async function enqueueTask(task) {
    const taskType = String(task.taskType || 'strategy-analyze');
    const taskText = String(task.taskText || '').trim();
    if (!taskText) throw new Error('taskText is required');

    const label = sanitizeLabel(task.label || `${taskType}-${task.clientId || 'global'}`);
    const priority = normalizePriority(task.priority || TASK_TYPES[taskType]?.priority || 'medium');

    const ins = await dbRun(
        `INSERT INTO subagent_pool_queue
         (source_action_id, task_type, client_id, task_text, label, priority, status, max_retries, next_run_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, datetime('now'))`,
        [task.sourceActionId || null, taskType, task.clientId || null, taskText, label, priority, DEFAULT_MAX_RETRIES]
    );

    return { queue_id: ins.lastID, label, priority };
}

async function enqueueFromStrategyQueue(limit = 20) {
    const rows = await dbAll(
        `SELECT id, client_id, action_area, recommendation, priority
         FROM strategy_action_queue
         WHERE status = 'proposed' AND approval_status = 'pending'
         ORDER BY created_at ASC
         LIMIT ?`,
        [limit]
    );

    let queued = 0;
    for (const row of rows) {
        const exists = await dbGet(
            `SELECT id FROM subagent_pool_queue
             WHERE source_action_id = ? AND status IN ('pending', 'running')
             ORDER BY id DESC LIMIT 1`,
            [row.id]
        );
        if (exists) continue;

        await enqueueTask({
            sourceActionId: row.id,
            taskType: 'strategy-analyze',
            clientId: row.client_id,
            taskText: row.recommendation || `${row.action_area || 'strategy'} analysis`,
            priority: row.priority || 'medium',
            label: `strategy-${row.client_id}-${row.id}`,
        });
        queued += 1;
    }

    return { scanned: rows.length, queued };
}

async function countRunning() {
    const row = await dbGet(`SELECT COUNT(*) AS c FROM subagent_pool_queue WHERE status = 'running'`);
    return Number(row?.c || 0);
}

async function fetchPending(limit = MAX_CONCURRENT) {
    const rows = await dbAll(
        `SELECT * FROM subagent_pool_queue
         WHERE status = 'pending'
           AND (next_run_at IS NULL OR datetime(next_run_at) <= datetime('now'))
         ORDER BY
           CASE priority
             WHEN 'urgent' THEN 0
             WHEN 'high' THEN 1
             WHEN 'medium' THEN 2
             ELSE 3
           END,
           created_at ASC
         LIMIT ?`,
        [limit]
    );
    return rows;
}

async function runOpenClawSpawn(task) {
    const args = [
        'sessions',
        'spawn',
        '--runtime',
        'subagent',
        '--mode',
        'run',
        '--task',
        task.task_text,
        '--label',
        task.label,
        '--json',
    ];

    const proc = await execFileAsync('openclaw', args, { timeout: 60000 });
    const parsed = parseJsonLoose(proc.stdout) || parseJsonLoose(proc.stderr) || {};

    const sessionId = parsed.id || parsed.sessionId || parsed.session_id || null;
    if (!proc.ok || !sessionId) {
        throw new Error(`spawn failed: ${proc.error || proc.stderr || proc.stdout || 'unknown error'}`);
    }

    return {
        session_id: String(sessionId),
        raw: parsed,
    };
}

async function runOpenClawYield(sessionId) {
    const args = ['sessions', 'yield', '--session-id', String(sessionId), '--message', 'aggregate-results', '--json'];
    const proc = await execFileAsync('openclaw', args, { timeout: 60000 });
    const parsed = parseJsonLoose(proc.stdout) || parseJsonLoose(proc.stderr) || {};

    return {
        ok: proc.ok,
        parsed,
        raw_stdout: proc.stdout,
        raw_stderr: proc.stderr,
    };
}

async function runOpenClawSessionsList() {
    const args = ['sessions', 'list', '--json'];
    const proc = await execFileAsync('openclaw', args, { timeout: 60000 });
    const parsed = parseJsonLoose(proc.stdout) || parseJsonLoose(proc.stderr) || {};
    const sessions = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed.sessions) ? parsed.sessions : []);
    return {
        ok: proc.ok,
        sessions,
    };
}

async function markTaskRunning(task, spawnResult) {
    await dbRun(
        `UPDATE subagent_pool_queue
         SET status = 'running', session_id = ?, started_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`,
        [spawnResult.session_id, task.id]
    );

    await dbRun(
        `INSERT INTO subagent_pool_sessions (queue_id, session_id, label, status, metadata_json)
         VALUES (?, ?, ?, 'running', ?)`,
        [task.id, spawnResult.session_id, task.label, JSON.stringify(spawnResult.raw || {})]
    );
}

async function markTaskDone(task, yieldResult) {
    const payload = JSON.stringify(yieldResult.parsed || { output: yieldResult.raw_stdout || '' });

    await dbRun(
        `UPDATE subagent_pool_queue
         SET status = 'done', finished_at = datetime('now'), result_json = ?, error_message = NULL, updated_at = datetime('now')
         WHERE id = ?`,
        [payload, task.id]
    );

    await dbRun(
        `UPDATE subagent_pool_sessions
         SET status = 'done', ended_at = datetime('now')
         WHERE queue_id = ? AND session_id = ?`,
        [task.id, task.session_id]
    );

    if (task.source_action_id) {
        await dbRun(
            `UPDATE strategy_action_queue
             SET last_result = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [payload.slice(0, 1000), task.source_action_id]
        );
    }
}

async function markTaskFailed(task, errorMessage) {
    const retryCount = Number(task.retry_count || 0);
    const maxRetries = Number(task.max_retries || DEFAULT_MAX_RETRIES);

    if (retryCount < maxRetries) {
        const backoffMinutes = Math.pow(2, retryCount + 1);
        await dbRun(
            `UPDATE subagent_pool_queue
             SET status = 'pending', retry_count = retry_count + 1,
                 error_message = ?,
                 next_run_at = datetime('now', ?),
                 updated_at = datetime('now')
             WHERE id = ?`,
            [String(errorMessage || 'failed'), `+${backoffMinutes} minutes`, task.id]
        );
        return;
    }

    await dbRun(
        `UPDATE subagent_pool_queue
         SET status = 'failed', finished_at = datetime('now'), error_message = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [String(errorMessage || 'failed'), task.id]
    );

    await dbRun(
        `UPDATE subagent_pool_sessions
         SET status = 'failed', ended_at = datetime('now')
         WHERE queue_id = ? AND session_id = ?`,
        [task.id, task.session_id || null]
    );

    await sendAlert(
        'WARNING',
        'SUBAGENT_POOL_TASK_FAILED',
        task.client_id || 'system',
        `Sub-agent pool task gagal: ${task.task_type || 'unknown'}`,
        `queue_id=${task.id} session_id=${task.session_id || '-'} error=${String(errorMessage || 'unknown').slice(0, 400)}`,
        'Periksa queue sub-agent dan retry/backoff status.'
    ).catch(() => null);

    if (task.source_action_id) {
        await dbRun(
            `UPDATE strategy_action_queue
             SET last_result = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [`subagent_failed:${String(errorMessage || 'unknown').slice(0, 900)}`, task.source_action_id]
        );
    }
}

async function cleanupStaleRunning() {
    const stale = await dbAll(
        `SELECT * FROM subagent_pool_queue
         WHERE status = 'running'
           AND datetime(started_at) <= datetime('now', ?)` ,
        [`-${MAX_RUNTIME_MINUTES} minutes`]
    );

    for (const task of stale) {
        await markTaskFailed(task, `session_timeout_after_${MAX_RUNTIME_MINUTES}m`);
    }

    return stale.length;
}

async function dispatchPending() {
    const currentlyRunning = await countRunning();
    const capacity = Math.max(0, MAX_CONCURRENT - currentlyRunning);
    if (capacity <= 0) return { dispatched: 0 };

    const pending = await fetchPending(capacity);
    let dispatched = 0;

    for (const task of pending) {
        try {
            const spawn = await runOpenClawSpawn(task);
            await markTaskRunning(task, spawn);
            dispatched += 1;
        } catch (err) {
            await markTaskFailed(task, err.message);
        }
    }

    return { dispatched };
}

async function harvestRunning() {
    const running = await dbAll(`SELECT * FROM subagent_pool_queue WHERE status = 'running'`);
    const listed = await runOpenClawSessionsList();
    const sessionSet = new Set(
        (listed.sessions || []).map((s) => String(s.id || s.sessionId || s.session_id || ''))
    );
    let completed = 0;

    for (const task of running) {
        if (!task.session_id) {
            await markTaskFailed(task, 'missing_session_id');
            continue;
        }

        if (listed.ok && !sessionSet.has(String(task.session_id))) {
            await markTaskFailed(task, 'session_not_found_in_sessions_list');
            continue;
        }

        const yielded = await runOpenClawYield(task.session_id);
        if (!yielded.ok) {
            continue;
        }

        await markTaskDone(task, yielded);
        completed += 1;
    }

    return { completed };
}

async function runOnce(options = {}) {
    await ensureSchema();

    const syncResult = options.skipSync ? { scanned: 0, queued: 0 } : await enqueueFromStrategyQueue(25);
    const staleCleaned = await cleanupStaleRunning();
    const dispatch = await dispatchPending();
    const harvest = await harvestRunning();

    return {
        max_concurrent: MAX_CONCURRENT,
        sync: syncResult,
        stale_cleaned: staleCleaned,
        dispatch,
        harvest,
        timestamp: new Date().toISOString(),
    };
}

async function main() {
    const args = process.argv.slice(2);
    const skipSync = args.includes('--skip-sync');
    const result = await runOnce({ skipSync });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[subagent-pool-manager] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    TASK_TYPES,
    runOnce,
    enqueueTask,
    enqueueFromStrategyQueue,
};
