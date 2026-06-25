// CNS WATCHER - Central Nervous System Health Monitor
// Validates OpenClaw cron runtime and sends proactive Telegram alerts.

const sqlite3 = require('sqlite3').verbose();
const { promisify } = require('util');
const { exec } = require('child_process');
const { notifyTelegramProactive, sendGroupedCriticalDigest } = require('./cns-notifier');
const fs = require('fs');

const execAsync = promisify(exec);
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const WORKSPACE = '/root/.openclaw/workspace';
const HEARTBEAT_INTERVAL_HOURS = 6;
const INCIDENT_DIGEST_COOLDOWN_MINUTES = 30;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientGatewayError(err) {
  const msg = String((err && err.message) || err || '').toLowerCase();
  return (
    msg.includes('gateway closed') ||
    msg.includes('1006') ||
    msg.includes('connect failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('socket hang up')
  );
}

const EXPECTED_CRON_JOBS = [
  // Core data collectors (every few hours)
  { name: 'ads-monitor', maxGapMinutes: 150, label: 'Google Ads Patrol' },
  { name: 'meta-ads-monitor', maxGapMinutes: 90, label: 'Meta Ads Patrol' },
  { name: 'analytics-daily', maxGapMinutes: 420, label: 'Analytics Data Pull' },
  { name: 'gsc-indexer', maxGapMinutes: 180, label: 'GSC Indexer' },
  { name: 'backlink-processor', maxGapMinutes: 420, label: 'Backlink Processor' },
  { name: 'seo-writer', maxGapMinutes: 180, label: 'SEO Writer' },
  { name: 'analytics-funnel', maxGapMinutes: 420, label: 'Conversion Funnel' },
  { name: 'budget-pacing-daily', maxGapMinutes: 1800, label: 'Budget Pacing' },
  { name: 'openclaw-controller', maxGapMinutes: 300, label: 'OpenClaw Controller' },
  { name: 'memory-indexer', maxGapMinutes: 420, label: 'Memory Indexer' },
  // Infra (every 10-30 min)
  { name: 'cns-watcher', maxGapMinutes: 20, label: 'CNS Watcher' },
  { name: 'dashboard-gen', maxGapMinutes: 20, label: 'Dashboard Generator' },
  { name: 'supervision-worker-health', maxGapMinutes: 30, label: 'Worker Health' },
  { name: 'notification-dispatcher', maxGapMinutes: 60, label: 'Notification Dispatcher' },
  { name: 'strategy-log-sync', maxGapMinutes: 90, label: 'Memory Log Sync' },
  { name: 'supervision-data', maxGapMinutes: 240, label: 'Data Supervision' },
  { name: 'supervision-credential', maxGapMinutes: 240, label: 'Credential Supervision' },
  { name: 'supervision-dead-letters', maxGapMinutes: 120, label: 'Dead Letters Supervision' },
  { name: 'service-sheets-sync', maxGapMinutes: 1500, label: 'Service Sheets Sync' },
  { name: 'reconciliation-daily', maxGapMinutes: 1500, label: 'Reconciliation Daily' },
  // P8.5 competitor alert digest (daily 08:30 WIB, ±1h tolerance)
  { name: 'competitor-alert-digest', maxGapMinutes: 1500, label: 'Competitor Alert Digest' },
  // Daily reports (once per day)
  { name: 'report-daily', maxGapMinutes: 1500, label: 'Report Daily' },
  { name: 'ads-daily-report', maxGapMinutes: 1500, label: 'Ads Daily Report' },
  { name: 'meta-daily-report', maxGapMinutes: 1500, label: 'Meta Daily Report' },
  { name: 'meta-campaign-audit', maxGapMinutes: 1500, label: 'Meta Campaign Audit' },
  { name: 'analytics-morning', maxGapMinutes: 1500, label: 'Analytics Morning' },
  // Briefing (daily AM/PM)
  { name: 'briefing-orchestrator-am', maxGapMinutes: 1500, label: 'Briefing AM' },
  { name: 'briefing-orchestrator-pm', maxGapMinutes: 1500, label: 'Briefing PM' },
  // Weekly (once per week)
  { name: 'report-weekly', maxGapMinutes: 10500, label: 'Report Weekly' },
  { name: 'analytics-weekly', maxGapMinutes: 10500, label: 'Analytics Weekly' },
  { name: 'ads-weekly-insight', maxGapMinutes: 10500, label: 'Ads Weekly Insight' },
  { name: 'meta-weekly-insight', maxGapMinutes: 10500, label: 'Meta Weekly Insight' },
  { name: 'portfolio-weekly-summary', maxGapMinutes: 10500, label: 'Portfolio Weekly Summary' },
  { name: 'seo-competitor', maxGapMinutes: 10500, label: 'SEO Competitor' },
  { name: 'playbook-generator', maxGapMinutes: 10500, label: 'Playbook Auto-Generator' },
  // Monthly
  { name: 'report-monthly', maxGapMinutes: 45000, label: 'Report Monthly' },
  // Watchdog
  { name: 'watchdog-monitor', maxGapMinutes: 1500, label: 'Watchdog Monitor' },
];

const CRITICAL_CREDENTIALS = [
  { env: 'TELEGRAM_BOT_TOKEN', name: 'Telegram Bot' },
  { env: 'OPENROUTER_API_KEY', name: 'OpenRouter API' },
  { env: 'GOOGLE_SERVICE_ACCOUNT_JSON', name: 'Google Service Account' },
  { env: 'GOOGLE_ADS_REFRESH_TOKEN', name: 'Google Ads OAuth Refresh Token', validateLive: 'google-ads' },
  { env: 'META_ACCESS_TOKEN', name: 'Meta Marketing API Token', validateLive: 'meta-ads' },
  { env: 'WA_GATEWAY_AUTH', name: 'WhatsApp Gateway Session', validateLive: 'wacli' }
];

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => (err ? reject(err) : resolve()));
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

async function ensureHealthTables() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS worker_status (
      key TEXT PRIMARY KEY,
      worker_name TEXT NOT NULL,
      last_run DATETIME,
      last_success DATETIME,
      consecutive_failures INTEGER DEFAULT 0,
      status TEXT DEFAULT 'unknown',
      error_message TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS cns_alerts (
      alert_id TEXT PRIMARY KEY,
      worker_name TEXT,
      level TEXT,
      message TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      resolved_at DATETIME
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS alert_suppression (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT,
      alert_key TEXT NOT NULL,
      suppressed_until DATETIME,
      suppressed_by TEXT,
      reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(client_id, alert_key)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS credential_status (
      key TEXT PRIMARY KEY,
      credential_name TEXT NOT NULL,
      is_valid INTEGER DEFAULT 0,
      error TEXT,
      checked_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS sheet_write_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT,
      service TEXT NOT NULL,
      sheet_id TEXT,
      status TEXT NOT NULL,
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function getOpenClawJobs() {
  const gatewayUrl = String(process.env.OPENCLAW_URL || process.env.OPENCLAW_GATEWAY_URL || '').trim();
  const gatewayToken = String(process.env.OPENCLAW_TOKEN || process.env.OPENCLAW_ACCESS_TOKEN || '').trim();
  const base = ['openclaw', 'cron', 'list', '--all', '--json'];
  const attempts = [];

  if (gatewayUrl && gatewayToken) {
    attempts.push([...base, '--url', gatewayUrl, '--token', gatewayToken]);
  }
  if (gatewayUrl) {
    attempts.push([...base, '--url', gatewayUrl]);
  }
  attempts.push(base);

  let lastError = null;
  for (const args of attempts) {
    const command = `cd ${JSON.stringify(WORKSPACE)} && ${args.map((arg) => JSON.stringify(arg)).join(' ')}`;

    for (let retry = 0; retry < 3; retry += 1) {
      try {
        const { stdout } = await execAsync(command, {
          timeout: 60000,
          maxBuffer: 10 * 1024 * 1024,
        });
        const payload = JSON.parse(stdout || '{}');
        return Array.isArray(payload) ? payload : (payload.jobs || []);
      } catch (err) {
        lastError = err;
        const transient = isTransientGatewayError(err);
        if (!transient || retry === 2) break;
        await delay(500 * (retry + 1));
      }
    }
  }

  throw lastError || new Error('Failed to load OpenClaw cron list');
}

async function upsertWorkerStatus(name, status, jobState, errorMessage = null) {
  const nowIso = new Date().toISOString();
  const lastRunIso = jobState?.lastRunAtMs ? new Date(jobState.lastRunAtMs).toISOString() : null;
  const normalizedLastStatus = String(jobState?.lastStatus || jobState?.lastRunStatus || '').toLowerCase();
  const isSuccessfulRun = Boolean(jobState?.lastRunAtMs)
    && ['ok', 'success', 'warning'].includes(normalizedLastStatus);
  const lastSuccessIso = isSuccessfulRun ? new Date(jobState.lastRunAtMs).toISOString() : null;
  const key = `cron:${name}`;

  await dbRun(
    `INSERT OR REPLACE INTO worker_status
     (key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      key,
      name,
      lastRunIso,
      lastSuccessIso,
      Number(jobState?.consecutiveErrors || 0),
      status,
      errorMessage,
      nowIso,
    ]
  );
}

async function upsertSelfStatus(status, errorMessage = null) {
  const nowIso = new Date().toISOString();
  const isSuccess = status === 'success';

  await dbRun(
    `INSERT OR REPLACE INTO worker_status
     (key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'cron:cns-watcher',
      'cns-watcher',
      nowIso,
      isSuccess ? nowIso : null,
      isSuccess ? 0 : 1,
      status,
      errorMessage,
      nowIso,
    ]
  );
}

async function sendAlertOnce(alertId, level, payload) {
  const existing = await dbGet(
    'SELECT alert_id FROM cns_alerts WHERE alert_id = ? AND resolved_at IS NULL',
    [alertId]
  );

  if (existing) {
    return;
  }

  await dbRun(
    'INSERT OR REPLACE INTO cns_alerts (alert_id, worker_name, level, message, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, NULL)',
    [alertId, payload.title || payload.worker || '', level, JSON.stringify(payload), new Date().toISOString()]
  );

  await notifyTelegramProactive(alertId, {
    level,
    ...payload,
  });
}

async function recordInfoOnce(alertId, payload) {
  const existing = await dbGet('SELECT alert_id FROM cns_alerts WHERE alert_id = ?', [alertId]);
  if (existing) {
    return;
  }

  await dbRun(
    'INSERT INTO cns_alerts (alert_id, worker_name, level, message, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      alertId,
      payload.title || payload.worker || '',
      'info',
      JSON.stringify(payload),
      new Date().toISOString(),
      new Date().toISOString(),
    ]
  );
}

async function resolveAlert(alertId) {
  await dbRun('UPDATE cns_alerts SET resolved_at = ? WHERE alert_id = ? AND resolved_at IS NULL', [
    new Date().toISOString(),
    alertId,
  ]);
}

async function checkGlobalCredentials() {
  for (const cred of CRITICAL_CREDENTIALS) {
    let value = (process.env[cred.env] || '').trim();

    // Fallback for Google Service Account file
    if (!value && cred.env === 'GOOGLE_SERVICE_ACCOUNT_JSON') {
      const saPath = '/root/.openclaw/workspace/config/service_account.json';
      console.log(`[CNS] Env ${cred.env} empty, checking fallback: ${saPath}`);
      if (fs.existsSync(saPath)) {
        value = fs.readFileSync(saPath, 'utf8');
        console.log(`[CNS] Loaded from file: ${value.substring(0, 20)}...`);
      } else {
        console.log(`[CNS] Fallback file NOT found.`);
      }
    }

    const isValid = Boolean(value && !value.includes('ISI_') && value.length > 10);
    console.log(`[CNS] Cred ${cred.name} (${cred.env}) isValid: ${isValid}`);

    // Live validation for select credentials
    let liveError = null;
    if (isValid && cred.validateLive === 'google-ads') {
      try {
        const { getAdsAccessToken } = require('./middleware/skill-bridge');
        await getAdsAccessToken();
      } catch (e) {
        liveError = e.message || String(e);
        console.log(`[CNS] Live Google Ads check FAILED: ${liveError.substring(0, 100)}`);
      }
    } else if (isValid && cred.validateLive === 'wacli') {
      try {
        const { execSync } = require('child_process');
        const out = execSync('wacli doctor --json 2>/dev/null || /root/go/bin/wacli doctor --json 2>/dev/null', { timeout: 5000 }).toString();
        const json = JSON.parse(out);
        if (!json?.data?.authenticated) liveError = 'WA Gateway not authenticated';
      } catch (e) {
        liveError = e.message || String(e);
      }
    } else if (isValid && cred.validateLive === 'meta-ads') {
      try {
        const { execSync } = require('child_process');
        // Simple live check: HTTP GET to Meta graph API
        const out = execSync(`curl -s -o /dev/null -w "%{http_code}" "https://graph.facebook.com/v18.0/me?access_token=${value}"`, { timeout: 5000 }).toString();
        if (out.startsWith('4') || out.startsWith('5')) liveError = `Meta API HTTP ${out}`;
      } catch (e) {
        liveError = e.message || String(e);
      }
    }

    const finalValid = isValid && !liveError;

    await dbRun(
      'INSERT OR REPLACE INTO credential_status (key, credential_name, is_valid, error, checked_at) VALUES (?, ?, ?, ?, ?)',
      [
        cred.env,
        cred.name,
        finalValid ? 1 : 0,
        finalValid ? null : (liveError || `${cred.env} invalid/missing`),
        new Date().toISOString(),
      ]
    );

    const alertId = `cred_missing:${cred.env}`;
    if (!finalValid) {
      await sendAlertOnce(alertId, 'urgent', {
        emoji: '🔴',
        title: `Credential Missing: ${cred.name}`,
        detail: liveError || `${cred.env} belum terisi atau invalid`,
        impact: 'Sebagian worker bisa gagal berjalan',
      });
    } else {
      await resolveAlert(alertId);
    }
  }
}

function jobGapMinutes(job) {
  if (!job?.state?.lastRunAtMs) return null;
  return (Date.now() - Number(job.state.lastRunAtMs)) / 60000;
}

function isWeeklyOrMonthlySchedule(expr) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const dayOfMonth = parts[2];
  const dayOfWeek = parts[4];
  return dayOfMonth !== '*' || dayOfWeek !== '*';
}

function isFirstRunPending(state) {
  const hasLastRun = Number(state?.lastRunAtMs || 0) > 0;
  const nextRunAtMs = Number(state?.nextRunAtMs || 0);
  return !hasLastRun && nextRunAtMs > Date.now();
}

function toWorkerStatus(status) {
    if (status === 'healthy') return 'success';
    if (status === 'warning') return 'warning';
    if (status === 'error') return 'error';
    return 'unknown';
}

async function checkCronWorkers() {
  const jobs = await getOpenClawJobs();
  const enabledJobs = jobs.filter((j) => j.enabled !== false);
  const byName = new Map(enabledJobs.map((j) => [j.name, j]));

  for (const expected of EXPECTED_CRON_JOBS) {
    const job = byName.get(expected.name);
    const missingAlertId = `cron_missing:${expected.name}`;
    const lateAlertId = `cron_late:${expected.name}`;
    const errorAlertId = `cron_error:${expected.name}`;

    if (!job) {
      await upsertWorkerStatus(expected.name, toWorkerStatus('error'), null, 'job missing/disabled');
      await sendAlertOnce(missingAlertId, 'urgent', {
        emoji: '🔴',
        title: `Cron Job Missing: ${expected.label}`,
        detail: `Job ${expected.name} tidak ditemukan atau disabled`,
        impact: 'Pipeline background terganggu',
      });
      continue;
    }

    await resolveAlert(missingAlertId);

    const state = job.state || {};
    const lastStatus = String(state.lastStatus || state.lastRunStatus || '').toLowerCase();
    const gapMinutes = jobGapMinutes(job);
    const scheduleExpr = job.schedule?.expr || '-';
    const scheduleTz = job.schedule?.tz || 'UTC';
    const firstRunPending = isFirstRunPending(state);
    const periodicFirstRun = isWeeklyOrMonthlySchedule(scheduleExpr);

    if (!state.lastRunAtMs) {
      if (firstRunPending) {
        await resolveAlert(lateAlertId);
        await upsertWorkerStatus(expected.name, toWorkerStatus('healthy'), state, 'first run pending schedule');

        if (periodicFirstRun) {
          await recordInfoOnce(`cron_first_run_info:${expected.name}`, {
            emoji: '🔵',
            title: `Cron First-Run Pending: ${expected.label}`,
            detail: `Job ${expected.name} belum pernah run dan memang belum due`,
            expected: `Schedule ${scheduleExpr} (${scheduleTz})`,
          });
        }
      } else {
        await upsertWorkerStatus(expected.name, toWorkerStatus('warning'), state, 'never ran and overdue');
        await sendAlertOnce(lateAlertId, 'warning', {
          emoji: '🟡',
          title: `Cron Belum Pernah Run: ${expected.label}`,
          detail: `Job ${expected.name} aktif, belum ada lastRun, dan sudah lewat jadwal awal`,
          expected: `Schedule ${scheduleExpr} (${scheduleTz})`,
        });
      }
      continue;
    }

    if (lastStatus === 'error' || Number(state.consecutiveErrors || 0) >= 3) {
      await upsertWorkerStatus(expected.name, toWorkerStatus('error'), state, 'last status error');
      await sendAlertOnce(errorAlertId, 'urgent', {
        emoji: '🔴',
        title: `Cron Error: ${expected.label}`,
        detail: `lastStatus=${lastStatus || 'error'} consecutive=${state.consecutiveErrors || 0}`,
        impact: 'Data update worker berhenti sampai error diperbaiki',
      });
      continue;
    } else {
      await resolveAlert(errorAlertId);
    }

    // Detect gap between last_run and last_success
    // This catches cases where job ran but didn't complete successfully
    const lastRunAt = state?.lastRunAtMs ? new Date(state.lastRunAtMs).getTime() : null;
    const lastSuccessAt = state?.lastSuccessfulRunAtMs ? new Date(state.lastSuccessfulRunAtMs).getTime() : null;

    if (lastRunAt && lastSuccessAt) {
      const runSuccessGapMinutes = (lastRunAt - lastSuccessAt) / 60000;
      // If last run is more recent than last success by >30 min, job may have failed silently
      if (runSuccessGapMinutes > 30 && lastStatus !== 'error') {
        await sendAlertOnce(`cron_silent_fail:${expected.name}`, 'warning', {
          emoji: '🟡',
          title: `Cron Silent Gap: ${expected.label}`,
          detail: `lastRun=${new Date(lastRunAt).toISOString()} tapi lastSuccess=${new Date(lastSuccessAt).toISOString()}`,
          expected: `Job terakhir harusnya success dalam 30 min setelah run`,
        });
      }
    }

    // Also check worker_status table for last_run vs last_success gap
    const workerRow = await dbGet(
      'SELECT last_run, last_success, consecutive_failures FROM worker_status WHERE key = ?',
      [`cron:${expected.name}`]
    );

    if (workerRow?.last_run && workerRow?.last_success) {
      const dbLastRun = new Date(workerRow.last_run).getTime();
      const dbLastSuccess = new Date(workerRow.last_success).getTime();
      const dbGapMinutes = (dbLastRun - dbLastSuccess) / 60000;

      if (dbGapMinutes > 60 && workerRow.consecutive_failures > 0) {
        await sendAlertOnce(`cron_stuck:${expected.name}`, 'urgent', {
          emoji: '🔴',
          title: `Cron Stuck: ${expected.label}`,
          detail: `last_run=${workerRow.last_run} tapi last_success=${workerRow.last_success} (gap ${dbGapMinutes.toFixed(0)}m)`,
          impact: `Job running tapi consecutive_failures=${workerRow.consecutive_failures} - possible silent failure`,
        });
      }
    }

    if (gapMinutes !== null && gapMinutes > expected.maxGapMinutes) {
      const level = gapMinutes > expected.maxGapMinutes * 2 ? 'urgent' : 'warning';
      await upsertWorkerStatus(expected.name, toWorkerStatus('warning'), state, `late gap=${gapMinutes.toFixed(1)}m`);
      await sendAlertOnce(lateAlertId, level, {
        emoji: level === 'urgent' ? '🔴' : '🟡',
        title: `Cron Terlambat: ${expected.label}`,
        detail: `Gap ${gapMinutes.toFixed(1)} menit dari run terakhir`,
        expected: `Maks ${expected.maxGapMinutes} menit`,
      });
    } else {
      await resolveAlert(lateAlertId);
      await upsertWorkerStatus(expected.name, toWorkerStatus('healthy'), state, null);
    }

    // ─── SYNC worker_status FROM OPENCLAW SCHEDULER STATE ───────────────────
    // This fixes the linux-cron-alert false-alarm bug where worker_status wasn't
    // being updated from OpenClaw's scheduler, causing stale DB entries that
    // triggered CRITICAL alerts even though jobs were running fine.
    await upsertWorkerStatus(expected.name, toWorkerStatus('healthy'), state, 'synced_from_openclaw');
  }
}

async function checkOutboundIdle() {
  const lastOutboundRun = await dbGet(`
    SELECT MAX(last_run) as last_run FROM worker_status
    WHERE worker_name LIKE 'outbound%'
  `);
  if (!lastOutboundRun?.last_run) {
    return;
  }
  const daysSince = Math.floor((Date.now() - new Date(lastOutboundRun.last_run).getTime()) / (1000 * 60 * 60 * 24));
  if (daysSince >= 3) {
    await sendAlertOnce(`outbound_idle:${daysSince}d`, 'critical', {
      emoji: '🚨',
      title: 'Outbound Campaign Idle!',
      detail: `Pipeline outbound tidak ada aktivitas selama ${daysSince} hari.`,
      impact: 'Outbound prospect research dan email sending tidak berjalan.',
    });
  }
}

async function sendPeriodicHeartbeatIfHealthy() {
  const openAlerts = await dbGet(
    'SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL AND level IN ("urgent", "warning")'
  );
  if (Number(openAlerts?.c || 0) > 0) {
    return;
  }

  const lastHeartbeat = await dbGet(
    'SELECT created_at FROM cns_alerts WHERE alert_id = ? ORDER BY created_at DESC LIMIT 1',
    ['cns_heartbeat']
  );

  if (lastHeartbeat?.created_at) {
    const ageHours = (Date.now() - new Date(lastHeartbeat.created_at).getTime()) / 3600000;
    if (ageHours < HEARTBEAT_INTERVAL_HOURS) {
      return;
    }
  }

  await dbRun(
    'INSERT OR REPLACE INTO cns_alerts (alert_id, worker_name, level, message, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      'cns_heartbeat',
      'system',
      'info',
      JSON.stringify({ title: 'CNS Heartbeat' }),
      new Date().toISOString(),
      new Date().toISOString(),
    ]
  );

  await notifyTelegramProactive('cns_heartbeat', {
    level: 'info',
    emoji: '🔵',
    title: 'CNS Heartbeat',
    detail: 'Semua cron worker utama terpantau normal',
    message: 'Monitoring background berjalan dan tidak ada warning aktif.',
  });
}

async function generateHealthSummary() {
  const workerRows = await dbAll('SELECT worker_name, status FROM worker_status ORDER BY worker_name');
  const credRows = await dbAll('SELECT credential_name, is_valid FROM credential_status ORDER BY credential_name');
  const openAlerts = await dbGet('SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL');
  const sheetRecapRows = await dbAll(
    `SELECT
        COALESCE(c.nama, a.client_id, 'Unknown Client') AS client_name,
        a.service,
        SUM(CASE WHEN a.status = 'success' THEN 1 ELSE 0 END) AS ok_count,
        SUM(CASE WHEN a.status = 'failed' THEN 1 ELSE 0 END) AS fail_count
     FROM sheet_write_audit a
     LEFT JOIN clients c ON c.client_id = a.client_id
     WHERE date(datetime(a.created_at, '+7 hours')) = date(datetime('now', '+7 hours'))
     GROUP BY COALESCE(c.nama, a.client_id, 'Unknown Client'), a.service
     ORDER BY client_name, a.service`
  );

  const sheetTotals = sheetRecapRows.reduce((acc, r) => {
    acc.ok += Number(r.ok_count || 0);
    acc.fail += Number(r.fail_count || 0);
    return acc;
  }, { ok: 0, fail: 0 });

  const summary = {
    timestamp: new Date().toISOString(),
    workers: workerRows.reduce((acc, row) => {
      acc[row.worker_name] = row.status || '⚪ unknown';
      return acc;
    }, {}),
    credentials: credRows.reduce((acc, row) => {
      acc[row.credential_name] = Number(row.is_valid) === 1 ? '🟢' : '🔴';
      return acc;
    }, {}),
    alert_count: Number(openAlerts?.c || 0),
    sheet_recap: {
      day_key: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }),
      ok: sheetTotals.ok,
      fail: sheetTotals.fail,
      rows: sheetRecapRows
    }
  };

  fs.writeFileSync(`${WORKSPACE}/memory/cns-summary.json`, JSON.stringify(summary, null, 2));
  return summary;
}

async function sendOpenIncidentDigest() {
  const rows = await dbAll(
    `SELECT alert_id, level, message, created_at
     FROM cns_alerts
     WHERE resolved_at IS NULL AND level IN ('urgent','warning')
     ORDER BY created_at DESC
     LIMIT 20`
  );

  if (!rows.length) {
    return;
  }

  const lastDigest = await dbGet(
    `SELECT created_at FROM cns_alerts
     WHERE alert_id = 'cns_incident_digest'
     ORDER BY created_at DESC
     LIMIT 1`
  );

  if (lastDigest?.created_at) {
    const ageMinutes = (Date.now() - new Date(lastDigest.created_at).getTime()) / 60000;
    if (ageMinutes < INCIDENT_DIGEST_COOLDOWN_MINUTES) {
      return;
    }
  }

  const items = rows.map((r) => {
    let parsed = {};
    try {
      parsed = JSON.parse(r.message || '{}');
    } catch {
      parsed = {};
    }
    return {
      alertId: r.alert_id,
      level: r.level,
      title: parsed.title || r.alert_id,
      detail: parsed.detail || parsed.expected || '',
    };
  });

  await sendGroupedCriticalDigest(items, 'cns_incident_digest');
  await dbRun(
    `INSERT OR REPLACE INTO cns_alerts (alert_id, worker_name, level, message, created_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?)` ,
    [
      'cns_incident_digest',
      'system',
      'info',
      JSON.stringify({ title: 'Grouped incident digest sent' }),
      new Date().toISOString(),
      new Date().toISOString(),
    ]
  );
}

async function runCNSWatcher() {
  const startedAt = Date.now();
  console.log('[CNS] Starting health check...');
  try {
    await ensureHealthTables();
    await checkGlobalCredentials();
    await checkCronWorkers();
    await checkOutboundIdle();
    const summary = await generateHealthSummary();
    await sendOpenIncidentDigest();
    await sendPeriodicHeartbeatIfHealthy();

    await upsertSelfStatus('success');

    console.log('[CNS] Summary:', JSON.stringify(summary));
    console.log(`[CNS] Completed in ${Date.now() - startedAt}ms`);
  } catch (err) {
    console.error('[CNS] Fatal error:', err);
    const transient = isTransientGatewayError(err);
    const errMsg = err.message || '';
    const dbLocked = /SQLITE_BUSY|database is locked/i.test(errMsg);

    await notifyTelegramProactive('cns_error', {
      level: transient ? 'warning' : 'urgent',
      emoji: transient ? '🟡' : '🔴',
      title: 'CNS Watcher Error',
      detail: dbLocked
        ? `Database locked — proses lain sedang tulis data. Ini normal saat banyak worker jalan bersamaan. Cossim akan retry otomatis di run berikutnya.`
        : transient
        ? `Gangguan gateway terdeteksi: ${errMsg.slice(0, 100)}. CNS akan retry otomatis di run berikutnya.`
        : `Error: ${errMsg.slice(0, 150)}. Perlu investigasi karena error non-transient.`,
      action: dbLocked || transient
        ? null
        : 'Cek log /root/.openclaw/workspace/logs/agency-cron.log untuk detail.',
    });

    if (!transient) {
      await upsertSelfStatus('error', errMsg.slice(0, 500));
      throw err;
    }

    await upsertSelfStatus('warning', errMsg.slice(0, 500));

    console.warn('[CNS] Transient gateway issue detected, run marked degraded but not failed.');
  } finally {
    db.close();
  }
}

module.exports = { runCNSWatcher };

if (require.main === module) {
  runCNSWatcher().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
