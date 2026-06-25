'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const { runClientAILearning } = require('./middleware/ai-learning-engine');
const { prepareStrategyForClient } = require('./pipeline-strategist');
const { processQueues } = require('./queue-system');
const { runMemoryIndexer } = require('./memory-indexer');
const { runGoogleAdsControlLoop } = require('./google-ads-control-loop');
const { sendAlert } = require('./middleware/alert');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOCK_FILE = '/tmp/openclaw-controller.lock';

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function closeDb(db) {
    return new Promise((resolve) => {
        db.close(() => resolve());
    });
}

function parseBool(value, fallback = false) {
    if (value === undefined || value === null) return fallback;
    const normalized = String(value).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
    return fallback;
}

function parseIntSafe(value, fallback = 0) {
    const n = Number.parseInt(String(value || ''), 10);
    return Number.isFinite(n) ? n : fallback;
}

function normalizeTimeoutMs(value, fallback) {
    const parsed = parseIntSafe(value, fallback);
    const bounded = Math.min(Math.max(parsed, 5000), 15 * 60 * 1000);
    return Number.isFinite(bounded) ? bounded : fallback;
}

/**
 * Check if client data is fresh enough for AI learning
 * Returns { isStale: true/false, reason: string, details: object }
 */
async function checkDataFreshness(db, clientId) {
    const STALE_THRESHOLD_HOURS = 24;
    const services = [
        { name: 'google-ads', table: 'ads_snapshots', col: 'timestamp' },
        { name: 'ga4', table: 'ga4_snapshots', col: 'timestamp' },
        { name: 'gsc', table: 'gsc_snapshots', col: 'timestamp' },
    ];

    const client = await dbGet(db, 'SELECT layanan FROM clients WHERE client_id = ?', [clientId]);
    if (!client) return { isStale: false, reason: 'client-not-found' };

    const enabledServices = JSON.parse(client.layanan || '[]');
    const staleReasons = [];

    for (const svc of services) {
        if (!enabledServices.includes(svc.name)) continue;

        let latest = null;
        try {
            latest = await dbGet(
                db,
                `SELECT MAX(${svc.col}) as latest FROM ${svc.table} WHERE client_id = ?`,
                [clientId]
            );
        } catch (err) {
            const msg = String(err?.message || err || '').toLowerCase();
            if (msg.includes('no such table')) {
                staleReasons.push(`${svc.name}: table-missing`);
                continue;
            }
            throw err;
        }

        if (!latest?.latest) {
            staleReasons.push(`${svc.name}: no-data`);
            continue;
        }

        const ageHours = (Date.now() - new Date(latest.latest).getTime()) / (1000 * 60 * 60);
        if (ageHours > STALE_THRESHOLD_HOURS) {
            staleReasons.push(`${svc.name}: ${Math.round(ageHours)}h old`);
        }
    }

    if (staleReasons.length > 0) {
        return { isStale: true, reason: staleReasons.join(', '), details: { staleReasons, thresholdHours: STALE_THRESHOLD_HOURS } };
    }

    return { isStale: false, reason: 'ok' };
}

function withTimeout(promise, timeoutMs, stepName) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            const err = new Error(`${stepName} timeout after ${timeoutMs}ms`);
            err.code = 'STEP_TIMEOUT';
            reject(err);
        }, timeoutMs);

        Promise.resolve(promise)
            .then((value) => {
                clearTimeout(timer);
                resolve(value);
            })
            .catch((err) => {
                clearTimeout(timer);
                reject(err);
            });
    });
}

function getRunConfig(options = {}) {
    return {
        clientId: String(options.clientId || '').trim() || null,
        dryRun: Boolean(options.dryRun),
        skipLearning: Boolean(options.skipLearning),
        skipStrategy: Boolean(options.skipStrategy),
        skipAdsLoop: Boolean(options.skipAdsLoop),
        skipQueue: Boolean(options.skipQueue),
        skipMemory: Boolean(options.skipMemory),
        includeAdsLoop: parseBool(options.includeAdsLoop !== undefined ? options.includeAdsLoop : process.env.OPENCLAW_CONTROLLER_INCLUDE_ADS_LOOP, true),
        reportType: String(options.reportType || process.env.OPENCLAW_CONTROLLER_REPORT_TYPE || 'daily').trim() || 'daily',
        maxClients: Math.max(0, parseIntSafe(options.maxClients || process.env.OPENCLAW_CONTROLLER_MAX_CLIENTS, 0)),
        includePendingData: parseBool(options.includePendingData !== undefined ? options.includePendingData : process.env.OPENCLAW_CONTROLLER_INCLUDE_PENDING_DATA, false),
        learningTimeoutMs: normalizeTimeoutMs(options.learningTimeoutMs || process.env.OPENCLAW_CONTROLLER_LEARNING_TIMEOUT_MS, 180000),
        strategyTimeoutMs: normalizeTimeoutMs(options.strategyTimeoutMs || process.env.OPENCLAW_CONTROLLER_STRATEGY_TIMEOUT_MS, 120000),
        adsLoopTimeoutMs: normalizeTimeoutMs(options.adsLoopTimeoutMs || process.env.OPENCLAW_CONTROLLER_ADS_LOOP_TIMEOUT_MS, 240000),
        queueTimeoutMs: normalizeTimeoutMs(options.queueTimeoutMs || process.env.OPENCLAW_CONTROLLER_QUEUE_TIMEOUT_MS, 90000),
        memoryTimeoutMs: normalizeTimeoutMs(options.memoryTimeoutMs || process.env.OPENCLAW_CONTROLLER_MEMORY_TIMEOUT_MS, 120000),
    };
}

function acquireLock() {
    try {
        if (fs.existsSync(LOCK_FILE)) {
            const existingPid = Number.parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim(), 10);
            if (Number.isFinite(existingPid) && existingPid > 0) {
                try {
                    process.kill(existingPid, 0);
                    const err = new Error(`openclaw-controller already running with PID ${existingPid}`);
                    err.code = 'CONTROLLER_LOCKED';
                    throw err;
                } catch (signalErr) {
                    if (signalErr && signalErr.code !== 'ESRCH') {
                        throw signalErr;
                    }
                    // stale lock; continue and overwrite
                }
            }
        }
        fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
    } catch (err) {
        if (err && err.code === 'CONTROLLER_LOCKED') throw err;
        const wrapped = new Error(`failed to acquire controller lock: ${String(err.message || err)}`);
        wrapped.code = 'CONTROLLER_LOCK_ERROR';
        throw wrapped;
    }
}

function releaseLock() {
    try {
        if (!fs.existsSync(LOCK_FILE)) return;
        const pidInFile = Number.parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim(), 10);
        if (!Number.isFinite(pidInFile) || pidInFile === process.pid) {
            fs.unlinkSync(LOCK_FILE);
        }
    } catch (_) {
        // noop
    }
}

async function resolveTargetClients(db, config) {
    if (config.clientId) {
        const row = await dbGet(
            db,
            `SELECT client_id, nama, domain, status
             FROM clients
             WHERE client_id = ?
             LIMIT 1`,
            [config.clientId]
        );
        if (!row) {
            throw new Error(`client not found: ${config.clientId}`);
        }
        return [row];
    }

    const statusFilter = config.includePendingData
        ? `status IN ('active','pending-data')`
        : `status = 'active'`;

    const params = [];
    let sql =
        `SELECT client_id, nama, domain, status
         FROM clients
         WHERE ${statusFilter}
         ORDER BY created_at DESC`;

    if (config.maxClients > 0) {
        sql += ' LIMIT ?';
        params.push(config.maxClients);
    }

    return dbAll(db, sql, params);
}

async function fetchControllerSnapshot(db, clientIds = []) {
    const placeholders = clientIds.length ? clientIds.map(() => '?').join(',') : null;
    const whereClient = placeholders ? ` AND client_id IN (${placeholders})` : '';
    const params = placeholders ? [...clientIds] : [];

    const queue = await dbGet(
        db,
        `SELECT
           SUM(CASE WHEN status = 'proposed' THEN 1 ELSE 0 END) AS proposed,
           SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN approval_status = 'pending' AND status = 'proposed' THEN 1 ELSE 0 END) AS pending_approval,
           SUM(CASE WHEN approval_status = 'approved' AND status = 'proposed' THEN 1 ELSE 0 END) AS approved_waiting
         FROM strategy_action_queue
         WHERE 1=1${whereClient}`,
        params
    ).catch(() => null);

    const readiness = await dbGet(
        db,
        `SELECT
           COUNT(DISTINCT CASE WHEN datetime(timestamp) >= datetime('now','-48 hours') THEN client_id END) AS ads_fresh_clients,
           COUNT(DISTINCT CASE WHEN datetime(audit_date) >= datetime('now','-48 hours') THEN client_id END) AS funnel_fresh_clients,
           COUNT(DISTINCT client_id) AS total_funnel_clients
         FROM (
            SELECT client_id, timestamp, NULL AS audit_date FROM ads_snapshots
            UNION ALL
            SELECT client_id, NULL AS timestamp, audit_date FROM daily_funnel_audit
         ) t
         WHERE 1=1${whereClient}`,
        params
    ).catch(() => null);

    return {
        queue: queue || {},
        readiness: readiness || {},
    };
}

async function runPerClientController(db, client, config) {
    const result = {
        clientId: client.client_id,
        clientName: client.nama || client.domain || client.client_id,
        status: 'ok',
        learning: { skipped: false },
        strategy: { skipped: false },
        errors: [],
    };

    if (config.skipLearning) {
        result.learning = { skipped: true, reason: 'skip-learning-flag' };
    } else {
        // Check data freshness before running AI learning
        const freshness = await checkDataFreshness(db, client.client_id);
        if (freshness.isStale) {
            console.log(`[Controller] ⚠️ ${client.nama}: data stale (${freshness.reason}), skipping AI learning`);
            result.learning = { skipped: true, reason: 'stale-data', details: freshness };
        } else {
            try {
                const learning = await withTimeout(
                    runClientAILearning(client.client_id, 'openclaw-controller', { blocking: true }),
                    config.learningTimeoutMs,
                    `ai-learning:${client.client_id}`
                );
                result.learning = {
                    skipped: false,
                    ok: true,
                    jobId: learning?.jobId || null,
                    status: learning?.status || 'completed',
                };
            } catch (err) {
                result.learning = {
                    skipped: false,
                    ok: false,
                    error: String(err?.message || err || 'learning failed'),
                };
                result.errors.push(result.learning.error);
            }
        }
    }

    if (config.skipStrategy) {
        result.strategy = { skipped: true, reason: 'skip-strategy-flag' };
    } else {
        try {
            const strategy = await withTimeout(
                prepareStrategyForClient(client.client_id, config.reportType),
                config.strategyTimeoutMs,
                `strategy:${client.client_id}`
            );
            result.strategy = {
                skipped: false,
                ok: true,
                snapshotId: strategy?.snapshotId || null,
                approvalQueueId: strategy?.approvalQueueId || null,
                actionCount: Number(strategy?.delegationRows?.length || 0),
                confidenceScore: Number(strategy?.confidenceScore || 0),
            };
        } catch (err) {
            result.strategy = {
                skipped: false,
                ok: false,
                error: String(err?.message || err || 'strategy failed'),
            };
            result.errors.push(result.strategy.error);
        }
    }

    if (result.errors.length > 0) {
        result.status = 'partial-failed';
    }

    return result;
}

function summarizeClientResults(clientResults = []) {
    const summary = {
        totalClients: clientResults.length,
        ok: 0,
        partialFailed: 0,
        learningSuccess: 0,
        learningFailed: 0,
        strategySuccess: 0,
        strategyFailed: 0,
    };

    for (const item of clientResults) {
        if (item.status === 'ok') summary.ok += 1;
        else summary.partialFailed += 1;

        if (item.learning?.skipped) {
            // no-op
        } else if (item.learning?.ok) {
            summary.learningSuccess += 1;
        } else {
            summary.learningFailed += 1;
        }

        if (item.strategy?.skipped) {
            // no-op
        } else if (item.strategy?.ok) {
            summary.strategySuccess += 1;
        } else {
            summary.strategyFailed += 1;
        }
    }

    return summary;
}

async function runOpenClawController(options = {}) {
    const config = getRunConfig(options);
    const startedAt = new Date();

    acquireLock();

    try {
        const db = openDb();
        try {
            const targets = await resolveTargetClients(db, config);
            const targetIds = targets.map((row) => row.client_id);

            if (config.dryRun) {
                const snapshot = await fetchControllerSnapshot(db, targetIds);
                return {
                    mode: 'dry-run',
                    startedAt: startedAt.toISOString(),
                    finishedAt: new Date().toISOString(),
                    durationMs: Date.now() - startedAt.getTime(),
                    config,
                    targets: targets.map((row) => ({
                        clientId: row.client_id,
                        clientName: row.nama || row.domain || row.client_id,
                        status: row.status,
                    })),
                    snapshot,
                };
            }

            const perClient = [];
            for (const client of targets) {
                const item = await runPerClientController(db, client, config);
                perClient.push(item);
            }

            let adsLoopResult = null;
            const systemErrors = [];
            if (!config.skipAdsLoop && config.includeAdsLoop) {
                try {
                    adsLoopResult = await withTimeout(
                        runGoogleAdsControlLoop({
                            reportType: config.reportType,
                            runDailyReport: false,
                            runWeeklyInsight: false,
                            dryRun: false,
                        }),
                        config.adsLoopTimeoutMs,
                        'google-ads-control-loop'
                    );
                } catch (err) {
                    const message = String(err?.message || err || 'google ads control loop failed');
                    adsLoopResult = { ok: false, error: message };
                    systemErrors.push(`ads-loop: ${message}`);
                }
            }

            let queueResult = null;
            if (!config.skipQueue) {
                try {
                    queueResult = await withTimeout(
                        processQueues(),
                        config.queueTimeoutMs,
                        'queue-processor'
                    );
                } catch (err) {
                    const message = String(err?.message || err || 'queue processing failed');
                    queueResult = { ok: false, error: message };
                    systemErrors.push(`queue: ${message}`);
                }
            }

            let memoryResult = null;
            if (!config.skipMemory) {
                try {
                    await withTimeout(
                        runMemoryIndexer(),
                        config.memoryTimeoutMs,
                        'memory-indexer'
                    );
                    memoryResult = { ok: true };
                } catch (err) {
                    const message = String(err?.message || err || 'memory indexing failed');
                    memoryResult = { ok: false, error: message };
                    systemErrors.push(`memory: ${message}`);
                }
            }

            const finishedAt = new Date();
            const summary = summarizeClientResults(perClient);
            const output = {
                mode: 'live',
                startedAt: startedAt.toISOString(),
                finishedAt: finishedAt.toISOString(),
                durationMs: finishedAt.getTime() - startedAt.getTime(),
                config,
                summary,
                perClient,
                adsLoop: (config.skipAdsLoop || !config.includeAdsLoop) ? { skipped: true } : adsLoopResult,
                queue: config.skipQueue ? { skipped: true } : queueResult,
                memory: config.skipMemory ? { skipped: true } : memoryResult,
                systemErrors,
            };

            if (summary.partialFailed > 0 || systemErrors.length > 0) {
                await sendAlert(
                    'WARNING',
                    'OPENCLAW_CONTROLLER_PARTIAL_FAIL',
                    'System',
                    `OpenClaw controller selesai dengan partial fail: ${summary.partialFailed}/${summary.totalClients} client.`,
                    `learning_failed=${summary.learningFailed}, strategy_failed=${summary.strategyFailed}, system_errors=${systemErrors.length}`,
                    'Cek strategi/learning per client lalu jalankan ulang controller untuk client terdampak.'
                ).catch(() => null);
            }

            return output;
        } finally {
            await closeDb(db);
        }
    } finally {
        releaseLock();
    }
}

module.exports = {
    runOpenClawController,
};

if (require.main === module) {
    const args = process.argv.slice(2);
    const clientId = args.find((arg) => !arg.startsWith('--')) || null;

    runOpenClawController({
        clientId,
        dryRun: args.includes('--dry-run'),
        skipLearning: args.includes('--skip-learning'),
        skipStrategy: args.includes('--skip-strategy'),
        skipAdsLoop: args.includes('--skip-ads-loop'),
        skipQueue: args.includes('--skip-queue'),
        skipMemory: args.includes('--skip-memory'),
        includePendingData: args.includes('--include-pending-data'),
    })
        .then((result) => {
            console.log(JSON.stringify({ ok: true, result }, null, 2));
            process.exit(0);
        })
        .catch((err) => {
            console.error(`[openclaw-controller] ${String(err?.message || err || 'unknown error')}`);
            process.exit(1);
        });
}