// scripts/outbound/orchestrator.js
// Phase 5a: Daily orchestration pipeline
// Runs: RESEARCH → SCRAPE → ENRICH → SCORE → CAMPAIGN → SEND → REPORT
//
// Usage:
//   node scripts/outbound/orchestrator.js [--client-id=xxx] [--dry-run]
//   node scripts/outbound/orchestrator.js --all-clients [--dry-run]

'use strict';

const path = require('path');
const { addHeartbeat } = require('/root/.openclaw/workspace/scripts/system-heartbeat-monitor.js');
try { addHeartbeat('outbound-orchestrator'); } catch(e) { console.error('[Heartbeat]', e.message); }

const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');

const DB_PATH  = '/root/.openclaw/workspace/agency.db';
const { sendAlert } = require('../middleware/alert');
const { jobStarted, jobCompleted, campaignIdle } = require('../middleware/notify');
const { updateWorkerStatus } = require('../shared/worker-status');

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

// Patch dbGet/dbAll to work with better-sqlite3 Database
function dbGetBetterSqlite3(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        try {
            const stmt = db.prepare(sql);
            const row = stmt.get(...params);
            resolve(row);
        } catch (err) {
            reject(err);
        }
    });
}

function dbAllBetterSqlite3(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        try {
            const stmt = db.prepare(sql);
            const rows = stmt.all(...params);
            resolve(rows);
        } catch (err) {
            reject(err);
        }
    });
}

// Stub for logRun (used by _base workers but not critical in orchestrator)
function logRun(db, workerName, clientId, status, reason, metrics) {
    console.log(`[${workerName}] LOG: ${status}`);
}
const DRY_RUN  = process.argv.includes('--dry-run');
const CLIENT_ID = (process.argv.find(a => a.startsWith('--client-id=')) || '').split('=')[1]
                  || process.env.OUTBOUND_CLIENT_ID
                  || null;
const ALL_CLIENTS = process.argv.includes('--all-clients');
const WORKER = 'outbound-orchestrator';

// ─── Pipeline step definitions ────────────────────────────────────────────────

const PIPELINE_STEPS = [
    { name: 'research',    script: './prospect-research.js',        label: '🔍 Research' },
    { name: 'transfer',   script: './transfer-to-prospect-db.js',   label: '📦 Transfer to DB' },
    { name: 'maps_scrape', script: './google-maps-scraper.js',      label: '🗺️  Maps Scrape',  args: ['--search=Event Organizer Bandung'] },
    { name: 'web_enrich',  script: './website-contact-extractor.js', label: '🌐 Website Enrich' },
    { name: 'social_extract', script: './social-handle-extract.js', label: '📱 Social Extract' },
    { name: 'score',       script: './prospect-score.js',           label: '🎯 Scoring' },
    { name: 'email_send',  script: './email-sender-with-pdf.js',   label: '📧 Email Send' },
    { name: 'report',      script: './daily-report.js',             label: '📊 Daily Report' },
];

// ─── Helpers ───────────────────────────────────────────────────────────────────

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

function log(msg) {
    console.log(`[${WORKER}] ${msg}`);
}

function execScript(scriptPath, args = []) {
    return new Promise((resolve, reject) => {
        const child = require('child_process').spawn(
            'node',
            [scriptPath, ...args],
            { stdio: ['ignore', 'pipe', 'pipe'], cwd: path.dirname(scriptPath) }
        );

        let stdout = '';
        let stderr = '';
        child.stdout.on('data', d => { stdout += d.toString(); });
        child.stderr.on('data', d => { stderr += d.toString(); });
        child.on('close', code => {
            if (stdout) console.log(stdout);
            if (stderr) console.warn(stderr);
            resolve({ code, stdout, stderr });
        });
        child.on('error', reject);
    });
}

async function getActiveOutboundClients() {
    const db = getDb();
    try {
        return await dbAllBetterSqlite3(db, `
            SELECT c.client_id, c.nama, c.domain, c.layanan
            FROM clients c
            JOIN outbound_settings s ON s.client_id = c.client_id
            WHERE c.status = 'active'
              AND s.outbound_enabled = 1
            ORDER BY c.nama
        `);
    } finally {
        db.close();
    }
}

async function getOutboundSettings(clientId) {
    const db = getDb();
    try {
        return await dbGetBetterSqlite3(db, `SELECT * FROM outbound_settings WHERE client_id = ?`, [clientId]);
    } finally {
        db.close();
    }
}

async function isOutboundEnabled(clientId) {
    const db = getDb();
    try {
        const row = await dbGetBetterSqlite3(db, `SELECT outbound_enabled FROM outbound_settings WHERE client_id = ?`, [clientId]);
        return row?.outbound_enabled === 1;
    } finally {
        db.close();
    }
}

// ─── Record analytics ──────────────────────────────────────────────────────────

async function initDailyAnalytics(clientId, dateStr) {
    if (DRY_RUN) return;
    const db = getDb();
    try {
        db.prepare(`
            INSERT OR IGNORE INTO outbound_daily_analytics
            (id, client_id, report_date, status)
            VALUES (?, ?, ?, 'running')
        `).run(uuidv4(), clientId, dateStr);
    } finally {
        db.close();
    }
}

async function updateDailyAnalytics(clientId, dateStr, metrics) {
    if (DRY_RUN) return;
    const db = getDb();
    try {
        const fields = [];
        const values = [];
        for (const [k, v] of Object.entries(metrics)) {
            if (v !== undefined) {
                fields.push(`${k} = ?`);
                values.push(v);
            }
        }
        if (fields.length === 0) return;
        fields.push('status = ?');
        values.push(metrics.status || 'success');
        values.push(clientId);
        values.push(dateStr);

        db.prepare(`
            UPDATE outbound_daily_analytics
            SET ${fields.join(', ')}
            WHERE client_id = ? AND report_date = ?
        `).run(...values);
    } finally {
        db.close();
    }
}

// ─── Run a single step ─────────────────────────────────────────────────────────

async function runStep(stepName, scriptPath, clientId, dryRun = false) {
    const start = Date.now();
    log(`  📌 Step: ${stepName}`);

    const args = [`--client-id=${clientId}`];
    if (dryRun) args.push('--dry-run');

    try {
        const result = await execScript(scriptPath, args);
        const duration = Date.now() - start;

        if (result.code !== 0) {
            log(`  ⚠️  Step '${stepName}' exited with code ${result.code} (took ${duration}ms)`);
            return { step: stepName, status: 'warning', duration, code: result.code };
        }

        log(`  ✅ Step '${stepName}' done (${duration}ms)`);
        return { step: stepName, status: 'success', duration, code: 0 };
    } catch (e) {
        const duration = Date.now() - start;
        log(`  ❌ Step '${stepName}' failed: ${e.message} (${duration}ms)`);
        return { step: stepName, status: 'failed', duration, error: e.message };
    }
}

// ─── Run full pipeline for one client ─────────────────────────────────────────

async function runPipelineForClient(clientId, dryRun = false) {
    const dateStr = new Date().toISOString().slice(0, 10);
    log(`\n${'═'.repeat(60)}`);
    log(`Pipeline START | client=${clientId} | date=${dateStr} | dry=${dryRun}`);
    log(`${'═'.repeat(60)}`);

    // Check enabled
    const enabled = await isOutboundEnabled(clientId);
    if (!enabled) {
        log(`⏭️  Outbound disabled for ${clientId}, skipping`);
        return { clientId, status: 'skipped', reason: 'outbound_disabled' };
    }

    await initDailyAnalytics(clientId, dateStr);

    const results = [];
    let allSuccess = true;

    for (const step of PIPELINE_STEPS) {
        // Skip report step for now — handled separately
        if (step.name === 'report') continue;

        const stepResult = await runStep(
            step.name,
            path.join('/root/.openclaw/workspace/scripts/outbound', step.script.replace('./', '')),
            clientId,
            dryRun
        );
        results.push(stepResult);
        if (stepResult.status === 'failed') allSuccess = false;
    }

    // Aggregate metrics from all steps
    const metrics = {
        steps_run: results.length,
        steps_success: results.filter(r => r.status === 'success').length,
        steps_failed: results.filter(r => r.status === 'failed').length,
        total_duration_ms: results.reduce((sum, r) => sum + (r.duration || 0), 0),
        status: allSuccess ? 'success' : 'partial_failure',
    };

    await updateDailyAnalytics(clientId, dateStr, metrics);

    // Log to outbound_campaign_events
    await logRun(getDb(), WORKER, clientId, allSuccess ? 'success' : 'partial_failure', null, {
        pipeline_results: results,
        metrics,
        dry_run: dryRun,
    });

    log(`\nPipeline END | client=${clientId} | status=${metrics.status} | duration=${metrics.total_duration_ms}ms`);

    // Send notification
    const clientName = clientId; // simplified - could look up from DB
    if (!dryRun) {
        const errCount = metrics.steps_failed || 0;
        const stepCount = metrics.steps_run || 0;
        const durationMin = Math.round((metrics.total_duration_ms || 0) / 60000 * 10) / 10;

        if (errCount === 0) {
            sendAlert('SUCCESS', 'OUTBOUND_PIPELINE_COMPLETE', clientName,
                `✅ Outbound Pipeline Selesai — ${clientName}`,
                `Pipeline outbound selesai untuk client.\n\n` +
                `📊 Steps: ${stepCount} | ✅ Success: ${metrics.steps_success || 0} | ❌ Failed: ${errCount}\n` +
                `⏱️ Duration: ${durationMin} min`,
                'Cek hasil prospek dan email yang sudah dikirim.',
                clientId
            ).catch(() => {});
        } else if (errCount <= 2) {
            sendAlert('WARNING', 'OUTBOUND_PIPELINE_PARTIAL', clientName,
                `⚠️ Outbound Pipeline Partial — ${clientName}`,
                `Pipeline outbound selesai dengan error.\n\n` +
                `📊 Steps: ${stepCount} | ✅: ${metrics.steps_success || 0} | ❌: ${errCount}\n` +
                `⏱️ Duration: ${durationMin} min`,
                'Cek logs untuk detail error dan retry.',
                clientId
            ).catch(() => {});
        } else {
            sendAlert('CRITICAL', 'OUTBOUND_PIPELINE_FAILED', clientName,
                `🚨 Outbound Pipeline Gagal — ${clientName}`,
                `Pipeline outbound gagal total.\n\n` +
                `❌ Steps failed: ${errCount}/${stepCount}\n` +
                `⏱️ Duration: ${durationMin} min`,
                'Segera cek orchestrator logs. Pipeline tidak berjalan.',
                clientId
            ).catch(() => {});
        }
    }

    return { clientId, ...metrics, results };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    const start = Date.now();
    log(`\n🚀 OUTBOUND DAILY ORCHESTRATOR`);
    log(`   Dry-run: ${DRY_RUN} | Client: ${CLIENT_ID || 'all-clients'}`);
    log(`   Started: ${new Date().toISOString()}`);
    await jobStarted('OUTBOUND', 'System');
    await updateWorkerStatus('outbound-orchestrator', 'success').catch(() => {}); // Record start

    // Campaign idle detection - check if pipeline hasn't run in 3 days
    await checkCampaignIdle();

    var results = [];
    if (CLIENT_ID) {
        const result = await runPipelineForClient(CLIENT_ID, DRY_RUN);
        log(`\n📊 Pipeline result: ${JSON.stringify(result, null, 2)}`);
        var results = result ? [result] : [];
    } else if (ALL_CLIENTS) {
        const clients = await getActiveOutboundClients();
        log(`\nFound ${clients.length} outbound-enabled clients`);

        const results = [];
        for (const c of clients) {
            const result = await runPipelineForClient(c.client_id, DRY_RUN);
            results.push(result);
            // Brief pause between clients to avoid hammering
            await new Promise(r => setTimeout(r, 2000));
        }

        log(`\n${'═'.repeat(60)}`);
        log(`📊 OVERALL SUMMARY`);
        log(`${'═'.repeat(60)}`);
        const successCount = results.filter(r => r.status === 'success').length;
        const failCount = results.filter(r => r.status === 'failed' || r.status === 'partial_failure').length;
        log(`   Clients processed: ${results.length}`);
        log(`   ✅ Success: ${successCount}`);
        log(`   ❌ Failed/Partial: ${failCount}`);
        log(`   Total duration: ${Date.now() - start}ms`);
    } else {
        console.error(`Usage: node ${__filename} --client-id=xxx [--dry-run]`);
        console.error(`       node ${__filename} --all-clients [--dry-run]`);
        process.exit(1);
    }

    log(`\n🚀 Orchestrator done in ${Date.now() - start}ms`);
    await jobCompleted('OUTBOUND', 'System', `Processed ${results?.length || 1} clients`);
    await updateWorkerStatus('outbound-orchestrator', 'success').catch(() => {});
  }

async function checkCampaignIdle() {
    const db = getDb();
    try {
        const lastRun = db.prepare(`
            SELECT MAX(last_run) as last_run FROM worker_status
            WHERE worker_name LIKE 'outbound%'
        `).get();
        const daysSince = lastRun?.last_run
            ? Math.floor((Date.now() - new Date(lastRun.last_run).getTime()) / (1000 * 60 * 60 * 24))
            : null;
        if (daysSince !== null && daysSince >= 3) {
            await campaignIdle('System', daysSince);
        }
    } catch (e) {
        console.warn('[Outbound] Idle check failed:', e.message);
    } finally {
        db.close();
    }
}

if (require.main === module) {
    main().catch(async (e) => {
        console.error(`[${WORKER}] FATAL:`, e);
        await updateWorkerStatus('outbound-orchestrator', 'error', e.message).catch(() => {});
        process.exit(1);
    });
}

module.exports = { runPipelineForClient, runStep, PIPELINE_STEPS };
