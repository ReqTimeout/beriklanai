#!/usr/bin/env node
/**
 * sync-cron-state.js
 * Syncs worker_status from DB → cron/jobs.json so CNS watcher gets accurate lastRunAtMs
 * 
 * Run via: node scripts/sync-cron-state.js
 * Syncs worker_status from DB → cron/jobs.json so CNS watcher gets accurate lastRunAtMs
 * Run: node scripts/sync-cron-state.js
 * Add as cron: every 5 minutes via crontab
 */

require('dotenv').config({ override: true });
const fs = require('fs');
const path = require('path');

const CRON_JOBS_FILE = '/root/.openclaw/cron/jobs.json';
const DB_PATH = '/root/.openclaw/workspace/agency.db';

async function main() {
  console.log('[SyncCronState] Starting sync...');
  
  // Load cron jobs JSON
  let cronData;
  try {
    cronData = JSON.parse(fs.readFileSync(CRON_JOBS_FILE, 'utf8'));
  } catch (e) {
    console.error('[SyncCronState] Cannot load cron/jobs.json:', e.message);
    process.exit(1);
  }
  
  const jobs = cronData.jobs || [];
  let updated = 0;
  let skipped = 0;
  
  // Load worker_status from DB
  const Database = require('better-sqlite3');
  const db = new Database(DB_PATH);
  
  const workers = db.prepare(`
    SELECT worker_name, status, last_success, last_run, consecutive_failures, error_message,
           COALESCE(last_success, last_run) AS latest_run
    FROM worker_status
    WHERE COALESCE(last_success, last_run) IS NOT NULL
    ORDER BY latest_run DESC
  `).all();
  
  console.log(`[SyncCronState] ${workers.length} workers with last_success records`);
  
  // Map worker_name → job name
  const WORKER_TO_JOB = {
    // Analytics
    'analytics-daily': 'analytics-daily',
    'analytics-funnel': 'analytics-daily',
    'analytics-weekly': 'analytics-weekly',
    
    // SEO
    'seo-writer': 'seo-writer',
    'backlink-processor': 'backlink-processor',
    'gsc-indexer': 'gsc-indexer',
    'competitor-watch': 'competitor-watch',
    
    // Ads
    'ads-monitor': 'ads-monitor',
    'ads-health-daily': 'ads-health-daily',
    'meta-ads-monitor': 'meta-ads-monitor',
    'ads-briefing': 'ads-briefing',
    'ads-weekly-strategy': 'ads-weekly-strategy',
    
    // Reports
    'openclaw-controller': 'openclaw-controller',
    'queue-processor': 'queue-processor',
    'dashboard-gen': 'dashboard-gen',
    'memory-indexer': 'memory-indexer',
    'notification-dispatcher': 'notification-dispatcher',
    'ai-learning': 'ai-learning',
    'ai-learning-engine': 'ai-learning',
    
    // Sheets & Sync
    'service-sheets-sync': 'service-sheets-sync',
    
    // Briefing
    'briefing-orchestrator-am': 'briefing-orchestrator-am',
    'briefing-orchestrator-pm': 'briefing-orchestrator-pm',
    
    // Reports
    'report-daily': 'report-daily',
    'report-weekly': 'report-weekly',
    'report-monthly': 'report-monthly',
    'portfolio-weekly-summary': 'portfolio-weekly-summary',
    'reconciliation-daily': 'reconciliation-daily',
    
    // Outbound
    'outbound-dm-sender': 'outbound-dm-sender',
    'outbound-email-sender': 'outbound-email-sender',
    'outbound-form-submitter': 'outbound-form-submitter',
    
    // Supervision
    'cns-watcher': 'cns-watcher',
    'supervision-worker-health': 'supervision-worker-health',
    'supervision-dead-letters': 'supervision-dead-letters',
    'supervision-data': 'supervision-data',
    'supervision-credential': 'supervision-credential',
    'supervision-memory': 'supervision-memory',
    'supervision-daily-report': 'supervision-daily-report',
    
    // Strategy
    'strategist-action-runner': 'strategist-action-runner',
    'strategist-daily': 'strategist-daily',
    'strategy-log-sync': 'strategy-log-sync',
    'campaign-dna-extractor': 'extract-campaign-dna',
    'google-ads-pattern-analyzer': 'google-ads-pattern-analyzer',
    'google-ads-pattern-application': 'google-ads-pattern-application',
    
    // Docs & Health
    'weekly-doc-reporter': 'weekly-doc-reporter',
    'health-audit': 'health-audit',
    'skill-executor': 'skill-executor',
    
    // Daily/Weekly
    'daily-observer': 'daily-observer',
    'weekly-analyzer': 'weekly-analyzer',
  };
  
  // Build lookup: job_name → { lastRunAtMs, lastStatus }
  const jobUpdates = {};
  for (const w of workers) {
    const jobName = WORKER_TO_JOB[w.worker_name];
    if (!jobName) continue;
    
    if (jobUpdates[jobName]) continue; // already have latest
    
    const latestRun = w.latest_run || w.last_success || w.last_run || null;
    const lastRunAtMs = latestRun
      ? new Date(latestRun).getTime()
      : null;
    
    const statusRaw = String(w.status || '').toLowerCase();
    const lastStatus = (statusRaw.includes('error') || statusRaw.includes('failed')) ? 'error'
      : (statusRaw.includes('warning') || statusRaw.includes('warn') || statusRaw.includes('partial')) ? 'warning'
      : 'success';
    
    jobUpdates[jobName] = {
      lastRunAtMs,
      lastStatus,
      lastError: w.error_message || null,
      consecutiveErrors: w.consecutive_failures || 0,
      workerName: w.worker_name,
    };
  }
  
  console.log(`[SyncCronState] Job updates from workers: ${Object.keys(jobUpdates).length}`);
  
  // Update jobs in cron/jobs.json
  for (const job of jobs) {
    const update = jobUpdates[job.name];
    if (!update) {
      skipped++;
      continue;
    }
    
    const currentState = job.state || {};
    const oldLastRun = currentState.lastRunAtMs;
    
    // Only update if newer or missing
    if (!oldLastRun || (update.lastRunAtMs && update.lastRunAtMs > oldLastRun)) {
      if (!job.state) job.state = {};
      job.state.lastRunAtMs = update.lastRunAtMs;
      job.state.lastStatus = update.lastStatus;
      job.state.lastError = update.lastError;
      job.state.consecutiveErrors = update.consecutiveErrors;
      job.state.lastRunWorker = update.workerName;
      
      updated++;
      console.log(`  ✅ ${job.name}: lastRunAtMs=${update.lastRunAtMs ? new Date(update.lastRunAtMs).toISOString() : 'null'}, status=${update.lastStatus}`);
    }
  }
  
  db.close();
  
  // Save back
  try {
    fs.writeFileSync(CRON_JOBS_FILE, JSON.stringify(cronData, null, 2));
    console.log(`[SyncCronState] Saved ${CRON_JOBS_FILE} (${updated} updated, ${skipped} skipped)`);
  } catch (e) {
    console.error('[SyncCronState] Cannot save cron/jobs.json:', e.message);
    process.exit(1);
  }
  
  console.log('[SyncCronState] Done.');
}

main().catch(e => {
  console.error('[SyncCronState] Fatal:', e.message);
  process.exit(1);
});
