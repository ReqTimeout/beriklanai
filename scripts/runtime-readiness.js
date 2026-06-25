const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const WORKSPACE = '/root/.openclaw/workspace';
const READINESS_LATEST_PATH = path.join(WORKSPACE, 'memory', 'runtime-readiness-latest.json');
const READINESS_STATE_PATH = path.join(WORKSPACE, 'memory', 'runtime-readiness-state.json');
const MAX_PM2_RESTARTS_LAST_HOUR = 2;
const CRON_GAP_THRESHOLDS = {
  'ads-monitor': 150,
  'meta-ads-monitor': 90,
  'analytics-daily': 420,
  'gsc-indexer': 180,
  'backlink-processor': 420,
  'seo-writer': 180,
  'analytics-funnel': 420,
  'budget-pacing-daily': 1800,
  'openclaw-controller': 300,
  'memory-indexer': 420,
  'dashboard-gen': 20,
  'notification-dispatcher': 60,
  'strategy-log-sync': 90,
  'service-sheets-sync': 1500,
  'reconciliation-daily': 1500,
  'report-daily': 1500,
  'ads-daily-report': 1500,
  'meta-daily-report': 1500,
  'meta-campaign-audit': 1500,
  'analytics-morning': 1500,
  'briefing-orchestrator-am': 1500,
  'briefing-orchestrator-pm': 1500,
  'report-weekly': 10500,
  'analytics-weekly': 10500,
  'ads-weekly-insight': 10500,
  'meta-weekly-insight': 10500,
  'portfolio-weekly-summary': 10500,
  'seo-competitor': 10500,
  'report-monthly': 45000,
  'watchdog-monitor': 1500,
};

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function runJsonCommand(command) {
  const raw = execSync(command, {
    stdio: 'pipe',
    cwd: WORKSPACE,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(raw || '[]');
}

function getOpenClawJobs() {
  const gatewayUrl = String(process.env.OPENCLAW_URL || process.env.OPENCLAW_GATEWAY_URL || '').trim();
  const gatewayToken = String(process.env.OPENCLAW_TOKEN || process.env.OPENCLAW_ACCESS_TOKEN || '').trim();
  const args = ['openclaw', 'cron', 'list', '--all', '--json'];
  if (gatewayUrl) args.push('--url', gatewayUrl);
  if (gatewayToken) args.push('--token', gatewayToken);
  const command = args.map((arg) => JSON.stringify(arg)).join(' ');
  const payload = runJsonCommand(command);
  return Array.isArray(payload) ? payload : (payload.jobs || []);
}

function isFirstRunOverdue(job) {
  const state = job?.state || {};
  if (Number(state.lastRunAtMs || 0) > 0) return false;
  const nextRunAtMs = Number(state.nextRunAtMs || 0);
  if (!nextRunAtMs) return true;
  return nextRunAtMs <= Date.now();
}

function getCronThresholdMinutes(job) {
  const name = String(job?.name || '');
  if (CRON_GAP_THRESHOLDS[name]) {
    return Number(CRON_GAP_THRESHOLDS[name]);
  }

  const state = job?.state || {};
  const lastRunAtMs = Number(state.lastRunAtMs || 0);
  const nextRunAtMs = Number(state.nextRunAtMs || 0);
  if (lastRunAtMs > 0 && nextRunAtMs > lastRunAtMs) {
    const inferredInterval = (nextRunAtMs - lastRunAtMs) / 60000;
    return Math.max(20, inferredInterval * 2.5);
  }

  const expr = String(job?.schedule?.expr || '');
  const parts = expr.split(/\s+/);
  if (parts.length === 5) {
    const dayOfMonth = parts[2];
    const dayOfWeek = parts[4];
    if (dayOfMonth !== '*') return 45000;
    if (dayOfWeek !== '*') return 10500;
    if (parts[1] !== '*') return 1500;
  }

  return 180;
}

function listCronGapIssues(jobs) {
  const enabledJobs = (jobs || []).filter((j) => j.enabled !== false);
  const issues = [];

  for (const job of enabledJobs) {
    const name = String(job.name || 'unknown');
    const state = job.state || {};
    const threshold = getCronThresholdMinutes(job);

    const isError = String(state.lastRunStatus || '').toLowerCase() === 'error'
      || Number(state.consecutiveErrors || 0) > 0;
    if (isError) {
      issues.push(`${name}: error status`);
      continue;
    }

    const lastRunAtMs = Number(state.lastRunAtMs || 0);
    if (!lastRunAtMs) {
      if (isFirstRunOverdue(job)) {
        issues.push(`${name}: never-ran overdue`);
      }
      continue;
    }

    const gapMinutes = (Date.now() - lastRunAtMs) / 60000;
    if (gapMinutes > threshold) {
      issues.push(`${name}: late gap=${gapMinutes.toFixed(1)}m>${threshold}m`);
    }
  }

  return issues;
}

function getPm2Apps() {
  return runJsonCommand('pm2 jlist');
}

function listPm2RestartRisk(apps) {
  const now = Date.now();
  const risky = [];
  const coreApps = (apps || []).filter((app) => ['agency-os', 'agency-web'].includes(String(app.name || '')));

  for (const app of coreApps) {
    const env = app.pm2_env || {};
    const status = String(env.status || 'unknown');
    const restarts = Number(env.restart_time || 0);
    const unstableRestarts = Number(env.unstable_restarts || 0);
    const uptimeMs = now - Number(env.pm_uptime || now);
    const uptimeMinutes = Math.max(0, uptimeMs / 60000);

    if (status !== 'online') {
      risky.push(`${app.name}: status=${status}`);
      continue;
    }

    // `restart_time` is cumulative for the PM2 app lifecycle, so it can stay high
    // after a clean reload even when the current process is stable. Treat only
    // unstable restart bursts on the current process window as readiness risk.
    if (uptimeMinutes <= 60 && unstableRestarts > MAX_PM2_RESTARTS_LAST_HOUR) {
      risky.push(`${app.name}: unstable_restarts=${unstableRestarts} uptime=${uptimeMinutes.toFixed(1)}m total_restarts=${restarts}`);
    }
  }

  return risky;
}

function isValidUnresolvedAlert(row, jobByName) {
  const alertId = String(row.alert_id || '');
  if (!/^cron_late:/.test(alertId)) return true;

  const jobName = alertId.replace('cron_late:', '');
  const job = jobByName.get(jobName);
  if (!job || job.enabled === false) return true;

  const state = job.state || {};
  const lastRunAtMs = Number(state.lastRunAtMs || 0);
  if (!lastRunAtMs) {
    return isFirstRunOverdue(job);
  }

  const gapMinutes = (Date.now() - lastRunAtMs) / 60000;
  const threshold = getCronThresholdMinutes(job);
  return gapMinutes > threshold;
}

async function checkCondition(description, checkFn) {
  try {
    const result = await checkFn();
    console.log(`✅ ${description}: ${result ? 'PASS' : 'FAIL'}`);
    return {
      description,
      ok: Boolean(result),
      error: null,
    };
  } catch (error) {
    console.log(`❌ ${description}: FAIL (${error.message})`);
    return {
      description,
      ok: false,
      error: String(error?.message || 'unknown error'),
    };
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

async function main() {
  console.log('🚀 Runtime Readiness Gate Check\n');

  const db = new sqlite3.Database(`${WORKSPACE}/agency.db`);
db.configure('busyTimeout', 5000);
  const jobs = getOpenClawJobs();
  const jobByName = new Map(jobs.map((job) => [String(job.name || ''), job]));

  const checks = [
    {
      description: 'Briefing AM dry-run',
      run: async () => {
        execSync('node scripts/briefing-orchestrator.js --dry-run --mode morning', { stdio: 'pipe', cwd: WORKSPACE });
        return true;
      },
    },
    {
      description: 'Briefing PM dry-run',
      run: async () => {
        execSync('node scripts/briefing-orchestrator.js --dry-run --mode evening', { stdio: 'pipe', cwd: WORKSPACE });
        return true;
      },
    },
    {
      description: 'Active client contacts valid',
      run: async () => {
        const row = await dbGet(
          db,
          "SELECT COUNT(*) AS count FROM clients WHERE status='active' AND telegram_chat_id IS NOT NULL AND telegram_chat_id != '' AND telegram_chat_id NOT LIKE '%XXX%'"
        );
        return Number(row?.count || 0) > 0;
      },
    },
    {
      description: 'Strategy queue backlog healthy',
      run: async () => {
        const row = await dbGet(
          db,
          "SELECT COUNT(*) AS count FROM strategy_action_queue WHERE approval_status='pending'"
        );
        return Number(row?.count || 0) < 200;
      },
    },
    {
      description: 'Recent ads data available (<48h)',
      run: async () => {
        const row = await dbGet(
          db,
          "SELECT COUNT(*) AS count FROM (SELECT client_id, MAX(timestamp) AS last_ts FROM ads_snapshots GROUP BY client_id) t WHERE julianday('now') - julianday(t.last_ts) <= 2"
        );
        return Number(row?.count || 0) > 0;
      },
    },
    {
      description: 'Skill-worker wiring audit',
      run: async () => {
        execSync('node scripts/skill-worker-wire-audit.js', { stdio: 'pipe', cwd: WORKSPACE });
        return true;
      },
    },
    {
      description: 'Digital-marketing orchestrator guard',
      run: async () => {
        const agencyAgentsPath = path.join(WORKSPACE, 'AGENTS.md');
        const agencyMemoryPath = path.join(WORKSPACE, 'MEMORY.md');
        const skillChannelSystemPath = path.join(WORKSPACE, 'skills', 'digital-marketing', 'channel-system.md');
        const externalMemoryPath = '/root/digital-marketing/memory.md';

        const agentsText = readTextSafe(agencyAgentsPath);
        const memoryText = readTextSafe(agencyMemoryPath);

        if (!fs.existsSync(skillChannelSystemPath)) {
          throw new Error('missing skills/digital-marketing/channel-system.md');
        }
        if (!fs.existsSync(externalMemoryPath)) {
          throw new Error('missing ~/digital-marketing/memory.md');
        }
        if (!agentsText.includes('CEK digital-marketing memory (~/digital-marketing/memory.md)')) {
          throw new Error('AGENTS.md startup hook for digital-marketing memory is missing');
        }
        if (!memoryText.includes('DIGITAL MARKETING SKILL INTEGRATION')) {
          throw new Error('MEMORY.md digital-marketing integration section is missing');
        }

        return true;
      },
    },
    {
      description: 'Reporting artifact publish health',
      run: async () => {
        const recent = await dbAll(
          db,
          `SELECT status, error_msg, created_at
           FROM reporting_artifacts_log
           WHERE julianday('now') - julianday(created_at) <= 2
           ORDER BY datetime(created_at) DESC
           LIMIT 30`
        );

        if (recent.length === 0) return true;

        const latestPerClient = await dbAll(
          db,
          `SELECT ral.client_id, ral.report_type, ral.status, ral.error_msg, ral.created_at
           FROM reporting_artifacts_log ral
           JOIN (
             SELECT client_id, report_type, MAX(id) AS max_id
             FROM reporting_artifacts_log
             WHERE julianday('now') - julianday(created_at) <= 2
             GROUP BY client_id, report_type
           ) latest ON latest.max_id = ral.id`
        );

        const hardBlocker = latestPerClient.find((row) => {
          const text = String(row?.error_msg || '').toLowerCase();
          const status = String(row?.status || '').toLowerCase();
          if (status === 'ok') return false;
          return text.includes('service_disabled')
            || text.includes('docs.googleapis.com')
            || text.includes('api_disabled');
        });

        if (hardBlocker) {
          throw new Error('Google Docs/Sheets publish API blocked (service_disabled/api_disabled)');
        }

        const fallbackCount = recent.filter((row) => String(row?.status || '').toLowerCase() !== 'ok').length;
        if (fallbackCount >= 5) {
          throw new Error(`artifact fallback spike: ${fallbackCount} non-ok publishes in last 48h`);
        }

        return true;
      },
    },
    {
      description: 'PM2 restart stability (last hour)',
      run: async () => {
        const risky = listPm2RestartRisk(getPm2Apps());
        if (risky.length > 0) {
          throw new Error(risky.join('; '));
        }
        return true;
      },
    },
    {
      description: 'Cron gap health (scheduler vs last run)',
      run: async () => {
        const issues = listCronGapIssues(jobs);
        if (issues.length > 0) {
          throw new Error(issues.slice(0, 8).join('; '));
        }
        return true;
      },
    },
    {
      description: 'Unresolved CNS alerts are valid',
      run: async () => {
        const unresolved = await dbAll(
          db,
          "SELECT alert_id, level FROM cns_alerts WHERE resolved_at IS NULL AND level IN ('warning','urgent')"
        );
        const invalid = unresolved.filter((row) => !isValidUnresolvedAlert(row, jobByName));
        if (invalid.length > 0) {
          throw new Error(`invalid unresolved alerts: ${invalid.map((r) => r.alert_id).join(', ')}`);
        }
        return true;
      },
    },
  ];

  const results = [];
  for (const item of checks) {
    results.push(await checkCondition(item.description, item.run));
  }

  db.close();

  const passed = results.filter((r) => r.ok).length;
  const total = checks.length;
  const status = passed === total ? 'ready' : 'not_ready';
  const failedChecks = results.filter((r) => !r.ok).map((r) => ({
    description: r.description,
    error: r.error,
  }));

  const latestSummary = {
    generatedAt: new Date().toISOString(),
    status,
    passed,
    total,
    failedChecks,
    checks: results,
  };
  writeJsonSafe(READINESS_LATEST_PATH, latestSummary);

  const prevState = readJsonSafe(READINESS_STATE_PATH, null);
  if (prevState?.status === 'not_ready' && status === 'ready') {
    try {
      await sendAlert(
        'INFO',
        'SYSTEM_NOTICE',
        'System',
        `Runtime readiness recovered: ${passed}/${total} PASS`,
        'Gate status berubah dari NOT READY ke READY.',
        'Lanjutkan operasi normal dan pantau scorecard divisi harian.',
        null,
        null
      );
    } catch (err) {
      console.warn(`[runtime-readiness] failed to send recovery alert: ${err.message}`);
    }
  }

  writeJsonSafe(READINESS_STATE_PATH, {
    status,
    passed,
    total,
    generatedAt: latestSummary.generatedAt,
  });

  console.log(`\n📊 Gate Status: ${passed}/${total} conditions PASS`);

  if (passed === total) {
    console.log('🟢 RUNTIME READY: data-first gate passed.');
    process.exitCode = 0;
  } else {
    console.log('🔴 NOT READY: fix failed conditions first.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`❌ Runtime readiness crashed: ${error.message}`);
  process.exitCode = 1;
});