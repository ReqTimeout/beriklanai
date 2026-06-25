#!/usr/bin/env node
/**
 * LINUX CRON ALERT SYSTEM
 * Uses worker_status DB as authoritative source for last execution times.
 * Falls back to cron-heartbeats.json (updated by each script) and
 * agency-cron.log (for direct-script invocations not via executor.js).
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const HEARTBEAT_FILE = path.join(WORKSPACE, 'logs', 'cron-heartbeats.json');

const CRON_JOBS = [
  { name: 'cns-watcher', interval: 10, label: 'CNS Watcher' },
  { name: 'dashboard', interval: 10, label: 'Dashboard Generator' },
  { name: 'queue-processor', interval: 15, label: 'Queue Processor' },
  { name: 'execute-approved', interval: 15, label: 'Execute Approved' },
  { name: 'supervision-worker-health', interval: 15, label: 'Worker Health' },
  { name: 'meta-ads', interval: 30, label: 'Meta Ads Patrol' },
  { name: 'notification-dispatcher', interval: 30, label: 'Notification Dispatcher' },
  { name: 'hourly-metrics-collector', interval: 60, label: 'Hourly Metrics' },
  { name: 'strategy-log-sync', interval: 60, label: 'Strategy Log Sync' },
  { name: 'queue-escalation', interval: 60, label: 'Queue Escalation' },
  { name: 'supervision-dead-letters', interval: 60, label: 'Dead Letters' },
  { name: 'ads', interval: 120, label: 'Google Ads Patrol' },
  { name: 'gsc', interval: 120, label: 'GSC Indexer' },
  { name: 'strategist-action-runner', interval: 120, label: 'Strategist Action' },
  { name: 'seo', interval: 180, label: 'SEO Writer' },
  { name: 'keyword-intelligence', interval: 360, label: 'Keyword Intelligence' },
  { name: 'google-ads-winning-engine', interval: 360, label: 'Google Ads Winning Engine' },
  { name: 'analytics-daily', interval: 360, label: 'Analytics Daily' },
  { name: 'backlink', interval: 360, label: 'Backlink Processor' },
  { name: 'memory-indexer', interval: 360, label: 'Memory Indexer' },
  { name: 'analytics-funnel', interval: 360, label: 'Analytics Funnel' },
  { name: 'competitor-intelligence', interval: 360, label: 'Competitor Intel' },
  { name: 'division-scoring', interval: 360, label: 'Division Scoring' },
  { name: 'supervision-credential', interval: 360, label: 'Credential Supervision' },
  { name: 'outbound-orchestrator', interval: 360, label: 'Outbound Orchestrator' },
  { name: 'outbound-weekly-report', interval: 10080, label: 'Outbound Weekly Report' },
  { name: 'system-health-report', interval: 720, label: 'System Health Report' },
  { name: 'zero-cpc-keyword-miner', interval: 720, label: 'Zero-CPC Keyword Miner' },
  { name: 'supervision-daily-report', interval: 1440, label: 'Daily Report' },
  { name: 'negative-keyword-daily-report', interval: 1440, label: 'Negative Keyword Daily Report' },
  { name: 'negative-keyword-queue-clearer', interval: 10080, label: 'Negative Keyword Queue Clearer' },
  { name: 'meta-daily-report', interval: 1440, label: 'Meta Daily Report' },
  { name: 'meta-campaign-audit', interval: 1440, label: 'Meta Campaign Audit' },
  { name: 'briefing-orchestrator-am', interval: 1440, label: 'Briefing AM' },
  { name: 'budget-pacing', interval: 1440, label: 'Budget Pacing' },
  { name: 'watchdog', interval: 1440, label: 'Watchdog' },
  { name: 'briefing-orchestrator-pm', interval: 1440, label: 'Briefing PM' },
  { name: 'ai-learning', interval: 1440, label: 'AI Learning' },
  { name: 'service-sheets-sync', interval: 1440, label: 'Service Sheets Sync' },
  { name: 'reconciliation-daily', interval: 1440, label: 'Reconciliation' },
  { name: 'db-backup', interval: 1440, label: 'DB Backup' },
  { name: 'ads-weekly-insight', interval: 10080, label: 'Ads Weekly Insight' },
  { name: 'extract-campaign-dna', interval: 10080, label: 'Extract Campaign DNA' },
  { name: 'dayparting-optimizer', interval: 10080, label: 'Dayparting Optimizer' },
  { name: 'location-optimizer', interval: 10080, label: 'Location Optimizer' },
  { name: 'device-optimizer', interval: 10080, label: 'Device Optimizer' },
];

const WARNING_THRESHOLD = 1.5;
const CRITICAL_THRESHOLD = 2.0;

function loadWorkerStatusFromDB() {
  // Use better-sqlite3 for consistent timezone handling (parses datetimes as local time)
  // sqlite3 parses '2026-05-05 08:14:37' as UTC → shows 126min stale vs actual 6min
  return new Promise((resolve) => {
    try {
      const db = require('better-sqlite3')(DB_PATH);
      const workers = {};
      db.prepare('SELECT worker_name, last_run FROM worker_status').all().forEach(row => { workers[row.worker_name] = row; });
      db.close();
      resolve(workers);
    } catch (e) {
      console.error('[linux-cron-alert] DB load error:', e.message);
      resolve({});
    }
  });
}

async function loadHeartbeats() {
  const hb = {};
  try {
    if (fs.existsSync(HEARTBEAT_FILE)) {
      const data = JSON.parse(fs.readFileSync(HEARTBEAT_FILE, 'utf8'));
      Object.keys(data).forEach(k => { hb[k] = data[k]; });
    }
  } catch(e) {}
  return hb;
}

// Direct-script jobs that write to agency-cron.log (not via executor.js)
const DIRECT_SCRIPT_JOBS = {
  // Direct script invocations (not via executor.js)
  'keyword-intelligence': 'keyword-intelligence.js',
  'google-ads-winning-engine': 'google-ads-winning-engine.js',
  'negative-keyword-queue-clearer': 'executor.js negative-keyword-queue-clearer',
  'negative-keyword-daily-report': 'negative-keyword-daily-report.js',
  'ai-learning': 'executor.js ai-learning',
  'db-backup': 'executor.js db-backup',
  'system-health-report': 'system-health-report.js',
  'zero-cpc-keyword-miner': 'zero-cpc-keyword-miner.js',
  'competitor-intelligence': 'executor.js competitor-intelligence',
  'division-scoring': 'executor.js division-scoring',
  'outbound-orchestrator': 'outbound/orchestrator.js',
  'outbound-weekly-report': 'outbound/weekly-report.js',
// CRITICAL: executor.js tasks that do NOT update worker_status → log fallback detection
  // Value 'log' means: skip DB lookup, use log-based detection only
  // These tasks run via executor.js but worker_status DB has stale entries from May 1
  'seo': 'log',       // skip DB, use log. DB entry stale from May 1.
  'ads': 'log',       // skip DB, use log. DB entry stale from May 1.
  'backlink': 'log',  // skip DB, use log. DB entry stale from May 1.
  'analytics-daily': 'log',      // skip DB, use log. DB entry stale from May 1.
  'analytics-funnel': 'log',     // skip DB, use log. DB entry stale from May 1.
  'memory-indexer': 'log',       // skip DB, use log. DB entry stale from May 1.
  'watchdog': 'log',             // skip DB, use log. DB entry stale from May 1.
  'supervision-credential': 'log',  // skip DB, use log. DB entry stale from May 1.
  'supervision-daily-report': 'log', // skip DB, use log. DB entry stale from May 1.
  'briefing-orchestrator-am': 'log', // skip DB, use log. DB entry stale from May 1.
  'briefing-orchestrator-pm': 'log', // skip DB, use log. DB entry stale from May 1.
  'reconciliation-daily': 'log',    // skip DB, use log. DB entry stale from May 1.
  'outbound-weekly-report': 'log',  // skip DB, use log. DB entry stale from May 1.
  'gsc': 'log',          // skip DB, use log. gsc-submission killed, worker_status stops updating
  'cns-watcher': 'log',   // skip DB, use log. chat-server PID holds DB lock, worker_status stops updating
};

async function getLastExecutionFromLog(jobName, maxMinutesAgo) {
  // Check if this is a direct-script job that needs log-based detection
  if (!DIRECT_SCRIPT_JOBS[jobName]) return null;

  let logPath = path.join(WORKSPACE, 'logs', 'agency-cron.log');
  if (jobName === 'outbound-orchestrator') {
    logPath = path.join(WORKSPACE, 'logs', 'outbound-orchestrator.log');
  } else if (jobName === 'outbound-weekly-report') {
    logPath = path.join(WORKSPACE, 'logs', 'outbound-weekly-report.log');
  }

  try {
    const content = fs.readFileSync(logPath, 'utf8');
    const lines = content.split('\n');
    // Search for "[Executor] Starting task: <jobName>" from end (most recent first)
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('[Executor] Starting task: ' + jobName)) continue;

      // Extract ISO timestamp from line like "[Executor] Starting task: ai-learning at 2026-04-29T01:00:16.298Z"
      const tsMatch = line.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/);
      if (!tsMatch) continue;

      const execTime = new Date(tsMatch[0]);
      const diffMinutes = (Date.now() - execTime) / 60000;
      if (diffMinutes <= maxMinutesAgo) {
        return { timestamp: execTime.toISOString(), minutesAgo: Math.round(diffMinutes), status: 'ok', source: 'cron_log' };
      }
      // If we found the task but it's too old, stop searching
      break;
    }
    // Fallback: use file mtime if no [Executor] line found (direct scripts that don't log via executor)
    const stat = fs.statSync(logPath);
    const mtimeMinutes = (Date.now() - stat.mtimeMs) / 60000;
    if (mtimeMinutes <= maxMinutesAgo) {
      return { timestamp: stat.mtime.toISOString(), minutesAgo: Math.round(mtimeMinutes), status: 'ok', source: 'log_mtime' };
    }
  } catch(e) {
    // Log file not readable — skip
  }
  return null;
}

async function getLastExecution(jobName, maxMinutesAgo = 1440) {
  const workers = await loadWorkerStatusFromDB();
  const hb = await loadHeartbeats();
  
  const aliases = {
    // Standard executor task → worker_name mapping
    'dashboard': 'dashboard-gen',
    'seo': 'seo-writer',
    'ads': 'ads-monitor',
    'gsc': 'gsc-indexer',
    'meta-ads': 'meta-ads-monitor',
    'notification-dispatcher': 'notification-dispatcher',
    'queue-processor': 'queue-processor',
    'queue-escalation': 'queue-escalation',
    'supervision-worker-health': 'supervision-worker-health',
    'supervision-credential': 'supervision-credential',
    'supervision-daily-report': 'supervision-daily-report',
    'supervision-dead-letters': 'supervision-dead-letters',
    'ai-learning': 'ai-learning-engine',
    'db-backup': 'db-backup',
    'competitor-intelligence': 'competitor-research',
    'division-scoring': 'division-scorecard-daily',
    'system-health-report': 'system-health-report',
    'zero-cpc-keyword-miner': 'zero-cpc-keyword-miner',
    'negative-keyword-queue-clearer': 'negative-keyword-queue-clearer',
    'negative-keyword-daily-report': 'negative-keyword-daily-report',
    'briefing-orchestrator-am': 'briefing-orchestrator-am',
    'briefing-orchestrator-pm': 'briefing-orchestrator-pm',
    'service-sheets-sync': 'service-sheets-sync',
    'reconciliation-daily': 'reconciliation-daily',
    'ads-daily-report': 'ads-daily-report',
    'meta-daily-report': 'meta-daily-report',
    'meta-campaign-audit': 'meta-campaign-audit',
    'dayparting-optimizer': 'dayparting-optimizer',
    'location-optimizer': 'location-optimizer',
    'device-optimizer': 'device-optimizer',
    'strategy-log-sync': 'strategy-log-sync',
    'budget-pacing': 'budget-pacing-daily',
    'watchdog': 'watchdog-monitor',
    'ads-weekly-insight': 'ads-weekly-insight',
    'google-ads-winning-engine': 'google-ads-winning-engine',
    'keyword-intelligence': 'keyword-intelligence',
    'backlink': 'backlink-processor',
    'analytics-daily': 'analytics-daily',
    'analytics-funnel': 'analytics-funnel',
    'outbound-orchestrator': 'outbound-orchestrator',
    // Scripts called directly (not via executor.js)
    'execute-approved': 'queue-processor',  // executor redirects to queue-processor
    'hourly-metrics-collector': 'hourly-metrics-collector',
  };

  const dbName = aliases[jobName] || jobName;

  // 'log' marker means skip DB, use cron log only (for jobs with stale worker_status entries)
  if (DIRECT_SCRIPT_JOBS[jobName] === 'log') {
    const logRes = await getLastExecutionFromLog(jobName, maxMinutesAgo);
    if (logRes) return logRes;
    return null;
  }

  // Skip null mappings (e.g., execute-approved is a redirect-only task)
  if (dbName === null) {
    const logRes = await getLastExecutionFromLog(jobName, maxMinutesAgo);
    if (logRes) return logRes;
    return null;
  }

  // DB lookup for normal jobs that DO update worker_status
  const worker = workers[dbName];
  if (worker && worker.last_run) {
    // Parse as local time if stored as local (YYYY-MM-DD HH:mm:ss), not UTC (ISO with Z)
    // DB stores local time (e.g., '2026-05-05 08:14:37'), but new Date() parses bare date strings as UTC.
    // For ISO timestamps with Z (already UTC), no correction needed.
    const tzOffsetMs = worker.last_run.includes('Z')
      ? 0
      : new Date().getTimezoneOffset() * 60000;
    const execTime = new Date(worker.last_run);
    const diffMinutes = ((Date.now() - execTime) + tzOffsetMs) / 60000;
    // Always return the DB result (stale or not) so checkCronHealth can compute proper alert level
    return {
      timestamp: execTime.toISOString(),
      minutesAgo: Math.round(diffMinutes),
      status: diffMinutes <= maxMinutesAgo ? 'ok' : 'stale',
      source: 'db'
    };
  }

  // Also check heartbeat file for direct-script invocations (e.g., keyword-intelligence.js)
  const heartbeat = hb[jobName];
  if (heartbeat && heartbeat.lastRun) {
    const execTime = new Date(heartbeat.lastRun);
    const diffMinutes = (Date.now() - execTime) / 60000;
    if (diffMinutes <= maxMinutesAgo) {
      return { timestamp: execTime.toISOString(), minutesAgo: Math.round(diffMinutes), status: 'ok', source: 'heartbeat' };
    }
  }

  // For direct-script jobs, also check cron log for recent execution
  const logResult = await getLastExecutionFromLog(jobName, maxMinutesAgo);
  if (logResult) return logResult;

  return null;
}

async function checkCronHealth(jobName, expectedIntervalMinutes) {
  const lastExec = await getLastExecution(jobName, expectedIntervalMinutes * 2);
  
  if (!lastExec) {
    return {
      name: jobName,
      status: 'unknown',
      lastRun: null,
      minutesAgo: null,
      expectedMax: expectedIntervalMinutes,
      alertLevel: 'warning',
      message: 'Tidak ada record execution'
    };
  }
  
  const { minutesAgo, timestamp, status } = lastExec;
  const alertLevel = status === 'ok'
    ? 'ok'
    : status === 'stale'
      ? (minutesAgo > (expectedIntervalMinutes * CRITICAL_THRESHOLD)
          ? 'critical'
          : 'warning')
      : minutesAgo > (expectedIntervalMinutes * CRITICAL_THRESHOLD)
        ? 'critical'
        : minutesAgo > (expectedIntervalMinutes * WARNING_THRESHOLD)
          ? 'warning'
          : 'ok';
  
  const message = alertLevel === 'ok'
    ? `OK - run ${minutesAgo} min lalu`
    : status === 'stale' && alertLevel === 'critical'
      ? `CRITICAL - ${minutesAgo} min (> ${expectedIntervalMinutes * CRITICAL_THRESHOLD} min threshold, stale)`
      : status === 'stale' && alertLevel === 'warning'
        ? `WARNING - ${minutesAgo} min (> ${expectedIntervalMinutes * WARNING_THRESHOLD} min threshold, stale)`
        : minutesAgo > (expectedIntervalMinutes * CRITICAL_THRESHOLD)
          ? `CRITICAL - ${minutesAgo} min (> ${expectedIntervalMinutes * CRITICAL_THRESHOLD} min threshold)`
          : `WARNING - ${minutesAgo} min (> ${expectedIntervalMinutes * WARNING_THRESHOLD} min threshold)`;
  
  return {
    name: jobName,
    status: alertLevel === 'ok' ? 'healthy' : alertLevel,
    lastRun: timestamp,
    minutesAgo,
    expectedMax: expectedIntervalMinutes,
    alertLevel,
    message
  };
}

async function sendAlert(chatId, message) {
  const { sendAlertToChat } = require('./middleware/alert');
  return sendAlertToChat(chatId, message);
}

async function checkAllLinuxCronJobs() {
  console.log('[LinuxCron] Starting health check...');
  
  const results = [];
  const alerts = [];
  
  for (const job of CRON_JOBS) {
    const health = await checkCronHealth(job.name, job.interval);
    results.push({ ...job, ...health });
    
    if (health.alertLevel !== 'ok') {
      alerts.push({
        jobName: job.name,
        label: job.label,
        level: health.alertLevel,
        details: health
      });
    }
  }
  
  for (const alert of alerts) {
    console.log(`[LinuxCron] ${alert.level.toUpperCase()}: ${alert.label} - ${alert.details.message}`);
  }
  
  const total = results.length;
  const ok = results.filter(r => r.alertLevel === 'ok').length;
  const problems = results.filter(r => r.alertLevel !== 'ok').length;
  
  console.log('\n--- Summary ---');
  console.log(`Total: ${total} | OK: ${ok} | Problems: ${problems}`);
  
  if (problems > 0) {
    const lines = [`⚠️ Linux Cron Issues: ${problems}/${total}`];
    results.filter(r => r.alertLevel !== 'ok').forEach(r => {
      lines.push(`${r.alertLevel === 'critical' ? '🔴' : '🟡'} ${r.label}: ${r.message}`);
    });
    await sendAlert('1474849212', lines.join('\n'));
  }

  // Write to heartbeat file for dashboard
  try {
    const hb = {};
    results.forEach(r => {
      hb[r.name] = {
        lastRun: r.lastRun,
        status: r.status,
        minutesAgo: r.minutesAgo,
        alertLevel: r.alertLevel,
        message: r.message,
      };
    });
    fs.writeFileSync(HEARTBEAT_FILE, JSON.stringify(hb, null, 2));
  } catch(e) { console.warn('[LinuxCron] Could not update heartbeat file:', e.message); }

  return results;
}

if (require.main === module) {
  checkAllLinuxCronJobs().catch(e => {
    console.error('Error:', e.message);
    process.exit(1);
  });
}

module.exports = { checkAllLinuxCronJobs, checkCronHealth };
