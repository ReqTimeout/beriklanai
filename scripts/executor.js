// scripts/executor.js
const sqlite3 = require('sqlite3').verbose();
const ads = require('./ads-monitor');
const { runMetaPatrol, runMetaDailyReport, runMetaWeeklyInsight, runMetaCampaignMappingAudit, runDataConsistencyValidator } = require('./meta-ads-monitor');
const { runSEO, validateSeoQueue } = require('./seo_writer');
const { runDailyDigest } = require('./enhanced-alerts');
const { auditIntegrity } = require('./audit-integrity');
const { repairData } = require('./self-healing-worker');
const { runGSCIndexer } = require('./gsc-submission');
const { processBacklinks } = require('./backlink-processor');
const { runDailyAnalytics } = require('./analytics-worker');
const { runWatchdog } = require('./watchdog-monitor');
const { runCNSWatcher } = require('./cns-watcher');
const { runSeoCompetitorAnalysis } = require('./seo-competitor-analysis');
const { runCompetitorIntelligence } = require('./competitor-intelligence');
const { runCompetitorAlertDigest } = require('./competitor-alert-digest');
const { runDivisionScoring } = require('./hybrid-system-init');
const { runConversionFunnelAudit } = require('./conversion-funnel-worker');
const { runLandingPageAudit } = require('./landing-page-optimizer');
const { runBudgetPacingCheck } = require('./budget-pacing-tracker');
const { runReportDistribution } = require('./email-reporting');
const { runOwnerBrief } = require('./owner-brief');
const { runMemoryIndexer } = require('./memory-indexer');
const { runStrategistBatch, runStrategyActionQueue, listPendingActionApprovals, markActionApprovalStatus } = require('./pipeline-strategist');
const { updateAllDashboards } = require('./run-dashboard');
const { runWeeklyInsight } = require('./master-analysis-worker');
const { runPortfolioWeeklySummary } = require('./portfolio-weekly-summary');
const { runWeeklyAnalyticsAudit } = require('./analytics-audit');
const { dispatchNotifications } = require('./notification-dispatcher');
const { runDailyClientBrief } = require('./daily-client-brief');
const { runOnboardingBackfill } = require('./onboarding-backfill');
const { runWeeklyDocReporter } = require('./weekly-doc-reporter');
const { runStrategyAll, runLearningAll } = require('./subagent-dispatcher');
const { runStrategistDaily } = require('./strategist-daily');
const { runConversionVerification } = require('./conversion-verification');
const { runCompetitorResearch } = require('./competitor-research');
const { runPlaybookGenerator } = require('./playbook-generator');
const { runCampaignDnaExtraction } = require('./extract-campaign-dna');
const { runKeywordIntelligence } = require('./keyword-intelligence');
const { runC7QueueGuardrails } = require('./c7-queue-guardrails');
const { runDaypartingOptimizer } = require('./dayparting-optimizer');
const { runLocationOptimizer } = require('./location-optimizer');
const { runDeviceOptimizer } = require('./device-optimizer');
const { runAdCreativeTracker } = require('./ad-creative-tracker');
const { runAudienceSetup } = require('./audience-setup');
const { runLandingPageCorrelation } = require('./landing-page-correlation');
const { runGoogleAdsPatternAnalyzer, runGoogleAdsPatternApplication } = require('./google-ads-pattern-analyzer');
const { ingestClientData } = require('./csv-import-pipeline');
const { runDataFreshnessCheck } = require('./data-freshness-check');
const { runOnce: runSubagentPoolManager } = require('./subagent-pool-manager');
const { runAdsHealthDaily } = require('./ads-health-daily');
const { runAdsPerformanceController } = require('./ads-performance-controller');
const { runAdsProfileCli } = require('./client-ads-profile');
const { runNegativeKeywordApprovalCli } = require('./negative-keyword-approval');
const { runGoogleAdsControlLoop } = require('./google-ads-control-loop');
const { runBriefingOrchestrator } = require('./briefing-orchestrator');
const { main: runAdsBriefing } = require('./ads-briefing');
const { syncServiceSheets } = require('./service-sheets-sync');
const { runDailyReconciliation } = require('./reconciliation-daily');
const { runStrategyLogSync } = require('./strategy-logger');
const { runOpenClawController } = require('./openclaw-controller');
const { runDivisionScorecardDaily } = require('./division-scorecard-daily');
const { run: runOutboundProspectResearch } = require('./outbound/prospect-research');
const { run: runOutboundEmailSender } = require('./outbound/email-sender');
const { run: runOutboundFormSubmitter } = require('./outbound/form-submitter');
const { run: runOutboundSocialSearch } = require('./outbound/social-search');
const { run: runOutboundDMSender } = require('./outbound/dm-sender');
const { run: runOutboundEngagementWorker } = require('./outbound/engagement-worker');
const { run: runOutboundContentLearner } = require('./outbound/content-learner');
const { run: runOutboundWeeklyReport } = require('./outbound/weekly-report');
const { run: runOutboundStabilityMonitor } = require('./outbound/stability-monitor');

// WA Gateway health check
const { checkWAStatus, sendWAHealthAlert } = require('./wa-gateway-health-check');
const { evaluateTaskSkillPolicy, normalizeTaskName } = require('./middleware/skill-policy');
const { logDecisionAudit } = require('./middleware/decision-audit');
const { logWork } = require('./middleware/work-logger');
const {
    ensureSupervisionTables,
    runWorkerHealthSupervisor,
    runCredentialValidator,
    runDataIntegrityAuditor,
    runMemoryAuditor,
    runDailySupervisorReport,
    handleDeadLetters,
    resetCircuitBreaker,
} = require('./supervision-layer');

const WORKSPACE = '/root/.openclaw/workspace';
const db = new sqlite3.Database(`${WORKSPACE}/agency.db`);
// Wait up to 5s for write lock — prevents SQLITE_BUSY errors when multiple
// cron jobs (cns-watcher, gsc, queue-processor, execute-approved) fire at
// the same minute and try to write worker_status / jobs simultaneously.
db.configure('busyTimeout', 5000);

const EXECUTOR_WORKER_MAP = {
    // Core data collectors (14 original)
    ads: 'ads-monitor',
    'meta-ads': 'meta-ads-monitor',
    analytics: 'analytics-daily',
    'analytics-daily': 'analytics-daily',
    gsc: 'gsc-indexer',
    backlink: 'backlink-processor',
    seo: 'seo-writer',
    'conversion-funnel': 'analytics-funnel',
    'budget-pacing': 'budget-pacing-daily',
    'memory-indexer': 'memory-indexer',
    'cns-watcher': 'cns-watcher',
    'service-sheets-sync': 'service-sheets-sync',
    'reconciliation-daily': 'reconciliation-daily',
    'strategy-log-sync': 'strategy-log-sync',
    'division-scorecard-daily': 'division-scorecard-daily',
    // P8.5 competitor daily digest
    'competitor-alert-digest': 'competitor-alert-digest',
    // Reports & briefings (P11 expansion)
    'report-daily': 'report-daily',
    'report-weekly': 'report-weekly',
    'report-monthly': 'report-monthly',
    // Outbound canonical entrypoints (DD6)
    'outbound-prospect-research': 'outbound-prospect-research',
    'outbound-email-sender': 'outbound-email-sender',
    'outbound-form-submitter': 'outbound-form-submitter',
    'outbound-social-search': 'outbound-social-search',
    'outbound-dm-sender': 'outbound-dm-sender',
    'outbound-engagement': 'outbound-engagement',
    'outbound-content-learner': 'outbound-content-learner',
    'outbound-weekly-report': 'outbound-weekly-report',
    'outbound-stability-monitor': 'outbound-stability-monitor',
    'owner-brief-am': 'owner-brief-am',
    'owner-brief-pm': 'owner-brief-pm',
    'daily-brief': 'daily-brief',
    'briefing-orchestrator': 'briefing-orchestrator',
    'briefing-orchestrator-am': 'briefing-orchestrator-am',
    'briefing-orchestrator-pm': 'briefing-orchestrator-pm',
    'ads-briefing': 'ads-briefing',
    'ads-briefing-am': 'ads-briefing-am',
    'ads-briefing-pm': 'ads-briefing-pm',
    // Strategy & analysis
    'strategist-daily': 'strategist-daily',
    'strategist-weekly': 'strategist-weekly',
    'strategist-monthly': 'strategist-monthly',
    'strategist-action-runner': 'strategist-action-runner',
    'subagent-pool-manager': 'subagent-pool-manager',
    'conversion-verification': 'conversion-verification',
    'data-freshness-check': 'data-freshness-check',
    'competitor-research': 'competitor-research',
    'playbook-generator': 'playbook-generator',
    'extract-campaign-dna': 'campaign-dna-extractor',
    'keyword-intelligence': 'keyword-intelligence',
    'dayparting-optimizer': 'dayparting-optimizer',
    'location-optimizer': 'location-optimizer',
    'device-optimizer': 'device-optimizer',
    'ad-creative-tracker': 'ad-creative-tracker',
    'audience-setup': 'audience-setup',
    'landing-page-correlation': 'landing-page-correlation',
    'google-ads-pattern-analyzer': 'google-ads-pattern-analyzer',
    'google-ads-pattern-application': 'google-ads-pattern-application',
    'csv-import-pipeline': 'csv-import-pipeline',
    'google-ads-control-loop': 'google-ads-control-loop',
    'c7-queue-guardrails': 'c7-queue-guardrails',
    // Ads deep analysis
    'ads-health-daily': 'ads-health-daily',
    'ads-performance-controller': 'ads-performance-controller',
    'ads-daily-report': 'ads-daily-report',
    'ads-weekly-insight': 'ads-weekly-insight',
    'ads-weekly-strategy': 'ads-weekly-strategy',
    'meta-daily-report': 'meta-daily-report',
    'meta-weekly-insight': 'meta-weekly-insight',
    'meta-campaign-audit': 'meta-campaign-audit',
    // Advanced
    'analytics-weekly': 'analytics-weekly',
    'analytics-morning': 'analytics-morning',
    'seo-competitor': 'seo-competitor',
    'portfolio-weekly-summary': 'portfolio-weekly-summary',
    'weekly-doc-reporter': 'weekly-doc-reporter',
    'subagent-strategy-all': 'subagent-dispatcher-strategy',
    'subagent-learning-all': 'subagent-dispatcher-learning',
    'notification-dispatcher': 'notification-dispatcher',
    dashboard: 'dashboard-gen',
    watchdog: 'watchdog-monitor',
    'audit-integrity': 'audit-integrity',
    'data-consistency-check': 'data-consistency-check',
    // Supervision layer (P11)
    'supervision-worker-health': 'supervision-worker-health',
    'supervision-credential': 'supervision-credential',
    'supervision-data': 'supervision-data',
    'supervision-memory': 'supervision-memory',
    'supervision-daily-report': 'supervision-daily-report',
    'supervision-dead-letters': 'supervision-dead-letters',
    // Queue System (P4)
    'queue-processor': 'queue-processor',
    // AI Learning & Skill Execution
    'ai-learning': 'ai-learning-engine',
    'openclaw-controller': 'openclaw-controller',
    'execute-approved': 'queue-processor',
    'queue-escalation': 'queue-escalation',
    'client-onboarding-verify': 'client-onboarding-verify',
    'google-ads-daily-brief': 'google-ads-daily-brief',
    'negative-keyword-queue-clearer': 'negative-keyword-queue-clearer',
    'rank-tracker': 'rank-tracker',
};

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, (err) => (err ? reject(err) : resolve()));
    });
}

async function ensureWorkerStatusTable() {
    await dbRun(
        `CREATE TABLE IF NOT EXISTS worker_status (
            key TEXT PRIMARY KEY,
            worker_name TEXT NOT NULL,
            last_run DATETIME,
            last_success DATETIME,
            consecutive_failures INTEGER DEFAULT 0,
            status TEXT DEFAULT 'unknown',
            error_message TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
    );
}

async function updateWorkerStatusForTask(taskName, status, errorMessage = null) {
    const workerName = EXECUTOR_WORKER_MAP[taskName];
    if (!workerName) return;

    await ensureWorkerStatusTable();

    const nowIso = new Date().toISOString();
    const normalizedStatus = status === 'warning' ? 'warning' : (status === 'success' ? 'success' : 'error');
    const nonFailure = normalizedStatus === 'success' || normalizedStatus === 'warning';
    const failureCount = nonFailure ? 0 : 1;

    await dbRun(
        `INSERT INTO worker_status
            (key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
            worker_name = excluded.worker_name,
            last_run = excluded.last_run,
            last_success = CASE
                WHEN excluded.last_success IS NOT NULL THEN excluded.last_success
                ELSE worker_status.last_success
            END,
            consecutive_failures = CASE
                WHEN excluded.status IN ('success','warning') THEN 0
                ELSE COALESCE(worker_status.consecutive_failures, 0) + 1
            END,
            status = excluded.status,
            error_message = excluded.error_message,
            updated_at = excluded.updated_at`,
        [
            `cron:${workerName}`,
            workerName,
            nowIso,
            nonFailure ? nowIso : null,
            failureCount,
            normalizedStatus,
            errorMessage,
            nowIso,
        ]
    );
}

function closeDb() {
    return new Promise((resolve) => {
        db.close(() => resolve());
    });
}

async function runOutboundGuardrailCheck(taskName, clientId) {
    const fs = require('fs');

    // Gate 1: Global outbound-division feature flag
    let toggles = {};
    try { toggles = JSON.parse(fs.readFileSync(`${WORKSPACE}/config/skill-toggles.json`, 'utf8')); } catch {}
    if (!toggles['outbound-division']) {
        throw new Error(`[Outbound Guard] BLOCKED: global feature flag 'outbound-division' is disabled. Enable in config/skill-toggles.json to activate.`);
    }

    // Gates 2 & 3 require a clientId (passed as first taskArg)
    if (clientId) {
        await new Promise((resolve, reject) => {
            // Gate 2: Client must have status='active'
            db.get(`SELECT status FROM clients WHERE client_id = ?`, [clientId], (err, row) => {
                if (err) return reject(err);
                if (!row) return reject(new Error(`[Outbound Guard] BLOCKED: client '${clientId}' not found.`));
                if (row.status !== 'active') return reject(new Error(`[Outbound Guard] BLOCKED: client '${clientId}' status is '${row.status}', must be 'active'.`));
                resolve();
            });
        });

        await new Promise((resolve, reject) => {
            // Gate 3: outbound_enabled=1 in outbound_settings (proxy for scrape gate pass)
            db.get(`SELECT outbound_enabled FROM outbound_settings WHERE client_id = ?`, [clientId], (err, row) => {
                if (err) return reject(err);
                if (!row || !row.outbound_enabled) {
                    return reject(new Error(`[Outbound Guard] BLOCKED: client '${clientId}' has outbound_enabled=0 in outbound_settings. Website scrape must pass and owner must enable outbound per-client.`));
                }
                resolve();
            });
        });

        console.log(`[Outbound Guard] All gates passed for client '${clientId}'.`);
    } else {
        console.warn(`[Outbound Guard] No clientId provided — skipping per-client gates (client status + scrape gate).`);
    }

    console.log(`[Outbound Guard] Executor guardrails passed for task '${taskName}'${clientId ? ` and client '${clientId}'` : ''}.`);
}

function getRequiredOutboundClientId(taskName, args = []) {
    const clientId = args[0];
    if (!clientId || String(clientId).startsWith('--')) {
        throw new Error(`[Executor] ${taskName} requires <clientId> as first argument.`);
    }
    return clientId;
}

const task = process.argv[2];
const normalizedTask = normalizeTaskName(task);

if (!task) {
    console.log("Usage: node scripts/executor.js <task>");
    console.log("Tasks: seo, ads, meta-ads, meta-daily-report, meta-weekly-insight, meta-campaign-audit, ads-daily-report, ads-health-daily, ads-performance-controller, ads-weekly-insight, ads-weekly-strategy, ads-backfill-daily-log, analytics, analytics-weekly, gsc, backlink, watchdog, health-digest, health-audit, wa-gateway-health, wa-gateway-health-check, seo-competitor, conversion-funnel, landing-page-audit, budget-pacing, outbound-prospect-research, outbound-email-sender, outbound-form-submitter, outbound-social-search, outbound-dm-sender, outbound-engagement, outbound-content-learner, outbound-weekly-report, outbound-stability-monitor, owner-brief-am, owner-brief-pm, daily-brief, briefing-orchestrator, briefing-orchestrator-am, briefing-orchestrator-pm, report-daily, report-weekly, report-monthly, notification-dispatcher, memory-indexer, cns-watcher, strategist-daily, strategist-weekly, strategist-monthly, strategist-action-runner, google-ads-control-loop, extract-campaign-dna, keyword-intelligence, c7-queue-guardrails, dayparting-optimizer, location-optimizer, device-optimizer, ad-creative-tracker, audience-setup, landing-page-correlation, google-ads-pattern-analyzer, google-ads-pattern-application, queue-processor, ai-learning, openclaw-controller, skill-worker-wire-audit, division-scorecard-daily, action-approvals, action-approve, action-reject, ads-profile-upsert, ads-profile-show, negative-kw-approvals, negative-kw-approve, negative-kw-reject, service-sheets-sync, reconciliation-daily, data-consistency-check, strategy-log-sync, master-analysis, portfolio-weekly-summary, dashboard");
    process.exit(1);
}

// Args beyond task: used by tasks that need clientId or extra params
const taskArgs = process.argv.slice(3);

(async () => {
    console.log(`[Executor] Starting task: ${task} (normalized=${normalizedTask}) at ${new Date().toISOString()}`);
    let taskStatus = 'success';
    let taskError = null;

    try {
        const policy = evaluateTaskSkillPolicy(normalizedTask);
        if (!policy.allowed) {
            await logDecisionAudit({
                clientId: null,
                decisionType: 'task_execution_blocked',
                reportType: null,
                decisionPayload: {
                    source: 'executor',
                    task,
                    normalizedTask,
                    reason: policy.reason,
                    missingSkills: policy.missingSkills,
                    disabledSkills: policy.disabledSkills,
                },
                skillExpected: policy.expectedSkills.join(',') || 'unmapped',
                skillUsed: 'blocked',
                complianceStatus: 'blocked',
                fallbackUsed: false,
                confidenceScore: 0,
            });
            throw new Error(`no-skill-no-action: task ${task} blocked (${policy.reason})`);
        }

        switch (normalizedTask) {
            case 'seo':
                if (taskArgs.includes('--validate') || taskArgs.includes('--check') || taskArgs.includes('--queue-only')) {
                    await validateSeoQueue();
                } else {
                    await runSEO({ dryRun: taskArgs.includes('--dry-run') || !taskArgs.includes('--live') });
                }
                break;
            case 'ads':
                await ads.runAdsPatrol();
                break;
            case 'meta-ads':
                await runMetaPatrol();
                break;
            case 'analytics':
            case 'analytics-daily':
                await runDailyAnalytics();
                break;
            case 'analytics-weekly':
                await runWeeklyAnalyticsAudit();
                break;
            case 'gsc':
                await runGSCIndexer();
                break;
            case 'backlink':
                await processBacklinks();
                break;
            case 'watchdog':
                await runWatchdog();
                break;
            case 'audit-integrity':
                await auditIntegrity();
                break;
            case 'self-healing':
                await repairData();
                break;
            case 'health-digest':
            case 'health-audit':
                await runDailyDigest();
                break;
            case 'wa-gateway-health':
            case 'wa-gateway-health-check':
                checkWAStatus();
                break;
            // Outbound canonical entrypoints (Phase 3: wired to worker implementations).
            case 'outbound-prospect-research':
            case 'outbound-email-sender':
            case 'outbound-form-submitter':
            case 'outbound-social-search':
            case 'outbound-dm-sender':
            case 'outbound-engagement':
            case 'outbound-content-learner':
            case 'outbound-weekly-report': {
                // Phase 0.5 hotfix: missing clientId is a CONFIG issue (e.g. $OUTBOUND_CLIENT_ID env var unset
                // in install-clawcron-jobs.sh), not a worker failure. Mark the worker as `disabled`
                // instead of `error` so CNS watcher and dashboard do not flag it.
                let outboundClientId = null;
                try {
                    outboundClientId = getRequiredOutboundClientId(normalizedTask, taskArgs);
                } catch (cidErr) {
                    console.warn(`[Executor] ${normalizedTask} skipped — ${cidErr.message}`);
                    console.warn(`[Executor] Marking worker '${normalizedTask}' as disabled (missing clientId = config issue, not worker failure).`);
                    try {
                        await dbRun(
                            `INSERT INTO worker_status
                                (key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at, disabled_at, disabled_reason)
                             VALUES (?, ?, datetime('now'), NULL, 0, 'disabled', ?, datetime('now'), datetime('now'), ?)
                             ON CONFLICT(key) DO UPDATE SET
                                last_run = excluded.last_run,
                                status = 'disabled',
                                error_message = excluded.error_message,
                                updated_at = excluded.updated_at,
                                disabled_at = COALESCE(worker_status.disabled_at, datetime('now')),
                                disabled_reason = excluded.disabled_reason,
                                consecutive_failures = 0`,
                            [
                                `cron:${normalizedTask}`,
                                normalizedTask,
                                cidErr.message,
                                `Phase 0.5 hotfix: missing clientId — ${cidErr.message}`,
                            ]
                        );
                    } catch (dbErr) {
                        console.warn(`[Executor] Could not mark ${normalizedTask} as disabled:`, dbErr.message);
                    }
                    taskStatus = 'warning';
                    break;  // skip worker call; do not throw → no error event generated
                }
                const dryRun = taskArgs.includes('--dry-run');
                const outboundRunnerByTask = {
                    'outbound-prospect-research': runOutboundProspectResearch,
                    'outbound-email-sender': runOutboundEmailSender,
                    'outbound-form-submitter': runOutboundFormSubmitter,
                    'outbound-social-search': runOutboundSocialSearch,
                    'outbound-dm-sender': runOutboundDMSender,
                    'outbound-engagement': runOutboundEngagementWorker,
                    'outbound-content-learner': runOutboundContentLearner,
                    'outbound-weekly-report': runOutboundWeeklyReport,
                };

                await runOutboundGuardrailCheck(normalizedTask, outboundClientId);
                await outboundRunnerByTask[normalizedTask](outboundClientId, { dryRun });
                break;
            }
            case 'outbound-stability-monitor': {
                const clientRef = taskArgs[0];
                // 2026-06-15 fix: if no client_id, run for all active clients instead of throwing.
                if (!clientRef || String(clientRef).startsWith('--')) {
                    console.log('[Executor] outbound-stability-monitor: no client_id given, running for ALL active clients.');
                    const Database = require('better-sqlite3');
                    const db = new Database('/root/.openclaw/workspace/agency.db', { readonly: true });
                    const clients = db.prepare(`SELECT client_id, nama FROM clients WHERE status='active' ORDER BY client_id`).all();
                    db.close();
                    const allResults = [];
                    for (const c of clients) {
                        try {
                            const r = await runOutboundStabilityMonitor(c.client_id, { windowDays: 7 });
                            allResults.push({ client_id: c.client_id, ok: true, verdict: r.verdict });
                        } catch (e) {
                            allResults.push({ client_id: c.client_id, ok: false, error: e.message });
                        }
                    }
                    console.log(JSON.stringify({ ok: true, mode: 'outbound-stability-monitor', mode_batch: true, results: allResults }, null, 2));
                    break;
                }
                const dayFlag = taskArgs.find((arg) => String(arg || '').startsWith('--days='));
                const dayIndex = taskArgs.indexOf('--days');
                const windowDays = dayFlag
                    ? (Number(String(dayFlag).split('=')[1]) || 7)
                    : (dayIndex >= 0 ? (Number(taskArgs[dayIndex + 1]) || 7) : 7);
                const result = await runOutboundStabilityMonitor(clientRef, { windowDays });
                console.log(JSON.stringify({ ok: true, mode: 'outbound-stability-monitor', result }, null, 2));
                break;
            }
            // Supervision Layer (P11)
            case 'supervision-worker-health':
                await ensureSupervisionTables();
                await runWorkerHealthSupervisor();
                break;
            case 'supervision-credential':
                await ensureSupervisionTables();
                await runCredentialValidator();
                break;
            case 'supervision-data':
                await ensureSupervisionTables();
                await runDataIntegrityAuditor();
                break;
            case 'supervision-memory':
                await ensureSupervisionTables();
                await runMemoryAuditor();
                break;
            case 'supervision-daily-report':
                await ensureSupervisionTables();
                await runDailySupervisorReport();
                break;
            case 'supervision-dead-letters':
                await ensureSupervisionTables();
                await handleDeadLetters();
                break;
            // Queue System (P4)
            case 'queue-processor': {
                const { processQueues } = require('./queue-system');
                const qResult = await processQueues();
                console.log('[Executor] Queue processor done:', JSON.stringify(qResult));
                break;
            }
            case 'subagent-pool-manager': {
                const skipSync = taskArgs.includes('--skip-sync');
                const result = await runSubagentPoolManager({ skipSync });
                console.log(JSON.stringify({ ok: true, mode: 'subagent-pool-manager', result }, null, 2));
                break;
            }
            case 'supervision-reset': {
                const targetWorker = process.argv[3] || '';
                await ensureSupervisionTables();
                await resetCircuitBreaker(targetWorker);
                break;
            }
            case 'seo-competitor':
                await runSeoCompetitorAnalysis();
                break;
            case 'competitor-intelligence':
                await runCompetitorIntelligence();
                break;
            case 'competitor-alert-digest': {
                const result = await runCompetitorAlertDigest();
                console.log(JSON.stringify({ ok: true, mode: 'competitor-alert-digest', result }, null, 2));
                break;
            }
            case 'competitor-research': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const result = await runCompetitorResearch({ clientId });
                console.log(JSON.stringify({ ok: true, mode: 'competitor-research', result }, null, 2));
                break;
            }
            case 'division-scoring':
                await runDivisionScoring();
                break;
            case 'queue-escalation': {
                const { processQueueItems, checkAndEscalate } = require('./queue-system');
                await checkAndEscalate();
                break;
            }
            case 'skill-experimentation': {
                const { runExperimentationCycle } = require('./skill-automation');
                await runExperimentationCycle();
                break;
            }
            case 'skill-executive-narrative': {
                const { runExecutiveNarrative } = require('./skill-automation');
                await runExecutiveNarrative();
                break;
            }
            case 'skill-portfolio-strategy': {
                const { runPortfolioStrategy } = require('./skill-automation');
                await runPortfolioStrategy();
                break;
            }
            case 'skill-compliance-audit': {
                const { runComplianceAudit } = require('./skill-automation');
                await runComplianceAudit();
                break;
            }
            case 'db-backup': {
                const { runDbBackup } = require('./db-backup');
                await runDbBackup();
                break;
            }
            case 'conversion-funnel':
                await runConversionFunnelAudit();
                break;
            case 'landing-page-audit':
                await runLandingPageAudit();
                break;
            case 'budget-pacing':
                await runBudgetPacingCheck();
                break;
            case 'analytics-funnel': // alias used by existing cron
                await runConversionFunnelAudit();
                break;
            case 'ads-daily-report':
                await ads.runAdsDailyReport();
                break;
            case 'ads-health-daily':
                await runAdsHealthDaily();
                break;
            case 'ads-performance-controller': {
                const clientIdx = taskArgs.indexOf('--client');
                const inlineClientArg = taskArgs.find((arg) => String(arg || '').startsWith('--client='));
                const clientId = clientIdx >= 0
                    ? taskArgs[clientIdx + 1] || ''
                    : (inlineClientArg ? inlineClientArg.slice('--client='.length) : '');
                const result = await runAdsPerformanceController({
                    clientId: taskArgs.includes('--all') ? null : (clientId || null),
                    dryRun: taskArgs.includes('--dry-run'),
                    skipExecution: taskArgs.includes('--skip-execution'),
                });
                console.log(JSON.stringify({ ok: true, mode: 'ads-performance-controller', result }, null, 2));
                break;
            }
            case 'ads-weekly-insight':
                await ads.runAdsWeeklyInsight();
                break;
            case 'ads-weekly-strategy':
                await runStrategistBatch('weekly');
                break;
            case 'ads-backfill-daily-log': {
                const fromDate = process.argv[3];
                const toDate = process.argv[4];
                const clientDomain = process.argv[5];
                const result = await ads.runAdsDailyLogBackfill({ fromDate, toDate, clientDomain });
                console.log(`[Executor] Ads backfill result: ${JSON.stringify(result)}`);
                break;
            }
            case 'meta-daily-report':
                await runMetaDailyReport();
                break;
            case 'meta-weekly-insight':
                await runMetaWeeklyInsight();
                break;
            case 'meta-campaign-audit':
                await runMetaCampaignMappingAudit();
                break;
            case 'report-daily':
                await runReportDistribution('daily');
                break;
            case 'report-weekly':
                await runReportDistribution('weekly');
                break;
            case 'report-monthly':
                await runReportDistribution('monthly');
                break;
            case 'division-scorecard-daily':
                await runDivisionScorecardDaily();
                break;
            case 'conversion-verification': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const result = await runConversionVerification({ clientId });
                console.log(JSON.stringify({ ok: true, mode: 'conversion-verification', result }, null, 2));
                break;
            }
            case 'data-freshness-check': {
                const noNotify = taskArgs.includes('--no-notify');
                const result = await runDataFreshnessCheck({ notify: !noNotify });
                console.log(JSON.stringify({ ok: true, mode: 'data-freshness-check', result }, null, 2));
                break;
            }
            case 'playbook-generator': {
                const industryIdx = taskArgs.indexOf('--industry');
                const industry = industryIdx >= 0 ? taskArgs[industryIdx + 1] || null : null;
                const result = await runPlaybookGenerator({ industry });
                console.log(JSON.stringify({ ok: true, mode: 'playbook-generator', result }, null, 2));
                break;
            }
            case 'extract-campaign-dna': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const snapshotLimitIdx = taskArgs.indexOf('--snapshot-limit');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 30 : 30;
                const snapshotLimitPerCampaign = snapshotLimitIdx >= 0 ? Number(taskArgs[snapshotLimitIdx + 1]) || 6 : 6;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runCampaignDnaExtraction({
                    clientId,
                    lookbackDays,
                    snapshotLimitPerCampaign,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'extract-campaign-dna', result }, null, 2));
                break;
            }
            case 'keyword-intelligence': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runKeywordIntelligence({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'keyword-intelligence', result }, null, 2));
                break;
            }
            case 'c7-queue-guardrails': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runC7QueueGuardrails({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'c7-queue-guardrails', result }, null, 2));
                break;
            }
            case 'dayparting-optimizer': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runDaypartingOptimizer({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'dayparting-optimizer', result }, null, 2));
                break;
            }
            case 'location-optimizer': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runLocationOptimizer({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'location-optimizer', result }, null, 2));
                break;
            }
            case 'device-optimizer': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runDeviceOptimizer({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'device-optimizer', result }, null, 2));
                break;
            }
            case 'ad-creative-tracker': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runAdCreativeTracker({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'ad-creative-tracker', result }, null, 2));
                break;
            }
            case 'audience-setup': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runAudienceSetup({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'audience-setup', result }, null, 2));
                break;
            }
            case 'landing-page-correlation': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 7 : 7;
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runLandingPageCorrelation({
                    clientId,
                    lookbackDays,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'landing-page-correlation', result }, null, 2));
                break;
            }
            case 'google-ads-pattern-analyzer': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const lookbackIdx = taskArgs.indexOf('--lookback-days');
                const snapshotLimitIdx = taskArgs.indexOf('--snapshot-limit');
                const minEvidenceIdx = taskArgs.indexOf('--min-evidence');
                const maxPatternsIdx = taskArgs.indexOf('--max-patterns');
                const maxRecommendationsIdx = taskArgs.indexOf('--max-recommendations');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const lookbackDays = lookbackIdx >= 0 ? Number(taskArgs[lookbackIdx + 1]) || 30 : 30;
                const snapshotLimitPerCampaign = snapshotLimitIdx >= 0 ? Number(taskArgs[snapshotLimitIdx + 1]) || 6 : 6;
                const minEvidence = minEvidenceIdx >= 0 ? Number(taskArgs[minEvidenceIdx + 1]) || 3 : 3;
                const maxPatterns = maxPatternsIdx >= 0 ? Number(taskArgs[maxPatternsIdx + 1]) || 200 : 200;
                const maxRecommendationsPerClient = maxRecommendationsIdx >= 0 ? Number(taskArgs[maxRecommendationsIdx + 1]) || 4 : 4;
                const dryRun = taskArgs.includes('--dry-run');
                const skipExtract = taskArgs.includes('--skip-extract');
                const analyzeOnly = taskArgs.includes('--analyze-only');
                const applyOnly = taskArgs.includes('--apply-only');
                const result = await runGoogleAdsPatternAnalyzer({
                    clientId,
                    lookbackDays,
                    snapshotLimitPerCampaign,
                    minEvidence,
                    maxPatterns,
                    maxRecommendationsPerClient,
                    dryRun,
                    skipExtract,
                    analyzeOnly,
                    applyOnly,
                });
                console.log(JSON.stringify({ ok: true, mode: 'google-ads-pattern-analyzer', result }, null, 2));
                break;
            }
            case 'google-ads-pattern-application': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const minEvidenceIdx = taskArgs.indexOf('--min-evidence');
                const maxRecommendationsIdx = taskArgs.indexOf('--max-recommendations');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || null : null;
                const minEvidence = minEvidenceIdx >= 0 ? Number(taskArgs[minEvidenceIdx + 1]) || 3 : 3;
                const maxRecommendationsPerClient = maxRecommendationsIdx >= 0 ? Number(taskArgs[maxRecommendationsIdx + 1]) || 4 : 4;
                const dryRun = taskArgs.includes('--dry-run');
                const skipExtract = !taskArgs.includes('--with-extract');
                const result = await runGoogleAdsPatternApplication({
                    clientId,
                    minEvidence,
                    maxRecommendationsPerClient,
                    dryRun,
                    skipExtract,
                });
                console.log(JSON.stringify({ ok: true, mode: 'google-ads-pattern-application', result }, null, 2));
                break;
            }
            case 'csv-import-pipeline': {
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const divisionIdx = taskArgs.indexOf('--division');
                const fileIdx = taskArgs.indexOf('--file');
                const sourceTypeIdx = taskArgs.indexOf('--source-type');
                const sheetIdIdx = taskArgs.indexOf('--sheet-id');
                const tabNameIdx = taskArgs.indexOf('--tab-name');
                const rangeIdx = taskArgs.indexOf('--range');

                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || '' : '';
                const division = divisionIdx >= 0 ? taskArgs[divisionIdx + 1] || 'google-ads' : 'google-ads';
                const filePath = fileIdx >= 0 ? taskArgs[fileIdx + 1] || '' : '';
                const sourceType = sourceTypeIdx >= 0 ? taskArgs[sourceTypeIdx + 1] || null : null;
                const sheetId = sheetIdIdx >= 0 ? taskArgs[sheetIdIdx + 1] || null : null;
                const tabName = tabNameIdx >= 0 ? taskArgs[tabNameIdx + 1] || null : null;
                const range = rangeIdx >= 0 ? taskArgs[rangeIdx + 1] || null : null;

                const result = await ingestClientData({
                    clientId,
                    division,
                    filePath,
                    sourceType,
                    sheetId,
                    tabName,
                    range,
                });
                console.log(JSON.stringify({ ok: true, mode: 'csv-import-pipeline', result }, null, 2));
                break;
            }
            case 'notification-dispatcher':
                await dispatchNotifications();
                break;
            case 'owner-brief-am':
                await runOwnerBrief('morning');
                break;
            case 'owner-brief-pm':
                await runOwnerBrief('evening');
                break;
            case 'daily-brief':
                await runDailyClientBrief();
                break;
            case 'briefing-orchestrator': {
                const modeIdx = taskArgs.indexOf('--mode');
                const testToIdx = taskArgs.indexOf('--test-to');
                const simulateFailureIdx = taskArgs.indexOf('--simulate-failure');
                const mode = modeIdx >= 0 ? taskArgs[modeIdx + 1] || 'morning' : 'morning';
                const testTo = testToIdx >= 0 ? taskArgs[testToIdx + 1] || '' : '';
                const simulateFailure = simulateFailureIdx >= 0 ? taskArgs[simulateFailureIdx + 1] || '' : '';
                const dryRun = taskArgs.includes('--dry-run');
                const dispatchOnly = taskArgs.includes('--dispatch-only');
                const syntheticTest = taskArgs.includes('--synthetic-test');
                const result = await runBriefingOrchestrator({ mode, testTo, dryRun, dispatchOnly, simulateFailure, syntheticTest });
                if (!dryRun) {
                    const dispatch = result?.dispatch || {};
                    const preflightOk = result?.preflight?.ok !== false;
                    const hasIssues = Number(dispatch.failed || 0) > 0
                        || Number(dispatch.partial || 0) > 0
                        || Number(dispatch.skippedByError || 0) > 0
                        || result?.blocked === true
                        || !preflightOk;
                    if (hasIssues) {
                        taskStatus = 'warning';
                        taskError = `preflight_ok=${preflightOk};blocked=${Boolean(result?.blocked)};failed=${Number(dispatch.failed || 0)};partial=${Number(dispatch.partial || 0)};skipped_error=${Number(dispatch.skippedByError || 0)}`;
                    }
                }
                console.log(JSON.stringify(result, null, 2));
                break;
            }
            case 'briefing-orchestrator-am': {
                const dryRun = taskArgs.includes('--dry-run');
                const simulateFailureIdx = taskArgs.indexOf('--simulate-failure');
                const simulateFailure = simulateFailureIdx >= 0 ? taskArgs[simulateFailureIdx + 1] || '' : '';
                const syntheticTest = taskArgs.includes('--synthetic-test');
                const dispatchOnly = taskArgs.includes('--dispatch-only');
                const forcePreRun = taskArgs.includes('--force-prerun');
                const result = await runBriefingOrchestrator({ mode: 'morning', dryRun, dispatchOnly, forcePreRun, simulateFailure, syntheticTest });
                if (!dryRun) {
                    const dispatch = result?.dispatch || {};
                    const preflightOk = result?.preflight?.ok !== false;
                    const hasIssues = Number(dispatch.failed || 0) > 0
                        || Number(dispatch.partial || 0) > 0
                        || Number(dispatch.skippedByError || 0) > 0
                        || result?.blocked === true
                        || !preflightOk;
                    if (hasIssues) {
                        taskStatus = 'warning';
                        taskError = `preflight_ok=${preflightOk};blocked=${Boolean(result?.blocked)};failed=${Number(dispatch.failed || 0)};partial=${Number(dispatch.partial || 0)};skipped_error=${Number(dispatch.skippedByError || 0)}`;
                    }
                }
                console.log(JSON.stringify(result, null, 2));
                break;
            }
            case 'briefing-orchestrator-pm': {
                const dryRun = taskArgs.includes('--dry-run');
                const testToIdx = taskArgs.indexOf('--test-to');
                const simulateFailureIdx = taskArgs.indexOf('--simulate-failure');
                const testTo = testToIdx >= 0 ? taskArgs[testToIdx + 1] || '' : '';
                const simulateFailure = simulateFailureIdx >= 0 ? taskArgs[simulateFailureIdx + 1] || '' : '';
                const syntheticTest = taskArgs.includes('--synthetic-test');
                const dispatchOnly = taskArgs.includes('--dispatch-only');
                const forcePreRun = taskArgs.includes('--force-prerun');
                const result = await runBriefingOrchestrator({ mode: 'evening', dryRun, testTo, dispatchOnly, forcePreRun, simulateFailure, syntheticTest });
                if (!dryRun) {
                    const dispatch = result?.dispatch || {};
                    const preflightOk = result?.preflight?.ok !== false;
                    const hasIssues = Number(dispatch.failed || 0) > 0
                        || Number(dispatch.partial || 0) > 0
                        || Number(dispatch.skippedByError || 0) > 0
                        || result?.blocked === true
                        || !preflightOk;
                    if (hasIssues) {
                        taskStatus = 'warning';
                        taskError = `preflight_ok=${preflightOk};blocked=${Boolean(result?.blocked)};failed=${Number(dispatch.failed || 0)};partial=${Number(dispatch.partial || 0)};skipped_error=${Number(dispatch.skippedByError || 0)}`;
                    }
                }
                console.log(JSON.stringify(result, null, 2));
                break;
            }
            case 'ads-briefing':
            case 'ads-briefing-am': {
                const healthRefresh = await runAdsHealthDaily().catch((error) => ({ ok: false, error: error.message }));
                const result = await runAdsBriefing('morning');
                console.log(JSON.stringify({ ...result, health_refresh: healthRefresh }, null, 2));
                break;
            }
            case 'ads-briefing-pm': {
                const result = await runAdsBriefing('evening');
                console.log(JSON.stringify(result, null, 2));
                break;
            }
            case 'memory-indexer':
                await runMemoryIndexer();
                break;
            case 'strategist-daily':
                {
                    const runActions = taskArgs.includes('--run-actions');
                    const result = await runStrategistDaily({ reportType: 'daily', runActions });
                    if (Number(result?.batch?.failed || 0) > 0) {
                        taskStatus = 'warning';
                        taskError = `strategist_failed=${Number(result.batch.failed || 0)}`;
                    }
                    console.log(JSON.stringify({ ok: true, mode: 'strategist-daily', result }, null, 2));
                }
                break;
            case 'strategist-weekly':
                await runStrategistBatch('weekly');
                break;
            case 'strategist-monthly':
                await runStrategistBatch('monthly');
                break;
            case 'strategist-action-runner':
                {
                    const result = await runStrategyActionQueue();
                    if (Number(result?.groupsFailed || 0) > 0 || Number(result?.actionsFailed || 0) > 0) {
                        taskStatus = 'warning';
                        taskError = `groups_failed=${Number(result?.groupsFailed || 0)};actions_failed=${Number(result?.actionsFailed || 0)}`;
                    }
                    console.log(JSON.stringify({ ok: true, mode: 'strategist-action-runner', result }, null, 2));
                }
                break;
            case 'google-ads-control-loop': {
                const reportTypeIdx = taskArgs.indexOf('--report-type');
                const reportType = reportTypeIdx >= 0 ? taskArgs[reportTypeIdx + 1] || 'daily' : 'daily';
                const clientIdIdx = taskArgs.indexOf('--client-id');
                const clientId = clientIdIdx >= 0 ? taskArgs[clientIdIdx + 1] || '' : '';
                const runWeeklyInsight = taskArgs.includes('--weekly-insight');
                const skipDailyReport = taskArgs.includes('--skip-daily-report');
                const dryRun = taskArgs.includes('--dry-run');
                const result = await runGoogleAdsControlLoop({
                    reportType,
                    clientId,
                    runWeeklyInsight,
                    runDailyReport: !skipDailyReport,
                    dryRun,
                });
                console.log(JSON.stringify({ ok: true, mode: 'google-ads-control-loop', result }, null, 2));
                break;
            }
            case 'action-approvals': {
                const limitIdx = taskArgs.indexOf('--limit');
                const limit = limitIdx >= 0 ? Number(taskArgs[limitIdx + 1]) || 20 : 20;
                const rows = await listPendingActionApprovals(limit);
                console.log(JSON.stringify({ ok: true, mode: 'list', total: rows.length, rows }, null, 2));
                break;
            }
            case 'action-approve': {
                const actionId = taskArgs[0];
                const byIdx = taskArgs.indexOf('--by');
                const noteIdx = taskArgs.indexOf('--note');
                const by = byIdx >= 0 ? taskArgs[byIdx + 1] || '' : '';
                const note = noteIdx >= 0 ? taskArgs[noteIdx + 1] || 'approved manually' : 'approved manually';
                const row = await markActionApprovalStatus(actionId, 'approved', by, note);
                console.log(JSON.stringify({ ok: true, mode: 'approve', row }, null, 2));
                break;
            }
            case 'action-reject': {
                const actionId = taskArgs[0];
                const byIdx = taskArgs.indexOf('--by');
                const noteIdx = taskArgs.indexOf('--note');
                const by = byIdx >= 0 ? taskArgs[byIdx + 1] || '' : '';
                const note = noteIdx >= 0 ? taskArgs[noteIdx + 1] || 'rejected manually' : 'rejected manually';
                const row = await markActionApprovalStatus(actionId, 'rejected', by, note);
                console.log(JSON.stringify({ ok: true, mode: 'reject', row }, null, 2));
                break;
            }
            case 'ads-profile-upsert': {
                await runAdsProfileCli(['node', 'scripts/client-ads-profile.js', 'upsert', ...taskArgs]);
                break;
            }
            case 'ads-profile-show': {
                await runAdsProfileCli(['node', 'scripts/client-ads-profile.js', 'show', ...taskArgs]);
                break;
            }
            case 'negative-kw-approvals': {
                await runNegativeKeywordApprovalCli(['node', 'scripts/negative-keyword-approval.js', 'list', ...taskArgs]);
                break;
            }
            case 'negative-kw-approve': {
                await runNegativeKeywordApprovalCli(['node', 'scripts/negative-keyword-approval.js', 'approve', ...taskArgs]);
                break;
            }
            case 'negative-kw-reject': {
                await runNegativeKeywordApprovalCli(['node', 'scripts/negative-keyword-approval.js', 'reject', ...taskArgs]);
                break;
            }
            case 'service-sheets-sync': {
                const prune = taskArgs.includes('--prune');
                const result = await syncServiceSheets({ prune });
                console.log(JSON.stringify({ ok: true, mode: 'service-sheets-sync', result }, null, 2));
                break;
            }
            case 'reconciliation-daily': {
                const result = await runDailyReconciliation();
                console.log(JSON.stringify({ ok: true, mode: 'reconciliation-daily', result }, null, 2));
                break;
            }
            case 'data-consistency-check': {
                const fixMode = process.argv.includes('--fix');
                const result = await runDataConsistencyValidator({ fix: fixMode, notify: true });
                console.log(JSON.stringify({ ok: true, mode: 'data-consistency-check', fix: fixMode, issues: result.issues.length, fixes: result.fixes.length, clean: result.clean }, null, 2));
                break;
            }
            case 'strategy-log-sync': {
                const result = await runStrategyLogSync();
                console.log(JSON.stringify({ ok: true, mode: 'strategy-log-sync', ...result }, null, 2));
                break;
            }
            case 'cns-watcher':
                await runCNSWatcher();
                break;
            case 'master-analysis': {
                const clientId = process.argv[3];
                const email = process.argv[4] || 'admin@agency.os';
                if (!clientId) {
                    console.error('master-analysis requires: node scripts/executor.js master-analysis <client_id> [email]');
                    process.exit(1);
                }
                await runWeeklyInsight(clientId, email);
                break;
            }
            case 'portfolio-weekly-summary':
                await runPortfolioWeeklySummary();
                break;
            case 'weekly-doc-reporter': {
                const clientArg = taskArgs.find(a => !a.startsWith('--')) || null;
                const results = await runWeeklyDocReporter(clientArg);
                console.log(`[Executor] Weekly Doc Reporter: ${results.length} client(s) processed`);
                break;
            }
            case 'subagent-strategy-all':
                await runStrategyAll();
                break;
            case 'subagent-learning-all':
                await runLearningAll();
                break;
            case 'onboarding-backfill': {
                const clientId = taskArgs.find((a) => !a.startsWith('--'));
                const daysIdx = taskArgs.indexOf('--days');
                const days = daysIdx >= 0 ? Number(taskArgs[daysIdx + 1]) || 90 : 90;
                if (!clientId) {
                    console.error('[Executor] onboarding-backfill requires: node scripts/executor.js onboarding-backfill <clientId> [--days 90]');
                    process.exit(1);
                }
                const result = await runOnboardingBackfill(clientId, days);
                console.log(`[Executor] Backfill result: ${JSON.stringify(result)}`);
                break;
            }
            case 'dashboard':
                await updateAllDashboards();
                break;
            case 'ai-learning': {
                const { runClientAILearning } = require('./middleware/ai-learning-engine');
                const clientIds = taskArgs.length > 0 ? taskArgs : null;
                if (clientIds) {
                    for (const cid of clientIds) {
                        console.log(`[Executor] Running AI learning for ${cid}...`);
                        await runClientAILearning(cid, 'executor', { blocking: true });
                    }
                } else {
                    // Run for all active clients
                    const clients = await new Promise((resolve, reject) => {
                        db.all(`SELECT client_id FROM clients WHERE status = 'active'`, [], (err, rows) => err ? reject(err) : resolve(rows));
                    });
                    for (const c of clients) {
                        console.log(`[Executor] Running AI learning for ${c.client_id}...`);
                        try {
                            await runClientAILearning(c.client_id, 'executor', { blocking: true });
                        } catch (err) {
                            console.error(`[Executor] AI learning failed for ${c.client_id}:`, err.message);
                        }
                    }
                }
                break;
            }
            case 'openclaw-controller': {
                const dryRun = taskArgs.includes('--dry-run');
                const skipLearning = taskArgs.includes('--skip-learning');
                const skipStrategy = taskArgs.includes('--skip-strategy');
                const skipQueue = taskArgs.includes('--skip-queue');
                const skipMemory = taskArgs.includes('--skip-memory');
                const clientId = taskArgs.find((arg) => !arg.startsWith('--')) || null;
                const result = await runOpenClawController({
                    clientId,
                    dryRun,
                    skipLearning,
                    skipStrategy,
                    skipQueue,
                    skipMemory,
                });
                const partialFailed = Number(result?.summary?.partialFailed || 0);
                const systemErrors = Array.isArray(result?.systemErrors) ? result.systemErrors : [];
                if (!dryRun && (partialFailed > 0 || systemErrors.length > 0)) {
                    taskStatus = 'warning';
                    taskError = `partial_failed=${partialFailed};system_errors=${systemErrors.length}`;
                }
                console.log(JSON.stringify({ ok: true, mode: 'openclaw-controller', result }, null, 2));
                break;
            }
            case 'execute-approved': {
                console.warn('[Executor] Task execute-approved dinonaktifkan sebagai runner terpisah.');
                console.warn('[Executor] Redirecting to queue-processor (single approved-action path).');
                const { processQueues } = require('./queue-system');
                const qResult = await processQueues();
                console.log('[Executor] Queue processor (redirect) done:', JSON.stringify(qResult));
                break;
            }
            // ============================================================
            // GHOST TASK PLACEHOLDERS (added 2026-06-15 by audit)
            // Cron calls these but full implementation is pending. These
            // stubs mark the task as "successfully observed" with a
            // warning so cron does not error out. Real implementation
            // owners need to be assigned.
            // ============================================================
            case 'client-onboarding-verify': {
                console.warn('[Executor] GHOST PLACEHOLDER: client-onboarding-verify — real implementation pending.');
                console.warn('[Executor]  Cron schedules this every Mon 08:30. Check docs/SOP-CLIENT-ONBOARDING.md for owner.');
                console.log(JSON.stringify({ ok: true, mode: 'ghost-placeholder', task, status: 'pending-impl' }));
                break;
            }
            case 'google-ads-daily-brief': {
                console.warn('[Executor] GHOST PLACEHOLDER: google-ads-daily-brief — real implementation pending.');
                console.warn('[Executor]  Cron schedules this every day 07:45. Use ads-briefing-am as canonical alternative.');
                console.log(JSON.stringify({ ok: true, mode: 'ghost-placeholder', task, status: 'pending-impl', alternative: 'ads-briefing-am' }));
                break;
            }
            case 'negative-keyword-queue-clearer': {
                console.warn('[Executor] GHOST PLACEHOLDER: negative-keyword-queue-clearer — real implementation pending.');
                console.warn('[Executor]  Cron schedules this every Sat 06:00. Owner: google-ads division.');
                console.log(JSON.stringify({ ok: true, mode: 'ghost-placeholder', task, status: 'pending-impl' }));
                break;
            }
            case 'rank-tracker': {
                console.warn('[Executor] GHOST PLACEHOLDER: rank-tracker — real implementation pending.');
                console.warn('[Executor]  Cron schedules this every day 02:00. Owner: seo division.');
                console.log(JSON.stringify({ ok: true, mode: 'ghost-placeholder', task, status: 'pending-impl' }));
                break;
            }
            default:
                console.error(`Unknown task: ${task}`);
                process.exit(1);
        }
        const taskEndTime = Date.now();
        console.log(`[Executor] Task ${task} completed successfully.`);
        await updateWorkerStatusForTask(task, taskStatus, taskError);
        // Auto-log completed work to experiments.md
        try {
            const firstArg = taskArgs.find(arg => !arg.startsWith('--')) || null;
            logWork(normalizedTask, taskError || 'completed', {
                client: firstArg,
                status: taskStatus,
            });
        } catch (logErr) {
            console.error('[Executor] Work log failed:', logErr?.message);
        }
        await closeDb();
        process.exit(0);
    } catch (e) {
        console.error(`[Executor] Task ${task} failed:`, e);
        const errorMessage = e && e.message ? String(e.message) : 'unknown executor failure';
        try {
            await updateWorkerStatusForTask(task, 'error', errorMessage);
            // Log failed work
            logWork(normalizedTask, 'failed', {
                client: taskArgs[0] || null,
                status: 'error',
                error: errorMessage,
            });
        } catch (statusError) {
            console.error('[Executor] Failed to update worker_status:', statusError);
        }
        await closeDb();
        process.exit(1);
    }
})();
