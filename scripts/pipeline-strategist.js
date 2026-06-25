// scripts/pipeline-strategist.js
// Cross-channel strategist pipeline with minimal-LLM approach.

const path = require('path');
const fs = require('fs');
const WORKSPACE = '/root/.openclaw/workspace';

const sqlite3 = require('sqlite3').verbose();
const { ensureDecisionAuditTable, logDecisionAudit } = require('./middleware/decision-audit');
const { ensureSystemEventsTable, emitSystemEvent, resolveSystemEvent } = require('./system-events');
const { choosePhaseAwareBiddingPlan } = require('./phase-aware-bidding');
const { onStrategyEvent } = require('./strategy-logger');
const { callGeminiStrategy, callGeminiFast } = require('./middleware/gemini-strategist');
const { getReleventContext } = require('./middleware/auto-context');
const { sendAlert } = require('./middleware/alert');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row || null);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows || []);
    });
  });
}

function parseServices(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
}

function normalizeServiceName(service) {
  const value = String(service || '').trim().toLowerCase();
  if (!value) return '';
  if (['google_ads', 'googleads', 'ads'].includes(value)) return 'google-ads';
  if (['meta_ads', 'metaads', 'meta'].includes(value)) return 'meta-ads';
  if (['search-console', 'search_console'].includes(value)) return 'gsc';
  if (value === 'backlinks') return 'backlink';
  return value;
}

function getWindowStartIso(reportType) {
  const now = new Date();
  if (reportType === 'onboarding') {
    return new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (reportType === 'weekly') {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (reportType === 'monthly') {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  return new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
}

function getStrategyFreshnessThresholdHours() {
  const raw = Number(process.env.OPENCLAW_STRATEGY_MAX_STALE_HOURS || 6);
  if (!Number.isFinite(raw)) return 6;
  return Math.max(1, raw);
}

function parseDbDatetime(value) {
  if (!value) return null;
  const text = String(value || '').trim();
  if (!text) return null;
  const parsed = new Date(text.includes('T') ? text : `${text.replace(' ', 'T')}Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function toLagHours(dateObj) {
  if (!dateObj) return null;
  return Number(((Date.now() - dateObj.getTime()) / 3600000).toFixed(2));
}

function getFreshnessSource(service) {
  if (service === 'google-ads') {
    return {
      sql: `SELECT MAX(datetime(timestamp)) AS latest_at
            FROM ads_snapshots
            WHERE client_id = ? AND platform IN ('google_ads', 'google-ads')`,
      params: (clientId) => [clientId],
    };
  }

  if (service === 'meta-ads') {
    return {
      sql: `SELECT MAX(datetime(timestamp)) AS latest_at
            FROM ads_snapshots
            WHERE client_id = ? AND platform IN ('meta_ads', 'meta-ads', 'meta', 'facebook_ads')`,
      params: (clientId) => [clientId],
    };
  }

  if (service === 'analytics') {
    return {
      sql: `SELECT MAX(datetime(created_at)) AS latest_at
            FROM daily_funnel_audit
            WHERE client_id = ?`,
      params: (clientId) => [clientId],
    };
  }

  if (service === 'gsc' || service === 'seo') {
    return {
      sql: `SELECT MAX(datetime(COALESCE(published_at, created_at))) AS latest_at
            FROM keywords
            WHERE client_id = ?`,
      params: (clientId) => [clientId],
    };
  }

  if (service === 'backlink') {
    return {
      sql: `SELECT MAX(datetime(COALESCE(last_verified_at, submitted_at))) AS latest_at
            FROM backlink_submissions
            WHERE client_id = ?`,
      params: (clientId) => [clientId],
    };
  }

  return null;
}

async function evaluateStrategyDataFreshness(clientId, services = [], thresholdHours = getStrategyFreshnessThresholdHours()) {
  const uniqueServices = [...new Set((services || []).map((svc) => normalizeServiceName(svc)).filter(Boolean))];
  const checks = [];
  for (const service of uniqueServices) {
    const source = getFreshnessSource(service);
    if (!source) continue;
    const row = await dbGet(source.sql, source.params(clientId));
    const latest = parseDbDatetime(row?.latest_at);
    const lagHours = toLagHours(latest);
    const missing = !latest;
    const stale = missing || (lagHours !== null && lagHours > thresholdHours);
    checks.push({
      service,
      latestAt: latest ? latest.toISOString() : null,
      lagHours,
      stale,
      reason: missing
        ? 'no-source-data'
        : (lagHours > thresholdHours ? `lag-exceeds-${thresholdHours}h` : 'ok'),
    });
  }

  return {
    ok: checks.every((c) => !c.stale),
    thresholdHours,
    checks,
    staleChecks: checks.filter((c) => c.stale),
  };
}

function safeNumber(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) ? n : 0;
}

function parseJsonSafe(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  const raw = String(value || '').trim();
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function normalizeClientObjectives(client = {}) {
  const goalsRaw = parseJsonSafe(client.conversion_goals, []);
  const goals = Array.isArray(goalsRaw)
    ? goalsRaw.map((g) => String(g || '').trim()).filter(Boolean)
    : Object.keys(goalsRaw || {}).filter(Boolean);

  const kpiTargets = parseJsonSafe(client.kpi_targets, {});
  const targetConversions = safeNumber(
    kpiTargets.target_conversions ||
    kpiTargets.monthly_conversions ||
    kpiTargets.conversions ||
    0
  );
  const targetCPA = safeNumber(
    kpiTargets.target_cpa ||
    kpiTargets.cpa ||
    0
  );
  const targetROAS = safeNumber(
    kpiTargets.target_roas ||
    kpiTargets.roas ||
    0
  );

  return {
    goals,
    targetConversions,
    targetCPA,
    targetROAS,
    hasTargets: targetConversions > 0 || targetCPA > 0 || targetROAS > 0,
  };
}

function classifyActionRisk(row = {}) {
  const actionArea = String(row.actionArea || row.action_area || '').toLowerCase();
  const recommendation = String(row.recommendation || '').toLowerCase();
  const highRiskSignals = [
    'pause', 'delete', 'remove', 'stop/limit', 'budget', 'target cpa', 'target roas',
    'exclude',
  ];
  const mediumRiskSignals = ['bid', 'bidding', 'negative keyword', 'cta', 'landing', 'headline', 'offer', 'indexing', 'backlink'];

  if (highRiskSignals.some((signal) => recommendation.includes(signal))) {
    return 'high';
  }

  if (actionArea.includes('meta ads')) {
    return 'high';
  }

  if (actionArea.includes('google ads') && recommendation.includes('budget')) {
    return 'high';
  }

  if (mediumRiskSignals.some((signal) => recommendation.includes(signal))) {
    return 'medium';
  }

  return 'low';
}

function buildRollbackNote(row = {}) {
  const recommendation = String(row.recommendation || '').toLowerCase();
  const riskLevel = classifyActionRisk(row);
  if (riskLevel !== 'high') {
    return 'Rollback cukup dengan revert status action dan review hasil worker sebelum run berikutnya.';
  }

  if (recommendation.includes('negative keyword')) {
    return 'Rollback high-risk: hapus negative keyword yang diterapkan, sync ulang term prioritas, lalu review query intent sebelum apply ulang.';
  }
  if (recommendation.includes('pause') || recommendation.includes('adset') || recommendation.includes('campaign')) {
    return 'Rollback high-risk: aktifkan kembali campaign/adset terdampak, cek budget delivery, dan bandingkan performa 24 jam sebelum/sesudah.';
  }
  if (recommendation.includes('bid') || recommendation.includes('target cpa') || recommendation.includes('target roas') || recommendation.includes('bidding')) {
    return 'Rollback high-risk: kembalikan bidding strategy ke setting sebelumnya, validasi learning phase, dan monitor CPA/volume 24 jam.';
  }

  return 'Rollback high-risk: pulihkan konfigurasi terakhir yang stabil, cek audit log perubahan, dan lakukan review manual sebelum action diulang.';
}

function isBudgetChangeRecommendation(text = '') {
  const normalized = String(text || '').toLowerCase();
  if (!normalized) return false;
  // Guardrails that explicitly prohibit budget changes must not be treated as budget-change actions.
  if (
    normalized.includes('no-budget-change') ||
    normalized.includes('tanpa menaikkan budget') ||
    normalized.includes('tanpa ubah budget') ||
    normalized.includes('tanpa mengubah budget')
  ) {
    return false;
  }
  const signals = [
    'budget',
    'anggaran',
    'scale budget',
    'naikkan budget',
    'turunkan budget',
    'increase budget',
    'decrease budget',
    'redistribusi budget',
    'reallocate budget',
    'alokasi budget',
  ];
  return signals.some((signal) => normalized.includes(signal));
}

function isDestructiveRecommendation(text = '') {
  const normalized = String(text || '').toLowerCase();
  if (!normalized) return false;
  const signals = [
    'pause',
    'delete',
    'remove',
    'stop/limit',
    'matikan',
    'hentikan',
  ];
  return signals.some((signal) => normalized.includes(signal));
}

function getAutoApproveMinConfidence() {
  const raw = Number(process.env.OPENCLAW_AUTO_APPROVE_MIN_CONFIDENCE || 0.65);
  if (!Number.isFinite(raw)) return 0.65;
  return Math.max(0, Math.min(1, raw));
}

function getActionRetryMaxAttempts() {
  const raw = Number(process.env.OPENCLAW_ACTION_RETRY_MAX_ATTEMPTS || 3);
  if (!Number.isFinite(raw)) return 3;
  return Math.max(1, Math.min(5, Math.round(raw)));
}

function getActionRetryBaseDelayMs() {
  const raw = Number(process.env.OPENCLAW_ACTION_RETRY_BASE_DELAY_MS || 1500);
  if (!Number.isFinite(raw)) return 1500;
  return Math.max(250, Math.min(30000, Math.round(raw)));
}

function getActionRetryMaxDelayMs() {
  const raw = Number(process.env.OPENCLAW_ACTION_RETRY_MAX_DELAY_MS || 12000);
  if (!Number.isFinite(raw)) return 12000;
  return Math.max(500, Math.min(120000, Math.round(raw)));
}

function getActionDeadLetterMaxFailures() {
  const raw = Number(process.env.OPENCLAW_ACTION_DLQ_MAX_FAILURES || 3);
  if (!Number.isFinite(raw)) return 3;
  return Math.max(1, Math.min(20, Math.round(raw)));
}

function getActionFailedRequeueMinutes() {
  const raw = Number(process.env.OPENCLAW_ACTION_FAILED_REQUEUE_MINUTES || 30);
  if (!Number.isFinite(raw)) return 30;
  return Math.max(1, Math.min(24 * 60, Math.round(raw)));
}

function getActionDeadLetterCooldownMinutes() {
  const raw = Number(process.env.OPENCLAW_ACTION_DLQ_ALERT_COOLDOWN_MINUTES || 180);
  if (!Number.isFinite(raw)) return 180;
  return Math.max(5, Math.min(24 * 60, Math.round(raw)));
}

function getStrategyDispatchSlaMinutes() {
  const raw = Number(process.env.OPENCLAW_STRATEGY_DISPATCH_SLA_MINUTES || 120);
  if (!Number.isFinite(raw)) return 120;
  return Math.max(1, Math.min(7 * 24 * 60, Math.round(raw)));
}

function getStrategyDeliverySlaMinutes() {
  const raw = Number(process.env.OPENCLAW_STRATEGY_DELIVERY_SLA_MINUTES || 360);
  if (!Number.isFinite(raw)) return 360;
  return Math.max(1, Math.min(7 * 24 * 60, Math.round(raw)));
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms || 0))));
}

function parseErrorStatusCode(err) {
  const direct = Number(err?.statusCode || err?.status || err?.codeNumber || err?.response?.status || err?.response?.statusCode);
  if (Number.isFinite(direct) && direct > 0) return direct;

  const msg = String(err?.message || err || '');
  const match = msg.match(/\b(408|409|423|425|429|500|502|503|504)\b/);
  if (match) return Number(match[1]);
  return null;
}

function classifyExecutionError(err) {
  const rawCode = String(err?.code || '').toUpperCase();
  const statusCode = parseErrorStatusCode(err);
  const message = String(err?.message || err || '').toLowerCase();

  const transientCodes = new Set(['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND', 'ESOCKETTIMEDOUT', 'ECONNREFUSED']);
  const transientStatuses = new Set([408, 409, 423, 425, 429, 500, 502, 503, 504]);
  const transientSignals = [
    'timeout',
    'temporar',
    'rate limit',
    'too many requests',
    'network',
    'socket hang up',
    'service unavailable',
    'connection reset',
    'try again',
    'resource exhausted',
  ];

  if (transientCodes.has(rawCode)) return { errorType: 'transient', statusCode };
  if (statusCode !== null && transientStatuses.has(statusCode)) return { errorType: 'transient', statusCode };
  if (transientSignals.some((signal) => message.includes(signal))) return { errorType: 'transient', statusCode };
  return { errorType: 'permanent', statusCode };
}

const ACTION_STATUS_TRANSITIONS = Object.freeze({
  proposed: new Set(['running', 'rejected', 'dead_letter', 'rolled_back']),
  running: new Set(['proposed', 'done', 'failed', 'dead_letter', 'rolled_back']),
  failed: new Set(['running', 'dead_letter', 'rolled_back']),
  done: new Set(['rolled_back']),
  rejected: new Set(['proposed']),
  dead_letter: new Set(['proposed', 'rolled_back']),
  rolled_back: new Set(['proposed']),
});

const APPROVAL_STATUS_TRANSITIONS = Object.freeze({
  pending: new Set(['approved', 'rejected']),
  approved: new Set(['pending']),
  rejected: new Set(['pending']),
});

function isAllowedActionStatusTransition(fromStatus, toStatus) {
  const from = String(fromStatus || '').toLowerCase();
  const to = String(toStatus || '').toLowerCase();
  if (!from || !to || from === to) return true;
  const allowed = ACTION_STATUS_TRANSITIONS[from];
  return Boolean(allowed && allowed.has(to));
}

function assertActionStatusTransition(fromStatus, toStatus, context = '') {
  if (!isAllowedActionStatusTransition(fromStatus, toStatus)) {
    const detail = context ? ` (${context})` : '';
    throw new Error(`Invalid action status transition ${fromStatus} -> ${toStatus}${detail}`);
  }
}

function assertApprovalStatusTransition(fromStatus, toStatus, context = '') {
  const from = String(fromStatus || '').toLowerCase();
  const to = String(toStatus || '').toLowerCase();
  if (!from || !to || from === to) return;
  const allowed = APPROVAL_STATUS_TRANSITIONS[from];
  if (!allowed || !allowed.has(to)) {
    const detail = context ? ` (${context})` : '';
    throw new Error(`Invalid approval status transition ${fromStatus} -> ${toStatus}${detail}`);
  }
}

function getRollbackExecutionLimit() {
  const raw = Number(process.env.OPENCLAW_ROLLBACK_EXEC_LIMIT || 5);
  if (!Number.isFinite(raw)) return 5;
  return Math.max(1, Math.min(50, Math.round(raw)));
}

function inferRollbackType(action = {}) {
  const text = `${action.action_area || ''} ${action.recommendation || ''}`.toLowerCase();
  if (/negative keyword|exclude|exclusion/.test(text)) return 'negative_keyword_remove';
  if (/bid|bidding|target cpa|target roas/.test(text)) return 'bidding_restore';
  if (/pause|stop|limit|campaign|ad group|adset/.test(text)) return 'campaign_resume';
  return 'generic_revert';
}

function isRollbackEligibleAction(action = {}) {
  const actionArea = String(action.action_area || action.actionArea || '').toLowerCase();
  const delegatedWorker = String(action.delegated_worker || action.delegatedWorker || '').toLowerCase();
  const status = String(action.status || '').toLowerCase();
  const approvalStatus = String(action.approval_status || '').toLowerCase();
  const recommendation = String(action.recommendation || '').toLowerCase();

  const areaEligible = actionArea.includes('google ads') || delegatedWorker.includes('ads-');
  const stateEligible = ['done', 'failed', 'dead_letter'].includes(status);
  const approvalEligible = ['approved', 'rejected', 'pending'].includes(approvalStatus);
  const recommendationEligible = /budget|bid|bidding|negative keyword|exclude|pause|stop|campaign|ad group|adset|roas|cpa/.test(recommendation);

  return areaEligible && stateEligible && approvalEligible && recommendationEligible;
}

function buildRollbackRecommendation(action = {}) {
  const rollbackType = inferRollbackType(action);
  const base = String(action.recommendation || '').slice(0, 220);
  if (rollbackType === 'negative_keyword_remove') {
    return `[ROLLBACK] Revert negative keyword/exclusion changes from action #${action.id}. Source: ${base}`;
  }
  if (rollbackType === 'bidding_restore') {
    return `[ROLLBACK] Restore previous bidding/target settings from action #${action.id}. Source: ${base}`;
  }
  if (rollbackType === 'campaign_resume') {
    return `[ROLLBACK] Resume paused/limited campaign entities from action #${action.id}. Source: ${base}`;
  }
  return `[ROLLBACK] Revert change set from action #${action.id}. Source: ${base}`;
}

function buildRollbackBeforeSnapshot(action = {}) {
  return {
    actionId: Number(action.id || 0),
    clientId: String(action.client_id || ''),
    reportType: String(action.report_type || ''),
    actionArea: String(action.action_area || ''),
    delegatedWorker: String(action.delegated_worker || ''),
    status: String(action.status || ''),
    approvalStatus: String(action.approval_status || ''),
    recommendation: String(action.recommendation || ''),
    lastResult: String(action.last_result || ''),
    updatedAt: String(action.updated_at || ''),
  };
}

async function ensureRollbackJobsTable() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS strategy_rollback_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action_id INTEGER NOT NULL,
      client_id TEXT NOT NULL,
      report_type TEXT,
      rollback_type TEXT NOT NULL,
      reason TEXT,
      rollback_payload_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending_approval',
      approved_by_chat_id TEXT,
      approval_note TEXT,
      rollback_action_id INTEGER,
      execution_result TEXT,
      error_message TEXT,
      before_snapshot_json TEXT,
      after_snapshot_json TEXT,
      requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      approved_at DATETIME,
      executed_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(action_id, status),
      FOREIGN KEY(action_id) REFERENCES strategy_action_queue(id),
      FOREIGN KEY(rollback_action_id) REFERENCES strategy_action_queue(id),
      FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )
  `);
}

async function createRollbackJob(actionId, options = {}) {
  await ensureStrategistTables();
  await ensureRollbackJobsTable();

  const id = Number(actionId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('Invalid action id for rollback');

  const action = await dbGet(
    `SELECT * FROM strategy_action_queue WHERE id = ? LIMIT 1`,
    [id]
  );
  if (!action) throw new Error(`Action not found: ${id}`);
  if (!isRollbackEligibleAction(action)) {
    throw new Error(`Action ${id} is not eligible for automated rollback`);
  }

  const existing = await dbGet(
    `SELECT id, status
     FROM strategy_rollback_jobs
     WHERE action_id = ?
       AND status IN ('pending_approval', 'approved', 'running')
     ORDER BY id DESC
     LIMIT 1`,
    [id]
  );
  if (existing?.id) {
    throw new Error(`Rollback job already active for action ${id} (job=${existing.id}, status=${existing.status})`);
  }

  const rollbackType = inferRollbackType(action);
  const payload = {
    rollbackType,
    rollbackRecommendation: buildRollbackRecommendation(action),
    originalActionId: id,
    delegatedWorker: action.delegated_worker,
  };
  const reason = String(options.reason || buildRollbackNote(action)).slice(0, 500);
  const beforeSnapshot = buildRollbackBeforeSnapshot(action);

  const insert = await dbRun(
    `INSERT INTO strategy_rollback_jobs
     (action_id, client_id, report_type, rollback_type, reason, rollback_payload_json,
      status, before_snapshot_json, requested_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending_approval', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [
      id,
      String(action.client_id || ''),
      String(action.report_type || ''),
      rollbackType,
      reason,
      JSON.stringify(payload),
      JSON.stringify(beforeSnapshot),
    ]
  );

  await logStrategyActionAudit({
    actionId: id,
    clientId: action.client_id,
    reportType: action.report_type,
    eventType: 'rollback_requested',
    riskLevel: classifyActionRisk(action),
    rollbackNote: buildRollbackNote(action),
    statusBefore: action.status,
    statusAfter: action.status,
    approvalBefore: action.approval_status,
    approvalAfter: action.approval_status,
    delegatedWorker: action.delegated_worker,
    recommendation: action.recommendation,
    note: `Rollback job #${insert.lastID} requested: ${reason}`,
    actorChatId: String(options.requestedByChatId || ''),
  });

  return dbGet(`SELECT * FROM strategy_rollback_jobs WHERE id = ?`, [insert.lastID]);
}

async function markRollbackJobApproval(jobId, status, approvedByChatId = '', note = '') {
  await ensureStrategistTables();
  await ensureRollbackJobsTable();

  const id = Number(jobId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('Invalid rollback job id');
  if (!['approved', 'rejected'].includes(String(status || ''))) {
    throw new Error('Invalid rollback approval status');
  }

  const job = await dbGet(`SELECT * FROM strategy_rollback_jobs WHERE id = ? LIMIT 1`, [id]);
  if (!job) throw new Error(`Rollback job not found: ${id}`);
  if (String(job.status || '') !== 'pending_approval') {
    throw new Error(`Rollback job ${id} is already ${job.status}`);
  }

  await dbRun(
    `UPDATE strategy_rollback_jobs
     SET status = ?,
         approved_by_chat_id = ?,
         approval_note = ?,
         approved_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND status = 'pending_approval'`,
    [String(status), String(approvedByChatId || ''), String(note || ''), id]
  );

  const action = await dbGet(`SELECT * FROM strategy_action_queue WHERE id = ? LIMIT 1`, [Number(job.action_id)]);
  if (action) {
    await logStrategyActionAudit({
      actionId: Number(action.id),
      clientId: action.client_id,
      reportType: action.report_type,
      eventType: status === 'approved' ? 'rollback_approved' : 'rollback_rejected',
      riskLevel: classifyActionRisk(action),
      rollbackNote: buildRollbackNote(action),
      statusBefore: action.status,
      statusAfter: action.status,
      approvalBefore: action.approval_status,
      approvalAfter: action.approval_status,
      delegatedWorker: action.delegated_worker,
      recommendation: action.recommendation,
      note: `Rollback job #${id} ${status}`,
      actorChatId: String(approvedByChatId || ''),
    });
  }

  return dbGet(`SELECT * FROM strategy_rollback_jobs WHERE id = ?`, [id]);
}

async function executeApprovedRollbackJobs(options = {}) {
  await ensureStrategistTables();
  await ensureRollbackJobsTable();

  const limit = Math.max(1, Number(options.limit || getRollbackExecutionLimit()));
  const jobs = await dbAll(
    `SELECT * FROM strategy_rollback_jobs
     WHERE status = 'approved'
     ORDER BY approved_at ASC, id ASC
     LIMIT ?`,
    [limit]
  );

  const summary = {
    total: jobs.length,
    done: 0,
    failed: 0,
    skipped: 0,
    details: [],
  };

  for (const job of jobs) {
    try {
      const action = await dbGet(
        `SELECT * FROM strategy_action_queue WHERE id = ? LIMIT 1`,
        [Number(job.action_id)]
      );
      if (!action) {
        await dbRun(
          `UPDATE strategy_rollback_jobs
           SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [`Action ${job.action_id} not found`, job.id]
        );
        summary.failed += 1;
        summary.details.push({ jobId: job.id, actionId: job.action_id, status: 'failed', error: 'action-not-found' });
        continue;
      }

      if (!isRollbackEligibleAction(action)) {
        await dbRun(
          `UPDATE strategy_rollback_jobs
           SET status = 'rejected', error_message = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [`Action ${job.action_id} no longer eligible for rollback`, job.id]
        );
        summary.skipped += 1;
        summary.details.push({ jobId: job.id, actionId: job.action_id, status: 'skipped', reason: 'not-eligible' });
        continue;
      }

      await dbRun(
        `UPDATE strategy_rollback_jobs
         SET status = 'running', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'approved'`,
        [job.id]
      );

      const payload = (() => {
        try { return JSON.parse(String(job.rollback_payload_json || '{}')); } catch { return {}; }
      })();

      const rollbackRecommendation = String(payload.rollbackRecommendation || buildRollbackRecommendation(action));
      const insert = await dbRun(
        `INSERT INTO strategy_action_queue
         (snapshot_id, client_id, report_type, action_area, priority, recommendation,
          delegated_worker, expected_outcome, primary_metric, status, approval_status,
          approval_requested_at, approved_at, approval_note, queued_at, updated_at, division)
         VALUES (?, ?, 'rollback', ?, 'high', ?, ?, ?, ?, 'proposed', 'approved',
                 CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, COALESCE(?, 'bi'))`,
        [
          Number(action.snapshot_id || 0),
          String(action.client_id),
          String(action.action_area || 'Google Ads'),
          rollbackRecommendation,
          String(action.delegated_worker || 'Ads-Patrol'),
          'rollback/recovery execution',
          String(action.primary_metric || ''),
          `rollback_job:${job.id};source_action:${action.id}`,
          String(action.division || 'bi'),
        ]
      );
      const rollbackActionId = Number(insert.lastID);

      const rollbackAction = await dbGet(
        `SELECT id, client_id, action_area, delegated_worker, recommendation
         FROM strategy_action_queue WHERE id = ? LIMIT 1`,
        [rollbackActionId]
      );

      const execResult = await executeDelegatedWorker({
        clientId: rollbackAction.client_id,
        delegatedWorker: rollbackAction.delegated_worker,
        rows: [rollbackAction],
      });

      const normalized = normalizeExecutionResult(execResult, [rollbackAction]);
      const rowExec = normalized.byId.get(Number(rollbackAction.id));
      const success = Boolean(rowExec ? rowExec.success : String(normalized.summary || '').trim().length > 0);
      const rowOutput = rowExec ? String(rowExec.output || rowExec.error || '') : String(normalized.summary || '');
      const rowSkill = rowExec ? String(rowExec.skillUsed || '') : '';

      await dbRun(
        `UPDATE strategy_action_queue
         SET status = ?,
             approval_status = CASE WHEN ? = 'done' THEN 'approved' ELSE approval_status END,
             last_result = ?,
             execution_output = ?,
             execution_skill = COALESCE(?, execution_skill),
             delivered_at = CURRENT_TIMESTAMP,
             last_run_at = CURRENT_TIMESTAMP,
             worker_completed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          success ? 'done' : 'failed',
          success ? 'done' : 'failed',
          String(rowOutput || normalized.summary || '').slice(0, 1000),
          String(rowOutput || normalized.summary || '').slice(0, 1000),
          rowSkill || null,
          rollbackActionId,
        ]
      );

      if (!success) {
        await dbRun(
          `UPDATE strategy_rollback_jobs
           SET status = 'failed',
               rollback_action_id = ?,
               execution_result = ?,
               error_message = ?,
               updated_at = CURRENT_TIMESTAMP,
               executed_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [
            rollbackActionId,
            String(rowOutput || normalized.summary || '').slice(0, 1000),
            String(rowOutput || normalized.summary || 'rollback execution failed').slice(0, 1000),
            job.id,
          ]
        );

        summary.failed += 1;
        summary.details.push({ jobId: job.id, actionId: action.id, rollbackActionId, status: 'failed' });
        continue;
      }

      assertActionStatusTransition(action.status, 'rolled_back', `rollback-job:${job.id}`);
      const beforeSnapshot = buildRollbackBeforeSnapshot(action);
      await dbRun(
        `UPDATE strategy_action_queue
         SET status = 'rolled_back',
             delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP),
             approval_note = TRIM(COALESCE(approval_note, '') || ' | rolled_back_by_job:' || ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [String(job.id), Number(action.id)]
      );

      const afterAction = await dbGet(`SELECT * FROM strategy_action_queue WHERE id = ? LIMIT 1`, [Number(action.id)]);
      const afterSnapshot = buildRollbackBeforeSnapshot(afterAction || action);

      await dbRun(
        `UPDATE strategy_rollback_jobs
         SET status = 'done',
             rollback_action_id = ?,
             execution_result = ?,
             error_message = NULL,
             before_snapshot_json = ?,
             after_snapshot_json = ?,
             executed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          rollbackActionId,
          String(rowOutput || normalized.summary || 'rollback executed').slice(0, 1000),
          JSON.stringify(beforeSnapshot),
          JSON.stringify(afterSnapshot),
          job.id,
        ]
      );

      await logStrategyActionAudit({
        actionId: Number(action.id),
        clientId: String(action.client_id),
        reportType: String(action.report_type || ''),
        eventType: 'rollback_executed',
        riskLevel: classifyActionRisk(action),
        rollbackNote: buildRollbackNote(action),
        statusBefore: String(action.status),
        statusAfter: 'rolled_back',
        approvalBefore: String(action.approval_status || ''),
        approvalAfter: String(action.approval_status || ''),
        delegatedWorker: String(action.delegated_worker || ''),
        recommendation: String(action.recommendation || ''),
        note: `Rollback job #${job.id} executed via action #${rollbackActionId}`,
      });

      summary.done += 1;
      summary.details.push({ jobId: job.id, actionId: action.id, rollbackActionId, status: 'done' });
    } catch (err) {
      const msg = String(err?.message || err || 'rollback execution failed').slice(0, 1000);
      await dbRun(
        `UPDATE strategy_rollback_jobs
         SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP, executed_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [msg, job.id]
      ).catch(() => null);
      summary.failed += 1;
      summary.details.push({ jobId: job.id, actionId: job.action_id, status: 'failed', error: msg });
    }
  }

  return summary;
}

function computeRetryDelayMs(attemptNumber) {
  const attempt = Math.max(1, Number(attemptNumber || 1));
  const base = getActionRetryBaseDelayMs();
  const maxDelay = getActionRetryMaxDelayMs();
  const jitter = 0.85 + (Math.random() * 0.3);
  const delay = Math.round(base * (2 ** (attempt - 1)) * jitter);
  return Math.min(maxDelay, Math.max(base, delay));
}

function createRowExecutionError(failedRows = []) {
  const preview = failedRows
    .slice(0, 3)
    .map((row) => `[${row.id}] ${row.error || row.output || 'unknown error'}`)
    .join(' | ')
    .slice(0, 400);
  const err = new Error(`Row execution failed (${failedRows.length} rows): ${preview}`);
  err.code = 'ROW_EXECUTION_FAILED';
  err.rowFailures = failedRows;
  return err;
}

async function executeDelegatedWorkerWithRetry(group) {
  const maxAttempts = getActionRetryMaxAttempts();
  const attemptErrors = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const execResult = await executeDelegatedWorker(group);
      const normalizedExec = normalizeExecutionResult(execResult, group.rows);
      const failedRows = group.rows
        .map((row) => normalizedExec.byId.get(Number(row.id)))
        .filter((rowExec) => rowExec && rowExec.success === false)
        .map((rowExec) => ({
          id: rowExec.id,
          error: String(rowExec.error || ''),
          output: String(rowExec.output || ''),
          skillUsed: String(rowExec.skillUsed || 'unknown'),
        }));

      if (failedRows.length > 0) {
        throw createRowExecutionError(failedRows);
      }

      return {
        ok: true,
        attempt,
        retriesUsed: Math.max(0, attempt - 1),
        normalizedExec,
        summary: String(normalizedExec.summary || 'Execution finished'),
      };
    } catch (err) {
      const message = String(err?.message || err || 'Unknown execution error');
      const { errorType, statusCode } = classifyExecutionError(err);
      const terminal = errorType === 'permanent' || attempt >= maxAttempts;

      attemptErrors.push({
        attempt,
        errorType,
        statusCode,
        message,
      });

      if (terminal) {
        const detail = `type=${errorType};attempt=${attempt}/${maxAttempts};status=${statusCode ?? 'n/a'};message=${message}`;
        return {
          ok: false,
          attempt,
          retriesUsed: Math.max(0, attempt - 1),
          errorType,
          statusCode,
          message,
          finalMessage: `FINAL_FAILURE(${detail})`,
          rowFailures: Array.isArray(err?.rowFailures) ? err.rowFailures : [],
          attemptErrors,
        };
      }

      const delayMs = computeRetryDelayMs(attempt);
      console.warn(`[PipelineStrategist] transient execution error for ${group.clientId}/${group.delegatedWorker}; retry ${attempt + 1}/${maxAttempts} in ${delayMs}ms: ${message}`);
      await sleepMs(delayMs);
    }
  }

  return {
    ok: false,
    attempt: maxAttempts,
    retriesUsed: Math.max(0, maxAttempts - 1),
    errorType: 'permanent',
    statusCode: null,
    message: 'unreachable retry state',
    finalMessage: 'FINAL_FAILURE(type=permanent;message=unreachable retry state)',
    attemptErrors,
  };
}

function resolveAutoApproveRule(row = {}, { riskLevel, budgetSensitive } = {}) {
  const recommendation = String(row.recommendation || '');
  const actionArea = String(row.actionArea || row.action_area || '').toLowerCase();
  const priority = String(row.priority || '').toLowerCase();
  const destructive = isDestructiveRecommendation(recommendation);
  const confidenceScore = Number(row.confidenceScore ?? row.confidence_score ?? 0);
  const minConfidence = getAutoApproveMinConfidence();
  const normalizedRisk = String(riskLevel || classifyActionRisk(row));
  const budgetFlag = Boolean(budgetSensitive || isBudgetChangeRecommendation(recommendation));

  if (!Number.isFinite(confidenceScore) || confidenceScore < minConfidence) {
    return {
      eligible: false,
      reason: `confidence below threshold (${Number(confidenceScore || 0).toFixed(2)} < ${minConfidence.toFixed(2)})`,
      ruleCode: 'deny_low_confidence',
      confidenceScore,
      minConfidence,
      riskLevel: normalizedRisk,
      budgetSensitive: budgetFlag,
      destructive,
    };
  }

  if (budgetFlag) {
    return {
      eligible: false,
      reason: 'budget-sensitive change requires human approval',
      ruleCode: 'deny_budget_sensitive',
      confidenceScore,
      minConfidence,
      riskLevel: normalizedRisk,
      budgetSensitive: budgetFlag,
      destructive,
    };
  }

  if (destructive) {
    return {
      eligible: false,
      reason: 'destructive action requires human approval',
      ruleCode: 'deny_destructive_action',
      confidenceScore,
      minConfidence,
      riskLevel: normalizedRisk,
      budgetSensitive: budgetFlag,
      destructive,
    };
  }

  if (actionArea.includes('google ads') && ['low', 'medium'].includes(normalizedRisk)) {
    return {
      eligible: true,
      reason: 'safe non-budget Google Ads optimization',
      ruleCode: 'allow_google_ads_low_risk',
      confidenceScore,
      minConfidence,
      riskLevel: normalizedRisk,
      budgetSensitive: budgetFlag,
      destructive,
    };
  }

  if (normalizedRisk === 'low' && ['low', 'medium'].includes(priority)) {
    return {
      eligible: true,
      reason: 'safe low-risk non-destructive recommendation',
      ruleCode: 'allow_general_low_risk',
      confidenceScore,
      minConfidence,
      riskLevel: normalizedRisk,
      budgetSensitive: budgetFlag,
      destructive,
    };
  }

  return {
    eligible: false,
    reason: 'risk/priority combination requires human approval',
    ruleCode: 'deny_risk_priority',
    confidenceScore,
    minConfidence,
    riskLevel: normalizedRisk,
    budgetSensitive: budgetFlag,
    destructive,
  };
}

function canAutoApproveRecommendation(row = {}, context = {}) {
  return resolveAutoApproveRule(row, context).eligible;
}

async function hasRecentEquivalentAction(clientId, reportType, actionArea, recommendation, lookbackHours = 24) {
  const row = await dbGet(
    `SELECT id
     FROM strategy_action_queue
     WHERE client_id = ?
       AND report_type = ?
       AND action_area = ?
       AND recommendation = ?
       AND datetime(created_at) >= datetime('now', ?)
       AND status IN ('proposed','running','done')
     ORDER BY id DESC
     LIMIT 1`,
    [clientId, reportType, actionArea, recommendation, `-${Math.max(1, Number(lookbackHours || 24))} hours`]
  );
  return Boolean(row?.id);
}

async function ensureStrategyActionAuditTable() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS strategy_action_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action_id INTEGER NOT NULL,
      client_id TEXT NOT NULL,
      report_type TEXT,
      event_type TEXT NOT NULL,
      risk_level TEXT NOT NULL DEFAULT 'low',
      rollback_note TEXT,
      status_before TEXT,
      status_after TEXT,
      approval_before TEXT,
      approval_after TEXT,
      delegated_worker TEXT,
      recommendation TEXT,
      result_text TEXT,
      note TEXT,
      actor_chat_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(action_id) REFERENCES strategy_action_queue(id),
      FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )
  `);
}

async function logStrategyActionAudit(payload = {}) {
  await ensureStrategyActionAuditTable();
  const row = {
    actionId: Number(payload.actionId || 0),
    clientId: String(payload.clientId || ''),
    reportType: String(payload.reportType || ''),
    eventType: String(payload.eventType || 'unknown'),
    riskLevel: String(payload.riskLevel || 'low'),
    rollbackNote: String(payload.rollbackNote || ''),
    statusBefore: String(payload.statusBefore || ''),
    statusAfter: String(payload.statusAfter || ''),
    approvalBefore: String(payload.approvalBefore || ''),
    approvalAfter: String(payload.approvalAfter || ''),
    delegatedWorker: String(payload.delegatedWorker || ''),
    recommendation: String(payload.recommendation || ''),
    resultText: String(payload.resultText || ''),
    note: String(payload.note || ''),
    actorChatId: String(payload.actorChatId || ''),
  };

  if (!row.actionId || !row.clientId) return;

  await dbRun(
    `INSERT INTO strategy_action_audit_log
     (action_id, client_id, report_type, event_type, risk_level, rollback_note,
      status_before, status_after, approval_before, approval_after,
      delegated_worker, recommendation, result_text, note, actor_chat_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.actionId,
      row.clientId,
      row.reportType || null,
      row.eventType,
      row.riskLevel,
      row.rollbackNote || null,
      row.statusBefore || null,
      row.statusAfter || null,
      row.approvalBefore || null,
      row.approvalAfter || null,
      row.delegatedWorker || null,
      row.recommendation || null,
      row.resultText || null,
      row.note || null,
      row.actorChatId || null,
    ]
  );
}

async function ensureStrategyLearningTables() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS strategy_patterns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT,
      pattern_text TEXT,
      confidence REAL DEFAULT 0,
      evidence TEXT,
      evidence_count INTEGER DEFAULT 0,
      success_count INTEGER DEFAULT 0,
      failure_count INTEGER DEFAULT 0,
      pattern_status TEXT DEFAULT 'learning',
      confirmed_at DATETIME,
      times_repeated INTEGER DEFAULT 0,
      playbook_id INTEGER,
      synced_to_playbook_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const strategyPatternMigrations = [
    'ALTER TABLE strategy_patterns ADD COLUMN evidence_count INTEGER DEFAULT 0',
    'ALTER TABLE strategy_patterns ADD COLUMN success_count INTEGER DEFAULT 0',
    'ALTER TABLE strategy_patterns ADD COLUMN failure_count INTEGER DEFAULT 0',
    'ALTER TABLE strategy_patterns ADD COLUMN pattern_status TEXT DEFAULT \'learning\'',
    'ALTER TABLE strategy_patterns ADD COLUMN synced_to_playbook_at DATETIME',
  ];
  for (const sql of strategyPatternMigrations) {
    try {
      await dbRun(sql);
    } catch (err) {
      if (!String(err.message || '').toLowerCase().includes('duplicate column')) {
        throw err;
      }
    }
  }

  await dbRun(
    `UPDATE strategy_patterns
     SET evidence_count = CASE
           WHEN COALESCE(evidence_count, 0) <= 0 THEN COALESCE(times_repeated, 1)
           ELSE evidence_count
         END,
         success_count = COALESCE(success_count, 0),
         failure_count = COALESCE(failure_count, 0),
         pattern_status = COALESCE(NULLIF(pattern_status, ''), 'learning')`
  );

  await dbRun(`
    CREATE INDEX IF NOT EXISTS idx_strategy_patterns_client_confidence
    ON strategy_patterns(client_id, confidence DESC, times_repeated DESC)
  `);

  await dbRun(`
    CREATE INDEX IF NOT EXISTS idx_strategy_patterns_client_status
    ON strategy_patterns(client_id, pattern_status, updated_at DESC)
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS playbook_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      industry TEXT,
      geography TEXT,
      budget_range TEXT,
      phases_json TEXT,
      winning_patterns_json TEXT,
      failed_patterns_json TEXT,
      kpi_targets_json TEXT,
      success_rate REAL DEFAULT 0,
      times_applied INTEGER DEFAULT 0,
      version TEXT DEFAULT '1.0',
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS client_learning_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      source TEXT NOT NULL,
      source_ref TEXT,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      detail TEXT,
      next_step TEXT,
      import_rows INTEGER DEFAULT 0,
      sheet_updated INTEGER,
      learning_job_id INTEGER,
      learning_status TEXT,
      meta_json TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await dbRun(`
    CREATE INDEX IF NOT EXISTS idx_learning_audit_client_created
    ON client_learning_audit_log(client_id, created_at)
  `);
}

function buildStrategyPatternText(row = {}) {
  const actionArea = String(row.action_area || row.actionArea || 'General').trim();
  const worker = String(row.delegated_worker || row.delegatedWorker || 'UNASSIGNED').trim();
  const recommendation = String(row.recommendation || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return `${actionArea} | ${worker} | ${recommendation}`.slice(0, 320);
}

function learningSeverityForOutcome(outcome = '') {
  const status = String(outcome || '').toLowerCase();
  if (status === 'done') return 'info';
  if (status === 'dead_letter') return 'critical';
  return 'warning';
}

function learningStatusForOutcome(outcome = '') {
  const status = String(outcome || '').toLowerCase();
  if (status === 'done') return 'COMPLETE';
  return 'INCOMPLETE';
}

function computePatternConfidence(successCount = 0, failureCount = 0) {
  const success = Math.max(0, Number(successCount || 0));
  const failure = Math.max(0, Number(failureCount || 0));
  const confidence = (success + 1) / (success + failure + 2);
  return Number(confidence.toFixed(4));
}

function derivePatternStatus(successCount = 0, failureCount = 0, confidence = 0) {
  const success = Math.max(0, Number(successCount || 0));
  const failure = Math.max(0, Number(failureCount || 0));
  const total = success + failure;
  if (total < 3) return 'learning';

  const successRate = total > 0 ? success / total : 0;
  const failureRate = total > 0 ? failure / total : 0;

  if (successRate >= 0.67 || (success >= 3 && confidence >= 0.65)) return 'winning';
  if (failureRate >= 0.67 || failure >= 3) return 'failed';
  return 'mixed';
}

function deriveIndustryFromServices(serviceText = '') {
  const text = String(serviceText || '').toLowerCase();
  if (text.includes('property') || text.includes('real-estate')) return 'real-estate';
  if (text.includes('ecommerce') || text.includes('shop')) return 'e-commerce';
  if (text.includes('b2b')) return 'b2b-services';
  if (text.includes('travel')) return 'travel';
  return 'general';
}

function getGoogleAdsLearningMinEvidence() {
  const raw = Number(process.env.OPENCLAW_GOOGLE_ADS_PATTERN_MIN_EVIDENCE || 3);
  if (!Number.isFinite(raw)) return 3;
  return Math.max(1, Math.min(30, Math.round(raw)));
}

function getPlaybookProductionMinEvidence() {
  const raw = Number(process.env.OPENCLAW_PLAYBOOK_PROMOTION_MIN_EVIDENCE || getGoogleAdsLearningMinEvidence());
  if (!Number.isFinite(raw)) return getGoogleAdsLearningMinEvidence();
  return Math.max(1, Math.min(50, Math.round(raw)));
}

function getPlaybookProductionMinConfidence() {
  const raw = Number(process.env.OPENCLAW_PLAYBOOK_PROMOTION_MIN_CONFIDENCE || 0.65);
  if (!Number.isFinite(raw)) return 0.65;
  return Math.max(0, Math.min(1, Number(raw.toFixed(4))));
}

function getGoogleAdsPatternBackfillLimit() {
  const raw = Number(process.env.OPENCLAW_GOOGLE_ADS_PATTERN_BACKFILL_LIMIT || 500);
  if (!Number.isFinite(raw)) return 500;
  return Math.max(50, Math.min(5000, Math.round(raw)));
}

function normalizeLearningToken(value, maxLen = 140) {
  return String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, Math.max(1, Number(maxLen || 140)));
}

function sanitizeRecommendationForPattern(recommendation = '') {
  return String(recommendation || '')
    .toLowerCase()
    .replace(/"[^"]+"/g, 'kw')
    .replace(/\b\d{5,}\b/g, 'id')
    .replace(/[+-]?\d+%/g, 'pct')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGoogleAdsLearningAction(row = {}) {
  const reportType = String(row.report_type || '').toLowerCase();
  const actionArea = String(row.action_area || row.actionArea || '').toLowerCase();
  const worker = String(row.delegated_worker || row.delegatedWorker || '').toLowerCase();

  if (reportType.startsWith('c7-')) return true;
  if (actionArea.includes('google ads')) return true;
  if (actionArea.includes('keyword') || actionArea.includes('bidding') || actionArea.includes('creative') || actionArea.includes('audience')) return true;
  if (worker.includes('ads-')) return true;
  return false;
}

function buildGoogleAdsLearningPatternSignature(row = {}) {
  const reportType = normalizeLearningToken(row.report_type || 'strategy', 60) || 'strategy';
  const actionArea = normalizeLearningToken(row.action_area || row.actionArea || 'general', 80) || 'general';
  const worker = normalizeLearningToken(row.delegated_worker || row.delegatedWorker || 'unassigned', 80) || 'unassigned';
  const recommendation = normalizeLearningToken(sanitizeRecommendationForPattern(row.recommendation || ''), 180) || 'no-recommendation';
  return `source:${reportType}|area:${actionArea}|worker:${worker}|action:${recommendation}`.slice(0, 500);
}

function deriveGoogleAdsLearningStatus(evidenceCount = 0, successCount = 0, failureCount = 0, minEvidence = getGoogleAdsLearningMinEvidence()) {
  const evidence = Math.max(0, Number(evidenceCount || 0));
  const success = Math.max(0, Number(successCount || 0));
  const failure = Math.max(0, Number(failureCount || 0));
  if (evidence < minEvidence) return 'learning';

  const successRate = evidence > 0 ? success / evidence : 0;
  const failureRate = evidence > 0 ? failure / evidence : 0;
  if (success >= minEvidence && successRate >= 0.67) return 'winning';
  if (failure >= minEvidence && failureRate >= 0.67) return 'losing';
  if (success > 0 && failure > 0) return 'mixed';
  return 'learning';
}

function deriveGoogleAdsPatternType(status = 'learning') {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'winning') return 'winning';
  if (normalized === 'losing') return 'losing';
  return 'neutral';
}

function computeGoogleAdsLearningImpact(evidenceCount = 0, successRate = 0, failureRate = 0, status = 'learning') {
  const evidence = Math.max(0, Number(evidenceCount || 0));
  const success = Math.max(0, Math.min(1, Number(successRate || 0)));
  const failure = Math.max(0, Math.min(1, Number(failureRate || 0)));
  const state = String(status || 'learning').toLowerCase();
  const base = Math.log(evidence + 1) * 20;

  if (state === 'winning') return Number((base * (0.5 + success)).toFixed(4));
  if (state === 'losing') return Number((-1 * base * (0.5 + failure)).toFixed(4));
  return Number((base * (success - failure)).toFixed(4));
}

function mergeSampleClientsJson(existingRaw, clientId) {
  const existing = parseJsonSafe(existingRaw, []);
  const ids = new Set(
    (Array.isArray(existing) ? existing : [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
  );
  if (clientId) ids.add(String(clientId).trim());
  return JSON.stringify([...ids].slice(0, 40));
}

const clientLearningIndustryCache = new Map();

async function resolveClientLearningIndustry(clientId) {
  const cid = String(clientId || '').trim();
  if (!cid) return 'general';
  if (clientLearningIndustryCache.has(cid)) return clientLearningIndustryCache.get(cid);

  const row = await dbGet(`SELECT layanan FROM clients WHERE client_id = ? LIMIT 1`, [cid]);
  const industry = deriveIndustryFromServices(row?.layanan || '');
  clientLearningIndustryCache.set(cid, industry);
  return industry;
}

async function ensureGoogleAdsPatternLearningTables() {
  await dbRun(
    `CREATE TABLE IF NOT EXISTS google_ads_patterns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      industry TEXT NOT NULL DEFAULT 'general',
      pattern_signature TEXT NOT NULL,
      pattern_label TEXT,
      pattern_family TEXT DEFAULT 'campaign_dna',
      status TEXT DEFAULT 'learning',
      pattern_type TEXT DEFAULT 'neutral',
      evidence_count INTEGER DEFAULT 0,
      success_count INTEGER DEFAULT 0,
      failure_count INTEGER DEFAULT 0,
      success_rate REAL DEFAULT 0,
      failure_rate REAL DEFAULT 0,
      avg_ctr REAL DEFAULT 0,
      avg_cvr REAL DEFAULT 0,
      avg_cpa REAL DEFAULT 0,
      avg_spend REAL DEFAULT 0,
      impact_score REAL DEFAULT 0,
      sample_clients_json TEXT,
      first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      promoted_to_playbook INTEGER DEFAULT 0,
      playbook_id INTEGER,
      promoted_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(industry, pattern_signature)
    )`
  );

  await dbRun(
    `CREATE INDEX IF NOT EXISTS idx_google_ads_patterns_status
     ON google_ads_patterns(status, evidence_count DESC, updated_at DESC)`
  );

  await dbRun(
    `CREATE INDEX IF NOT EXISTS idx_google_ads_patterns_industry
     ON google_ads_patterns(industry, status, impact_score DESC)`
  );
}

async function syncGoogleAdsPatternFromOutcome(row = {}, outcome = 'done', resultText = '') {
  const actionId = Number(row.id || 0);
  const clientId = String(row.client_id || row.clientId || '').trim();
  const normalizedOutcome = String(outcome || '').toLowerCase();

  if (!actionId || !clientId) return { synced: false, reason: 'missing_action_or_client' };
  if (!['done', 'failed', 'dead_letter'].includes(normalizedOutcome)) {
    return { synced: false, reason: 'unsupported_outcome' };
  }
  if (!isGoogleAdsLearningAction(row)) {
    return { synced: false, reason: 'not_google_ads_action' };
  }

  await ensureGoogleAdsPatternLearningTables();

  const sourceRef = `strategy_action:${actionId}:${normalizedOutcome}`;
  const existingSyncAudit = await dbGet(
    `SELECT id
     FROM client_learning_audit_log
     WHERE source = 'google_ads_patterns'
       AND source_ref = ?
       AND event_type = 'pattern_learning_sync'
     LIMIT 1`,
    [sourceRef]
  );
  if (existingSyncAudit?.id) {
    return {
      synced: false,
      reason: 'already_synced',
      clientId,
      sourceRef,
      outcome: normalizedOutcome,
    };
  }

  const industry = await resolveClientLearningIndustry(clientId);
  const patternSignature = buildGoogleAdsLearningPatternSignature(row);
  const patternLabel = `${String(row.report_type || 'strategy').toUpperCase()} | ${String(row.action_area || 'Google Ads')} | ${String(row.recommendation || '').replace(/\s+/g, ' ').trim().slice(0, 200)}`;
  const patternFamily = String(row.report_type || '').toLowerCase().startsWith('c7-')
    ? 'c7_action_learning'
    : 'strategy_action_learning';

  const successIncrement = normalizedOutcome === 'done' ? 1 : 0;
  const failureIncrement = ['failed', 'dead_letter'].includes(normalizedOutcome) ? 1 : 0;
  const evidenceIncrement = successIncrement + failureIncrement;
  if (evidenceIncrement <= 0) return { synced: false, reason: 'no_evidence_increment' };

  const existing = await dbGet(
    `SELECT id, evidence_count, success_count, failure_count, sample_clients_json, status, success_rate, failure_rate
     FROM google_ads_patterns
     WHERE industry = ? AND pattern_signature = ?
     LIMIT 1`,
    [industry, patternSignature]
  );

  const prevEvidence = Number(existing?.evidence_count || 0);
  const prevSuccess = Number(existing?.success_count || 0);
  const prevFailure = Number(existing?.failure_count || 0);
  const nextEvidence = prevEvidence + evidenceIncrement;
  const nextSuccess = prevSuccess + successIncrement;
  const nextFailure = prevFailure + failureIncrement;
  const nextSuccessRate = nextEvidence > 0 ? Number((nextSuccess / nextEvidence).toFixed(4)) : 0;
  const nextFailureRate = nextEvidence > 0 ? Number((nextFailure / nextEvidence).toFixed(4)) : 0;
  const nextStatus = deriveGoogleAdsLearningStatus(nextEvidence, nextSuccess, nextFailure, getGoogleAdsLearningMinEvidence());
  const nextPatternType = deriveGoogleAdsPatternType(nextStatus);
  const nextImpact = computeGoogleAdsLearningImpact(nextEvidence, nextSuccessRate, nextFailureRate, nextStatus);
  const mergedClients = mergeSampleClientsJson(existing?.sample_clients_json, clientId);

  if (existing?.id) {
    await dbRun(
      `UPDATE google_ads_patterns
       SET pattern_label = ?,
           pattern_family = ?,
           status = ?,
           pattern_type = ?,
           evidence_count = ?,
           success_count = ?,
           failure_count = ?,
           success_rate = ?,
           failure_rate = ?,
           impact_score = ?,
           sample_clients_json = ?,
           last_seen_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        patternLabel.slice(0, 240),
        patternFamily,
        nextStatus,
        nextPatternType,
        nextEvidence,
        nextSuccess,
        nextFailure,
        nextSuccessRate,
        nextFailureRate,
        nextImpact,
        mergedClients,
        existing.id,
      ]
    );
  } else {
    await dbRun(
      `INSERT INTO google_ads_patterns (
        industry, pattern_signature, pattern_label, pattern_family, status, pattern_type,
        evidence_count, success_count, failure_count, success_rate, failure_rate,
        impact_score, sample_clients_json, first_seen_at, last_seen_at, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )`,
      [
        industry,
        patternSignature,
        patternLabel.slice(0, 240),
        patternFamily,
        nextStatus,
        nextPatternType,
        nextEvidence,
        nextSuccess,
        nextFailure,
        nextSuccessRate,
        nextFailureRate,
        nextImpact,
        mergedClients,
      ]
    );
  }

  await dbRun(
    `INSERT INTO client_learning_audit_log
     (client_id, source, source_ref, event_type, status, severity, detail, next_step, meta_json, created_at)
     VALUES (?, 'google_ads_patterns', ?, 'pattern_learning_sync', 'COMPLETE', 'info', ?, ?, ?, datetime('now'))`,
    [
      clientId,
      sourceRef,
      `Google Ads pattern sync from outcome ${normalizedOutcome}: ${patternSignature.slice(0, 180)}`,
      nextStatus === 'winning'
        ? 'Promosikan pattern ke playbook jika evidence stabil lintas client.'
        : 'Tambahkan evidence baru sampai melewati minimum threshold.',
      JSON.stringify({
        action_id: actionId,
        outcome: normalizedOutcome,
        pattern_signature: patternSignature,
        pattern_status: nextStatus,
        evidence_count: nextEvidence,
        success_count: nextSuccess,
        failure_count: nextFailure,
        success_rate: nextSuccessRate,
        failure_rate: nextFailureRate,
        impact_score: nextImpact,
        industry,
      }),
    ]
  );

  return {
    synced: true,
    clientId,
    industry,
    sourceRef,
    patternSignature,
    patternStatus: nextStatus,
    evidenceCount: nextEvidence,
    successCount: nextSuccess,
    failureCount: nextFailure,
    successRate: nextSuccessRate,
    failureRate: nextFailureRate,
    impactScore: nextImpact,
    previous: {
      evidenceCount: prevEvidence,
      successCount: prevSuccess,
      failureCount: prevFailure,
      successRate: Number(existing?.success_rate || 0),
      failureRate: Number(existing?.failure_rate || 0),
      patternStatus: String(existing?.status || 'learning'),
    },
    outcome: normalizedOutcome,
    result: String(resultText || '').slice(0, 300),
  };
}

function normalizePatternSignal(row = {}) {
  return {
    id: Number(row.id || 0),
    pattern: String(row.pattern_text || row.pattern || '').trim(),
    confidence: Number(row.confidence || 0),
    evidence_count: Number(row.evidence_count || row.evidenceCount || 0),
    success_count: Number(row.success_count || row.successCount || 0),
    failure_count: Number(row.failure_count || row.failureCount || 0),
    status: String(row.pattern_status || row.status || 'learning').toLowerCase(),
    evidence: String(row.evidence || '').slice(0, 260),
    updated_at: row.updated_at || null,
  };
}

function mergePatternSignals(existingRows = [], incomingRows = [], maxItems = 40) {
  const byPattern = new Map();
  const input = [...incomingRows, ...existingRows];
  for (const row of input) {
    const normalized = normalizePatternSignal(row);
    if (!normalized.pattern) continue;
    const prev = byPattern.get(normalized.pattern);
    if (!prev) {
      byPattern.set(normalized.pattern, normalized);
      continue;
    }

    const takeIncoming =
      normalized.evidence_count > prev.evidence_count ||
      (normalized.evidence_count === prev.evidence_count && normalized.confidence > prev.confidence);

    if (takeIncoming) {
      byPattern.set(normalized.pattern, {
        ...prev,
        ...normalized,
      });
    }
  }

  return [...byPattern.values()]
    .sort((a, b) => {
      if (b.evidence_count !== a.evidence_count) return b.evidence_count - a.evidence_count;
      return b.confidence - a.confidence;
    })
    .slice(0, Math.max(1, Number(maxItems || 40)));
}

async function rebuildPatternStatsFromActionQueue(clientId) {
  const cid = String(clientId || '').trim();
  if (!cid) return { clientId: cid, scanned: 0, upserted: 0 };

  const rows = await dbAll(
    `SELECT
       client_id,
       TRIM(COALESCE(action_area, 'General')) || ' | ' ||
       TRIM(COALESCE(NULLIF(delegated_worker, ''), 'UNASSIGNED')) || ' | ' ||
       SUBSTR(TRIM(COALESCE(recommendation, '')), 1, 180) AS pattern_text,
       SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS success_count,
       SUM(CASE WHEN status IN ('failed', 'dead_letter') THEN 1 ELSE 0 END) AS failure_count,
       SUM(CASE WHEN status IN ('done', 'failed', 'dead_letter') THEN 1 ELSE 0 END) AS evidence_count
     FROM strategy_action_queue
     WHERE client_id = ?
       AND status IN ('done', 'failed', 'dead_letter')
     GROUP BY client_id, pattern_text
     HAVING LENGTH(pattern_text) > 0
     ORDER BY evidence_count DESC
     LIMIT 150`,
    [cid]
  );

  let upserted = 0;
  for (const row of rows) {
    const patternText = String(row.pattern_text || '').trim();
    if (!patternText) continue;

    const successCount = Number(row.success_count || 0);
    const failureCount = Number(row.failure_count || 0);
    const evidenceCount = Number(row.evidence_count || 0);
    const confidence = computePatternConfidence(successCount, failureCount);
    const patternStatus = derivePatternStatus(successCount, failureCount, confidence);
    const evidence = `queue_backfill; success=${successCount}; failed=${failureCount}; total=${evidenceCount}`;

    const existing = await dbGet(
      `SELECT id
       FROM strategy_patterns
       WHERE client_id = ? AND pattern_text = ?
       ORDER BY id DESC
       LIMIT 1`,
      [cid, patternText]
    );

    if (existing?.id) {
      await dbRun(
        `UPDATE strategy_patterns
         SET confidence = ?,
             evidence = ?,
             evidence_count = ?,
             success_count = ?,
             failure_count = ?,
             times_repeated = CASE
               WHEN COALESCE(times_repeated, 0) > ? THEN times_repeated
               ELSE ?
             END,
             pattern_status = ?,
             confirmed_at = CASE
               WHEN ? = 'winning' THEN COALESCE(confirmed_at, CURRENT_TIMESTAMP)
               ELSE confirmed_at
             END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          confidence,
          evidence,
          evidenceCount,
          successCount,
          failureCount,
          evidenceCount,
          evidenceCount,
          patternStatus,
          patternStatus,
          existing.id,
        ]
      );
    } else {
      await dbRun(
        `INSERT INTO strategy_patterns
         (client_id, pattern_text, confidence, evidence, evidence_count, success_count, failure_count,
          pattern_status, confirmed_at, times_repeated, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?,
                 CASE WHEN ? = 'winning' THEN CURRENT_TIMESTAMP ELSE NULL END,
                 ?, CURRENT_TIMESTAMP)`,
        [
          cid,
          patternText,
          confidence,
          evidence,
          evidenceCount,
          successCount,
          failureCount,
          patternStatus,
          patternStatus,
          evidenceCount,
        ]
      );
    }
    upserted += 1;
  }

  return { clientId: cid, scanned: rows.length, upserted };
}

async function syncClientPatternsToPlaybookBank(clientId) {
  const cid = String(clientId || '').trim();
  if (!cid) return { clientId: cid, synced: false, reason: 'missing_client_id' };

  await rebuildPatternStatsFromActionQueue(cid);

  const client = await dbGet(`SELECT layanan FROM clients WHERE client_id = ? LIMIT 1`, [cid]);
  const industry = deriveIndustryFromServices(client?.layanan || '');

  const patternRows = await dbAll(
    `SELECT id, pattern_text, confidence, evidence, evidence_count, success_count, failure_count, pattern_status, updated_at
     FROM strategy_patterns
     WHERE client_id = ?
     ORDER BY evidence_count DESC, confidence DESC, datetime(updated_at) DESC
     LIMIT 120`,
    [cid]
  );

  if (!patternRows.length) {
    return { clientId: cid, synced: false, industry, reason: 'no_patterns' };
  }

  const productionMinEvidence = getPlaybookProductionMinEvidence();
  const productionMinConfidence = getPlaybookProductionMinConfidence();

  const rawWinningRows = patternRows.filter((row) => String(row.pattern_status || '').toLowerCase() === 'winning');
  const rawFailedRows = patternRows.filter((row) => String(row.pattern_status || '').toLowerCase() === 'failed');

  const winningRows = rawWinningRows
    .filter((row) => Number(row.evidence_count || 0) >= productionMinEvidence)
    .filter((row) => Number(row.confidence || 0) >= productionMinConfidence)
    .slice(0, 40);

  const failedRows = rawFailedRows
    .filter((row) => Number(row.evidence_count || 0) >= productionMinEvidence)
    .slice(0, 40);

  const blockedWinningCount = Math.max(0, rawWinningRows.length - winningRows.length);
  const blockedFailedCount = Math.max(0, rawFailedRows.length - failedRows.length);

  const winningSignals = winningRows.map((row) => normalizePatternSignal(row));
  const failedSignals = failedRows.map((row) => normalizePatternSignal(row));

  if (winningSignals.length === 0 && failedSignals.length === 0) {
    return {
      clientId: cid,
      synced: false,
      industry,
      reason: 'below_production_threshold',
      threshold: {
        minEvidence: productionMinEvidence,
        minConfidence: productionMinConfidence,
      },
      blocked: {
        winning: blockedWinningCount,
        failed: blockedFailedCount,
      },
    };
  }

  let playbook = await dbGet(
    `SELECT id, winning_patterns_json, failed_patterns_json
     FROM playbook_bank
     WHERE status = 'active' AND LOWER(COALESCE(industry, 'general')) = ?
     ORDER BY datetime(updated_at) DESC
     LIMIT 1`,
    [industry]
  );

  if (!playbook?.id) {
    const ins = await dbRun(
      `INSERT INTO playbook_bank
       (name, industry, geography, budget_range, phases_json, winning_patterns_json, failed_patterns_json,
        kpi_targets_json, success_rate, times_applied, version, status, created_at, updated_at)
       VALUES (?, ?, 'indonesia', 'dynamic', '[]', ?, ?, '{}', 0, 0, '1.0', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        `Playbook ${String(industry || 'general').toUpperCase()}`,
        industry,
        JSON.stringify(winningSignals),
        JSON.stringify(failedSignals),
      ]
    );

    playbook = {
      id: ins.lastID,
      winning_patterns_json: '[]',
      failed_patterns_json: '[]',
    };
  }

  const existingWinning = parseJsonSafe(playbook.winning_patterns_json, []);
  const existingFailed = parseJsonSafe(playbook.failed_patterns_json, []);
  const mergedWinning = mergePatternSignals(existingWinning, winningSignals, 50);
  const mergedFailed = mergePatternSignals(existingFailed, failedSignals, 50);

  await dbRun(
    `UPDATE playbook_bank
     SET winning_patterns_json = ?,
         failed_patterns_json = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [JSON.stringify(mergedWinning), JSON.stringify(mergedFailed), playbook.id]
  );

  const syncedPatternIds = [...new Set([...winningSignals, ...failedSignals]
    .map((item) => Number(item.id || 0))
    .filter((id) => Number.isFinite(id) && id > 0))];

  if (syncedPatternIds.length > 0) {
    const placeholders = syncedPatternIds.map(() => '?').join(',');
    await dbRun(
      `UPDATE strategy_patterns
       SET playbook_id = ?,
           synced_to_playbook_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id IN (${placeholders})`,
      [playbook.id, ...syncedPatternIds]
    );
  }

  await dbRun(
    `INSERT INTO client_learning_audit_log
     (client_id, source, source_ref, event_type, status, severity, detail, next_step, meta_json, created_at)
     VALUES (?, 'playbook_bank', ?, 'pattern_playbook_sync', 'COMPLETE', 'info', ?, ?, ?, datetime('now'))`,
    [
      cid,
      `playbook:${playbook.id}`,
      `Pattern sync to playbook ${playbook.id}: winning=${winningSignals.length}, failed=${failedSignals.length}, blockedWinning=${blockedWinningCount}, blockedFailed=${blockedFailedCount}`,
      'Gunakan playbook yang sudah diperbarui untuk rekomendasi lintas client yang serupa.',
      JSON.stringify({
        playbook_id: playbook.id,
        industry,
        winning_count: winningSignals.length,
        failed_count: failedSignals.length,
        blocked_winning_count: blockedWinningCount,
        blocked_failed_count: blockedFailedCount,
        threshold_min_evidence: productionMinEvidence,
        threshold_min_confidence: productionMinConfidence,
      }),
    ]
  );

  return {
    clientId: cid,
    synced: true,
    industry,
    playbookId: playbook.id,
    winningCount: winningSignals.length,
    failedCount: failedSignals.length,
    blockedWinningCount,
    blockedFailedCount,
    threshold: {
      minEvidence: productionMinEvidence,
      minConfidence: productionMinConfidence,
    },
  };
}

async function syncClientGoogleAdsPatternsFromQueue(clientId) {
  const cid = String(clientId || '').trim();
  if (!cid) {
    return {
      clientId: cid,
      scanned: 0,
      synced: 0,
      skipped: 0,
      errors: 0,
      reason: 'missing_client_id',
    };
  }

  await ensureStrategyLearningTables();
  await ensureGoogleAdsPatternLearningTables();

  const limit = getGoogleAdsPatternBackfillLimit();
  const rows = await dbAll(
    `SELECT id, client_id, report_type, action_area, delegated_worker, recommendation, status, last_result
     FROM strategy_action_queue
     WHERE client_id = ?
       AND status IN ('done', 'failed', 'dead_letter')
     ORDER BY datetime(COALESCE(last_run_at, updated_at, created_at)) DESC
     LIMIT ?`,
    [cid, limit]
  );

  if (!rows.length) {
    return {
      clientId: cid,
      scanned: 0,
      synced: 0,
      skipped: 0,
      errors: 0,
      reason: 'no_completed_actions',
      limit,
    };
  }

  let synced = 0;
  let skipped = 0;
  let errors = 0;
  const reasonCounts = {};

  for (const row of rows) {
    const outcome = String(row.status || 'failed').toLowerCase();
    try {
      const result = await syncGoogleAdsPatternFromOutcome(row, outcome, row.last_result || '');
      if (result?.synced) {
        synced += 1;
        continue;
      }
      skipped += 1;
      const reason = String(result?.reason || 'skipped').slice(0, 80);
      reasonCounts[reason] = Number(reasonCounts[reason] || 0) + 1;
    } catch (err) {
      skipped += 1;
      errors += 1;
      reasonCounts.sync_error = Number(reasonCounts.sync_error || 0) + 1;
      console.warn(`[PipelineStrategist] google ads backfill failed action=${row.id}: ${err.message}`);
    }
  }

  return {
    clientId: cid,
    scanned: rows.length,
    synced,
    skipped,
    errors,
    limit,
    reasonCounts,
  };
}

async function syncPatternSignalsForClients(clientIds = []) {
  const uniqueClientIds = [...new Set((clientIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (uniqueClientIds.length === 0) {
    return {
      clientCount: 0,
      synced: 0,
      skipped: 0,
      playbooksTouched: 0,
      googleAdsPatternSync: {
        scanned: 0,
        synced: 0,
        skipped: 0,
        errors: 0,
        clientsWithSync: 0,
      },
      details: [],
    };
  }

  const details = [];
  const touched = new Set();
  let synced = 0;
  let googleScanned = 0;
  let googleSynced = 0;
  let googleSkipped = 0;
  let googleErrors = 0;
  let googleClientsWithSync = 0;
  for (const clientId of uniqueClientIds) {
    let playbookResult;
    let googleResult;

    try {
      playbookResult = await syncClientPatternsToPlaybookBank(clientId);
    } catch (err) {
      playbookResult = {
        clientId,
        synced: false,
        reason: `sync_error:${String(err.message || err).slice(0, 300)}`,
      };
    }

    try {
      googleResult = await syncClientGoogleAdsPatternsFromQueue(clientId);
    } catch (err) {
      googleResult = {
        clientId,
        scanned: 0,
        synced: 0,
        skipped: 0,
        errors: 1,
        reason: `sync_error:${String(err.message || err).slice(0, 300)}`,
      };
    }

    if (playbookResult?.synced) {
      synced += 1;
      if (playbookResult.playbookId) touched.add(Number(playbookResult.playbookId));
    }

    googleScanned += Number(googleResult?.scanned || 0);
    googleSynced += Number(googleResult?.synced || 0);
    googleSkipped += Number(googleResult?.skipped || 0);
    googleErrors += Number(googleResult?.errors || 0);
    if (Number(googleResult?.synced || 0) > 0) {
      googleClientsWithSync += 1;
    }

    details.push({
      ...playbookResult,
      googleAdsPatternSync: googleResult,
    });
  }

  return {
    clientCount: uniqueClientIds.length,
    synced,
    skipped: Math.max(0, uniqueClientIds.length - synced),
    playbooksTouched: touched.size,
    googleAdsPatternSync: {
      scanned: googleScanned,
      synced: googleSynced,
      skipped: googleSkipped,
      errors: googleErrors,
      clientsWithSync: googleClientsWithSync,
    },
    details,
  };
}

async function persistStrategyLearningOutcome(row = {}, outcome = 'done', resultText = '') {
  await ensureStrategyLearningTables();

  const actionId = Number(row.id || 0);
  const clientId = String(row.client_id || row.clientId || '').trim();
  if (!actionId || !clientId) return { saved: false, reason: 'missing_action_or_client' };

  const patternText = buildStrategyPatternText(row);
  if (!patternText) return { saved: false, reason: 'missing_pattern_text' };

  const normalizedOutcome = String(outcome || '').toLowerCase();
  const successIncrement = normalizedOutcome === 'done' ? 1 : 0;
  const failureIncrement = ['failed', 'dead_letter'].includes(normalizedOutcome) ? 1 : 0;
  const evidence = `action_id=${actionId}; outcome=${normalizedOutcome}; worker=${String(row.delegated_worker || '').slice(0, 60)}; result=${String(resultText || '').replace(/\s+/g, ' ').slice(0, 220)}`;

  const existingPattern = await dbGet(
    `SELECT id, confidence, times_repeated, success_count, failure_count, evidence_count
     FROM strategy_patterns
     WHERE client_id = ? AND pattern_text = ?
     LIMIT 1`,
    [clientId, patternText]
  );

  let patternConfidence = 0;
  let patternStatus = 'learning';
  let evidenceCount = 0;
  let successCount = 0;
  let failureCount = 0;

  if (existingPattern?.id) {
    successCount = Number(existingPattern.success_count || 0) + successIncrement;
    failureCount = Number(existingPattern.failure_count || 0) + failureIncrement;
    evidenceCount = Number(existingPattern.evidence_count || 0) + 1;
    patternConfidence = computePatternConfidence(successCount, failureCount);
    patternStatus = derivePatternStatus(successCount, failureCount, patternConfidence);
    await dbRun(
      `UPDATE strategy_patterns
       SET confidence = ?,
           evidence = ?,
           evidence_count = ?,
           success_count = ?,
           failure_count = ?,
           times_repeated = COALESCE(times_repeated, 0) + 1,
           pattern_status = ?,
           confirmed_at = CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE confirmed_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        patternConfidence,
        evidence,
        evidenceCount,
        successCount,
        failureCount,
        patternStatus,
        normalizedOutcome,
        existingPattern.id,
      ]
    );
  } else {
    successCount = successIncrement;
    failureCount = failureIncrement;
    evidenceCount = 1;
    patternConfidence = computePatternConfidence(successCount, failureCount);
    patternStatus = derivePatternStatus(successCount, failureCount, patternConfidence);
    await dbRun(
      `INSERT INTO strategy_patterns
       (client_id, pattern_text, confidence, evidence, evidence_count, success_count, failure_count,
        pattern_status, confirmed_at, times_repeated, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END, 1, CURRENT_TIMESTAMP)`,
      [
        clientId,
        patternText,
        patternConfidence,
        evidence,
        evidenceCount,
        successCount,
        failureCount,
        patternStatus,
        normalizedOutcome,
      ]
    );
  }

  const sourceRef = `strategy_action:${actionId}:${normalizedOutcome}`;
  const existingAudit = await dbGet(
    `SELECT id
     FROM client_learning_audit_log
     WHERE source = 'strategy_action_queue'
       AND source_ref = ?
       AND event_type = 'strategy_result_learning'
     LIMIT 1`,
    [sourceRef]
  );

  if (!existingAudit?.id) {
    await dbRun(
      `INSERT INTO client_learning_audit_log
       (client_id, source, source_ref, event_type, status, severity, detail, next_step, meta_json, created_at)
       VALUES (?, 'strategy_action_queue', ?, 'strategy_result_learning', ?, ?, ?, ?, ?, datetime('now'))`,
      [
        clientId,
        sourceRef,
        learningStatusForOutcome(normalizedOutcome),
        learningSeverityForOutcome(normalizedOutcome),
        `strategy X -> result Y | action=${actionId} | outcome=${normalizedOutcome}`,
        normalizedOutcome === 'done'
          ? 'Pertahankan pattern yang berhasil dan naikkan confidence.'
          : 'Review akar masalah, update pattern, dan siapkan rollback/iterasi aman.',
        JSON.stringify({
          action_id: actionId,
          outcome: normalizedOutcome,
          pattern_status: patternStatus,
          pattern_confidence: patternConfidence,
          evidence_count: evidenceCount,
          success_count: successCount,
          failure_count: failureCount,
          action_area: String(row.action_area || ''),
          delegated_worker: String(row.delegated_worker || ''),
          recommendation: String(row.recommendation || '').slice(0, 300),
          result: String(resultText || '').slice(0, 500),
          risk_level: classifyActionRisk(row),
        }),
      ]
    );
  }

  await dbRun(
    `UPDATE strategy_action_queue
     SET learning_synced_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [actionId]
  );

  let googleAdsPatternSync = { synced: false, reason: 'not_google_ads_action' };
  try {
    googleAdsPatternSync = await syncGoogleAdsPatternFromOutcome(row, normalizedOutcome, resultText);
  } catch (err) {
    googleAdsPatternSync = {
      synced: false,
      reason: `sync_error:${String(err.message || err).slice(0, 200)}`,
    };
    console.warn(`[PipelineStrategist] google ads pattern sync failed action=${actionId}: ${err.message}`);
  }

  return {
    saved: true,
    actionId,
    outcome: normalizedOutcome,
    clientId,
    patternStatus,
    patternConfidence,
    evidenceCount,
    googleAdsPatternSync,
  };
}

async function syncUnsyncedStrategyLearning(limit = 200) {
  await ensureStrategyLearningTables();
  const rows = await dbAll(
    `SELECT id, client_id, action_area, delegated_worker, recommendation, status, last_result
     FROM strategy_action_queue
     WHERE status IN ('done', 'failed', 'dead_letter')
       AND learning_synced_at IS NULL
     ORDER BY datetime(COALESCE(last_run_at, updated_at, created_at)) DESC
     LIMIT ?`,
    [Math.max(1, Number(limit || 200))]
  );

  let synced = 0;
  let googleAdsSynced = 0;
  let googleAdsSkipped = 0;
  const clients = new Set();
  for (const row of rows) {
    try {
      const outcome = String(row.status || 'failed').toLowerCase();
      const res = await persistStrategyLearningOutcome(row, outcome, row.last_result || '');
      if (res?.saved) {
        synced += 1;
        clients.add(String(row.client_id || '').trim());
      }
      if (res?.googleAdsPatternSync?.synced) {
        googleAdsSynced += 1;
      } else {
        googleAdsSkipped += 1;
      }
    } catch (err) {
      console.warn(`[PipelineStrategist] learning sync failed action=${row.id}: ${err.message}`);
      googleAdsSkipped += 1;
    }
  }

  return {
    scanned: rows.length,
    synced,
    skipped: Math.max(0, rows.length - synced),
    googleAdsSynced,
    googleAdsSkipped,
    clientIds: [...clients].filter(Boolean),
  };
}

async function ensureStrategistTables() {
  await ensureDecisionAuditTable();
  await ensureSystemEventsTable();
  await ensureStrategyActionAuditTable();
  await ensureStrategyLearningTables();
  await ensureRollbackJobsTable();

  await dbRun(`
    CREATE TABLE IF NOT EXISTS client_strategy_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      report_type TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      recommendations_json TEXT NOT NULL,
      executive_summary TEXT,
      confidence_score REAL DEFAULT 0,
      status TEXT DEFAULT 'ready',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS report_approval_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      report_type TEXT NOT NULL,
      email_target TEXT NOT NULL,
      snapshot_id INTEGER,
      status TEXT DEFAULT 'pending',
      requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      approved_at DATETIME,
      approved_by_chat_id TEXT,
      sent_at DATETIME,
      notes TEXT,
      FOREIGN KEY(client_id) REFERENCES clients(client_id),
      FOREIGN KEY(snapshot_id) REFERENCES client_strategy_snapshots(id)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS strategy_action_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      client_id TEXT NOT NULL,
      report_type TEXT NOT NULL,
      action_area TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      recommendation TEXT NOT NULL,
      delegated_worker TEXT,
      expected_outcome TEXT,
      primary_metric TEXT,
      status TEXT NOT NULL DEFAULT 'proposed',
      approval_status TEXT NOT NULL DEFAULT 'pending',
      approval_requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      approved_at DATETIME,
      approved_by_chat_id TEXT,
      approval_note TEXT,
      source_ref TEXT,
      last_result TEXT,
      last_run_at DATETIME,
      learning_synced_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(snapshot_id) REFERENCES client_strategy_snapshots(id),
      FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )
  `);

  // Backward-compatible additive migrations
  const migrations = [
    'ALTER TABLE strategy_action_queue ADD COLUMN approval_status TEXT NOT NULL DEFAULT \'pending\'',
    'ALTER TABLE strategy_action_queue ADD COLUMN approval_requested_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN approved_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN approved_by_chat_id TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN approval_note TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN source_ref TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN last_result TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN last_run_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN learning_synced_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN updated_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN metric_value_before REAL',
    'ALTER TABLE strategy_action_queue ADD COLUMN metric_value_after REAL',
    'ALTER TABLE strategy_action_queue ADD COLUMN metric_delta REAL',
    'ALTER TABLE strategy_action_queue ADD COLUMN metric_delta_pct REAL',
    'ALTER TABLE strategy_action_queue ADD COLUMN metric_checked_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN metric_status TEXT DEFAULT \'none\'',
    'ALTER TABLE strategy_action_queue ADD COLUMN division TEXT DEFAULT \'bi\'',
    'ALTER TABLE strategy_action_queue ADD COLUMN execution_skill TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN execution_output TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN retry_count INTEGER DEFAULT 0',
    'ALTER TABLE strategy_action_queue ADD COLUMN last_error_type TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN failure_count INTEGER DEFAULT 0',
    'ALTER TABLE strategy_action_queue ADD COLUMN dead_letter_reason TEXT',
    'ALTER TABLE strategy_action_queue ADD COLUMN dead_letter_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN queued_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN dispatched_at DATETIME',
    'ALTER TABLE strategy_action_queue ADD COLUMN delivered_at DATETIME',
    'ALTER TABLE client_strategy_snapshots ADD COLUMN division TEXT DEFAULT \'bi\'',
  ];
  for (const sql of migrations) {
    try {
      await dbRun(sql);
    } catch (err) {
      if (!String(err.message || '').toLowerCase().includes('duplicate column')) {
        throw err;
      }
    }
  }

  await dbRun(
    `UPDATE strategy_action_queue
     SET approval_status = COALESCE(NULLIF(approval_status, ''), 'pending'),
         approval_requested_at = COALESCE(approval_requested_at, created_at, CURRENT_TIMESTAMP),
         queued_at = COALESCE(queued_at, created_at, CURRENT_TIMESTAMP),
         updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)
     WHERE approval_status IS NULL OR approval_status = '' OR approval_requested_at IS NULL OR updated_at IS NULL OR queued_at IS NULL`
  );

  await dbRun(
    `CREATE INDEX IF NOT EXISTS idx_strategy_action_queue_client_source_ref
     ON strategy_action_queue(client_id, source_ref, created_at DESC)`
  );
}

function buildDelegationPlan(recommendations, kpi = {}) {
  const outcome = kpi.totalConversions > 0 ? 'scale conversions' : 'fix conversion bottleneck';
  const isHighPerformance = kpi.objectiveFitScore > 80;

  return [
    ...(recommendations.google_ads || []).map((item, index) => ({
      actionArea: 'Google Ads',
      priority: index === 0 ? 'high' : 'medium',
      recommendation: item,
      delegatedWorker: isHighPerformance ? 'Ads-Optimizer' : 'Ads-Patrol',
      expectedOutcome: outcome,
      primaryMetric: 'conversion / CPA',
    })),
    ...(recommendations.meta_ads || []).map((item, index) => ({
      actionArea: 'Meta Ads',
      priority: index === 0 ? 'high' : 'medium',
      recommendation: item,
      delegatedWorker: isHighPerformance ? 'Meta-Winning-Strategy' : 'Meta-Patrol',
      expectedOutcome: outcome,
      primaryMetric: 'conversion / CPA',
    })),
    ...(recommendations.ui_ux || []).map((item, index) => ({
      actionArea: 'UI/UX',
      priority: index === 0 ? 'high' : 'medium',
      recommendation: item,
      delegatedWorker: 'Landing-Page-Audit',
      expectedOutcome: outcome,
      primaryMetric: 'bounce rate / funnel conversion',
    })),
    ...(recommendations.content_promo || []).map((item, index) => ({
      actionArea: 'Content/Promo',
      priority: index === 0 ? 'high' : 'medium',
      recommendation: item,
      delegatedWorker: 'SEO-Writer',
      expectedOutcome: outcome,
      primaryMetric: 'conversion / offer-match',
    })),
    ...(recommendations.seo_gsc_backlink || []).map((item, index) => ({
      actionArea: 'SEO/GSC/Backlink',
      priority: index === 0 ? 'high' : 'medium',
      recommendation: item,
      delegatedWorker: 'GSC-Indexer',
      expectedOutcome: 'improve ranking and indexation',
      primaryMetric: 'indexed keywords / rank',
    })),
  ];
}

async function persistDelegationPlan(snapshotId, clientId, reportType, recommendations, kpi, confidenceScore = 0, prebuiltRows = null) {
  const { getDivision } = require('./middleware/skill-executor');
  const rows = Array.isArray(prebuiltRows) && prebuiltRows.length > 0
    ? prebuiltRows
    : buildDelegationPlan(recommendations, kpi);
  let insertedCount = 0;
  let autoApprovedCount = 0;
  for (const row of rows) {
    const duplicate = await hasRecentEquivalentAction(
      clientId,
      reportType,
      row.actionArea,
      row.recommendation,
      24
    );
    if (duplicate) continue;

    const division = getDivision(row.actionArea);
    const riskLevel = classifyActionRisk(row);
    const budgetSensitive = isBudgetChangeRecommendation(row.recommendation);
    const autoRule = resolveAutoApproveRule(
      { ...row, confidenceScore },
      { riskLevel, budgetSensitive }
    );
    const autoApprove = Boolean(autoRule.eligible);
    const approvalStatus = autoApprove ? 'approved' : 'pending';
    const approvalNote = autoApprove
      ? `auto-approved (${autoRule.ruleCode}) ${autoRule.reason}`
      : `requires owner confirmation (${autoRule.reason})`;
    const insert = await dbRun(
      `INSERT INTO strategy_action_queue
        (snapshot_id, client_id, report_type, action_area, priority, recommendation, delegated_worker, expected_outcome, primary_metric, status, approval_status, approval_requested_at, approved_at, approval_note, queued_at, updated_at, division)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, CURRENT_TIMESTAMP, CASE WHEN ? = 'approved' THEN CURRENT_TIMESTAMP ELSE NULL END, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)`,
      [
        snapshotId,
        clientId,
        reportType,
        row.actionArea,
        row.priority,
        row.recommendation,
        row.delegatedWorker,
        row.expectedOutcome,
        row.primaryMetric,
        approvalStatus,
        approvalStatus,
        approvalNote,
        division,
      ]
    );
    insertedCount += 1;
    if (autoApprove) autoApprovedCount += 1;

    await logStrategyActionAudit({
      actionId: insert.lastID,
      clientId,
      reportType,
      eventType: autoApprove ? 'auto_approved_low_risk' : 'queued_for_approval',
      riskLevel,
      rollbackNote: buildRollbackNote(row),
      statusBefore: 'new',
      statusAfter: 'proposed',
      approvalBefore: 'new',
      approvalAfter: approvalStatus,
      delegatedWorker: row.delegatedWorker,
      recommendation: row.recommendation,
      note: autoApprove
        ? `Strategist auto-approved by rule ${autoRule.ruleCode}: ${autoRule.reason}`
        : `Strategist queued for manual approval: ${autoRule.reason}`,
    });
  }
  return {
    rows,
    insertedCount,
    autoApprovedCount,
  };
}

async function fetchClientEffectiveServices(client) {
  const fromSheet = await dbAll(
    `SELECT DISTINCT service FROM service_sheets WHERE client_id = ?`,
    [client.client_id]
  );

  if (fromSheet.length > 0) {
    return [...new Set(fromSheet.map((r) => normalizeServiceName(r.service)).filter(Boolean))];
  }

  return [...new Set(parseServices(client.layanan).map(normalizeServiceName).filter(Boolean))];
}

async function fetchClientAdsProfile(clientId) {
  return dbGet(
    `SELECT *
     FROM client_ads_profile
     WHERE client_id = ?
     LIMIT 1`,
    [clientId]
  ).catch(() => null);
}

async function aggregateAds(clientId, platform, sinceIso) {
  const rows = await dbAll(
    `SELECT campaign_id, campaign_name, impressions, clicks, spend, conversions, timestamp
     FROM ads_snapshots
     WHERE client_id = ? AND platform = ? AND timestamp >= ?
     ORDER BY timestamp DESC`,
    [clientId, platform, sinceIso]
  );

  const latestByCampaign = new Map();
  for (const row of rows) {
    if (!latestByCampaign.has(row.campaign_id)) latestByCampaign.set(row.campaign_id, row);
  }

  const data = [...latestByCampaign.values()];
  const totals = data.reduce((acc, row) => {
    acc.impressions += safeNumber(row.impressions);
    acc.clicks += safeNumber(row.clicks);
    acc.spend += safeNumber(row.spend);
    acc.conversions += safeNumber(row.conversions);
    return acc;
  }, { impressions: 0, clicks: 0, spend: 0, conversions: 0 });

  return {
    campaigns: data.length,
    impressions: totals.impressions,
    clicks: totals.clicks,
    spend: totals.spend,
    conversions: totals.conversions,
    cpa: totals.conversions > 0 ? totals.spend / totals.conversions : 0,
    ctr: totals.impressions > 0 ? totals.clicks / totals.impressions : 0,
  };
}

async function aggregateFunnel(clientId, sinceIso) {
  const row = await dbGet(
    `SELECT
      COALESCE(SUM(sessions),0) AS sessions,
      COALESCE(SUM(conversions),0) AS conversions,
      COALESCE(AVG(bounce_rate),0) AS bounce_rate,
      COALESCE(MAX(source_medium), '-') AS top_source,
      COALESCE(MAX(landing_page), '-') AS top_landing,
      COALESCE(MAX(top_keyword), '-') AS top_keyword
     FROM conversion_funnel_snapshots
     WHERE client_id = ? AND audit_date >= ?`,
    [clientId, sinceIso]
  );

  return {
    sessions: safeNumber(row?.sessions),
    conversions: safeNumber(row?.conversions),
    bounceRate: safeNumber(row?.bounce_rate),
    topSource: row?.top_source || '-',
    topLanding: row?.top_landing || '-',
    topKeyword: row?.top_keyword || '-',
  };
}

async function aggregateSeo(clientId, sinceIso) {
  const kw = await dbGet(
    `SELECT
      COALESCE(COUNT(*),0) AS total_keywords,
      COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END),0) AS published_keywords,
      COALESCE(SUM(CASE WHEN gsc_submitted = 1 THEN 1 ELSE 0 END),0) AS indexed_keywords,
      COALESCE(MIN(CASE WHEN gsc_position > 0 THEN gsc_position ELSE NULL END),0) AS best_position
     FROM keywords
     WHERE client_id = ?`,
    [clientId]
  );

  const comp = await dbGet(
    `SELECT COALESCE(MIN(CASE WHEN our_position > 0 THEN our_position ELSE NULL END),0) AS best_competitor_position
     FROM competitor_snapshots
     WHERE client_id = ? AND audit_date >= ?`,
    [clientId, sinceIso]
  );

  return {
    totalKeywords: safeNumber(kw?.total_keywords),
    publishedKeywords: safeNumber(kw?.published_keywords),
    indexedKeywords: safeNumber(kw?.indexed_keywords),
    bestPosition: safeNumber(kw?.best_position || comp?.best_competitor_position),
  };
}

function deriveBusinessKpi(metrics, objectiveConfig = {}) {
  const paidConversions = metrics.googleAds.conversions + metrics.metaAds.conversions;
  const totalSpend = metrics.googleAds.spend + metrics.metaAds.spend;
  const cpa = paidConversions > 0 ? totalSpend / paidConversions : 0;

  const defaultValuePerConversion = 150000;
  const roas = totalSpend > 0 ? (paidConversions * defaultValuePerConversion) / totalSpend : 0;

  const convProgress = objectiveConfig.targetConversions > 0
    ? Math.min(1.2, (paidConversions + metrics.funnel.conversions) / objectiveConfig.targetConversions)
    : 0;
  const cpaProgress = objectiveConfig.targetCPA > 0 && cpa > 0
    ? Math.min(1.2, objectiveConfig.targetCPA / cpa)
    : 0;
  const roasProgress = objectiveConfig.targetROAS > 0
    ? Math.min(1.2, roas / objectiveConfig.targetROAS)
    : 0;

  const activeComponents = [
    objectiveConfig.targetConversions > 0 ? convProgress : null,
    objectiveConfig.targetCPA > 0 ? cpaProgress : null,
    objectiveConfig.targetROAS > 0 ? roasProgress : null,
  ].filter((v) => v !== null);

  const objectiveFitScore = activeComponents.length > 0
    ? Math.round((activeComponents.reduce((sum, v) => sum + v, 0) / activeComponents.length) * 100)
    : (paidConversions + metrics.funnel.conversions > 0 ? 65 : 45);

  return {
    totalConversions: paidConversions + metrics.funnel.conversions,
    paidConversions,
    totalSpend,
    cpa,
    roas,
    conversionSource: metrics.funnel.topSource || '-',
    googleRankBest: metrics.seo.bestPosition || 0,
    objectiveFitScore,
    objectiveTarget: {
      conversions: objectiveConfig.targetConversions,
      cpa: objectiveConfig.targetCPA,
      roas: objectiveConfig.targetROAS,
    },
  };
}

function buildRecommendations(metrics, kpi, services, adsProfile, objectiveConfig = {}) {
  const rec = {
    google_ads: [],
    meta_ads: [],
    ui_ux: [],
    content_promo: [],
    seo_gsc_backlink: [],
  };

  if (services.includes('google-ads')) {
    const biddingPlan = choosePhaseAwareBiddingPlan({
      adsProfile,
      spend: metrics.googleAds.spend,
      conversions: metrics.googleAds.conversions,
      clicks: metrics.googleAds.clicks,
      impressions: metrics.googleAds.impressions,
      allTimeConversions: kpi.paidConversions,
    });

    rec.google_ads.push(`Phase ${biddingPlan.phase}: gunakan ${biddingPlan.mode}. ${biddingPlan.reason}`);

    if (metrics.googleAds.spend > 0 && metrics.googleAds.conversions === 0) {
      rec.google_ads.push('Stop/limit ad group dengan spend tinggi tanpa conversion >24 jam.');
      rec.google_ads.push('Review search term intent dan tambah negative keyword komersial rendah.');
    }
    if (kpi.cpa > 0 && kpi.cpa > 200000) {
      rec.google_ads.push(
        biddingPlan.canSuggestBudgetChange
          ? 'CPA tinggi: turunkan bid pada keyword broad, lalu redistribusi budget ke exact atau phrase winners.'
          : 'CPA tinggi: turunkan bid pada keyword broad dan alihkan tekanan ke exact atau phrase winners tanpa menaikkan budget total.'
      );
    }
    if (metrics.googleAds.ctr < 0.015 && metrics.googleAds.impressions > 1000) {
      rec.google_ads.push('CTR rendah: refresh headline + offer, buat 2 varian RSA dengan value proposition kuat.');
    }
    rec.google_ads.push(biddingPlan.budgetGuardNote);
  }

  if (services.includes('meta-ads')) {
    if (metrics.metaAds.spend > 0 && metrics.metaAds.conversions === 0) {
      rec.meta_ads.push('Creative fatigue check: refresh 3 creative baru dengan hook berbeda.');
      rec.meta_ads.push('Pisahkan audience warm vs cold dan evaluasi placement boros.');
    }
    if (metrics.metaAds.ctr < 0.01 && metrics.metaAds.impressions > 1000) {
      rec.meta_ads.push('CTR Meta rendah: ubah thumbnail first-frame dan CTA copy.');
    }
  }

  if (metrics.funnel.sessions >= 100 && metrics.funnel.conversions === 0) {
    rec.ui_ux.push('Funnel mismatch: traffic tinggi tanpa conversion. Audit CTA utama dan form friction.');
    rec.ui_ux.push(`Landing utama ${metrics.funnel.topLanding} harus disesuaikan dengan intent keyword ${metrics.funnel.topKeyword}.`);
  }

  if (metrics.funnel.bounceRate >= 0.65) {
    rec.ui_ux.push('Bounce rate tinggi: percepat load <2.5s, ringkas hero section, dan tampilkan social proof di atas fold.');
  }

  if (metrics.seo.bestPosition > 1.5 || metrics.seo.bestPosition === 0) {
    rec.seo_gsc_backlink.push('Target rank #1 belum tercapai: dorong cluster konten komersial + internal link topical.');
    rec.seo_gsc_backlink.push('Prioritaskan indexing URL money page dan tambah backlink contextual ke landing conversion.');
  }

  const backlinkEffect = metrics.seo.indexedKeywords > 0
    ? `Backlink membantu discovery/indexing; URL indexed saat ini ${metrics.seo.indexedKeywords}.`
    : 'Efek backlink belum muncul karena indeks URL masih rendah.';
  rec.seo_gsc_backlink.push(backlinkEffect);

  if (kpi.roas < 1 && kpi.totalSpend > 0) {
    rec.content_promo.push('ROAS rendah: sinkronkan promo copy Ads dan offer landing page agar lebih relevan dengan intent.');
  }
  if (objectiveConfig.hasTargets && kpi.objectiveFitScore < 70) {
    rec.content_promo.push('Objective fit masih rendah: prioritaskan eksperimen channel yang langsung mendorong target konversi/CPA/ROAS client.');
    rec.ui_ux.push('Objective fit <70: validasi ulang friction funnel utama dan pastikan CTA sesuai objective konversi client.');
  }
  rec.content_promo.push('Gunakan insight keyword/source conversion untuk materi promo mingguan lintas Ads + SEO.');

  return rec;
}

function buildExecutiveSummary(client, metrics, kpi, objectiveConfig = {}) {
  const lines = [
    `Fokus utama ${client.nama}: konversi, sumber konversi, CPA turun, rank Google #1, dan ROAS sehat.`,
    `Konversi total periode ini: ${kpi.totalConversions}. Sumber dominan: ${kpi.conversionSource}.`,
    `Paid spend: Rp${Math.round(kpi.totalSpend).toLocaleString('id-ID')} | CPA: ${kpi.cpa > 0 ? `Rp${Math.round(kpi.cpa).toLocaleString('id-ID')}` : '-'} | ROAS proxy: ${kpi.roas.toFixed(2)}.`,
    `Objective fit score: ${kpi.objectiveFitScore}/100${objectiveConfig.hasTargets ? ` (target conv=${objectiveConfig.targetConversions || '-'}, cpa=${objectiveConfig.targetCPA || '-'}, roas=${objectiveConfig.targetROAS || '-'})` : ' (target belum terdefinisi, gunakan baseline conversion progression)'}.`,
    `SEO/GSC: indexed ${metrics.seo.indexedKeywords}/${metrics.seo.totalKeywords} keyword, best rank ${kpi.googleRankBest || '-'}.`,
  ];

  if (metrics.biddingPlan?.mode) {
    lines.push(`Ads phase ${metrics.biddingPlan.phase}: ${metrics.biddingPlan.mode}. ${metrics.biddingPlan.budgetGuardNote}`);
  }

  if (metrics.funnel.sessions >= 100 && metrics.funnel.conversions === 0) {
    lines.push('Anomali funnel aktif: traffic tinggi tanpa conversion, butuh tindakan cepat di CTA/form/intent landing.');
  }

  return lines.join('\n');
}

function scoreBand(value) {
  const num = Number(value || 0);
  if (num >= 75) return 'strong';
  if (num >= 55) return 'watch';
  return 'critical';
}

function resolveMetricTargetForPrimaryMetric(primaryMetric = '', objectiveConfig = {}) {
  const metric = String(primaryMetric || '').toLowerCase();
  if (metric.includes('cpa')) {
    return {
      metric: 'cpa',
      target: Number(objectiveConfig.targetCPA || 0) || null,
    };
  }
  if (metric.includes('roas')) {
    return {
      metric: 'roas',
      target: Number(objectiveConfig.targetROAS || 0) || null,
    };
  }
  if (metric.includes('conversion')) {
    return {
      metric: 'conversions',
      target: Number(objectiveConfig.targetConversions || 0) || null,
    };
  }
  return {
    metric: String(primaryMetric || 'unknown'),
    target: null,
  };
}

function inferDivisionSignals(metrics = {}, kpi = {}, objectiveConfig = {}) {
  const googleAdsCpaGapPct = objectiveConfig.targetCPA > 0 && kpi.cpa > 0
    ? Number((((kpi.cpa - objectiveConfig.targetCPA) / objectiveConfig.targetCPA) * 100).toFixed(2))
    : null;
  const seoRankGap = kpi.googleRankBest > 0
    ? Number((kpi.googleRankBest - 1).toFixed(2))
    : null;

  return {
    google_ads: {
      key: 'google_ads',
      enabled: Array.isArray(metrics.services) && metrics.services.includes('google-ads'),
      score: Number((100 - Math.min(100, kpi.cpa > 0 ? (kpi.cpa / Math.max(1, objectiveConfig.targetCPA || kpi.cpa)) * 35 : 65)).toFixed(2)),
      status: metrics.googleAds?.spend > 0 && Number(metrics.googleAds?.conversions || 0) === 0
        ? 'critical'
        : (googleAdsCpaGapPct !== null && googleAdsCpaGapPct > 30 ? 'watch' : 'strong'),
      signals: {
        spend: Number(metrics.googleAds?.spend || 0),
        conversions: Number(metrics.googleAds?.conversions || 0),
        cpa: Number(kpi.cpa || 0),
        ctr: Number(metrics.googleAds?.ctr || 0),
        campaigns: Number(metrics.googleAds?.campaigns || 0),
        cpaGapPct: googleAdsCpaGapPct,
      },
      diagnosis: metrics.googleAds?.spend > 0 && Number(metrics.googleAds?.conversions || 0) === 0
        ? 'Spend aktif tanpa konversi; prioritas pada intent cleanup, negative keyword, dan bid guard.'
        : 'Performa Google Ads stabil relatif terhadap objective saat ini.',
    },
    meta_ads: {
      key: 'meta_ads',
      enabled: Array.isArray(metrics.services) && metrics.services.includes('meta-ads'),
      score: Number((Number(metrics.metaAds?.conversions || 0) > 0 ? 72 : (Number(metrics.metaAds?.spend || 0) > 0 ? 58 : 50)).toFixed(2)),
      status: Number(metrics.metaAds?.spend || 0) > 0 && Number(metrics.metaAds?.conversions || 0) === 0
        ? 'watch'
        : (Number(metrics.metaAds?.conversions || 0) > 0 ? 'strong' : 'watch'),
      signals: {
        spend: Number(metrics.metaAds?.spend || 0),
        conversions: Number(metrics.metaAds?.conversions || 0),
        ctr: Number(metrics.metaAds?.ctr || 0),
        campaigns: Number(metrics.metaAds?.campaigns || 0),
      },
      diagnosis: Number(metrics.metaAds?.spend || 0) > 0 && Number(metrics.metaAds?.conversions || 0) === 0
        ? 'Meta spend berjalan tetapi konversi belum terbukti; butuh rotasi creative + evaluasi audience.'
        : 'Meta Ads belum dominan pada strategi saat ini.',
    },
    seo_gsc_backlink: {
      key: 'seo_gsc_backlink',
      enabled: Array.isArray(metrics.services) && (metrics.services.includes('seo') || metrics.services.includes('gsc') || metrics.services.includes('backlink')),
      score: Number((kpi.googleRankBest > 0 ? Math.max(45, 100 - (kpi.googleRankBest * 5)) : 50).toFixed(2)),
      status: kpi.googleRankBest > 0 && kpi.googleRankBest <= 3
        ? 'strong'
        : (Number(metrics.seo?.indexedKeywords || 0) > 0 ? 'watch' : 'critical'),
      signals: {
        indexedKeywords: Number(metrics.seo?.indexedKeywords || 0),
        totalKeywords: Number(metrics.seo?.totalKeywords || 0),
        bestPosition: Number(kpi.googleRankBest || 0),
        rankGapToTop1: seoRankGap,
      },
      diagnosis: kpi.googleRankBest > 0 && kpi.googleRankBest <= 3
        ? 'Posisi SEO sudah kompetitif untuk keyword prioritas.'
        : 'Posisi SEO belum stabil di top ranking; perlu eksekusi konten + indexing + backlink terarah.',
    },
    analytics_uiux: {
      key: 'analytics_uiux',
      enabled: Array.isArray(metrics.services) && (metrics.services.includes('analytics') || metrics.services.includes('ga4')),
      score: Number((metrics.funnel?.bounceRate >= 0.7 ? 45 : (metrics.funnel?.conversions > 0 ? 75 : 58)).toFixed(2)),
      status: Number(metrics.funnel?.sessions || 0) >= 100 && Number(metrics.funnel?.conversions || 0) === 0
        ? 'critical'
        : (Number(metrics.funnel?.bounceRate || 0) >= 0.65 ? 'watch' : 'strong'),
      signals: {
        sessions: Number(metrics.funnel?.sessions || 0),
        conversions: Number(metrics.funnel?.conversions || 0),
        bounceRate: Number(metrics.funnel?.bounceRate || 0),
        topSource: metrics.funnel?.topSource || '-',
        topLanding: metrics.funnel?.topLanding || '-',
      },
      diagnosis: Number(metrics.funnel?.sessions || 0) >= 100 && Number(metrics.funnel?.conversions || 0) === 0
        ? 'Funnel mismatch: traffic tinggi tetapi konversi nol; perlu audit CTA/form dan message match.'
        : 'Funnel cukup stabil untuk baseline saat ini.',
    },
  };
}

function flattenDivisionRecommendations(recommendations = {}, delegationRows = [], objectiveConfig = {}) {
  if (Array.isArray(delegationRows) && delegationRows.length > 0) {
    return delegationRows.map((row) => {
      const metricTarget = resolveMetricTargetForPrimaryMetric(row.primaryMetric, objectiveConfig);
      return {
        area: String(row.actionArea || 'General'),
        priority: String(row.priority || 'medium'),
        action: String(row.recommendation || ''),
        expectedOutcome: String(row.expectedOutcome || ''),
        risk: classifyActionRisk(row),
        delegatedWorker: String(row.delegatedWorker || ''),
        metricTarget,
      };
    });
  }

  const map = [
    ['google_ads', 'Google Ads'],
    ['meta_ads', 'Meta Ads'],
    ['ui_ux', 'UI/UX'],
    ['content_promo', 'Content/Promo'],
    ['seo_gsc_backlink', 'SEO/GSC/Backlink'],
  ];
  const flattened = [];
  for (const [key, area] of map) {
    const list = Array.isArray(recommendations[key]) ? recommendations[key] : [];
    list.forEach((item, index) => {
      flattened.push({
        area,
        priority: index === 0 ? 'high' : 'medium',
        action: String(item || ''),
        expectedOutcome: 'improve KPI trajectory',
        risk: classifyActionRisk({ actionArea: area, recommendation: item }),
        delegatedWorker: '',
        metricTarget: resolveMetricTargetForPrimaryMetric('', objectiveConfig),
      });
    });
  }
  return flattened;
}

async function buildCrossDivisionStrategyPayload({
  client,
  reportType,
  metrics,
  kpi,
  recommendations,
  objectiveConfig,
  freshness,
  confidenceScore,
  delegationRows,
}) {
  const clientId = String(client?.client_id || '');
  const nowIso = new Date().toISOString();

  const [patternRows, recentActionRows, latestCompetitorResearch, competitorGapRows] = await Promise.all([
    dbAll(
      `SELECT pattern_text, confidence, times_repeated, evidence_count, pattern_status, updated_at
       FROM strategy_patterns
       WHERE client_id = ?
       ORDER BY confidence DESC, evidence_count DESC, times_repeated DESC, datetime(updated_at) DESC
       LIMIT 10`,
      [clientId]
    ).catch(() => []),
    dbAll(
      `SELECT action_area, recommendation, status, approval_status, created_at, last_run_at
       FROM strategy_action_queue
       WHERE client_id = ?
       ORDER BY datetime(COALESCE(last_run_at, created_at)) DESC
       LIMIT 25`,
      [clientId]
    ).catch(() => []),
    dbGet(
      `SELECT id, research_date, summary, recommendations_json, created_at
       FROM competitor_research
       WHERE client_id = ?
       ORDER BY datetime(COALESCE(research_date, created_at)) DESC
       LIMIT 1`,
      [clientId]
    ).catch(() => null),
    dbAll(
      `SELECT keyword, competitor_domain, our_position, competitor_position, gap_score, audit_date
       FROM competitor_snapshots
       WHERE client_id = ?
       ORDER BY gap_score DESC
       LIMIT 5`,
      [clientId]
    ).catch(() => []),
  ]);

  const divisionSignals = inferDivisionSignals(metrics, kpi, objectiveConfig);
  const divisions = Object.values(divisionSignals).map((item) => ({
    ...item,
    band: scoreBand(item.score),
  }));
  const normalizedActions = flattenDivisionRecommendations(recommendations, delegationRows, objectiveConfig);

  const actionOutcomeSummary = recentActionRows.reduce((acc, row) => {
    const status = String(row.status || 'unknown').toLowerCase();
    acc[status] = Number(acc[status] || 0) + 1;
    return acc;
  }, {});

  const weakDivisions = divisions.filter((d) => ['critical', 'watch'].includes(d.status)).map((d) => d.key);
  const strongDivisions = divisions.filter((d) => d.status === 'strong').map((d) => d.key);

  const gaps = [];
  if (Number(metrics.googleAds?.spend || 0) > 0 && Number(metrics.googleAds?.conversions || 0) === 0) {
    gaps.push('Paid traffic berjalan tetapi konversi Google Ads masih nol.');
  }
  if (Number(metrics.funnel?.sessions || 0) >= 100 && Number(metrics.funnel?.conversions || 0) === 0) {
    gaps.push('Traffic funnel tinggi namun belum terkonversi (indikasi mismatch intent/CTA).');
  }
  if (Number(kpi.googleRankBest || 0) === 0 || Number(kpi.googleRankBest || 0) > 3) {
    gaps.push('SEO belum konsisten di posisi atas untuk keyword prioritas.');
  }
  if (!latestCompetitorResearch && (!competitorGapRows || competitorGapRows.length === 0)) {
    gaps.push('Sinyal kompetitor belum cukup untuk prioritisasi gap keyword yang agresif.');
  }

  return {
    version: 'cross-division-strategy.v1',
    generatedAt: nowIso,
    reportType: String(reportType || 'daily'),
    client: {
      clientId,
      name: String(client?.nama || ''),
      domain: String(client?.domain || ''),
      services: Array.isArray(metrics.services) ? metrics.services : [],
    },
    analysisWindow: {
      since: String(metrics.sinceIso || ''),
      until: nowIso,
    },
    freshnessGate: {
      thresholdHours: Number(freshness?.thresholdHours || getStrategyFreshnessThresholdHours()),
      ok: Boolean(freshness?.ok ?? true),
      checks: Array.isArray(freshness?.checks) ? freshness.checks : [],
    },
    objectiveTargets: {
      conversions: Number(objectiveConfig.targetConversions || 0),
      cpa: Number(objectiveConfig.targetCPA || 0),
      roas: Number(objectiveConfig.targetROAS || 0),
      hasTargets: Boolean(objectiveConfig.hasTargets),
    },
    kpiSnapshot: {
      totalConversions: Number(kpi.totalConversions || 0),
      paidConversions: Number(kpi.paidConversions || 0),
      totalSpend: Number(kpi.totalSpend || 0),
      cpa: Number(kpi.cpa || 0),
      roas: Number(kpi.roas || 0),
      objectiveFitScore: Number(kpi.objectiveFitScore || 0),
      confidenceScore: Number(confidenceScore || 0),
    },
    divisions,
    analysis: {
      strongDivisions,
      weakDivisions,
      gaps,
      recommendationCount: normalizedActions.length,
    },
    recommendations: normalizedActions,
    historical: {
      patternSignals: patternRows.map((row) => ({
        pattern: row.pattern_text,
        confidence: Number(row.confidence || 0),
        evidenceCount: Number(row.evidence_count || 0),
        status: String(row.pattern_status || 'learning'),
        timesRepeated: Number(row.times_repeated || 0),
        updatedAt: row.updated_at,
      })),
      recentlyTried: recentActionRows.map((row) => ({
        area: row.action_area,
        recommendation: row.recommendation,
        status: row.status,
        approvalStatus: row.approval_status,
        createdAt: row.created_at,
        lastRunAt: row.last_run_at,
      })),
      outcomeSummary: actionOutcomeSummary,
    },
    competition: {
      latestResearchAt: latestCompetitorResearch?.created_at || null,
      researchSummary: latestCompetitorResearch?.summary || null,
      recommendations: parseJsonSafe(latestCompetitorResearch?.recommendations_json, []),
      topGapKeywords: competitorGapRows.map((row) => ({
        keyword: row.keyword,
        competitor: row.competitor_domain,
        ourPosition: Number(row.our_position || 0),
        competitorPosition: Number(row.competitor_position || 0),
        gapScore: Number(row.gap_score || 0),
        auditDate: row.audit_date,
      })),
    },
  };
}

async function prepareStrategyForClient(clientId, reportType = 'daily') {
  await ensureStrategistTables();

  const client = await dbGet(
    `SELECT client_id, nama, domain, layanan, email_reporting, conversion_goals, kpi_targets
     FROM clients
     WHERE client_id = ?`,
    [clientId]
  );
  if (!client) throw new Error(`Client not found: ${clientId}`);

  const services = await fetchClientEffectiveServices(client);
  const sinceIso = getWindowStartIso(reportType);
  const freshness = await evaluateStrategyDataFreshness(clientId, services, getStrategyFreshnessThresholdHours());

  if (!freshness.ok) {
    const stalePreview = freshness.staleChecks
      .map((item) => `${item.service}:${item.reason}${item.lagHours !== null ? `(${item.lagHours}h)` : ''}`)
      .join(' | ')
      .slice(0, 500);

    await logDecisionAudit({
      clientId,
      decisionType: 'strategy_freshness_gate',
      reportType,
      decisionPayload: {
        blocked: true,
        thresholdHours: freshness.thresholdHours,
        staleChecks: freshness.staleChecks,
      },
      skillExpected: 'pipeline-strategist',
      skillUsed: 'pipeline-strategist',
      complianceStatus: 'fallback',
      fallbackUsed: true,
      confidenceScore: 0,
    }).catch(() => null);

    await emitSystemEvent({
      clientId,
      eventType: 'strategy_freshness_blocked',
      source: 'pipeline-strategist',
      severity: 'warning',
      cooldownMinutes: 180,
      dedupeKey: `strategy-freshness:${clientId}`,
      payload: {
        clientName: client.nama,
        thresholdHours: freshness.thresholdHours,
        staleChecks: freshness.staleChecks,
        summary: `Strategi diblokir karena data stale (${stalePreview})`,
      },
    }).catch(() => null);

    await sendAlert(
      'WARNING',
      'STRATEGY_DATA_STALE_BLOCKED',
      client.nama || clientId,
      `Strategi ${reportType} diblokir: data stale melebihi ${freshness.thresholdHours} jam.`,
      stalePreview,
      'Pulihkan collector terkait lalu jalankan ulang strategist batch.'
    ).catch(() => null);

    const staleError = new Error(`stale_data_blocked:${stalePreview}`);
    staleError.code = 'STALE_DATA';
    staleError.freshness = freshness;
    throw staleError;
  }

  await resolveSystemEvent({ dedupeKey: `strategy-freshness:${clientId}` }).catch(() => null);

  await logDecisionAudit({
    clientId,
    decisionType: 'strategy_freshness_gate',
    reportType,
    decisionPayload: {
      blocked: false,
      thresholdHours: freshness.thresholdHours,
      checks: freshness.checks,
    },
    skillExpected: 'pipeline-strategist',
    skillUsed: 'pipeline-strategist',
    complianceStatus: 'ok',
    fallbackUsed: false,
    confidenceScore: 1,
  }).catch(() => null);

  const [googleAds, metaAds, funnel, seo, adsProfile] = await Promise.all([
    aggregateAds(clientId, 'google_ads', sinceIso),
    aggregateAds(clientId, 'meta_ads', sinceIso),
    aggregateFunnel(clientId, sinceIso),
    aggregateSeo(clientId, sinceIso),
    fetchClientAdsProfile(clientId),
  ]);

  const biddingPlan = choosePhaseAwareBiddingPlan({
    adsProfile,
    spend: googleAds.spend,
    conversions: googleAds.conversions,
    clicks: googleAds.clicks,
    impressions: googleAds.impressions,
    allTimeConversions: googleAds.conversions,
  });

  const objectiveConfig = normalizeClientObjectives(client);

  const metrics = {
    sinceIso,
    services,
    googleAds,
    metaAds,
    funnel,
    seo,
    adsProfile,
    biddingPlan,
  };

  const kpi = deriveBusinessKpi(metrics, objectiveConfig);
  const recommendations = buildRecommendations(metrics, kpi, services, adsProfile, objectiveConfig);
  let executiveSummary = buildExecutiveSummary(client, metrics, kpi, objectiveConfig);

  // ─── LLM REFINEMENT PASS ───────────────────────────────────────────────────
  // Load per-client RAG + enrich executive summary with Groq
  try {
    const ragLookupKey = client.domain || client.client_id;
    const clientRag = getReleventContext(ragLookupKey).slice(0, 2500);
    if (clientRag && clientRag.length > 100) {
      // Load competitor intelligence for this client
      let competitorSection = '';
      try {
        const compRows = await dbAll(
          `SELECT keyword, our_position, competitor_domain, competitor_position, gap_score
           FROM competitor_snapshots WHERE client_id=? ORDER BY gap_score DESC LIMIT 8`,
          [clientId]
        );
        if (compRows && compRows.length > 0) {
          competitorSection = '\n\nData Kompetitor (top gaps):\n' +
            compRows.map(r =>
              `- Keyword: "${r.keyword}" | Posisi kita: ${r.our_position} | Kompetitor: ${r.competitor_domain} pos ${r.competitor_position} | Gap: ${r.gap_score}`
            ).join('\n');
        }
      } catch (_) { /* ignore if table missing */ }

      const refinePrompt = `Kamu adalah Senior Performance Strategist untuk klien "${client.nama}" (${client.domain}).

Konteks bisnis klien:
${clientRag}

Data performa terkini:
- Total Spend: Rp${Number(kpi.totalSpend || 0).toLocaleString('id-ID')}
- Total Konversi: ${kpi.totalConversions || 0}
- CPA: ${kpi.cpa ? `Rp${Math.round(kpi.cpa).toLocaleString('id-ID')}` : 'N/A'}
- Bounce Rate: ${metrics.funnel?.bounceRate?.toFixed(1) || 'N/A'}%
- Rekomendasi rule-based: ${JSON.stringify(recommendations).slice(0, 800)}${competitorSection}

Tulis ringkasan eksekutif 3-4 kalimat yang spesifik, berdasarkan konteks bisnis klien ini. Jika ada data kompetitor, sebutkan peluang gap yang bisa dieksploitasi. Jangan generik. Gunakan Bahasa Indonesia profesional.`;

      // callGeminiFast: gemini-2.0-flash — hemat token untuk executive summary (pendek)
      const refined = await callGeminiFast(
        `Kamu Senior Performance Strategist. Buat ringkasan eksekutif yang spesifik berdasarkan data dan konteks bisnis klien.`,
        refinePrompt,
        { maxOutputTokens: 400, temperature: 0.4 }
      );
      if (refined && refined.success && refined.content && refined.content.length > 50) {
        executiveSummary = refined.content.trim();
      }
    }
  } catch (llmErr) {
    console.warn('[pipeline-strategist] LLM refinement skipped:', llmErr.message);
  }
  // ────────────────────────────────────────────────────────────────────────────

  const confidenceScore = (() => {
    let score = 0.5;
    if (googleAds.impressions > 0 || metaAds.impressions > 0) score += 0.15;
    if (funnel.sessions > 0) score += 0.15;
    if (seo.totalKeywords > 0) score += 0.1;
    if (seo.bestPosition > 0) score += 0.1;
    return Math.min(1, Number(score.toFixed(2)));
  })();

  const delegationRows = buildDelegationPlan(recommendations, kpi);
  const crossDivisionPayload = await buildCrossDivisionStrategyPayload({
    client,
    reportType,
    metrics,
    kpi,
    recommendations,
    objectiveConfig,
    freshness,
    confidenceScore,
    delegationRows,
  });

  const insert = await dbRun(
    `INSERT INTO client_strategy_snapshots
     (client_id, report_type, metrics_json, recommendations_json, executive_summary, confidence_score, status, division)
     VALUES (?, ?, ?, ?, ?, ?, 'ready', 'cross-division')`,
    [
      clientId,
      reportType,
      JSON.stringify({ ...metrics, kpi, crossDivisionPayload }),
      JSON.stringify(recommendations),
      executiveSummary,
      confidenceScore,
    ]
  );

  crossDivisionPayload.snapshotId = insert.lastID;
  await dbRun(
    `UPDATE client_strategy_snapshots
     SET metrics_json = ?
     WHERE id = ?`,
    [JSON.stringify({ ...metrics, kpi, crossDivisionPayload }), insert.lastID]
  );

  await logDecisionAudit({
    clientId,
    decisionType: 'strategy_snapshot',
    reportType,
    decisionPayload: {
      snapshotId: insert.lastID,
      services,
      sinceIso,
      totalConversions: kpi.totalConversions,
      totalSpend: kpi.totalSpend,
    },
    skillExpected: 'pipeline-strategist',
    skillUsed: 'pipeline-strategist',
    complianceStatus: 'ok',
    fallbackUsed: false,
    confidenceScore,
  });

  const delegationPlan = await persistDelegationPlan(
    insert.lastID,
    clientId,
    reportType,
    recommendations,
    kpi,
    confidenceScore,
    delegationRows
  );

  await logDecisionAudit({
    clientId,
    decisionType: 'strategy_delegation_queue',
    reportType,
    decisionPayload: {
      snapshotId: insert.lastID,
      delegatedActions: delegationPlan.insertedCount,
      workers: [...new Set(delegationPlan.rows.map((row) => row.delegatedWorker))],
    },
    skillExpected: 'pipeline-strategist',
    skillUsed: 'pipeline-strategist',
    complianceStatus: 'ok',
    fallbackUsed: false,
    confidenceScore,
  });

  return {
    snapshotId: insert.lastID,
    client,
    metrics: { ...metrics, kpi },
    crossDivisionPayload,
    recommendations,
    executiveSummary,
    confidenceScore,
    delegationRows: delegationPlan.rows,
    actionCount: delegationPlan.insertedCount,
    autoApprovedCount: delegationPlan.autoApprovedCount,
  };
}

async function maybeSendAdsStrategyDigest(strategyResult, reportType) {
  if (!strategyResult || reportType !== 'daily') return;
  const clientName = strategyResult.client?.nama || strategyResult.client?.client_id || 'Client';
  const kpi = strategyResult.metrics?.kpi || {};
  const adsRecs = Array.isArray(strategyResult.recommendations?.google_ads)
    ? strategyResult.recommendations.google_ads.filter(Boolean)
    : [];

  const weakPerformance = Number(kpi.totalSpend || 0) > 0 && Number(kpi.paidConversions || 0) === 0;
  if (!weakPerformance && adsRecs.length === 0) return;

  const topRecs = adsRecs.slice(0, 3).map((line, idx) => `${idx + 1}. ${line}`).join('\n');
  const summary = weakPerformance
    ? 'Performa Ads lemah terdeteksi: spend ada, conversion paid masih 0.'
    : 'Strategi Ads harian diperbarui berdasarkan data terbaru.';
  const detail = [
    `Objective Fit: ${Number(kpi.objectiveFitScore || 0)}/100`,
    `Spend: Rp${Math.round(Number(kpi.totalSpend || 0)).toLocaleString('id-ID')} | Paid Conv: ${Number(kpi.paidConversions || 0)}`,
    topRecs ? `Top Actions:\n${topRecs}` : 'Top Actions: -',
    'Guard: no-budget-change aktif, fokus pada bidding mode/query/negative keyword tanpa ubah budget.',
  ].join('\n');

  await sendAlert(
    'WARNING',
    'ADS_ALERT',
    clientName,
    summary,
    detail,
    'Review aksi harian Google Ads di briefing dan queue execution.'
  ).catch(() => null);
}

async function queueReportApprovalRequest(clientId, reportType, emailTarget, snapshotId, notes = '') {
  await ensureStrategistTables();

  const existing = await dbGet(
    `SELECT id FROM report_approval_queue
     WHERE client_id = ? AND report_type = ? AND status = 'pending'
     ORDER BY requested_at DESC
     LIMIT 1`,
    [clientId, reportType]
  );

  if (existing?.id) {
    await dbRun(
      `UPDATE report_approval_queue
       SET snapshot_id = ?, email_target = ?, requested_at = CURRENT_TIMESTAMP,
           notes = COALESCE(notes, '') || ?
       WHERE id = ?`,
      [snapshotId, emailTarget, notes ? `\n${notes}` : '', existing.id]
    );

    await dbRun(
      `UPDATE report_approval_queue
       SET status = 'superseded', notes = COALESCE(notes, '') || ?
       WHERE client_id = ? AND report_type = ? AND status = 'pending' AND id != ?`,
      ['\nSuperseded by latest pending approval request', clientId, reportType, existing.id]
    );

    await logDecisionAudit({
      clientId,
      decisionType: 'approval_queue_update',
      reportType,
      decisionPayload: { snapshotId, emailTarget, queueId: existing.id },
      skillExpected: 'pipeline-strategist',
      skillUsed: 'pipeline-strategist',
      complianceStatus: 'ok',
      fallbackUsed: false,
      confidenceScore: 1,
    });
    return;
  }

  await dbRun(
    `INSERT INTO report_approval_queue
     (client_id, report_type, email_target, snapshot_id, status, notes)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
    [clientId, reportType, emailTarget, snapshotId, notes]
  );

  await logDecisionAudit({
    clientId,
    decisionType: 'approval_queue_insert',
    reportType,
    decisionPayload: { snapshotId, emailTarget },
    skillExpected: 'pipeline-strategist',
    skillUsed: 'pipeline-strategist',
    complianceStatus: 'ok',
    fallbackUsed: false,
    confidenceScore: 1,
  });
}

async function listPendingReportApprovals(limit = 20) {
  await ensureStrategistTables();
  return dbAll(
    `SELECT q.id, q.client_id, q.report_type, q.email_target, q.requested_at,
            c.nama AS client_name, c.domain,
            s.executive_summary, s.confidence_score
     FROM report_approval_queue q
     JOIN clients c ON c.client_id = q.client_id
     LEFT JOIN client_strategy_snapshots s ON s.id = q.snapshot_id
     WHERE q.status = 'pending'
     ORDER BY q.requested_at DESC
     LIMIT ?`,
    [limit]
  );
}

async function listPendingActionApprovals(limit = 20) {
  await ensureStrategistTables();
  return dbAll(
    `SELECT q.id, q.client_id, q.report_type, q.action_area, q.priority,
            q.recommendation, q.delegated_worker, q.expected_outcome,
            q.primary_metric, q.source_ref, q.status, q.approval_status, q.created_at,
            c.nama AS client_name, c.domain
     FROM strategy_action_queue q
     JOIN clients c ON c.client_id = q.client_id
     WHERE q.status = 'proposed' AND q.approval_status = 'pending'
     ORDER BY CASE q.priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              q.created_at ASC
     LIMIT ?`,
    [limit]
  );
}

async function markApprovalStatus(clientId, reportType, status, approvedByChatId = '', notes = '') {
  await ensureStrategistTables();
  await dbRun(
    `UPDATE report_approval_queue
     SET status = ?, approved_at = CASE WHEN ? = 'approved' THEN CURRENT_TIMESTAMP ELSE approved_at END,
         approved_by_chat_id = ?, notes = COALESCE(notes, '') || ?
     WHERE id = (
       SELECT id FROM report_approval_queue
       WHERE client_id = ? AND report_type = ? AND status = 'pending'
       ORDER BY requested_at DESC
       LIMIT 1
     )`,
    [status, status, String(approvedByChatId || ''), notes ? `\n${notes}` : '', clientId, reportType]
  );

  await logDecisionAudit({
    clientId,
    decisionType: 'approval_status',
    reportType,
    decisionPayload: {
      status,
      approvedByChatId: String(approvedByChatId || ''),
    },
    skillExpected: 'human-approval,pipeline-strategist',
    skillUsed: 'human-approval,pipeline-strategist',
    complianceStatus: 'ok',
    fallbackUsed: false,
    confidenceScore: status === 'approved' ? 1 : 0.8,
  });
}

async function markActionApprovalStatus(actionId, status, approvedByChatId = '', notes = '') {
  await ensureStrategistTables();
  const id = Number(actionId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error('Invalid action id');
  }
  if (!['approved', 'rejected'].includes(status)) {
    throw new Error('Invalid action approval status');
  }

  const current = await dbGet(
    `SELECT id, client_id, report_type, recommendation, delegated_worker, status, approval_status
     FROM strategy_action_queue
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
  if (!current) throw new Error(`Action not found: ${id}`);
  if (current.status !== 'proposed') throw new Error(`Action ${id} is already ${current.status}`);
  assertApprovalStatusTransition(current.approval_status, status, `actionId=${id}`);
  if (status === 'rejected') {
    assertActionStatusTransition(current.status, 'rejected', `actionId=${id}`);
  }

  await dbRun(
    `UPDATE strategy_action_queue
     SET approval_status = ?,
         approved_at = CURRENT_TIMESTAMP,
         approved_by_chat_id = ?,
         approval_note = ?,
         updated_at = CURRENT_TIMESTAMP,
         status = CASE WHEN ? = 'rejected' THEN 'rejected' ELSE status END
     WHERE id = ? AND status = 'proposed' AND approval_status = 'pending'`,
    [status, String(approvedByChatId || ''), String(notes || ''), status, id]
  );

  const riskLevel = classifyActionRisk(current);

  // Strategy Logger — double-write approval event to Sheet + memory
  await onStrategyEvent({
    clientId: current.client_id,
    actionId: id,
    channel: current.action_area,
    actionType: status === 'approved' ? 'approval_granted' : 'approval_rejected',
    recommendation: current.recommendation,
    reasoning: String(notes || ''),
    status: status === 'rejected' ? 'rejected' : current.status,
    riskLevel,
    delegatedWorker: current.delegated_worker,
    result: '',
    rollbackId: buildRollbackNote(current),
    approvedBy: String(approvedByChatId || ''),
  }).catch(e => console.error('[PipelineStrategist] strategy log approval error:', e.message));

  await logStrategyActionAudit({
    actionId: id,
    clientId: current.client_id,
    reportType: current.report_type,
    eventType: status === 'approved' ? 'approval_granted' : 'approval_rejected',
    riskLevel,
    rollbackNote: buildRollbackNote(current),
    statusBefore: current.status,
    statusAfter: status === 'rejected' ? 'rejected' : current.status,
    approvalBefore: current.approval_status,
    approvalAfter: status,
    delegatedWorker: current.delegated_worker,
    recommendation: current.recommendation,
    note: String(notes || ''),
    actorChatId: String(approvedByChatId || ''),
  });

  await logDecisionAudit({
    clientId: current.client_id,
    decisionType: 'strategy_action_approval',
    reportType: current.report_type,
    decisionPayload: {
      actionId: id,
      status,
      delegatedWorker: current.delegated_worker,
      recommendation: current.recommendation,
      approvedByChatId: String(approvedByChatId || ''),
      notes: String(notes || ''),
    },
    skillExpected: 'human-approval,pipeline-strategist',
    skillUsed: 'human-approval,pipeline-strategist',
    complianceStatus: 'ok',
    fallbackUsed: false,
    confidenceScore: status === 'approved' ? 1 : 0.85,
  });

  return dbGet(
    `SELECT id, client_id, report_type, action_area, priority, recommendation,
            delegated_worker, expected_outcome, primary_metric, status,
            approval_status, approved_at, approved_by_chat_id, approval_note
     FROM strategy_action_queue
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
}

function groupActionsByClientWorker(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.client_id}::${row.delegated_worker || 'UNASSIGNED'}`;
    if (!groups.has(key)) {
      groups.set(key, {
        clientId: row.client_id,
        delegatedWorker: row.delegated_worker || 'UNASSIGNED',
        rows: [],
      });
    }
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

async function executeDelegatedWorker(group) {
  const worker = String(group.delegatedWorker || '').trim();
  if (!worker || worker === 'UNASSIGNED') {
    // Try skill-executor with action_area inference for unassigned actions
    const { executeSkillAction } = require('./middleware/skill-executor');
    const sqlite3 = require('sqlite3').verbose();
    const execDb = new sqlite3.Database(`${WORKSPACE}/agency.db`);
db.configure('busyTimeout', 5000);
    const results = [];
    const rowResults = [];
    for (const row of group.rows) {
      const res = await executeSkillAction(row, execDb);
      results.push(`[${row.id}] ${res.success ? 'OK' : 'FAIL'}: ${res.skill_used} — ${(res.output || res.error || '').slice(0, 200)}`);
      rowResults.push({
        id: Number(row.id),
        success: Boolean(res.success),
        skillUsed: String(res.skill_used || 'unknown'),
        output: String(res.output || '').slice(0, 1000),
        error: String(res.error || '').slice(0, 1000),
      });
    }
    execDb.close();
    return { summary: results.join('\n'), rowResults };
  }

  // ─── OpenClaw Skill-based execution (NEW) ─────────────────────────────
  const { WORKER_HANDLERS, executeSkillAction } = require('./middleware/skill-executor');
  if (WORKER_HANDLERS[worker]) {
    const sqlite3 = require('sqlite3').verbose();
    const execDb = new sqlite3.Database(`${WORKSPACE}/agency.db`);
db.configure('busyTimeout', 5000);
    const results = [];
    const rowResults = [];
    for (const row of group.rows) {
      const res = await executeSkillAction(row, execDb);
      results.push(`[${row.id}] ${res.success ? 'OK' : 'FAIL'}: ${res.skill_used} — ${(res.output || res.error || '').slice(0, 200)}`);
      rowResults.push({
        id: Number(row.id),
        success: Boolean(res.success),
        skillUsed: String(res.skill_used || 'unknown'),
        output: String(res.output || '').slice(0, 1000),
        error: String(res.error || '').slice(0, 1000),
      });
    }
    execDb.close();
    return { summary: results.join('\n'), rowResults };
  }

  // ─── Legacy workers (backward compat) ─────────────────────────────────
  if (worker === 'Ads-Patrol') {
    const ads = require('./ads-monitor');
    await ads.runAdsPatrol();
    return {
      summary: 'Ads patrol executed',
      rowResults: group.rows.map((row) => ({
        id: Number(row.id),
        success: true,
        skillUsed: 'ads-monitor',
        output: 'Ads patrol executed',
        error: '',
      })),
    };
  }

  if (worker === 'Meta-Patrol') {
    const { runMetaPatrol } = require('./meta-ads-monitor');
    await runMetaPatrol();
    return {
      summary: 'Meta patrol executed',
      rowResults: group.rows.map((row) => ({
        id: Number(row.id),
        success: true,
        skillUsed: 'meta-ads-monitor',
        output: 'Meta patrol executed',
        error: '',
      })),
    };
  }

  if (worker === 'Landing-Page-Audit') {
    const { runLandingPageAudit } = require('./landing-page-optimizer');
    await runLandingPageAudit();
    return {
      summary: 'Landing page audit executed',
      rowResults: group.rows.map((row) => ({
        id: Number(row.id),
        success: true,
        skillUsed: 'landing-page-audit',
        output: 'Landing page audit executed',
        error: '',
      })),
    };
  }

  if (worker === 'SEO-Writer') {
    const { runSEO } = require('./seo_writer');
    await runSEO();
    return {
      summary: 'SEO writer executed',
      rowResults: group.rows.map((row) => ({
        id: Number(row.id),
        success: true,
        skillUsed: 'seo-writer',
        output: 'SEO writer executed',
        error: '',
      })),
    };
  }

  if (worker === 'GSC-Indexer') {
    const { runGSCIndexer } = require('./gsc-submission');
    await runGSCIndexer();
    return {
      summary: 'GSC indexer executed',
      rowResults: group.rows.map((row) => ({
        id: Number(row.id),
        success: true,
        skillUsed: 'gsc-indexer',
        output: 'GSC indexer executed',
        error: '',
      })),
    };
  }

  // Fallback: try skill-executor for any unknown worker
  {
    const sqlite3sk = require('sqlite3').verbose();
    const execDb = new sqlite3sk.Database(`${WORKSPACE}/agency.db`);
    const results = [];
    const rowResults = [];
    for (const row of group.rows) {
      const res = await executeSkillAction(row, execDb);
      results.push(`[${row.id}] ${res.success ? 'OK' : 'FAIL'}: ${res.skill_used} — ${(res.output || res.error || '').slice(0, 200)}`);
      rowResults.push({
        id: Number(row.id),
        success: Boolean(res.success),
        skillUsed: String(res.skill_used || 'unknown'),
        output: String(res.output || '').slice(0, 1000),
        error: String(res.error || '').slice(0, 1000),
      });
    }
    execDb.close();
    return { summary: results.join('\n'), rowResults };
  }
}

function normalizeExecutionResult(execResult, groupRows = []) {
  if (execResult && typeof execResult === 'object') {
    const rows = Array.isArray(execResult.rowResults) ? execResult.rowResults : [];
    const byId = new Map();
    for (const row of rows) {
      const id = Number(row?.id);
      if (!Number.isFinite(id)) continue;

      // Detect API errors embedded in output (Google Ads style)
      let success = Boolean(row?.success);
      let output = String(row?.output || '');
      let error = String(row?.error || '');
      if (success && output.includes('"status": "error"') && output.includes('google_ads_api_error')) {
        success = false;
        try {
          const parsed = JSON.parse(output.match(/\{[\s\S]*"status"[\s\S]*\}/)?.[0] || '{}');
          error = parsed.details?.error?.toString().substring(0, 300) || output.substring(0, 300);
        } catch (_) {
          error = output.substring(0, 300);
        }
        output = '';
      }

      byId.set(id, {
        id,
        success,
        skillUsed: String(row?.skillUsed || row?.skill_used || 'unknown'),
        output,
        error,
      });
    }

    const mappedRows = groupRows
      .map((row) => byId.get(Number(row.id)))
      .filter(Boolean);

    const summary = String(execResult.summary || '').trim() ||
      mappedRows
        .map((r) => `[${r.id}] ${r.success ? 'OK' : 'FAIL'}: ${r.skillUsed} — ${(r.output || r.error || '').slice(0, 200)}`)
        .join('\n');

    return { summary, byId };
  }

  return {
    summary: String(execResult || ''),
    byId: new Map(),
  };
}

async function promoteEligiblePendingActions(limit = 200) {
  const candidates = await dbAll(
    `SELECT q.id,
            q.client_id,
            q.report_type,
            q.action_area,
            q.priority,
            q.recommendation,
            q.delegated_worker,
            q.status,
            q.approval_status,
            COALESCE(s.confidence_score, 0) AS confidence_score
     FROM strategy_action_queue
     q
     LEFT JOIN client_strategy_snapshots s ON s.id = q.snapshot_id
     WHERE q.status = 'proposed' AND q.approval_status = 'pending'
     ORDER BY q.created_at ASC
     LIMIT ?`,
    [Math.max(1, Number(limit || 200))]
  );

  let promoted = 0;
  for (const row of candidates) {
    const riskLevel = classifyActionRisk(row);
    const budgetSensitive = isBudgetChangeRecommendation(row.recommendation);
    const autoRule = resolveAutoApproveRule(
      { ...row, confidenceScore: Number(row.confidence_score || 0) },
      { riskLevel, budgetSensitive }
    );
    const autoApprove = Boolean(autoRule.eligible);
    if (!autoApprove) continue;

    await dbRun(
      `UPDATE strategy_action_queue
       SET approval_status = 'approved',
           approved_at = CURRENT_TIMESTAMP,
           approval_note = COALESCE(NULLIF(approval_note, ''), ?),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'proposed' AND approval_status = 'pending'`,
      [`auto-approved (${autoRule.ruleCode}) ${autoRule.reason}`, row.id]
    );

    await logStrategyActionAudit({
      actionId: row.id,
      clientId: row.client_id,
      reportType: row.report_type,
      eventType: 'auto_approved_safe_backlog',
      riskLevel,
      rollbackNote: buildRollbackNote(row),
      statusBefore: row.status,
      statusAfter: row.status,
      approvalBefore: row.approval_status,
      approvalAfter: 'approved',
      delegatedWorker: row.delegated_worker,
      recommendation: row.recommendation,
      note: `Auto-approved by backlog promotion rule ${autoRule.ruleCode}: ${autoRule.reason}`,
    });
    promoted += 1;
  }

  return promoted;
}

async function runStrategyActionQueue(options = {}) {
  await ensureStrategistTables();

  await promoteEligiblePendingActions(Number(options.promoteLimit || 300));

  // ── RECOVERY: Re-queue actions stuck at 'running' for >30min (likely mid-execution crash) ──
  const staleThreshold = 30; // minutes
  const staleUpdate = await dbRun(
    `UPDATE strategy_action_queue
     SET status = 'proposed',
         last_error_type = COALESCE(last_error_type, 'stale_runner'),
         failure_count = COALESCE(failure_count, 0) + 1,
         updated_at = CURRENT_TIMESTAMP
     WHERE status = 'running'
       AND approval_status = 'approved'
       AND dispatched_at < datetime('now', ?)`,
    [`-${staleThreshold} minutes`]
  );
  if (staleUpdate.changes > 0) {
    console.warn(`[Pipeline] Recovered ${staleUpdate.changes} stale 'running' actions to 'proposed'`);
  }

  const limit = Number(options.limit || 50);
  const deadLetterMaxFailures = getActionDeadLetterMaxFailures();
  const failedRequeueMinutes = getActionFailedRequeueMinutes();
  const rows = await dbAll(
    `SELECT id, snapshot_id, client_id, report_type, action_area, priority,
            recommendation, delegated_worker, expected_outcome, primary_metric,
         status, approval_status, created_at,
       queued_at, dispatched_at, delivered_at,
         COALESCE(failure_count, 0) AS failure_count,
         COALESCE(last_error_type, '') AS last_error_type
     FROM strategy_action_queue
     WHERE approval_status = 'approved'
       AND (
         status = 'proposed'
         OR (
           status = 'failed'
           AND COALESCE(last_error_type, '') = 'transient'
           AND COALESCE(failure_count, 0) < ?
           AND datetime(COALESCE(last_run_at, updated_at, created_at)) < datetime('now', ?)
         )
       )
     ORDER BY CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              created_at ASC
     LIMIT ?`,
    [deadLetterMaxFailures, `-${failedRequeueMinutes} minutes`, limit]
  );

  if (rows.length === 0) {
    const learningSync = await syncUnsyncedStrategyLearning(Number(options.learningSyncLimit || 200));
    const patternPlaybookSync = await syncPatternSignalsForClients(learningSync.clientIds || []);
    return {
      totalActions: 0,
      groupedRuns: 0,
      groupsSuccess: 0,
      groupsFailed: 0,
      actionsDone: 0,
      actionsFailed: 0,
      actionsDeadLetter: 0,
      deliveryProof: {
        total: 0,
        dispatched: 0,
        delivered: 0,
        mismatchDoneVsDelivered: 0,
        avgQueueToDispatchMinutes: 0,
        avgQueueToDeliveryMinutes: 0,
        dispatchSlaBreaches: 0,
        deliverySlaBreaches: 0,
        dispatchSlaMinutes: getStrategyDispatchSlaMinutes(),
        deliverySlaMinutes: getStrategyDeliverySlaMinutes(),
      },
      learningSync,
      patternPlaybookSync,
      details: [],
    };
  }

  const groups = groupActionsByClientWorker(rows);
  const summary = {
    totalActions: rows.length,
    groupedRuns: groups.length,
    groupsSuccess: 0,
    groupsFailed: 0,
    actionsDone: 0,
    actionsFailed: 0,
    actionsDeadLetter: 0,
    deliveryProof: {
      total: 0,
      dispatched: 0,
      delivered: 0,
      mismatchDoneVsDelivered: 0,
      avgQueueToDispatchMinutes: 0,
      avgQueueToDeliveryMinutes: 0,
      dispatchSlaBreaches: 0,
      deliverySlaBreaches: 0,
      dispatchSlaMinutes: getStrategyDispatchSlaMinutes(),
      deliverySlaMinutes: getStrategyDeliverySlaMinutes(),
    },
    details: [],
  };
  const deadLetterDigest = [];
  const processedIds = new Set();

  for (const group of groups) {
    const ids = group.rows.map((r) => Number(r.id)).filter(Boolean);
    const placeholders = ids.map(() => '?').join(',');

    for (const row of group.rows) {
      assertActionStatusTransition(row.status, 'running', `queue-runner:${row.id}`);
    }

    await dbRun(
      `UPDATE strategy_action_queue
       SET status = 'running',
           dispatched_at = COALESCE(dispatched_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE id IN (${placeholders}) AND status IN ('proposed','failed')`,
      ids
    );

    for (const row of group.rows) {
      await logStrategyActionAudit({
        actionId: row.id,
        clientId: row.client_id,
        reportType: row.report_type,
        eventType: 'execution_started',
        riskLevel: classifyActionRisk(row),
        rollbackNote: buildRollbackNote(row),
        statusBefore: row.status,
        statusAfter: 'running',
        approvalBefore: row.approval_status,
        approvalAfter: row.approval_status,
        delegatedWorker: row.delegated_worker,
        recommendation: row.recommendation,
        note: row.status === 'failed'
          ? `Retry execution start via ${group.delegatedWorker}`
          : `Grouped execution start via ${group.delegatedWorker}`,
      });
    }

    try {
      const execRetry = await executeDelegatedWorkerWithRetry(group);
      if (!execRetry.ok) {
        throw Object.assign(new Error(execRetry.finalMessage), {
          retryMeta: execRetry,
        });
      }

      const normalizedExec = execRetry.normalizedExec;
      const execSummary = String(execRetry.summary || 'Execution finished').slice(0, 1000);

      const metricBeforeById = new Map();

      // ══════════════════════════════════════════════════════════
      // METRIC MONITORING: Capture metric before execution (non-fatal)
      // ══════════════════════════════════════════════════════════
      try {
        const { getMetricValue } = require('./metric-monitor');
        const metricPromises = group.rows.map(async (row) => {
          try {
            const metricBefore = await getMetricValue(row.client_id, row.primary_metric);
            return { id: row.id, metricBefore };
          } catch (err) {
            console.warn(`[Pipeline] Could not get metric for action ${row.id}:`, err.message);
            return { id: row.id, metricBefore: null };
          }
        });

        const metrics = await Promise.all(metricPromises);
        const metricRows = metrics.filter((m) => m.metricBefore !== null && Number.isFinite(Number(m.metricBefore)));
        for (const metricRow of metricRows) {
          metricBeforeById.set(Number(metricRow.id), Number(metricRow.metricBefore));
        }

        const metricUpdateSQL = metricRows
          .map((m) => `WHEN ${Number(m.id)} THEN ${Number(m.metricBefore)}`)
          .join(' ');

        if (metricUpdateSQL) {
          await dbRun(
            `UPDATE strategy_action_queue
             SET metric_value_before = CASE id ${metricUpdateSQL} END,
                 metric_status = 'tracking'
             WHERE id IN (${placeholders})`,
            ids
          );
        }
      } catch (metricErr) {
        console.warn(`[Pipeline] Metric tracking failed (non-fatal): ${metricErr.message}`);
      }

      for (const row of group.rows) {
        const rowExec = normalizedExec.byId.get(Number(row.id));
        const rowOutput = rowExec ? String(rowExec.output || rowExec.error || '').slice(0, 1000) : execSummary;
        const rowResult = rowExec
          ? `[${row.id}] ${rowExec.success ? 'OK' : 'FAIL'}: ${rowExec.skillUsed} — ${(rowExec.output || rowExec.error || '').slice(0, 200)}`
          : execSummary;

        const doneResult = await dbRun(
          `UPDATE strategy_action_queue
           SET status = 'done',
               approval_status = 'approved',
               last_result = ?,
               execution_skill = COALESCE(?, execution_skill),
               execution_output = ?,
               retry_count = ?,
               failure_count = 0,
               last_error_type = NULL,
               dead_letter_reason = NULL,
               dead_letter_at = NULL,
               delivered_at = CURRENT_TIMESTAMP,
               last_run_at = CURRENT_TIMESTAMP,
               worker_completed_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'running'`,
          [
            String(rowResult).slice(0, 1000),
            rowExec ? String(rowExec.skillUsed || '').slice(0, 120) : null,
            rowOutput,
            Number(execRetry.retriesUsed || 0),
            row.id,
          ]
        );
        if (doneResult.changes === 0) {
          // Status not 'running' — action was already picked up by another process
          console.warn(`[Pipeline] Action ${row.id} status update to 'done' skipped (${row.status} != 'running') — possible duplicate execution`);
        }
        // ══════════════════════════════════════════════════════════
        // METRIC AFTER CAPTURE + TELEGRAM NOTIFICATION (Task 2+3)
        // ══════════════════════════════════════════════════════════
        try {
          const { getMetricValue } = require('./metric-monitor');
          let metricAfter = await getMetricValue(row.client_id, row.primary_metric).catch(() => null);
          const metricBefore = metricBeforeById.has(Number(row.id))
            ? metricBeforeById.get(Number(row.id))
            : (row.metric_value_before ?? null);
          let metricStatusOverride = null;
          let metricDelta = null;
          let metricDeltaPct = null;
          if (metricAfter !== null && metricBefore !== null && metricBefore !== 0) {
            metricDelta = metricAfter - metricBefore;
            metricDeltaPct = ((metricAfter - metricBefore) / Math.abs(metricBefore)) * 100;
          } else if (metricAfter !== null && metricBefore !== null && metricBefore === 0) {
            metricDelta = metricAfter;
            metricDeltaPct = null;
          } else if (metricAfter === null && metricBefore === 0) {
            metricAfter = 0;
            metricDelta = 0;
            metricDeltaPct = 0;
            metricStatusOverride = 'completed_zero_baseline';
          } else if (metricAfter === null && row.primary_metric) {
            // metric-monitor couldn't resolve value yet — mark for retry by trackExecutionMetrics()
            metricStatusOverride = 'pending_evaluation';
          }

          await dbRun(
            `UPDATE strategy_action_queue
             SET metric_value_after = ?,
                 metric_delta = ?,
                 metric_delta_pct = ?,
                 metric_checked_at = CURRENT_TIMESTAMP,
                 metric_status = CASE
                   WHEN ? IS NOT NULL THEN ?
                   WHEN ? IS NOT NULL THEN 'completed'
                   ELSE COALESCE(metric_status, 'tracking')
                 END
             WHERE id = ?`,
            [metricAfter, metricDelta, metricDeltaPct, metricStatusOverride, metricStatusOverride, metricDelta, row.id]
          );

          const token = process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT || process.env.TELEGRAM_TOKEN || '';
          if (token) {
            const chatId = getOwnerTelegramChatId();
            if (!chatId) return;
            const actionArea = String(row.action_area || row.recommendation || 'strategy-action').slice(0, 80);
            const beforeStr = metricBefore !== null ? Number(metricBefore).toFixed(2) : '?';
            const afterStr  = metricAfter   !== null ? Number(metricAfter).toFixed(2)   : '?';
            const deltaStr = metricDelta   !== null
              ? `${metricDelta >= 0 ? '+' : ''}${Number(metricDelta).toFixed(2)} (${metricDeltaPct !== null ? `${metricDeltaPct >= 0 ? '+' : ''}${metricDeltaPct.toFixed(1)}%` : 'n/a'})`
              : 'calculating…';

            // Get client name for readable notification
            const clientRow = await dbGet(`SELECT nama FROM clients WHERE client_id = ?`, [row.client_id]);
            const clientName = clientRow?.nama || row.client_id || 'Unknown';

            // Parse execution output for details (from mutate_google_ads.py JSON output)
            let actionDetails = row.recommendation || '';
            let keywordsAdded = [];
            let campaignId = '';
            let resourceNames = [];
            try {
              const outputMatch = String(rowOutput || '').match(/\{[\s\S]*"action"[\s\S]*\}/);
              if (outputMatch) {
                const parsed = JSON.parse(outputMatch[0]);
                if (parsed.details) {
                  if (parsed.details.keywords_added) keywordsAdded = parsed.details.keywords_added;
                  if (parsed.details.campaign_id) campaignId = parsed.details.campaign_id;
                  if (parsed.details.resource_names) resourceNames = parsed.details.resource_names;
                  if (parsed.details.adgroup_id) actionDetails = `AdGroup ${parsed.details.adgroup_id}: ${keywordsAdded.length} keywords added`;
                }
              }
            } catch (_) {}

            // Build detailed Telegram message
            const emoji = metricDelta !== null && metricDelta >= 0 ? '📈' : '📉';
            let msg = `${emoji} <b>✅ Action Completed</b>\n\n`;
            msg += `👤 <b>Client:</b> ${clientName}\n`;
            msg += `🆔 Action ID: ${row.id}\n`;
            msg += `🎯 <b>Action:</b> ${actionArea}\n`;
            if (campaignId) msg += `📋 Campaign: ${campaignId}\n`;
            if (keywordsAdded.length > 0) msg += `🔑 Keywords: ${keywordsAdded.slice(0, 5).join(', ')}${keywordsAdded.length > 5 ? ` +${keywordsAdded.length - 5} more` : ''}\n`;
            if (resourceNames.length > 0) msg += `📎 Resources: ${resourceNames.length} created\n`;
            msg += `\n📊 <b>Metrics:</b>\n`;
            msg += `   Before: ${beforeStr}\n`;
            msg += `   After: ${afterStr}\n`;
            msg += `   ${emoji} Delta: ${deltaStr}\n`;
            msg += `\n📝 <b>Recommendation:</b>\n${String(row.recommendation || '').slice(0, 200)}`;

            const https = require('https');
            const payload = JSON.stringify({
              chat_id: chatId,
              text: msg,
              parse_mode: 'HTML'
            });
            const req = https.request({
              hostname: 'api.telegram.org',
              path: `/bot${token}/sendMessage`,
              method: 'POST',
              headers: { 'Content-Type': 'application/json' }
            }, () => {});
            req.write(payload);
            req.end();
          }
        } catch (notifyErr) {
          console.warn(`[Pipeline] notify failed for action ${row.id}: ${notifyErr.message}`);
        }
        processedIds.add(Number(row.id));
      }

      summary.groupsSuccess += 1;
      summary.actionsDone += ids.length;
      summary.details.push({
        clientId: group.clientId,
        delegatedWorker: group.delegatedWorker,
        actionCount: ids.length,
        status: 'done',
        result: execSummary,
      });

      await logDecisionAudit({
        clientId: group.clientId,
        decisionType: 'strategy_action_execution',
        reportType: 'queue-runner',
        decisionPayload: {
          delegatedWorker: group.delegatedWorker,
          actionIds: ids,
          status: 'done',
          attempts: Number(execRetry.attempt || 1),
          retriesUsed: Number(execRetry.retriesUsed || 0),
          result: execSummary,
        },
        skillExpected: 'pipeline-strategist',
        skillUsed: 'pipeline-strategist',
        complianceStatus: 'ok',
        fallbackUsed: false,
        confidenceScore: 1,
      });

      // Strategy Logger — double-write success to Sheet + memory
      for (const row of group.rows) {
        await onStrategyEvent({
          clientId: row.client_id,
          actionId: row.id,
          channel: row.action_area,
          actionType: 'execution_succeeded',
          recommendation: row.recommendation,
          reasoning: row.expected_outcome || '',
          status: 'done',
          riskLevel: classifyActionRisk(row),
          delegatedWorker: row.delegated_worker,
          result: execSummary.slice(0, 500),
          rollbackId: buildRollbackNote(row),
          approvedBy: '',
        }).catch(e => console.error('[PipelineStrategist] strategy log success error:', e.message));
      }

      for (const row of group.rows) {
        await logStrategyActionAudit({
          actionId: row.id,
          clientId: row.client_id,
          reportType: row.report_type,
          eventType: 'execution_succeeded',
          riskLevel: classifyActionRisk(row),
          rollbackNote: buildRollbackNote(row),
          statusBefore: 'running',
          statusAfter: 'done',
          approvalBefore: row.approval_status,
          approvalAfter: row.approval_status,
          delegatedWorker: row.delegated_worker,
          recommendation: row.recommendation,
          resultText: execSummary,
          note: 'Execution finished successfully',
        });
        await resolveSystemEvent({ dedupeKey: `strategy-action-failed:${row.id}` }).catch(() => null);
        await resolveSystemEvent({ dedupeKey: `strategy-action-dead-letter:${row.id}` }).catch(() => null);
      }
    } catch (err) {
      const retryMeta = err?.retryMeta || null;
      const message = String(retryMeta?.finalMessage || err?.message || err || 'Unknown execution error');
      const retryCount = Number(retryMeta?.retriesUsed || 0);
      const lastErrorType = String(retryMeta?.errorType || classifyExecutionError(err).errorType || 'permanent');
      const rowFailureMap = new Map(
        (Array.isArray(retryMeta?.rowFailures) ? retryMeta.rowFailures : [])
          .map((rf) => [Number(rf?.id), rf])
          .filter(([id]) => Number.isFinite(id))
      );

      const deadLetterRows = [];
      for (const row of group.rows) {
        const nextFailureCount = Number(row.failure_count || 0) + 1;
        const toDeadLetter = nextFailureCount >= deadLetterMaxFailures;
        const nextStatus = toDeadLetter ? 'dead_letter' : 'failed';
        assertActionStatusTransition('running', nextStatus, `actionId=${row.id}`);
        const rowFailure = rowFailureMap.get(Number(row.id));
        const rowFailureText = String(rowFailure?.error || rowFailure?.output || message).slice(0, 1000);
        const rowFailureSkill = String(rowFailure?.skillUsed || '').slice(0, 120) || null;
        const dlReason = toDeadLetter
          ? `Reached max failure threshold ${nextFailureCount}/${deadLetterMaxFailures} (${lastErrorType})`
          : null;

        await dbRun(
          `UPDATE strategy_action_queue
           SET status = ?,
               last_result = ?,
               execution_output = ?,
               execution_skill = COALESCE(?, execution_skill),
               retry_count = ?,
               failure_count = ?,
               last_error_type = ?,
               dead_letter_reason = ?,
               dead_letter_at = CASE WHEN ? = 'dead_letter' THEN CURRENT_TIMESTAMP ELSE dead_letter_at END,
               delivered_at = CASE WHEN ? = 'dead_letter' THEN CURRENT_TIMESTAMP ELSE delivered_at END,
               last_run_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'running'`,
          [
            nextStatus,
            rowFailureText,
            rowFailureText,
            rowFailureSkill,
            retryCount,
            nextFailureCount,
            lastErrorType.slice(0, 32),
            dlReason,
            nextStatus,
            nextStatus,
            row.id,
          ]
        );
        await persistStrategyLearningOutcome(row, nextStatus, message).catch((learningErr) => {
          console.warn(`[PipelineStrategist] learning persistence failed action=${row.id}: ${learningErr.message}`);
        });
        processedIds.add(Number(row.id));

        if (toDeadLetter) {
          const item = {
            id: row.id,
            clientId: row.client_id,
            reportType: row.report_type,
            actionArea: row.action_area,
            delegatedWorker: row.delegated_worker,
            recommendation: row.recommendation,
            failureCount: nextFailureCount,
            reason: dlReason,
          };
          deadLetterRows.push(item);
          deadLetterDigest.push(item);
        }
      }

      summary.groupsFailed += 1;
      summary.actionsFailed += ids.length;
      summary.actionsDeadLetter += deadLetterRows.length;
      summary.details.push({
        clientId: group.clientId,
        delegatedWorker: group.delegatedWorker,
        actionCount: ids.length,
        status: deadLetterRows.length === ids.length ? 'dead_letter' : 'failed',
        deadLetterCount: deadLetterRows.length,
        result: message,
      });

      await logDecisionAudit({
        clientId: group.clientId,
        decisionType: 'strategy_action_execution',
        reportType: 'queue-runner',
        decisionPayload: {
          delegatedWorker: group.delegatedWorker,
          actionIds: ids,
          status: 'failed',
          attempts: Number(retryMeta?.attempt || 1),
          retriesUsed: retryCount,
          errorType: lastErrorType,
          deadLetterCount: deadLetterRows.length,
          retryTrace: Array.isArray(retryMeta?.attemptErrors) ? retryMeta.attemptErrors : [],
          result: message,
        },
        skillExpected: 'pipeline-strategist',
        skillUsed: 'pipeline-strategist',
        complianceStatus: 'fallback',
        fallbackUsed: true,
        confidenceScore: 0.4,
      });

      // Strategy Logger — double-write failure to Sheet + memory
      for (const row of group.rows) {
        await onStrategyEvent({
          clientId: row.client_id,
          actionId: row.id,
          channel: row.action_area,
          actionType: 'execution_failed',
          recommendation: row.recommendation,
          reasoning: '',
          status: deadLetterRows.some((it) => it.id === row.id) ? 'dead_letter' : 'failed',
          riskLevel: classifyActionRisk(row),
          delegatedWorker: row.delegated_worker,
          result: message.slice(0, 500),
          rollbackId: buildRollbackNote(row),
          approvedBy: '',
        }).catch(e => console.error('[PipelineStrategist] strategy log failure error:', e.message));
      }

      for (const row of group.rows) {
        const deadLettered = deadLetterRows.some((it) => it.id === row.id);
        await logStrategyActionAudit({
          actionId: row.id,
          clientId: row.client_id,
          reportType: row.report_type,
          eventType: deadLettered ? 'execution_dead_lettered' : 'execution_failed',
          riskLevel: classifyActionRisk(row),
          rollbackNote: buildRollbackNote(row),
          statusBefore: 'running',
          statusAfter: deadLettered ? 'dead_letter' : 'failed',
          approvalBefore: row.approval_status,
          approvalAfter: row.approval_status,
          delegatedWorker: row.delegated_worker,
          recommendation: row.recommendation,
          resultText: message,
          note: deadLettered
            ? 'Execution failed repeatedly and moved to dead letter queue'
            : 'Execution failed; review rollback note before retry',
        });
        if (deadLettered) {
          await emitSystemEvent({
            clientId: row.client_id,
            eventType: 'strategy_action_dead_letter',
            severity: 'critical',
            source: 'pipeline-strategist',
            cooldownMinutes: getActionDeadLetterCooldownMinutes(),
            dedupeKey: `strategy-action-dead-letter:${row.id}`,
            payload: {
              actionId: row.id,
              worker: row.delegated_worker,
              recommendation: row.recommendation,
              error: message,
              maxFailures: deadLetterMaxFailures,
              summary: `Strategy action ${row.id} dipindahkan ke dead letter setelah gagal berulang`,
            },
          }).catch(() => null);
        } else {
          await emitSystemEvent({
            clientId: row.client_id,
            eventType: 'strategy_action_failed',
            severity: 'critical',
            source: 'pipeline-strategist',
            cooldownMinutes: 60,
            dedupeKey: `strategy-action-failed:${row.id}`,
            payload: {
              actionId: row.id,
              worker: row.delegated_worker,
              recommendation: row.recommendation,
              error: message,
              summary: `Strategy action ${row.id} gagal dieksekusi oleh ${row.delegated_worker}`,
            },
          }).catch(() => null);
        }
      }
    }
  }

  if (processedIds.size > 0) {
    const dispatchSlaMinutes = getStrategyDispatchSlaMinutes();
    const deliverySlaMinutes = getStrategyDeliverySlaMinutes();
    const idParams = [...processedIds];
    const placeholders = idParams.map(() => '?').join(',');
    const row = await dbGet(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN dispatched_at IS NOT NULL THEN 1 ELSE 0 END) AS dispatched,
         SUM(CASE WHEN delivered_at IS NOT NULL THEN 1 ELSE 0 END) AS delivered,
         SUM(CASE WHEN status IN ('done','dead_letter') AND delivered_at IS NULL THEN 1 ELSE 0 END) AS mismatch_done_vs_delivered,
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
       FROM strategy_action_queue
       WHERE id IN (${placeholders})`,
      [dispatchSlaMinutes, deliverySlaMinutes, ...idParams]
    );

    summary.deliveryProof = {
      total: Number(row?.total || 0),
      dispatched: Number(row?.dispatched || 0),
      delivered: Number(row?.delivered || 0),
      mismatchDoneVsDelivered: Number(row?.mismatch_done_vs_delivered || 0),
      avgQueueToDispatchMinutes: Number(row?.avg_queue_to_dispatch_minutes || 0),
      avgQueueToDeliveryMinutes: Number(row?.avg_queue_to_delivery_minutes || 0),
      dispatchSlaBreaches: Number(row?.dispatch_sla_breaches || 0),
      deliverySlaBreaches: Number(row?.delivery_sla_breaches || 0),
      dispatchSlaMinutes,
      deliverySlaMinutes,
    };

    if (summary.deliveryProof.dispatchSlaBreaches > 0 || summary.deliveryProof.deliverySlaBreaches > 0 || summary.deliveryProof.mismatchDoneVsDelivered > 0) {
      await sendAlert(
        'WARNING',
        'STRATEGY_DELIVERY_SLA_BREACH',
        'System',
        'SLA strategy action queue terlampaui',
        `dispatch_breach=${summary.deliveryProof.dispatchSlaBreaches}, delivery_breach=${summary.deliveryProof.deliverySlaBreaches}, mismatch=${summary.deliveryProof.mismatchDoneVsDelivered}, avg_dispatch_min=${summary.deliveryProof.avgQueueToDispatchMinutes.toFixed(2)}, avg_delivery_min=${summary.deliveryProof.avgQueueToDeliveryMinutes.toFixed(2)}`,
        'Periksa backlog queue, worker throughput, dan bottleneck dispatch.'
      ).catch(() => null);
    }
  }

  if (deadLetterDigest.length > 0) {
    const preview = deadLetterDigest
      .slice(0, 8)
      .map((row) => `• [${row.clientId}] action=${row.id} worker=${row.delegatedWorker || 'N/A'} failure=${row.failureCount}`)
      .join('\n');

    await sendAlert(
      'URGENT',
      'STRATEGY_ACTION_DEAD_LETTER',
      'System',
      `${deadLetterDigest.length} action dipindahkan ke dead letter queue`,
      preview,
      'Tinjau root cause worker, rollback jika perlu, lalu requeue manual hanya setelah fix.',
      null,
      deadLetterDigest.length
    ).catch(() => null);
  }

  summary.learningSync = await syncUnsyncedStrategyLearning(
    Number(options.learningSyncLimit || Math.max(200, rows.length * 3))
  );

  const candidateClientIds = [
    ...new Set([
      ...rows.map((row) => String(row.client_id || '').trim()).filter(Boolean),
      ...((summary.learningSync && Array.isArray(summary.learningSync.clientIds)) ? summary.learningSync.clientIds : []),
    ]),
  ];
  summary.patternPlaybookSync = await syncPatternSignalsForClients(candidateClientIds);

  return summary;
}

async function runStrategistBatch(reportType = 'daily') {
  await ensureStrategistTables();
  const clients = await dbAll(
    `SELECT client_id, nama, domain, layanan, email_reporting
     FROM clients
     WHERE status = 'active' AND email_reporting IS NOT NULL AND email_reporting != ''`
  );

  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (const client of clients) {
    try {
      const strategy = await prepareStrategyForClient(client.client_id, reportType);
      await maybeSendAdsStrategyDigest(strategy, reportType);
      ok += 1;
    } catch (err) {
      if (err && err.code === 'STALE_DATA') {
        skipped += 1;
        console.warn(`[PipelineStrategist] skipped ${client.client_id} because stale data gate is active`);
        continue;
      }
      failed += 1;
      console.error(`[PipelineStrategist] failed ${client.client_id}: ${err.message}`);
    }
  }

  return { reportType, total: clients.length, ok, skipped, failed };
}

module.exports = {
  prepareStrategyForClient,
  queueReportApprovalRequest,
  listPendingReportApprovals,
  listPendingActionApprovals,
  markApprovalStatus,
  markActionApprovalStatus,
  createRollbackJob,
  markRollbackJobApproval,
  executeApprovedRollbackJobs,
  ensureStrategistTables,
  syncPatternSignalsForClients,
  runStrategyActionQueue,
  runStrategistBatch,
  executeDelegatedWorker,
};

if (require.main === module) {
  const [arg1, arg2 = 'daily'] = process.argv.slice(2);
  if (!arg1) {
    console.log('Usage: node scripts/pipeline-strategist.js <clientId|all|run-actions|run-rollbacks|rollback-create|rollback-approve|rollback-reject> [args]');
    process.exit(1);
  }

  let run;
  if (arg1 === 'all') {
    run = runStrategistBatch(arg2);
  } else if (arg1 === 'run-actions') {
    run = runStrategyActionQueue();
  } else if (arg1 === 'run-rollbacks') {
    const limitArg = Number(process.argv[3]);
    run = executeApprovedRollbackJobs({ limit: Number.isFinite(limitArg) ? limitArg : getRollbackExecutionLimit() });
  } else if (arg1 === 'rollback-create') {
    const actionId = Number(process.argv[3]);
    const reason = String(process.argv.slice(4).join(' ') || 'rollback requested via CLI').trim();
    run = createRollbackJob(actionId, { reason, requestedByChatId: 'cli' });
  } else if (arg1 === 'rollback-approve') {
    const jobId = Number(process.argv[3]);
    const note = String(process.argv.slice(4).join(' ') || 'approved via CLI').trim();
    run = markRollbackJobApproval(jobId, 'approved', 'cli', note);
  } else if (arg1 === 'rollback-reject') {
    const jobId = Number(process.argv[3]);
    const note = String(process.argv.slice(4).join(' ') || 'rejected via CLI').trim();
    run = markRollbackJobApproval(jobId, 'rejected', 'cli', note);
  } else {
    run = prepareStrategyForClient(arg1, arg2);
  }

  run
    .then((result) => {
      console.log('[PipelineStrategist] Done:', result);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[PipelineStrategist] Error:', err.message);
      process.exit(1);
    });
}
