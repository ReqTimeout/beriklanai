// scripts/supervision-layer.js — Phase 11: 5-Layer Supervision & Audit
// All layers run as OpenClaw cron tasks via executor.js
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const sqlite3 = require('sqlite3').verbose();
const { exec } = require('child_process');
const { notifyTelegramProactive } = require('./cns-notifier');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function dbRun(sql, params = []) { return new Promise((r, j) => db.run(sql, params, e => e ? j(e) : r())); }
function dbGet(sql, params = []) { return new Promise((r, j) => db.get(sql, params, (e, row) => e ? j(e) : r(row || null))); }
function dbAll(sql, params = []) { return new Promise((r, j) => db.all(sql, params, (e, rows) => e ? j(e) : r(rows || []))); }
function execCmd(cmd) { return new Promise((r) => exec(cmd, { timeout: 30000, cwd: WORKSPACE }, (e, out) => r(e ? '' : out.trim()))); }

function parseServiceList(raw) {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return parsed.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
        }
    } catch (_) {
        // fallback to csv/plain string
    }
    return String(raw).split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
}

function hasAdsService(rawServices) {
    const normalized = new Set(
        parseServiceList(rawServices).map((item) => item.replace(/_/g, '-').replace(/\s+/g, ''))
    );
    return normalized.has('google-ads')
        || normalized.has('googleads')
        || normalized.has('ads')
        || normalized.has('meta-ads')
        || normalized.has('metaads');
}

// ═══════════════════════════════════════════════════════════════════════════════
// LAYER 1: WORKER HEALTH SUPERVISOR
// ═══════════════════════════════════════════════════════════════════════════════

const CIRCUIT_BREAKER_THRESHOLD = 3;
const BRIEFING_RETRY_WINDOW_MINUTES = 20;
const BRIEFING_RETRY_WORKERS = new Set(['briefing-orchestrator-am', 'briefing-orchestrator-pm']);

function getJakartaMinuteOfDay(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    return hour * 60 + minute;
}

function isWithinBriefingRetryWindow(workerName, now = new Date()) {
    const minuteOfDay = getJakartaMinuteOfDay(now);
    if (workerName === 'briefing-orchestrator-am') {
        const start = 8 * 60;
        return minuteOfDay >= start && minuteOfDay <= (start + BRIEFING_RETRY_WINDOW_MINUTES);
    }
    if (workerName === 'briefing-orchestrator-pm') {
        const start = 17 * 60;
        return minuteOfDay >= start && minuteOfDay <= (start + BRIEFING_RETRY_WINDOW_MINUTES);
    }
    return true;
}

async function ensureSupervisionTables() {
    await dbRun(`CREATE TABLE IF NOT EXISTS supervision_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        layer TEXT NOT NULL,
        check_type TEXT NOT NULL,
        target TEXT,
        status TEXT NOT NULL,
        detail TEXT,
        auto_fixed INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await dbRun(`CREATE TABLE IF NOT EXISTS worker_retries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_name TEXT NOT NULL,
        retry_count INTEGER DEFAULT 1,
        last_retry_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        result TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await dbRun(`CREATE TABLE IF NOT EXISTS credential_checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform TEXT NOT NULL,
        scope TEXT DEFAULT 'global',
        client_id TEXT,
        is_valid INTEGER DEFAULT 0,
        response_ms INTEGER,
        error_message TEXT,
        checked_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
}

/**
 * Layer 1: Check all workers for health issues and auto-retry failed ones
 */
async function runWorkerHealthSupervisor() {
    console.log('[Supervision-L1] Running worker health check...');
    const results = { checked: 0, healthy: 0, retried: 0, circuitBroken: 0, issues: [] };

    const workers = await dbAll('SELECT * FROM worker_status ORDER BY key');
    results.checked = workers.length;

    for (const w of workers) {
        const failures = Number(w.consecutive_failures || 0);
        const name = w.worker_name || w.key;

        if (failures >= CIRCUIT_BREAKER_THRESHOLD) {
            results.circuitBroken++;
            results.issues.push({ worker: name, issue: 'circuit_breaker', failures });

            await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail)
                         VALUES ('worker_health','circuit_breaker',?,?,?)`,
                [name, 'critical', `${failures} consecutive failures — worker blocked`]);

            await notifyTelegramProactive(`circuit_breaker:${name}`, {
                level: 'urgent',
                title: `Circuit Breaker ON: ${name}`,
                detail: `Worker gagal ${failures}x berturut-turut. Otomatis di-block.\nJalankan: "reset worker ${name}" untuk re-enable.`,
            }).catch(() => {});

        } else if (failures > 0 && failures < CIRCUIT_BREAKER_THRESHOLD) {
            if (BRIEFING_RETRY_WORKERS.has(name) && !isWithinBriefingRetryWindow(name)) {
                results.issues.push({ worker: name, issue: 'retry_suppressed_outside_briefing_window', failures });
                await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail)
                             VALUES ('worker_health','retry_suppressed',?,?,?)`,
                    [name, 'warning', `Auto-retry ditahan: ${name} di luar window briefing 08:00/17:00 WIB`]);
                continue;
            }

            // Auto-retry: trigger worker via executor
            const recentRetry = await dbGet(
                `SELECT id FROM worker_retries WHERE worker_name = ? AND last_retry_at > datetime('now','-10 minutes')`,
                [name]
            );
            if (!recentRetry) {
                results.retried++;
                console.log(`[Supervision-L1] Auto-retrying worker: ${name}`);
                const retryArgs = BRIEFING_RETRY_WORKERS.has(name)
                    ? `${name} --dispatch-only`
                    : name;
                const out = await execCmd(`cd "${WORKSPACE}" && node scripts/executor.js ${retryArgs} 2>&1 | tail -5`);
                const ok = !out.includes('Error') && !out.includes('error');
                await dbRun(
                    `INSERT INTO worker_retries (worker_name, result, last_retry_at) VALUES (?,?,CURRENT_TIMESTAMP)`,
                    [name, ok ? 'success' : out.slice(0, 500)]
                );
                await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail, auto_fixed)
                             VALUES ('worker_health','auto_retry',?,?,?,?)`,
                    [name, ok ? 'fixed' : 'retry_failed', out.slice(0, 200), ok ? 1 : 0]);

                if (ok) {
                    results.issues.push({ worker: name, issue: 'auto_retried', result: 'success' });
                } else {
                    results.issues.push({ worker: name, issue: 'retry_failed', result: out.slice(0, 100) });
                }
            }
        } else {
            results.healthy++;
        }
    }

    // Check for workers that SHOULD exist but don't have a worker_status row
    // Note: openclaw cron list requires gateway auth which may not be available in all envs
    let allExpected = '';
    try {
        const { execSync } = require('child_process');
        allExpected = execSync('timeout 5 openclaw cron list --all --json 2>/dev/null', { cwd: WORKSPACE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) || '';
    } catch (_) {
        // openclaw cron list not available - skip untracked worker detection
    }
    try {
        const jobs = JSON.parse(allExpected || '[]');
        const trackedKeys = new Set(workers.map(w => (w.worker_name || '').toLowerCase()));
        for (const job of jobs) {
            const jn = String(job.name || '').toLowerCase();
            if (jn && !trackedKeys.has(jn)) {
                results.issues.push({ worker: jn, issue: 'untracked', detail: 'No worker_status row' });
            }
        }
    } catch (_) { /* not critical */ }

    console.log(`[Supervision-L1] Done: ${results.healthy} healthy, ${results.retried} retried, ${results.circuitBroken} circuit-broken`);
    return results;
}

// ═══════════════════════════════════════════════════════════════════════════════
// LAYER 2: CREDENTIAL VALIDATOR
// ═══════════════════════════════════════════════════════════════════════════════

const CREDENTIAL_TESTS = [
    {
        platform: 'google_service_account',
        env: 'GOOGLE_SERVICE_ACCOUNT_JSON',
        test: async () => {
            const saJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
            if (!saJson || saJson.length < 50) return { valid: false, error: 'Missing or empty' };
            try { JSON.parse(saJson); return { valid: true }; }
            catch { return { valid: false, error: 'Invalid JSON' }; }
        }
    },
    {
        platform: 'openrouter',
        env: 'OPENROUTER_API_KEY',
        test: async () => {
            const key = process.env.OPENROUTER_API_KEY;
            if (!key || key.length < 10) return { valid: false, error: 'Missing or empty' };
            return await httpCheck('https://openrouter.ai/api/v1/models', { 'Authorization': `Bearer ${key}` });
        }
    },
    {
        platform: 'groq',
        env: 'GROQ_API_KEY',
        test: async () => {
            const key = process.env.GROQ_API_KEY;
            if (!key || key.length < 10) return { valid: false, error: 'Missing or empty' };
            return await httpCheck('https://api.groq.com/openai/v1/models', { 'Authorization': `Bearer ${key}` });
        }
    },
    {
        platform: 'telegram_bot',
        env: 'TELEGRAM_BOT_TOKEN',
        test: async () => {
            const token = process.env.TELEGRAM_BOT_TOKEN;
            if (!token || token.length < 30) return { valid: false, error: 'Missing or empty' };
            return await httpCheck(`https://api.telegram.org/bot${token}/getMe`, {});
        }
    },
    {
        platform: 'meta_ads',
        env: 'META_ACCESS_TOKEN',
        test: async () => {
            const token = process.env.META_ACCESS_TOKEN;
            if (!token || token.length < 10) return { valid: false, error: 'Missing or empty' };
            return await httpCheck(`https://graph.facebook.com/v21.0/me?access_token=${encodeURIComponent(token)}`, {});
        }
    },
];

function httpCheck(url, headers) {
    return new Promise(resolve => {
        const start = Date.now();
        const req = https.get(url, { headers, timeout: 10000 }, res => {
            let body = '';
            res.on('data', d => body += d);
            res.on('end', () => {
                const ms = Date.now() - start;
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    resolve({ valid: true, ms });
                } else if (res.statusCode === 401 || res.statusCode === 403) {
                    resolve({ valid: false, error: `Auth failed (${res.statusCode})`, ms });
                } else {
                    resolve({ valid: true, ms, note: `Status ${res.statusCode}` });
                }
            });
        });
        req.on('error', e => resolve({ valid: false, error: e.message }));
        req.on('timeout', () => { req.destroy(); resolve({ valid: false, error: 'Timeout (10s)' }); });
    });
}

/**
 * Layer 2: Test all credentials via real API calls
 */
async function runCredentialValidator() {
    console.log('[Supervision-L2] Running credential validation...');
    const results = { tested: 0, valid: 0, invalid: 0, issues: [] };

    for (const cred of CREDENTIAL_TESTS) {
        results.tested++;
        try {
            const r = await cred.test();
            await dbRun(
                `INSERT INTO credential_checks (platform, is_valid, response_ms, error_message) VALUES (?,?,?,?)`,
                [cred.platform, r.valid ? 1 : 0, r.ms || 0, r.error || null]
            );

            if (r.valid) {
                results.valid++;
            } else {
                results.invalid++;
                results.issues.push({ platform: cred.platform, error: r.error });
                await notifyTelegramProactive(`cred_invalid:${cred.platform}`, {
                    level: 'urgent',
                    title: `Credential Invalid: ${cred.platform}`,
                    detail: `Error: ${r.error}\nEnv: ${cred.env}`,
                }).catch(() => {});
            }
        } catch (e) {
            results.invalid++;
            results.issues.push({ platform: cred.platform, error: e.message });
        }
    }

    // Also check per-client credentials from DB
    const clientCreds = await dbAll(
        `SELECT id, client_id, platform, is_valid, last_error FROM client_credentials WHERE is_active = 1`
    ).catch(() => []);

    for (const cc of clientCreds) {
        if (Number(cc.is_valid) === 0 && cc.last_error) {
            results.issues.push({
                platform: `${cc.platform}@${cc.client_id}`,
                error: cc.last_error,
                scope: 'client',
            });
        }
    }

    await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail)
                 VALUES ('credential','validation_run','all',?,?)`,
        [results.invalid > 0 ? 'issues_found' : 'ok', JSON.stringify({ valid: results.valid, invalid: results.invalid })]);

    console.log(`[Supervision-L2] Done: ${results.valid}/${results.tested} valid, ${results.invalid} invalid`);
    return results;
}

// ═══════════════════════════════════════════════════════════════════════════════
// LAYER 3: DATA INTEGRITY AUDITOR
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Layer 3: Check DB data integrity
 */
async function runDataIntegrityAuditor() {
    console.log('[Supervision-L3] Running data integrity audit...');
    const results = { checks: 0, passed: 0, issues: [] };

    // 3a. Zero-activity detection
    results.checks++;
    const suspicious = await dbAll(
        `SELECT client_id, activity_date FROM daily_activity
         WHERE articles_published = 0 AND urls_indexed = 0 AND backlinks_submitted = 0
         AND activity_date >= date('now','-3 day')
         GROUP BY client_id`
    ).catch(() => []);

    if (suspicious.length > 0) {
        results.issues.push({ check: 'zero_activity', count: suspicious.length, clients: suspicious.map(s => s.client_id) });
    } else { results.passed++; }

    // 3b. Orphaned worker_status (worker exists but no matching cron job)
    results.checks++;
    const orphaned = await dbAll(
        `SELECT key, worker_name FROM worker_status
         WHERE updated_at < datetime('now','-7 day')
         AND key NOT LIKE 'manual:%'`
    ).catch(() => []);

    if (orphaned.length > 0) {
        results.issues.push({ check: 'stale_workers', count: orphaned.length, workers: orphaned.map(o => o.worker_name) });
    } else { results.passed++; }

    // 3c. strategy_action_queue — pending actions older than 7 days (stale approvals)
    results.checks++;
    const staleActions = await dbGet(
        `SELECT COUNT(*) AS c FROM strategy_action_queue
         WHERE approval_status = 'pending' AND created_at < datetime('now','-7 day')`
    ).catch(() => ({ c: 0 }));

    if (staleActions.c > 10) {
        results.issues.push({ check: 'stale_pending_actions', count: staleActions.c });
    } else { results.passed++; }

    // 3d. Sheet write failures (recent)
    results.checks++;
    const sheetFails = await dbGet(
        `SELECT COUNT(*) AS c FROM sheet_write_audit
         WHERE status = 'failed' AND created_at >= datetime('now','-24 hours')`
    ).catch(() => ({ c: 0 }));

    if (sheetFails.c > 0) {
        results.issues.push({ check: 'sheet_write_failures', count: sheetFails.c });
    } else { results.passed++; }

    // 3e. Client without services configured
    results.checks++;
    const noService = await dbAll(
        `SELECT client_id, nama FROM clients WHERE status = 'active'
         AND (layanan IS NULL OR layanan = '' OR layanan = '[]')`
    ).catch(() => []);

    if (noService.length > 0) {
        results.issues.push({ check: 'clients_no_services', count: noService.length, clients: noService.map(c => c.nama) });
    } else { results.passed++; }

    // 3f. Ads snapshots freshness — active clients should have data in last 48h
    results.checks++;
    const activeClients = await dbAll(
        `SELECT client_id, nama, layanan FROM clients WHERE status = 'active'`
    ).catch(() => []);
    const adsClients = activeClients.filter((client) => hasAdsService(client.layanan));

    const staleAds = [];
    for (const client of adsClients) {
        const fresh = await dbGet(
            `SELECT COUNT(*) AS c FROM ads_snapshots
             WHERE client_id = ?
             AND datetime(timestamp) >= datetime('now','-48 hours')`,
            [client.client_id]
        ).catch(() => ({ c: 0 }));

        if (Number(fresh?.c || 0) === 0) {
            staleAds.push({ client_id: client.client_id, nama: client.nama });
        }
    }

    if (staleAds.length > 0) {
        results.issues.push({
            check: 'stale_ads_data',
            count: staleAds.length,
            checked_clients: adsClients.length,
            clients: staleAds.map(c => c.nama)
        });
    } else { results.passed++; }

    await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail)
                 VALUES ('data_integrity','audit_run','all',?,?)`,
        [results.issues.length > 0 ? 'issues_found' : 'ok',
         JSON.stringify({ checks: results.checks, passed: results.passed, issues: results.issues.length })]);

    console.log(`[Supervision-L3] Done: ${results.passed}/${results.checks} passed, ${results.issues.length} issues`);
    return results;
}

// ═══════════════════════════════════════════════════════════════════════════════
// LAYER 4: MEMORY AUDITOR (flat-file, no ChromaDB)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Layer 4: Audit memory files for staleness and consistency
 */
async function runMemoryAuditor() {
    console.log('[Supervision-L4] Running memory audit...');
    const results = { files: 0, stale: 0, empty: 0, issues: [] };

    const memoryDir = path.join(WORKSPACE, 'memory');
    if (!fs.existsSync(memoryDir)) {
        return { files: 0, stale: 0, empty: 0, issues: [{ check: 'memory_dir_missing' }] };
    }

    const walk = (dir) => {
        const entries = [];
        for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
            const fp = path.join(dir, f.name);
            if (f.isDirectory()) entries.push(...walk(fp));
            else entries.push(fp);
        }
        return entries;
    };

    const files = walk(memoryDir).filter(f => /\.(json|md|txt)$/i.test(f));
    results.files = files.length;

    const now = Date.now();
    const STALE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

    for (const fp of files) {
        try {
            const stat = fs.statSync(fp);
            if (stat.size === 0) {
                results.empty++;
                results.issues.push({ check: 'empty_file', file: path.relative(WORKSPACE, fp) });
            }
            if (now - stat.mtimeMs > STALE_THRESHOLD_MS) {
                results.stale++;
            }
        } catch (_) { /* skip unreadable */ }
    }

    // Check memory index table consistency
    const indexCount = await dbGet('SELECT COUNT(*) AS c FROM client_memory_index').catch(() => ({ c: 0 }));
    const orphanedMemory = await dbAll(
        `SELECT m.client_id FROM client_memory_index m
         LEFT JOIN clients c ON c.client_id = m.client_id
         WHERE c.client_id IS NULL`
    ).catch(() => []);

    if (orphanedMemory.length > 0) {
        results.issues.push({ check: 'orphaned_memory_entries', count: orphanedMemory.length });
    }

    await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail)
                 VALUES ('memory','audit_run','all',?,?)`,
        [results.issues.length > 0 ? 'issues_found' : 'ok',
         JSON.stringify({ files: results.files, stale: results.stale, empty: results.empty, indexed: indexCount?.c || 0 })]);

    console.log(`[Supervision-L4] Done: ${results.files} files, ${results.stale} stale, ${results.empty} empty, ${results.issues.length} issues`);
    return results;
}

// ═══════════════════════════════════════════════════════════════════════════════
// LAYER 5: DAILY SUPERVISOR REPORT
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Calculate System Health Score (0-100) based on all supervision data
 */
async function calculateHealthScore() {
    let score = 100;

    // Worker health (-5 per failed, -15 per circuit-broken)
    const workers = await dbAll('SELECT status, consecutive_failures FROM worker_status');
    for (const w of workers) {
        const f = Number(w.consecutive_failures || 0);
        if (f >= CIRCUIT_BREAKER_THRESHOLD) score -= 15;
        else if (f > 0) score -= 5;
    }

    // Credential health (-10 per invalid)
    const lastCredCheck = await dbAll(
        `SELECT platform, is_valid FROM credential_checks
         WHERE checked_at = (SELECT MAX(checked_at) FROM credential_checks WHERE platform = credential_checks.platform)`
    ).catch(() => []);
    for (const c of lastCredCheck) {
        if (!c.is_valid) score -= 10;
    }

    // Open critical events (-5 each)
    const openEvents = await dbGet(
        `SELECT COUNT(*) AS c FROM system_events WHERE status = 'open' AND severity = 'critical'`
    ).catch(() => ({ c: 0 }));
    score -= Math.min(20, (openEvents?.c || 0) * 5);

    // Unresolved urgent alerts (-3 each)
    const urgentAlerts = await dbGet(
        `SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL AND level = 'urgent'`
    ).catch(() => ({ c: 0 }));
    score -= Math.min(15, (urgentAlerts?.c || 0) * 3);

    return Math.max(0, Math.min(100, score));
}

function healthEmoji(score) {
    if (score >= 90) return '🟢';
    if (score >= 70) return '🟡';
    if (score >= 50) return '🟠';
    return '🔴';
}

/**
 * Layer 5: Compile all results and send Telegram daily supervisor report
 */
async function runDailySupervisorReport() {
    console.log('[Supervision-L5] Generating daily supervisor report...');

    // Run all layers first
    const [workerResults, credResults, dataResults, memResults] = await Promise.all([
        runWorkerHealthSupervisor().catch(e => ({ error: e.message })),
        runCredentialValidator().catch(e => ({ error: e.message })),
        runDataIntegrityAuditor().catch(e => ({ error: e.message })),
        runMemoryAuditor().catch(e => ({ error: e.message })),
    ]);

    const healthScore = await calculateHealthScore();
    const emoji = healthEmoji(healthScore);

    // Count auto-fixes from today
    const autoFixes = await dbGet(
        `SELECT COUNT(*) AS c FROM supervision_log WHERE auto_fixed = 1 AND created_at >= date('now')`
    ).catch(() => ({ c: 0 }));

    // Build Telegram message
    const lines = [
        `🏥 DAILY HEALTH REPORT`,
        `━━━━━━━━━━━━━━━━━━━`,
        `Score: ${healthScore}/100 (${emoji} ${healthScore >= 90 ? 'Healthy' : healthScore >= 70 ? 'Warning' : 'Critical'})`,
        ``,
    ];

    // Workers
    const wOk = workerResults.healthy || 0;
    const wTotal = workerResults.checked || 0;
    const wRetried = workerResults.retried || 0;
    const wCB = workerResults.circuitBroken || 0;
    lines.push(wCB > 0
        ? `🔴 Workers: ${wOk}/${wTotal} OK, ${wRetried} retried, ${wCB} BLOCKED`
        : wRetried > 0
            ? `🟡 Workers: ${wOk}/${wTotal} OK, ${wRetried} auto-retried`
            : `✅ Workers: ${wOk}/${wTotal} OK`
    );

    // Credentials
    const cValid = credResults.valid || 0;
    const cTotal = credResults.tested || 0;
    const cInvalid = credResults.invalid || 0;
    lines.push(cInvalid > 0
        ? `🔴 Credentials: ${cValid}/${cTotal} valid, ${cInvalid} INVALID`
        : `✅ Credentials: ${cValid}/${cTotal} valid`
    );

    // Data integrity
    const dPassed = dataResults.passed || 0;
    const dChecks = dataResults.checks || 0;
    const dIssues = dataResults.issues?.length || 0;
    lines.push(dIssues > 0
        ? `🟡 Data Integrity: ${dPassed}/${dChecks} passed, ${dIssues} issues`
        : `✅ Data Integrity: ${dPassed}/${dChecks} passed`
    );

    // Memory
    const mFiles = memResults.files || 0;
    const mStale = memResults.stale || 0;
    const mEmpty = memResults.empty || 0;
    lines.push(mEmpty > 0
        ? `🟡 Memory: ${mFiles} files, ${mStale} stale, ${mEmpty} empty`
        : `✅ Memory: ${mFiles} files, ${mStale} stale`
    );

    // Auto-fixes
    const fixCount = autoFixes?.c || 0;
    if (fixCount > 0) {
        lines.push('');
        lines.push(`🔧 Auto-fixed: ${fixCount} issues today`);
    }

    // Top issues
    const allIssues = [
        ...(workerResults.issues || []).map(i => `Worker ${i.worker}: ${i.issue}`),
        ...(credResults.issues || []).map(i => `Cred ${i.platform}: ${i.error}`),
        ...(dataResults.issues || []).map(i => `Data: ${i.check} (${i.count || 0})`),
        ...(memResults.issues || []).map(i => `Memory: ${i.check}`),
    ];

    if (allIssues.length > 0) {
        lines.push('');
        lines.push(`⚠️ Issues (${allIssues.length}):`);
        for (const issue of allIssues.slice(0, 8)) {
            lines.push(`  • ${issue}`);
        }
        if (allIssues.length > 8) lines.push(`  ... +${allIssues.length - 8} more`);
    }

    lines.push('');
    lines.push(`⏰ ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`);

    const message = lines.join('\n');

    // Send to Telegram
    await notifyTelegramProactive('daily_supervisor_report', {
        level: healthScore >= 70 ? 'info' : 'warning',
        title: message,
    }).catch(e => console.error('[Supervision-L5] Telegram error:', e.message));

    // Save report to memory
    const reportPath = path.join(WORKSPACE, 'memory', 'supervision-report.json');
    const report = {
        healthScore,
        timestamp: new Date().toISOString(),
        workers: workerResults,
        credentials: credResults,
        dataIntegrity: dataResults,
        memory: memResults,
        autoFixes: fixCount,
        allIssues,
    };
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

    console.log(`[Supervision-L5] Report sent. Health Score: ${healthScore}/100`);
    return report;
}

// ═══════════════════════════════════════════════════════════════════════════════
// AUTO-RETRY & DEAD-LETTER QUEUE HANDLER (11.8 + 11.9)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Retry failed notifications from cns_alerts that weren't delivered
 */
async function handleDeadLetters() {
    console.log('[Supervision] Handling dead-letter notifications...');
    const results = { retried: 0, escalated: 0, issues: [] };

    // Find unresolved alerts older than 1 hour that might have failed delivery
    const staleAlerts = await dbAll(
        `SELECT alert_id, level, message, created_at FROM cns_alerts
         WHERE resolved_at IS NULL AND created_at < datetime('now','-1 hour')
         ORDER BY created_at DESC LIMIT 20`
    ).catch(() => []);

    for (const alert of staleAlerts) {
        results.retried++;
        try {
            await notifyTelegramProactive(`retry:${alert.alert_id}`, {
                level: alert.level === 'urgent' ? 'urgent' : 'warning',
                title: `(retry) ${String(alert.alert_id).replace(/:/g, ' ')}`,
                detail: typeof alert.message === 'string' && alert.message.startsWith('{')
                    ? JSON.parse(alert.message).detail || alert.message
                    : alert.message || 'No detail',
            });
        } catch (_) {
            results.escalated++;
            results.issues.push({ alert_id: alert.alert_id, error: 'Telegram retry failed' });
        }
    }

    console.log(`[Supervision] Dead letters: ${results.retried} retried, ${results.escalated} escalated`);
    return results;
}

// ═══════════════════════════════════════════════════════════════════════════════
// CIRCUIT BREAKER RESET (for Bos command via executor)
// ═══════════════════════════════════════════════════════════════════════════════

async function resetCircuitBreaker(workerName) {
    const key = workerName.startsWith('cron:') ? workerName : `cron:${workerName}`;
    await dbRun(
        `UPDATE worker_status SET consecutive_failures = 0, status = 'reset', error_message = NULL, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
        [key]
    );
    await dbRun(`INSERT INTO supervision_log (layer, check_type, target, status, detail) VALUES ('worker_health','circuit_reset',?,?,?)`,
        [workerName, 'manual_reset', 'Circuit breaker reset by admin']);
    console.log(`[Supervision] Circuit breaker reset for: ${workerName}`);
    return { success: true, worker: workerName };
}

// ═══════════════════════════════════════════════════════════════════════════════
// SUPERVISION API DATA (for dashboard endpoint)
// ═══════════════════════════════════════════════════════════════════════════════

async function getSupervisionStatus() {
    const healthScore = await calculateHealthScore();

    const [workers, credChecks, recentLogs, openAlerts] = await Promise.all([
        dbAll('SELECT key, worker_name, status, consecutive_failures, last_run, last_success, error_message, updated_at FROM worker_status ORDER BY key'),
        dbAll('SELECT platform, is_valid, response_ms, error_message, checked_at FROM credential_checks ORDER BY checked_at DESC LIMIT 20'),
        dbAll('SELECT layer, check_type, target, status, detail, auto_fixed, created_at FROM supervision_log ORDER BY created_at DESC LIMIT 50'),
        dbGet('SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL'),
    ]);

    const lastReport = (() => {
        try { return JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'memory', 'supervision-report.json'), 'utf8')); }
        catch { return null; }
    })();

    return {
        healthScore,
        healthEmoji: healthEmoji(healthScore),
        workers,
        credentialChecks: credChecks,
        recentLogs,
        openAlerts: openAlerts?.c || 0,
        lastReport,
        timestamp: new Date().toISOString(),
    };
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS + CLI
// ═══════════════════════════════════════════════════════════════════════════════

module.exports = {
    ensureSupervisionTables,
    runWorkerHealthSupervisor,
    runCredentialValidator,
    runDataIntegrityAuditor,
    runMemoryAuditor,
    runDailySupervisorReport,
    handleDeadLetters,
    resetCircuitBreaker,
    calculateHealthScore,
    getSupervisionStatus,
};

// CLI: node scripts/supervision-layer.js [layer1|layer2|layer3|layer4|layer5|all|reset <worker>]
if (require.main === module) {
    const arg = process.argv[2] || 'all';
    (async () => {
        await ensureSupervisionTables();
        switch (arg) {
            case 'layer1': return console.log(JSON.stringify(await runWorkerHealthSupervisor(), null, 2));
            case 'layer2': return console.log(JSON.stringify(await runCredentialValidator(), null, 2));
            case 'layer3': return console.log(JSON.stringify(await runDataIntegrityAuditor(), null, 2));
            case 'layer4': return console.log(JSON.stringify(await runMemoryAuditor(), null, 2));
            case 'layer5':
            case 'all':
                return console.log(JSON.stringify(await runDailySupervisorReport(), null, 2));
            case 'reset':
                return console.log(JSON.stringify(await resetCircuitBreaker(process.argv[3] || ''), null, 2));
            case 'dead-letters':
                return console.log(JSON.stringify(await handleDeadLetters(), null, 2));
            default:
                console.log('Usage: node supervision-layer.js [layer1|layer2|layer3|layer4|layer5|all|reset <worker>|dead-letters]');
        }
        db.close();
    })().catch(e => { console.error(e.message); process.exit(1); });
}
