'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { runOwnerBrief, runClientWABrief } = require('./owner-brief');
const { runDailyClientBrief } = require('./daily-client-brief');
const { runStrategyActionQueue } = require('./pipeline-strategist');
const { sendAlert } = require('./middleware/alert');
const { ensureSystemEventsTable, emitSystemEvent, resolveSystemEvent } = require('./system-events');
const { jobStarted, jobCompleted } = require('./middleware/notify');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const TZ = 'Asia/Jakarta';

function openDb() {
  const db = new sqlite3.Database(DB_PATH);
  db.configure('busyTimeout', 15000);
  db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
  return db;
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function safeJsonStringify(value) {
  try {
    return JSON.stringify(value == null ? {} : value);
  } catch {
    return JSON.stringify({ serializationError: true });
  }
}

function getJakartaDateKey() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
}

function parseServiceList(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) {
      return parsed.map((svc) => String(svc || '').trim().toLowerCase()).filter(Boolean);
    }
  } catch {
    // fallback below
  }
  return String(raw || '')
    .split(',')
    .map((svc) => String(svc || '').trim().toLowerCase())
    .filter(Boolean);
}

function hasValidWATarget(rawPhone) {
  const normalized = String(rawPhone || '').replace(/[^0-9]/g, '');
  if (!normalized || normalized.length < 8) return false;
  if (/x/i.test(String(rawPhone || ''))) return false;
  return true;
}

async function runBriefingPreflight(db, mode, options = {}) {
  const forcedTestTo = String(options.testTo || '').replace(/[^0-9]/g, '');
  const clients = await dbAll(
    db,
    `SELECT client_id, domain, nama, layanan, telegram_chat_id
     FROM clients
     WHERE status = 'active'`
  );

  const evaluated = clients.map((client) => {
    const activeServices = parseServiceList(client.layanan);
    return {
      clientId: client.client_id,
      domain: client.domain,
      name: client.nama,
      activeServices,
      hasServices: activeServices.length > 0,
      hasValidTarget: forcedTestTo ? true : hasValidWATarget(client.telegram_chat_id),
    };
  });

  const withServices = evaluated.filter((client) => client.hasServices);
  const withValidTarget = evaluated.filter((client) => client.hasValidTarget);
  const eligibleClientBrief = evaluated.filter((client) => client.hasServices && client.hasValidTarget);
  const issues = [];

  if (evaluated.length === 0) {
    issues.push({
      code: 'no_active_clients',
      severity: 'critical',
      message: 'Tidak ada client active untuk briefing.',
    });
  }

  if (withServices.length === 0) {
    issues.push({
      code: 'no_active_services',
      severity: 'critical',
      message: 'Semua client active tidak memiliki layanan aktif untuk briefing.',
    });
  }

  if (eligibleClientBrief.length === 0) {
    issues.push({
      code: 'no_eligible_client_targets',
      severity: 'critical',
      message: forcedTestTo
        ? 'Tidak ada client eligible untuk briefing meski mode test aktif.'
        : 'Tidak ada target WA valid untuk client briefing (telegram_chat_id invalid/missing).',
    });
  }

  return {
    ok: issues.length === 0,
    mode,
    forcedTestTo: forcedTestTo || null,
    counts: {
      activeClients: evaluated.length,
      withServices: withServices.length,
      withValidTarget: withValidTarget.length,
      eligibleClientBrief: eligibleClientBrief.length,
    },
    issues,
  };
}

function classifyNoDataStatus(result, options = {}) {
  if (options.dryRun) return 'skipped_by_design';
  const sent = Number(result?.sent || 0);
  const failed = Number(result?.failed || 0);
  const skipped = Number(result?.skipped || 0);
  const noData = Number(result?.noData || 0);
  if (sent > 0) return 'sent';
  if (failed > 0) return 'failed';
  if (skipped > 0 || noData > 0) return 'skipped_by_error';
  return 'skipped_by_error';
}

function getBriefingDispatchSlaMinutes() {
  const raw = Number(process.env.OPENCLAW_BRIEFING_DISPATCH_SLA_MINUTES || 20);
  if (!Number.isFinite(raw)) return 20;
  return Math.max(1, Math.min(720, Math.round(raw)));
}

function getBriefingDeliverySlaMinutes() {
  const raw = Number(process.env.OPENCLAW_BRIEFING_DELIVERY_SLA_MINUTES || 45);
  if (!Number.isFinite(raw)) return 45;
  return Math.max(1, Math.min(720, Math.round(raw)));
}

async function ensureBriefingQueueTable(db) {
  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS briefing_dispatch_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      window_key TEXT NOT NULL,
      brief_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 2,
      payload_json TEXT,
      result_json TEXT,
      last_error TEXT,
      fallback_status TEXT,
      queued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      dispatched_at DATETIME,
      delivered_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      sent_at DATETIME,
      UNIQUE(window_key, brief_key)
    )`
  );

  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS briefing_dispatch_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      queue_id INTEGER,
      window_key TEXT NOT NULL,
      brief_key TEXT NOT NULL,
      channel TEXT NOT NULL,
      route TEXT NOT NULL DEFAULT 'primary',
      attempt_no INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL,
      target TEXT,
      summary TEXT,
      error_message TEXT,
      result_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`
  );
}

async function insertBriefingAuditEntry(db, entry) {
  await dbRun(
    db,
    `INSERT INTO briefing_dispatch_audit
     (queue_id, window_key, brief_key, channel, route, attempt_no, status, target, summary, error_message, result_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.queueId || null,
      entry.windowKey,
      entry.briefKey,
      entry.channel,
      entry.route || 'primary',
      Number(entry.attemptNo || 1),
      entry.status,
      entry.target || null,
      entry.summary || null,
      entry.errorMessage || null,
      safeJsonStringify(entry.result || {}),
    ]
  );
}

async function insertBriefingAuditEntries(db, entries = []) {
  for (const entry of entries) {
    await insertBriefingAuditEntry(db, entry);
  }
}

function buildBriefingJobs(mode, dateKey) {
  if (mode === 'morning') {
    return [
      {
        windowKey: `${dateKey}:morning`,
        briefKey: 'owner-morning',
        channel: 'telegram',
        payload: { mode: 'morning', target: 'owner' },
      },
      {
        windowKey: `${dateKey}:morning`,
        briefKey: 'client-morning',
        channel: 'whatsapp',
        payload: { mode: 'morning', target: 'client' },
      },
    ];
  }

  return [
    {
      windowKey: `${dateKey}:evening`,
      briefKey: 'owner-evening',
      channel: 'telegram',
      payload: { mode: 'evening', target: 'owner' },
    },
    {
      windowKey: `${dateKey}:evening`,
      briefKey: 'client-evening',
      channel: 'whatsapp',
      payload: { mode: 'evening', target: 'client', style: 'service-daily-brief' },
    },
  ];
}

async function enqueueBriefingJobs(db, mode, dateKey) {
  const jobs = buildBriefingJobs(mode, dateKey);
  let inserted = 0;

  for (const job of jobs) {
    const result = await dbRun(
      db,
      `INSERT OR IGNORE INTO briefing_dispatch_queue
       (window_key, brief_key, channel, status, payload_json, fallback_status, updated_at)
       VALUES (?, ?, ?, 'pending', ?, 'not-needed', CURRENT_TIMESTAMP)`,
      [job.windowKey, job.briefKey, job.channel, JSON.stringify(job.payload || {})]
    );
    if (Number(result.changes || 0) > 0) inserted += 1;
  }

  return { total: jobs.length, inserted };
}

async function ensureBriefingQueueColumns(db) {
  const cols = await dbAll(db, `PRAGMA table_info(briefing_dispatch_queue)`);
  const colSet = new Set(cols.map((c) => String(c.name || '').toLowerCase()));
  const alters = [];
  if (!colSet.has('queued_at')) alters.push(`ALTER TABLE briefing_dispatch_queue ADD COLUMN queued_at DATETIME`);
  if (!colSet.has('dispatched_at')) alters.push(`ALTER TABLE briefing_dispatch_queue ADD COLUMN dispatched_at DATETIME`);
  if (!colSet.has('delivered_at')) alters.push(`ALTER TABLE briefing_dispatch_queue ADD COLUMN delivered_at DATETIME`);
  for (const sql of alters) {
    try {
      await dbRun(db, sql);
    } catch (_) {
      // Ignore duplicate-column race from concurrent startup
    }
  }

  await dbRun(
    db,
    `UPDATE briefing_dispatch_queue
     SET queued_at = COALESCE(queued_at, created_at, CURRENT_TIMESTAMP)
     WHERE queued_at IS NULL`
  );

  await dbRun(
    db,
    `UPDATE briefing_dispatch_queue
     SET dispatched_at = COALESCE(dispatched_at, sent_at, updated_at, created_at),
         delivered_at = COALESCE(delivered_at, sent_at)
     WHERE status IN ('sent', 'partial')
       AND (dispatched_at IS NULL OR delivered_at IS NULL)`
  );
}

async function buildBriefingDeliveryProof(db, windowKey) {
  const slaDispatch = getBriefingDispatchSlaMinutes();
  const slaDelivery = getBriefingDeliverySlaMinutes();
  const row = await dbAll(
    db,
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN queued_at IS NOT NULL THEN 1 ELSE 0 END) AS queued,
       SUM(CASE WHEN dispatched_at IS NOT NULL THEN 1 ELSE 0 END) AS dispatched,
       SUM(CASE WHEN delivered_at IS NOT NULL THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN status IN ('sent','partial') AND delivered_at IS NULL THEN 1 ELSE 0 END) AS mismatch_healthy_vs_delivered,
       AVG(CASE WHEN queued_at IS NOT NULL AND dispatched_at IS NOT NULL
                THEN (julianday(dispatched_at) - julianday(queued_at)) * 24 * 60 END) AS avg_queue_to_dispatch_minutes,
       AVG(CASE WHEN queued_at IS NOT NULL AND delivered_at IS NOT NULL
                THEN (julianday(delivered_at) - julianday(queued_at)) * 24 * 60 END) AS avg_queue_to_delivery_minutes,
       SUM(CASE WHEN queued_at IS NOT NULL AND dispatched_at IS NOT NULL
                  AND ((julianday(dispatched_at) - julianday(queued_at)) * 24 * 60) > ?
                THEN 1 ELSE 0 END) AS dispatch_sla_breaches,
       SUM(CASE WHEN queued_at IS NOT NULL AND delivered_at IS NOT NULL
                  AND ((julianday(delivered_at) - julianday(queued_at)) * 24 * 60) > ?
                THEN 1 ELSE 0 END) AS delivery_sla_breaches
     FROM briefing_dispatch_queue
     WHERE window_key = ?`,
    [slaDispatch, slaDelivery, windowKey]
  );

  const stats = row[0] || {};
  return {
    windowKey,
    total: Number(stats.total || 0),
    queued: Number(stats.queued || 0),
    dispatched: Number(stats.dispatched || 0),
    delivered: Number(stats.delivered || 0),
    mismatchHealthyVsDelivered: Number(stats.mismatch_healthy_vs_delivered || 0),
    avgQueueToDispatchMinutes: Number(stats.avg_queue_to_dispatch_minutes || 0),
    avgQueueToDeliveryMinutes: Number(stats.avg_queue_to_delivery_minutes || 0),
    dispatchSlaBreaches: Number(stats.dispatch_sla_breaches || 0),
    deliverySlaBreaches: Number(stats.delivery_sla_breaches || 0),
    dispatchSlaMinutes: slaDispatch,
    deliverySlaMinutes: slaDelivery,
  };
}

function normalizeClientDomain(domain) {
  const raw = String(domain || '').trim().toLowerCase();
  if (!raw) return '';
  return raw
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function getClientDispatchRows(result) {
  return Array.isArray(result?.clients) ? result.clients : [];
}

function buildClientTargetLabel(result) {
  const rows = getClientDispatchRows(result);
  const domains = Array.from(new Set(
    rows
      .map((row) => normalizeClientDomain(row?.domain || row?.clientId || ''))
      .filter(Boolean)
  ));
  if (domains.length === 0) return 'active-clients';
  const preview = domains.slice(0, 4).join(',');
  return domains.length > 4 ? `${preview},+${domains.length - 4}` : preview;
}

async function getAdsBriefingDigestForClients(clientIds = []) {
  const uniqueClientIds = Array.from(new Set(
    (Array.isArray(clientIds) ? clientIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean)
  ));

  const digest = {
    rows: 0,
    winningCampaigns: 0,
    losingCampaigns: 0,
    recommendations: 0,
  };

  const db = openDb();
  try {
    const rows = uniqueClientIds.length > 0
      ? await dbAll(
        db,
        `SELECT client_id, brief_date, data_json
         FROM ads_briefing
         WHERE client_id IN (${uniqueClientIds.map(() => '?').join(',')})
         ORDER BY date(brief_date) DESC, id DESC`,
        uniqueClientIds
      )
      : [];

    digest.rows = rows.length;
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row?.data_json || '{}');
        digest.winningCampaigns += Array.isArray(parsed?.winning_campaigns) ? parsed.winning_campaigns.length : 0;
        digest.losingCampaigns += Array.isArray(parsed?.losing_campaigns) ? parsed.losing_campaigns.length : 0;
        digest.recommendations += Array.isArray(parsed?.recommendations) ? parsed.recommendations.length : 0;
      } catch {
        // Skip invalid JSON row without failing orchestration
      }
    }
    return digest;
  } catch {
    return digest;
  } finally {
    db.close();
  }
}

async function executeBriefingJob(job, options = {}) {
  const simulateFailure = String(options.simulateFailure || '').trim().toLowerCase();
  const shouldSimulateFailure = Boolean(simulateFailure)
    && ['all', String(job.brief_key || '').toLowerCase(), String(job.channel || '').toLowerCase()].includes(simulateFailure);

  if (shouldSimulateFailure) {
    throw new Error(`synthetic_failure:${job.brief_key}:${job.channel}`);
  }

  if (options.dryRun) {
    return {
      ok: true,
      dryRun: true,
      status: 'sent',
      retryable: false,
      result: { simulated: true, briefKey: job.brief_key },
      channelAttempts: [
        {
          channel: job.channel,
          route: 'primary',
          status: 'sent',
          target: job.payload_json || null,
          summary: `Dry-run simulated for ${job.brief_key}`,
          result: { simulated: true, briefKey: job.brief_key },
        },
      ],
    };
  }

  if (job.brief_key === 'owner-morning') {
    const result = await runOwnerBrief('morning', { testTelegramTo: options.testTelegramTo || '' });
    const status = result?.status === 'success'
      ? 'sent'
      : result?.status === 'no_data'
        ? 'skipped_by_error'
        : 'failed';
    return {
      ok: status !== 'failed',
      status,
      retryable: status === 'failed',
      result,
      channelAttempts: [
        {
          channel: 'telegram',
          route: 'primary',
          status,
          target: 'owner',
          summary: status === 'sent'
            ? 'Owner brief delivered via Telegram'
            : status === 'skipped_by_error'
              ? 'Owner brief skipped because no data was available (needs attention)'
              : 'Owner brief failed on Telegram',
          result,
        },
      ],
    };
  }
  if (job.brief_key === 'client-morning') {
    const result = await runClientWABrief('morning', {
      testTo: options.testTo || '',
      testTelegramTo: options.testTelegramTo || '',
    });
    const sent = Number(result?.sent || 0);
    const failed = Number(result?.failed || 0);
    const skipped = Number(result?.skipped || 0);
    const fallbackSent = Number(result?.fallback?.sent || 0);
    const delivered = sent + fallbackSent;
    const clientRows = getClientDispatchRows(result);
    const clientTarget = buildClientTargetLabel(result);
    const adsDigest = await getAdsBriefingDigestForClients(clientRows.map((row) => row?.clientId));
    const status = failed > 0
      ? (delivered > 0 ? 'partial' : 'failed')
      : (delivered > 0 ? 'sent' : classifyNoDataStatus(result, options));
    return {
      ok: status !== 'failed',
      status,
      retryable: status === 'failed',
      result: {
        ...result,
        adsDigest,
      },
      channelAttempts: [
        {
          channel: 'whatsapp',
          route: 'primary',
          status,
          target: clientTarget,
          summary: `Morning client brief via WhatsApp: waSent=${sent}, tgFallback=${fallbackSent}, failed=${failed}, skipped=${skipped}, domains=${clientTarget}, winning=${adsDigest.winningCampaigns}, losing=${adsDigest.losingCampaigns}, rec=${adsDigest.recommendations}`,
          errorMessage: failed > 0 ? `${failed} client brief delivery unresolved after fallback` : null,
          result: {
            ...result,
            adsDigest,
          },
        },
      ],
    };
  }
  if (job.brief_key === 'owner-evening') {
    const result = await runOwnerBrief('evening', { testTelegramTo: options.testTelegramTo || '' });
    const status = result?.status === 'success'
      ? 'sent'
      : result?.status === 'no_data'
        ? 'skipped_by_error'
        : 'failed';
    return {
      ok: status !== 'failed',
      status,
      retryable: status === 'failed',
      result,
      channelAttempts: [
        {
          channel: 'telegram',
          route: 'primary',
          status,
          target: 'owner',
          summary: status === 'sent'
            ? 'Owner brief delivered via Telegram'
            : status === 'skipped_by_error'
              ? 'Owner brief skipped because no data was available (needs attention)'
              : 'Owner brief failed on Telegram',
          result,
        },
      ],
    };
  }
  if (job.brief_key === 'client-evening') {
    // Sync commitments from executed strategies before evening report
    try {
      await syncCommitmentsForEveningBrief();
    } catch(e) { console.warn('[Briefing] Commitment sync failed:', e.message); }
    const result = await runDailyClientBrief({
      testTo: options.testTo || '',
      testTelegramTo: options.testTelegramTo || '',
    });
    const sent = Number(result?.sent || 0);
    const failed = Number(result?.failed || 0);
    const skipped = Number(result?.skipped || 0);
    const noData = Number(result?.noData || 0);
    const fallbackSent = Number(result?.fallback?.sent || 0);
    const delivered = sent + fallbackSent;
    const clientRows = getClientDispatchRows(result);
    const clientTarget = buildClientTargetLabel(result);
    const adsDigest = await getAdsBriefingDigestForClients(clientRows.map((row) => row?.clientId));
    const status = failed > 0
      ? (delivered > 0 ? 'partial' : 'failed')
      : (delivered > 0 ? 'sent' : classifyNoDataStatus(result, options));
    return {
      ok: status !== 'failed',
      status,
      retryable: status === 'failed',
      result: {
        ...result,
        adsDigest,
      },
      channelAttempts: [
        {
          channel: 'whatsapp',
          route: 'primary',
          status,
          target: clientTarget,
          summary: `Evening client brief via WhatsApp: waSent=${sent}, tgFallback=${fallbackSent}, failed=${failed}, skipped=${skipped}, noData=${noData}, domains=${clientTarget}, winning=${adsDigest.winningCampaigns}, losing=${adsDigest.losingCampaigns}, rec=${adsDigest.recommendations}`,
          errorMessage: failed > 0 ? `${failed} client brief delivery unresolved after fallback` : null,
          result: {
            ...result,
            adsDigest,
          },
        },
      ],
    };
  }

  throw new Error(`Unsupported brief job: ${job.brief_key}`);
}

async function fallbackOnFailure(job, errorMessage, options = {}) {
  if (options.dryRun || options.syntheticTest) return 'dry-run';
  try {
    await sendAlert(
      'WARNING',
      'BRIEFING_ORCHESTRATOR_FAILURE',
      'System',
      `Brief gagal: ${job.brief_key}`,
      `Window: ${job.window_key}`,
      String(errorMessage || 'unknown error').slice(0, 400)
    );
    return 'sent';
  } catch {
    return 'failed';
  }
}

function buildFallbackAuditEntry(job, attemptNo, reason, fallbackStatus) {
  return {
    queueId: job.id,
    windowKey: job.window_key,
    briefKey: job.brief_key,
    channel: 'telegram',
    route: 'fallback',
    attemptNo,
    status: fallbackStatus === 'sent' || fallbackStatus === 'dry-run' ? 'sent' : 'failed',
    target: 'owner',
    summary: `Fallback owner alert for ${job.brief_key}`,
    errorMessage: fallbackStatus === 'failed' ? String(reason || 'fallback failed').slice(0, 500) : null,
    result: {
      fallbackStatus,
      triggerChannel: job.channel,
      reason: String(reason || '').slice(0, 500),
    },
  };
}

async function syncCommitmentsForEveningBrief() {
  const commitmentModulePath = path.join(__dirname, 'daily-commitment-generator.js');
  if (!fs.existsSync(commitmentModulePath)) {
    throw new Error(`commitment_module_missing:${commitmentModulePath}`);
  }

  // Use absolute path so runtime cwd changes do not affect module resolution.
  const commitmentModule = require(commitmentModulePath);
  const syncAllCommitments = commitmentModule?.syncAllCommitments;
  if (typeof syncAllCommitments !== 'function') {
    throw new Error(`commitment_sync_export_missing:${commitmentModulePath}`);
  }

  const syncResult = await syncAllCommitments();
  if (!syncResult || syncResult.ok !== true) {
    throw new Error(`commitment_sync_unhealthy:${JSON.stringify(syncResult || {})}`);
  }

  return syncResult;
}

async function dispatchQueuedBriefings(db, mode, dateKey, options = {}) {
  const windowKey = `${dateKey}:${mode}`;
  const rows = await dbAll(
    db,
    `SELECT *
     FROM briefing_dispatch_queue
     WHERE window_key = ?
       AND status IN ('pending', 'failed')
       AND attempts < max_attempts
     ORDER BY id ASC`,
    [windowKey]
  );

  const summary = {
    windowKey,
    total: rows.length,
    sent: 0,
    partial: 0,
    skippedByDesign: 0,
    skippedByError: 0,
    skipped: 0,
    failed: 0,
    retried: 0,
    details: [],
  };

  for (const row of rows) {
    const attemptNo = Number(row.attempts || 0) + 1;
    await dbRun(
      db,
      `UPDATE briefing_dispatch_queue
       SET status = 'running',
           attempts = ?,
           dispatched_at = COALESCE(dispatched_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [attemptNo, row.id]
    );

    try {
      const execResult = await executeBriefingJob(row, options);
      const auditEntries = (execResult.channelAttempts || []).map((entry) => ({
        queueId: row.id,
        windowKey: row.window_key,
        briefKey: row.brief_key,
        attemptNo,
        ...entry,
      }));

      let fallbackStatus = 'not-needed';
      if (execResult.status === 'partial' || execResult.status === 'failed' || execResult.status === 'skipped_by_error') {
        fallbackStatus = await fallbackOnFailure(
          row,
          auditEntries.map((entry) => entry.errorMessage).filter(Boolean).join('; ') || `${row.brief_key} partial delivery`,
          options
        );
        const fallbackReason = execResult.status === 'failed'
          ? 'failed delivery detected'
          : execResult.status === 'partial'
            ? 'partial delivery detected'
            : 'skip classified as error';
        auditEntries.push(buildFallbackAuditEntry(row, attemptNo, fallbackReason, fallbackStatus));
      }

      await insertBriefingAuditEntries(db, auditEntries);

      await dbRun(
        db,
        `UPDATE briefing_dispatch_queue
         SET status = ?,
             result_json = ?,
             sent_at = CASE WHEN ? IN ('sent', 'partial', 'skipped', 'skipped_by_design', 'skipped_by_error') THEN CURRENT_TIMESTAMP ELSE sent_at END,
             delivered_at = CASE WHEN ? IN ('sent', 'partial') THEN CURRENT_TIMESTAMP ELSE delivered_at END,
             updated_at = CURRENT_TIMESTAMP,
             last_error = ?,
             fallback_status = ?
         WHERE id = ?`,
        [
          execResult.status,
          safeJsonStringify(execResult.result || {}),
          execResult.status,
          execResult.status,
          auditEntries.map((entry) => entry.errorMessage).filter(Boolean).join('; ').slice(0, 500) || null,
          fallbackStatus,
          row.id,
        ]
      );
      if (execResult.status === 'sent' || execResult.status === 'skipped' || execResult.status === 'skipped_by_design') {
        await resolveSystemEvent({ dedupeKey: `briefing:${row.window_key}:${row.brief_key}` }).catch(() => null);
      }
      if (execResult.status === 'partial') {
        await emitSystemEvent({
          eventType: 'briefing_dispatch_partial',
          severity: 'warning',
          source: 'briefing-orchestrator',
          cooldownMinutes: 30,
          dedupeKey: `briefing:${row.window_key}:${row.brief_key}`,
          payload: {
            windowKey: row.window_key,
            briefKey: row.brief_key,
            channel: row.channel,
            attempt: attemptNo,
            fallbackStatus,
            summary: `Briefing ${row.brief_key} terkirim parsial (${row.channel})`,
            result: execResult.result || {},
          },
        }).catch(() => null);
      }
      if (execResult.status === 'skipped_by_error') {
        await emitSystemEvent({
          eventType: 'briefing_dispatch_skipped_error',
          severity: 'warning',
          source: 'briefing-orchestrator',
          cooldownMinutes: 30,
          dedupeKey: `briefing:${row.window_key}:${row.brief_key}`,
          payload: {
            windowKey: row.window_key,
            briefKey: row.brief_key,
            channel: row.channel,
            attempt: attemptNo,
            fallbackStatus,
            summary: `Briefing ${row.brief_key} di-skip karena precondition/data issue`,
            result: execResult.result || {},
          },
        }).catch(() => null);
      }
      if (execResult.status === 'sent') summary.sent += 1;
      if (execResult.status === 'partial') summary.partial += 1;
      if (execResult.status === 'skipped_by_design') summary.skippedByDesign += 1;
      if (execResult.status === 'skipped_by_error') summary.skippedByError += 1;
      if (execResult.status === 'skipped') summary.skipped += 1;
      if (attemptNo > 1) summary.retried += 1;
      summary.details.push({ id: row.id, briefKey: row.brief_key, status: execResult.status, attempt: attemptNo, fallbackStatus });
    } catch (err) {
      const errorMessage = String(err?.message || err || 'dispatch failed');
      const fallbackStatus = await fallbackOnFailure(row, errorMessage, options);
      await insertBriefingAuditEntries(db, [
        {
          queueId: row.id,
          windowKey: row.window_key,
          briefKey: row.brief_key,
          channel: row.channel,
          route: 'primary',
          attemptNo,
          status: 'failed',
          target: row.channel === 'telegram' ? 'owner' : 'active-clients',
          summary: `Primary ${row.channel} dispatch failed for ${row.brief_key}`,
          errorMessage: errorMessage.slice(0, 500),
          result: { error: errorMessage.slice(0, 500) },
        },
        buildFallbackAuditEntry(row, attemptNo, errorMessage, fallbackStatus),
      ]);
      await emitSystemEvent({
        eventType: 'briefing_dispatch_failed',
        severity: 'critical',
        source: 'briefing-orchestrator',
        cooldownMinutes: 30,
        dedupeKey: `briefing:${row.window_key}:${row.brief_key}`,
        payload: {
          windowKey: row.window_key,
          briefKey: row.brief_key,
          channel: row.channel,
          attempt: attemptNo,
          maxAttempts: row.max_attempts,
          error: errorMessage,
          fallbackStatus,
          summary: `Briefing ${row.brief_key} gagal dikirim (${row.channel})`,
        },
      }).catch(() => null);
      const finalStatus = attemptNo >= Number(row.max_attempts || 2) ? 'failed' : 'pending';
      await dbRun(
        db,
        `UPDATE briefing_dispatch_queue
         SET status = ?,
             last_error = ?,
             fallback_status = ?,
             result_json = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [finalStatus, errorMessage.slice(0, 500), fallbackStatus, safeJsonStringify({ error: errorMessage.slice(0, 500) }), row.id]
      );
      summary.failed += 1;
      summary.details.push({ id: row.id, briefKey: row.brief_key, status: finalStatus, attempt: attemptNo, error: errorMessage.slice(0, 160) });
    }
  }

  summary.skipped = Number(summary.skippedByDesign || 0) + Number(summary.skippedByError || 0);
  return summary;
}

async function runBriefingOrchestrator(options = {}) {
  const db = openDb();
  const mode = String(options.mode || 'morning').toLowerCase() === 'evening' ? 'evening' : 'morning';
  const baseDateKey = String(options.dateKey || getJakartaDateKey());
  const dateKey = options.dryRun ? `${baseDateKey}-dryrun` : baseDateKey;
  const preRunEnabledByEnv = String(process.env.BRIEFING_PRERUN_ENABLED || '').trim() === '1';
  const shouldRunPreRun = !options.dryRun && !options.dispatchOnly && (Boolean(options.forcePreRun) || preRunEnabledByEnv);
  const shouldRunPreflight = !options.dryRun;

  await jobStarted('BRIEFING', 'System', mode);

  try {
    await ensureBriefingQueueTable(db);
    await ensureBriefingQueueColumns(db);
    await ensureSystemEventsTable();

    // Jalankan eksekusi action queue dulu agar brief memuat progres terbaru.
    let preRun = { executed: false, ok: true, note: 'skipped' };
    if (shouldRunPreRun) {
      try {
        const preRunResult = await runStrategyActionQueue();
        preRun = {
          executed: true,
          ok: true,
          note: 'strategy_action_queue_executed',
          result: preRunResult || null,
        };
      } catch (preErr) {
        preRun = {
          executed: true,
          ok: false,
          note: String(preErr?.message || 'pre-run failed').slice(0, 300),
        };
      }
    } else if (!options.dryRun && !options.dispatchOnly) {
      preRun = {
        executed: false,
        ok: true,
        note: 'skipped-by-default-enable-with-force-prerun-or-BRIEFING_PRERUN_ENABLED=1',
      };
    }

    let preflight = {
      ok: true,
      mode,
      skipped: true,
      reason: options.dryRun ? 'dry-run' : 'not-evaluated',
    };

    if (shouldRunPreflight) {
      preflight = await runBriefingPreflight(db, mode, options);
      if (!preflight.ok) {
        const issueText = (preflight.issues || [])
          .map((issue) => `${issue.code}:${issue.message}`)
          .join(' | ')
          .slice(0, 500);

        await sendAlert(
          'WARNING',
          'BRIEFING_PRERUN_FAILED',
          'System',
          `Preflight briefing ${mode} gagal. Dispatch dibatalkan.`,
          `counts=${safeJsonStringify(preflight.counts)} | issues=${issueText}`,
          'Perbaiki layanan aktif, target WA, atau konfigurasi client sebelum jadwal berikutnya.'
        ).catch(() => null);

        await emitSystemEvent({
          eventType: 'briefing_preflight_failed',
          severity: 'warning',
          source: 'briefing-orchestrator',
          cooldownMinutes: 30,
          dedupeKey: `briefing-preflight:${dateKey}:${mode}`,
          payload: {
            mode,
            dateKey,
            preflight,
            summary: `Preflight briefing ${mode} gagal dan dispatch dibatalkan`,
          },
        }).catch(() => null);

        return {
          ok: false,
          mode,
          dateKey: baseDateKey,
          queueDateKey: dateKey,
          dryRun: Boolean(options.dryRun),
          blocked: true,
          preRun,
          preflight,
          enqueue: { total: 0, inserted: 0 },
          dispatch: {
            windowKey: `${dateKey}:${mode}`,
            total: 0,
            sent: 0,
            partial: 0,
            skippedByDesign: 0,
            skippedByError: 0,
            skipped: 0,
            failed: 0,
            retried: 0,
            details: [],
          },
        };
      }
    }

    const enqueue = options.dispatchOnly ? { total: 0, inserted: 0 } : await enqueueBriefingJobs(db, mode, dateKey);
    const dispatch = await dispatchQueuedBriefings(db, mode, dateKey, options);
    const deliveryProof = await buildBriefingDeliveryProof(db, dispatch.windowKey);

    if (!options.dryRun && (deliveryProof.dispatchSlaBreaches > 0 || deliveryProof.deliverySlaBreaches > 0 || deliveryProof.mismatchHealthyVsDelivered > 0)) {
      await sendAlert(
        'WARNING',
        'BRIEFING_DELIVERY_SLA_BREACH',
        'System',
        `SLA delivery briefing ${mode} terlampaui pada ${dispatch.windowKey}`,
        `dispatch_breach=${deliveryProof.dispatchSlaBreaches}, delivery_breach=${deliveryProof.deliverySlaBreaches}, mismatch=${deliveryProof.mismatchHealthyVsDelivered}, avg_dispatch_min=${deliveryProof.avgQueueToDispatchMinutes.toFixed(2)}, avg_delivery_min=${deliveryProof.avgQueueToDeliveryMinutes.toFixed(2)}`,
        'Cek queue orchestrator dan jalur dispatcher untuk memastikan brief benar-benar delivered.'
      ).catch(() => null);
    }

    return {
      ok: true,
      mode,
      dateKey: baseDateKey,
      queueDateKey: dateKey,
      dryRun: Boolean(options.dryRun),
      preRun,
      preflight,
      enqueue,
      dispatch,
      deliveryProof,
    };
  } catch (err) {
    await jobCompleted('BRIEFING', 'System', `Failed: ${err.message}`);
    throw err;
  } finally {
    if (db && !db._isClosed) {
      await jobCompleted('BRIEFING', 'System', `Mode: ${mode}`);
    }
    db.close();
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const modeIdx = args.indexOf('--mode');
  const testToIdx = args.indexOf('--test-to');
  const testTelegramIdx = args.indexOf('--test-telegram');
  const simulateFailureIdx = args.indexOf('--simulate-failure');
  const mode = modeIdx >= 0 ? args[modeIdx + 1] : 'morning';
  const testTo = testToIdx >= 0 ? args[testToIdx + 1] : '';
  const testTelegramTo = testTelegramIdx >= 0 ? args[testTelegramIdx + 1] : '';
  const simulateFailure = simulateFailureIdx >= 0 ? args[simulateFailureIdx + 1] : '';
  const dryRun = args.includes('--dry-run');
  const dispatchOnly = args.includes('--dispatch-only');
  const syntheticTest = args.includes('--synthetic-test');

  runBriefingOrchestrator({ mode, testTo, testTelegramTo, dryRun, dispatchOnly, simulateFailure, syntheticTest })
    .then((result) => {
      console.log('[briefing-orchestrator] done:', JSON.stringify(result));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[briefing-orchestrator] failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  ensureBriefingQueueTable,
  enqueueBriefingJobs,
  dispatchQueuedBriefings,
  runBriefingOrchestrator,
};