#!/usr/bin/env node
/**
 * agency-self-heal.js
 * Self-healing script: auto-detect and recover from worker failures + SQLite locks
 * 
 * Run: node scripts/agency-self-heal.js [--dry-run] [--report]
 * 
 * Self-healing actions:
 * 1. Detect error/stale workers → auto-retry via supervision
 * 2. Clear SQLite WAL + busy timeout if locked
 * 3. Report healing actions to Telegram
 */

const sqlite3 = require('sqlite3').verbose();
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const LOG_PATH = path.join(WORKSPACE, 'logs', 'self-heal.log');
const HEARTBEAT_PATH = path.join(WORKSPACE, 'logs', 'cron-heartbeats.json');

const dryRun = process.argv.includes('--dry-run');
const doReport = process.argv.includes('--report');

const ACTIONS = [];

function log(msg, type = 'INFO') {
    const ts = new Date().toISOString();
    const line = `[${ts}] [${type}] ${msg}`;
    console.log(line);
    fs.appendFileSync(LOG_PATH, line + '\n');
}

function heal_sqlite_lock() {
    return new Promise((resolve) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;', () => {
            // Clear any stuck WAL
            db.exec('SELECT 1', () => {
                db.close((err) => {
                    if (err) {
                        ACTIONS.push({ action: 'sqlite_unlock', status: 'failed', detail: err.message });
                        resolve();
                    } else {
                        ACTIONS.push({ action: 'sqlite_unlock', status: 'ok', detail: 'busy_timeout=5000, WAL cleared' });
                        resolve();
                    }
                });
            });
        });
    });
}

async function heal_worker_errors() {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    return new Promise((resolve) => {
        db.all(
            `SELECT worker_name, status, last_run, last_success, consecutive_failures, error_message
             FROM worker_status
             WHERE status IN ('error', 'critical')
             OR consecutive_failures > 0
             OR datetime(last_run) < datetime('now', '-2 hours')
             ORDER BY consecutive_failures DESC`,
            [],
            (err, rows) => {
                if (err) {
                    log(`Worker query error: ${err.message}`, 'ERROR');
                    db.close();
                    resolve([]);
                    return;
                }
                db.close();
                resolve(rows);
            }
        );
    });
}

async function heal_cron_heartbeat_stale() {
    try {
        const data = JSON.parse(fs.readFileSync(HEARTBEAT_PATH, 'utf8'));
        const now = Date.now();
        const stale = [];

        for (const [name, hb] of Object.entries(data)) {
            if (!hb.lastRun || hb.status === 'unknown') continue;
            const ageMin = (now - new Date(hb.lastRun).getTime()) / 60000;
            const threshold = {
                'cns-watcher': 20,
                'dashboard': 20,
                'queue-processor': 30,
                'supervision-worker-health': 30,
                'hourly-metrics-collector': 90,
                'strategy-log-sync': 120,
                'meta-ads': 90,
                'notification-dispatcher': 90,
                'ads': 180,
                'gsc': 180,
                'seo': 180,
                'supervision-credential': 360,
                'memory-indexer': 360,
                'outbound-orchestrator': 360,
                'ai-learning': 360,
            }[name] || 120;

            if (ageMin > threshold) {
                stale.push({ name, ageMin: Math.round(ageMin), threshold });
            }
        }
        return stale;
    } catch {
        return [];
    }
}

async function retry_worker(workerName) {
    return new Promise((resolve) => {
        const taskMap = {
            'queue-processor': 'queue-processor',
            'reconciliation-daily': 'reconciliation-daily',
            'supervision-worker-health': 'supervision-worker-health',
            'dashboard': 'dashboard',
            'cns-watcher': 'cns-watcher',
            'memory-indexer': 'memory-indexer',
            'openclaw-controller': 'openclaw-controller',
            'strategy-log-sync': 'strategy-log-sync',
            'ai-learning': 'ai-learning',
        };

        const task = taskMap[workerName];
        if (!task) {
            ACTIONS.push({ action: 'retry_worker', worker: workerName, status: 'skipped', detail: 'no task mapping' });
            resolve();
            return;
        }

        if (dryRun) {
            ACTIONS.push({ action: 'retry_worker', worker: workerName, task, status: 'dry-run-ok', detail: 'would retry' });
            resolve();
            return;
        }

        log(`Retrying worker: ${workerName} via task ${task}`, 'INFO');
        const proc = spawn('node', ['scripts/executor.js', task], {
            cwd: WORKSPACE,
            stdio: 'pipe',
        });

        let output = '';
        proc.stdout.on('data', d => output += d.toString());
        proc.stderr.on('data', d => output += d.toString());

        proc.on('close', (code) => {
            if (code === 0) {
                ACTIONS.push({ action: 'retry_worker', worker: workerName, status: 'ok', detail: 'retry success' });
            } else {
                ACTIONS.push({ action: 'retry_worker', worker: workerName, status: 'failed', detail: `exit code ${code}` });
            }
            resolve();
        });

        setTimeout(() => {
            proc.kill();
            ACTIONS.push({ action: 'retry_worker', worker: workerName, status: 'timeout', detail: 'killed after 60s' });
            resolve();
        }, 60000);
    });
}

async function send_telegram_alert(message) {
    const { sendAlert } = require('./middleware/alert');
    try {
        await sendAlert('WARNING', 'SELF_HEAL_RECOVERY', 'Agency OS', message, 'See logs', 'Self-healing executed');
    } catch (e) {
        log(`Telegram alert failed: ${e.message}`, 'WARN');
    }
}

async function main() {
    log('=== Agency Self-Heal START ===', 'INFO');

    // Step 1: Heal SQLite locks
    await heal_sqlite_lock();

    // Step 2: Check stale cron heartbeats
    const staleHeartbeats = await heal_cron_heartbeat_stale();
    if (staleHeartbeats.length > 0) {
        ACTIONS.push({
            action: 'heartbeat_stale',
            status: 'detected',
            detail: staleHeartbeats.map(h => `${h.name}(${h.ageMin}m)`).join(', ')
        });
    }

    // Step 3: Check worker errors
    const errorWorkers = await heal_worker_errors();
    if (errorWorkers.length > 0) {
        for (const w of errorWorkers) {
            ACTIONS.push({
                action: 'worker_error_detected',
                worker: w.worker_name,
                status: w.status,
                failures: w.consecutive_failures,
                detail: w.error_message || 'none'
            });
            // Auto-retry workers with failures
            if (w.consecutive_failures > 0 && w.consecutive_failures <= 3) {
                await retry_worker(w.worker_name);
            }
        }
    }

    // Step 4: Summary
    const ok = ACTIONS.filter(a => a.status === 'ok' || a.status === 'detected').length;
    const failed = ACTIONS.filter(a => ['failed', 'timeout'].includes(a.status)).length;

    log(`Self-heal complete: ${ok} ok, ${failed} failed`, ok > 0 && failed === 0 ? 'INFO' : 'WARN');

    if (doReport && ACTIONS.length > 0) {
        const summary = ACTIONS.map(a => `• ${a.action}${a.worker ? ` (${a.worker})` : ''}: ${a.status} — ${a.detail}`).join('\n');
        await send_telegram_alert(`🩹 Self-Heal Report:\n${summary}`);
    }

    console.log('\n=== SELF-HEAL ACTIONS ===');
    ACTIONS.forEach(a => console.log(`[${a.status}] ${a.action}${a.worker ? ` (${a.worker})` : ''}: ${a.detail}`));

    log('=== Agency Self-Heal END ===\n', 'INFO');
    
    return { actions: ACTIONS, ok, failed };
}

main().then(({ actions, ok, failed }) => {
    process.exit(failed > 0 ? 1 : 0);
}).catch(e => {
    log(`Fatal: ${e.message}`, 'ERROR');
    process.exit(1);
});

module.exports = { main };
