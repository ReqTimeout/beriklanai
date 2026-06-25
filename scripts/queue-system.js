/**
 * 3-QUEUE SYSTEM — P4 Implementation
 * 
 * File: /scripts/queue-system.js
 * 
 * Architecture:
 *   🧠 Brain Queue   — AI self-improvement proposals (auto-populated from AI analysis)
 *   👤 Human Queue   — Strategic decisions requiring admin approval
 *   ⚙️ Worker Queue  — Approved tasks auto-dispatched to workers
 *
 * Flow:
 *   AI generates recommendation → Brain Queue (auto) 
 *     ↓ if high-risk / budget > threshold  
 *   Human Queue (needs approval)
 *     ↓ approved
 *   Worker Queue (auto-execute via delegated worker)
 *     ↓ results tracked
 *   Learning loop (metric delta tracking)
 *
 * Escalation:
 *   - Items pending > 24h in Human Queue → Telegram notification
 *   - Items pending > 72h → auto-approve if low-risk, or re-escalate critical
 *   - Worker failures → alert + circuit breaker
 */

require('dotenv').config();
const path = require('path');
const fs = require('fs');
const DB_PATH = path.resolve(__dirname, '..', 'agency.db');
const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { ensureSystemEventsTable, emitSystemEvent, resolveSystemEvent } = require('./system-events');
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

const QUEUE_SLA_HUMAN_EVENT = 'queue_sla_human_pending';
const QUEUE_SLA_WORKER_EVENT = 'queue_sla_worker_waiting';
const QUEUE_SLA_RUNNING_EVENT = 'queue_sla_worker_running_stale';
const QUEUE_SLA_HUMAN_72H_EVENT = 'queue_sla_human_pending_72h';
const STALE_APPROVAL_REPORT_PATH = path.resolve(__dirname, '..', 'memory', 'queue-approval-stale-latest.json');
const STALE_APPROVAL_REPORT_MD_PATH = path.resolve(__dirname, '..', 'memory', 'queue-approval-stale-latest.md');
const STALE_TRIAGE_REPORT_PATH = path.resolve(__dirname, '..', 'memory', 'queue-approval-triage-latest.json');
const STALE_TRIAGE_REPORT_MD_PATH = path.resolve(__dirname, '..', 'memory', 'queue-approval-triage-latest.md');
const QUEUE_HUMAN_ACTION_ACTOR = 'system:queue-human-action';

const WORKER_PENDING_STATUSES = Object.freeze(['proposed', 'pending']);
const WORKER_ACTIVE_STATUSES = Object.freeze(['running', 'executing', 'delegated', 'in-progress']);
const WORKER_COMPLETED_STATUSES = Object.freeze(['done', 'completed', 'executed', 'noted']);
const WORKER_FAILED_STATUSES = Object.freeze(['failed', 'dead_letter', 'rolled_back']);

const ACTION_STATUS_TRANSITIONS = Object.freeze({
  proposed: new Set(['running', 'rejected', 'dead_letter', 'rolled_back']),
  running: new Set(['proposed', 'done', 'failed', 'dead_letter', 'rolled_back']),
  failed: new Set(['running', 'dead_letter', 'rolled_back']),
  done: new Set(['rolled_back']),
  rejected: new Set(['proposed']),
  dead_letter: new Set(['proposed', 'rolled_back']),
  rolled_back: new Set(['proposed']),
});

function assertActionStatusTransition(fromStatus, toStatus, context = '') {
  const from = String(fromStatus || '').toLowerCase();
  const to = String(toStatus || '').toLowerCase();
  if (!from || !to || from === to) return;
  const allowed = ACTION_STATUS_TRANSITIONS[from];
  if (!allowed || !allowed.has(to)) {
    const detail = context ? ` (${context})` : '';
    throw new Error(`Invalid action status transition ${fromStatus} -> ${toStatus}${detail}`);
  }
}

function parseBoolEnv(value, fallback = true) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const norm = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(norm)) return true;
  if (['0', 'false', 'no', 'off'].includes(norm)) return false;
  return fallback;
}

function getQueueSlaEnabled() {
  return parseBoolEnv(process.env.OPENCLAW_QUEUE_SLA_ESCALATION_ENABLED, true);
}

function getQueueSlaHumanPendingHours() {
  const raw = Number(process.env.OPENCLAW_QUEUE_SLA_PENDING_HOURS || 24);
  if (!Number.isFinite(raw)) return 24;
  return Math.max(1, raw);
}

function getQueueSlaWorkerWaitingHours() {
  const raw = Number(process.env.OPENCLAW_QUEUE_SLA_WORKER_WAIT_HOURS || 2);
  if (!Number.isFinite(raw)) return 2;
  return Math.max(0.5, raw);
}

function getQueueSlaRunningHours() {
  const raw = Number(process.env.OPENCLAW_QUEUE_SLA_RUNNING_HOURS || 4);
  if (!Number.isFinite(raw)) return 4;
  return Math.max(0.5, raw);
}

function getQueueSlaCooldownMinutes() {
  const raw = Number(process.env.OPENCLAW_QUEUE_SLA_ALERT_COOLDOWN_MINUTES || 120);
  if (!Number.isFinite(raw)) return 120;
  return Math.max(5, Math.round(raw));
}

function getQueueSlaTopItems() {
  const raw = Number(process.env.OPENCLAW_QUEUE_SLA_TOP_ITEMS || 5);
  if (!Number.isFinite(raw)) return 5;
  return Math.max(1, Math.min(10, Math.round(raw)));
}

function toMinuteWindow(hours) {
  return `-${Math.max(1, Math.round(Number(hours || 0) * 60))} minutes`;
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function normalizeReportText(value, max = 220) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, Math.max(1, Number(max || 220)));
}

function formatReportTimestamp(value) {
  if (!value) return 'n/a';
  try {
    return new Date(value).toISOString();
  } catch {
    return String(value);
  }
}

const STALE_TRIAGE_PATTERNS = Object.freeze({
  safeRejectRefresh: Object.freeze([
    /\bhari ini\b/i,
    /\bsekarang\b/i,
    /launch segera/i,
    /publish semua/i,
    /cek kenapa pending/i,
    /analisis delta/i,
    /analisis konversi pertama/i,
    /identifikasi winning campaign/i,
    /apa yang berbeda/i,
  ]),
  needsOwnerBudget: Object.freeze([
    /naikkan budget/i,
    /turunkan budget/i,
    /reduce spend/i,
    /redirect budget/i,
    /scale impressions/i,
    /allocate a portion of the budget/i,
    /reallocate budget/i,
    /\bbudget\b/i,
  ]),
  needsOwnerStrategy: Object.freeze([
    /manual verification/i,
    /tanya client/i,
    /duplicate setup/i,
    /replicate/i,
    /winning campaign/i,
  ]),
  needsOperatorRefresh: Object.freeze([
    /seo audit/i,
    /cek indexing status/i,
    /install conversion tracking/i,
    /pasang google ads conversion tag/i,
    /ga4 events/i,
    /backlink membantu/i,
    /negative keywords/i,
    /tracking verified/i,
  ]),
});

function triageTextMatches(patterns, text) {
  return patterns.some((pattern) => pattern.test(text));
}

function classifyStaleApprovalTriage(item) {
  const ageHours = queueAgeHours(item?.age_hours ?? item?.ageHours);
  if (ageHours < 72) return null;

  const recommendation = String(item?.recommendation || '');
  const text = recommendation.toLowerCase();

  if (triageTextMatches(STALE_TRIAGE_PATTERNS.safeRejectRefresh, recommendation)) {
    return {
      triageBucket: 'safe_reject_refresh',
      triageFamily: 'safe_to_close',
      triageLabel: 'Aman Ditutup',
      recommendedAction: 'reject',
      triageReason: 'Instruksi time-sensitive sudah stale; lebih aman ditutup lalu diregenerate dari diagnosis baru.',
    };
  }

  if (triageTextMatches(STALE_TRIAGE_PATTERNS.needsOwnerBudget, text)) {
    return {
      triageBucket: 'needs_owner_budget',
      triageFamily: 'needs_owner',
      triageLabel: 'Butuh Owner: Budget',
      recommendedAction: 'owner_review',
      triageReason: 'Menyentuh keputusan budget atau spend, jadi tidak aman diputus otomatis.',
    };
  }

  if (triageTextMatches(STALE_TRIAGE_PATTERNS.needsOwnerStrategy, text)) {
    return {
      triageBucket: 'needs_owner_strategy',
      triageFamily: 'needs_owner',
      triageLabel: 'Butuh Owner: Strategi',
      recommendedAction: 'owner_review',
      triageReason: 'Perlu keputusan bisnis atau konfirmasi owner sebelum diarahkan ulang.',
    };
  }

  if (triageTextMatches(STALE_TRIAGE_PATTERNS.needsOperatorRefresh, text)) {
    return {
      triageBucket: 'needs_operator_refresh',
      triageFamily: 'needs_refresh',
      triageLabel: 'Perlu Refresh Operator',
      recommendedAction: 'refresh_then_review',
      triageReason: 'Arah kerja masih mungkin valid, tapi konteks dan metrik perlu direfresh dulu sebelum diputus.',
    };
  }

  return {
    triageBucket: 'needs_owner_other',
    triageFamily: 'needs_owner',
    triageLabel: 'Butuh Owner: Lainnya',
    recommendedAction: 'owner_review',
    triageReason: 'Rekomendasi lama masih berpotensi mengubah strategi aktif, jadi tetap perlu keputusan owner.',
  };
}

function annotateStaleApprovalTriage(item) {
  const triage = classifyStaleApprovalTriage(item);
  if (!triage) return item;
  return {
    ...item,
    stale_approval_hours: queueAgeHours(item?.age_hours ?? item?.ageHours),
    triage_bucket: triage.triageBucket,
    triage_family: triage.triageFamily,
    triage_label: triage.triageLabel,
    triage_reason: triage.triageReason,
    triage_recommended_action: triage.recommendedAction,
  };
}

function incrementTriageFamilySummary(target, family) {
  if (family === 'safe_to_close') target.safeToClose += 1;
  else if (family === 'needs_refresh') target.needsRefresh += 1;
  else target.needsOwner += 1;
}

function compareIsoAsc(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return String(a).localeCompare(String(b));
}

async function buildStaleApprovalTriageReport(options = {}) {
  const staleHours = Math.max(24, Number(options.staleHours || 72));
  const itemLimit = Math.max(10, Math.min(200, Number(options.itemLimit || 100)));
  const clientLimit = Math.max(3, Math.min(30, Number(options.clientLimit || 12)));

  const rows = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.report_type, q.division, q.queue_type,
            q.action_area, q.priority, q.delegated_worker, q.recommendation, q.created_at,
            CAST((julianday('now') - julianday(q.created_at)) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'human'
       AND q.approval_status = 'pending'
       AND q.status = 'proposed'
       AND datetime(q.created_at) < datetime('now', ?)
     ORDER BY q.created_at ASC`,
    [toMinuteWindow(staleHours)]
  );

  const items = rows.map((row) => {
    const triage = classifyStaleApprovalTriage(row) || {
      triageBucket: 'needs_owner_other',
      triageFamily: 'needs_owner',
      triageLabel: 'Butuh Owner: Lainnya',
      recommendedAction: 'owner_review',
      triageReason: 'Rekomendasi lama masih berpotensi mengubah strategi aktif, jadi tetap perlu keputusan owner.',
    };

    return {
      id: Number(row.id),
      clientId: row.client_id,
      clientName: row.client_name || null,
      reportType: row.report_type || null,
      division: row.division || null,
      queueType: row.queue_type || 'human',
      actionArea: row.action_area || null,
      priority: row.priority || 'medium',
      delegatedWorker: row.delegated_worker || null,
      ageHours: queueAgeHours(row.age_hours),
      createdAt: row.created_at || null,
      recommendation: normalizeReportText(row.recommendation, 500),
      triageBucket: triage.triageBucket,
      triageFamily: triage.triageFamily,
      triageLabel: triage.triageLabel,
      triageReason: triage.triageReason,
      recommendedAction: triage.recommendedAction,
    };
  });

  const summary = {
    total: items.length,
    safeToClose: 0,
    needsOwner: 0,
    needsRefresh: 0,
    byBucket: {},
  };
  const byDivision = new Map();
  const byClient = new Map();

  for (const item of items) {
    summary.byBucket[item.triageBucket] = Number(summary.byBucket[item.triageBucket] || 0) + 1;
    incrementTriageFamilySummary(summary, item.triageFamily);

    const divisionKey = String(item.division || '<null>');
    const divisionRow = byDivision.get(divisionKey) || {
      division: divisionKey,
      count: 0,
      safeToClose: 0,
      needsOwner: 0,
      needsRefresh: 0,
    };
    divisionRow.count += 1;
    incrementTriageFamilySummary(divisionRow, item.triageFamily);
    byDivision.set(divisionKey, divisionRow);

    const clientKey = String(item.clientId || 'unknown');
    const clientRow = byClient.get(clientKey) || {
      clientId: item.clientId,
      clientName: item.clientName || item.clientId || 'Unknown',
      count: 0,
      safeToClose: 0,
      needsOwner: 0,
      needsRefresh: 0,
      oldestCreatedAt: item.createdAt || null,
    };
    clientRow.count += 1;
    incrementTriageFamilySummary(clientRow, item.triageFamily);
    if (compareIsoAsc(item.createdAt, clientRow.oldestCreatedAt) < 0) {
      clientRow.oldestCreatedAt = item.createdAt;
    }
    byClient.set(clientKey, clientRow);
  }

  return {
    generatedAt: new Date().toISOString(),
    staleHours,
    summary,
    byDivision: Array.from(byDivision.values()).sort((a, b) => b.count - a.count || a.division.localeCompare(b.division)),
    byClient: Array.from(byClient.values())
      .sort((a, b) => b.count - a.count || compareIsoAsc(a.oldestCreatedAt, b.oldestCreatedAt))
      .slice(0, clientLimit),
    safeRejectIds: items.filter((item) => item.recommendedAction === 'reject').map((item) => item.id),
    items: items.slice(0, itemLimit),
  };
}

function staleApprovalTriageReportToMarkdown(report) {
  const lines = [];
  lines.push('# Queue Approval Triage >72h');
  lines.push('');
  lines.push(`Generated at: ${formatReportTimestamp(report?.generatedAt)}`);
  lines.push(`Window: > ${Number(report?.staleHours || 72)} hours`);
  lines.push('');
  lines.push('## Summary');
  lines.push(`- Total: ${Number(report?.summary?.total || 0)}`);
  lines.push(`- Safe to close: ${Number(report?.summary?.safeToClose || 0)}`);
  lines.push(`- Needs owner: ${Number(report?.summary?.needsOwner || 0)}`);
  lines.push(`- Needs refresh: ${Number(report?.summary?.needsRefresh || 0)}`);
  for (const [bucket, count] of Object.entries(report?.summary?.byBucket || {})) {
    lines.push(`- ${bucket}: ${Number(count || 0)}`);
  }
  lines.push('');
  lines.push('## By Division');
  for (const row of (report?.byDivision || [])) {
    lines.push(`- ${row.division}: total=${row.count} | safe=${row.safeToClose} | owner=${row.needsOwner} | refresh=${row.needsRefresh}`);
  }
  lines.push('');
  lines.push('## Top Clients');
  for (const row of (report?.byClient || [])) {
    lines.push(`- ${row.clientName || row.clientId || 'Unknown'}: total=${row.count} | safe=${row.safeToClose} | owner=${row.needsOwner} | refresh=${row.needsRefresh} | oldest=${formatReportTimestamp(row.oldestCreatedAt)}`);
  }
  lines.push('');
  lines.push('## Safe To Close');
  for (const item of (report?.items || []).filter((row) => row.triageFamily === 'safe_to_close')) {
    lines.push(`- id=${item.id} | ${item.clientName || item.clientId || 'Unknown'} | ${item.actionArea || 'n/a'} | ${item.ageHours}h | ${item.recommendation}`);
  }
  lines.push('');
  lines.push('## Needs Owner');
  for (const item of (report?.items || []).filter((row) => row.triageFamily === 'needs_owner')) {
    lines.push(`- id=${item.id} | ${item.clientName || item.clientId || 'Unknown'} | ${item.actionArea || 'n/a'} | ${item.triageLabel} | ${item.ageHours}h | ${item.recommendation}`);
  }
  lines.push('');
  lines.push('## Needs Refresh');
  for (const item of (report?.items || []).filter((row) => row.triageFamily === 'needs_refresh')) {
    lines.push(`- id=${item.id} | ${item.clientName || item.clientId || 'Unknown'} | ${item.actionArea || 'n/a'} | ${item.ageHours}h | ${item.recommendation}`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function writeStaleApprovalTriageReport(options = {}) {
  const report = await buildStaleApprovalTriageReport(options);
  ensureParentDir(STALE_TRIAGE_REPORT_PATH);
  fs.writeFileSync(STALE_TRIAGE_REPORT_PATH, JSON.stringify(report, null, 2));
  fs.writeFileSync(STALE_TRIAGE_REPORT_MD_PATH, staleApprovalTriageReportToMarkdown(report));
  return report;
}

// ═══════════════════════════════════════════════════════════════
// DB HELPERS
// ═══════════════════════════════════════════════════════════════
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { err ? reject(err) : resolve({ changes: this.changes, lastID: this.lastID }); });
  });
}
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
  });
}
function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row || null));
  });
}

// ═══════════════════════════════════════════════════════════════
// 4A — SCHEMA MIGRATION: Add queue_type column
// ═══════════════════════════════════════════════════════════════
async function ensureQueueSchema() {
  // Add queue_type to strategy_action_queue if not exists
  const cols = await dbAll(`PRAGMA table_info(strategy_action_queue)`);
  const colNames = cols.map(c => c.name);

  if (!colNames.includes('queue_type')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN queue_type TEXT NOT NULL DEFAULT 'brain'`);
    console.log('[Queue] Added queue_type column');
  }
  if (!colNames.includes('escalated_at')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN escalated_at DATETIME`);
    console.log('[Queue] Added escalated_at column');
  }
  if (!colNames.includes('auto_approve_eligible')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN auto_approve_eligible INTEGER DEFAULT 0`);
    console.log('[Queue] Added auto_approve_eligible column');
  }
  if (!colNames.includes('escalation_count')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN escalation_count INTEGER DEFAULT 0`);
    console.log('[Queue] Added escalation_count column');
  }
  if (!colNames.includes('worker_assigned_at')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN worker_assigned_at DATETIME`);
    console.log('[Queue] Added worker_assigned_at column');
  }
  if (!colNames.includes('worker_completed_at')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN worker_completed_at DATETIME`);
    console.log('[Queue] Added worker_completed_at column');
  }
  if (!colNames.includes('source_ref')) {
    await dbRun(`ALTER TABLE strategy_action_queue ADD COLUMN source_ref TEXT`);
    console.log('[Queue] Added source_ref column');
  }

  // Classify existing unclassified items
  await classifyExistingItems();
  console.log('[Queue] Schema ready');
}

// ═══════════════════════════════════════════════════════════════
// 4A — AUTO-CLASSIFIER: Determine queue_type for items
// ═══════════════════════════════════════════════════════════════
const RISK_MAP = {
  'budget-optimization': 'high',
  'bidding-strategy': 'high',
  'conversion-optimization': 'medium',
  'creative-testing': 'medium',
  'tracking-setup': 'medium',
  'general-strategy': 'low',
  'keyword-optimization': 'low',
  'landing-page': 'low',
  'Google Ads': 'medium',
  'SEO/GSC/Backlink': 'low',
  'Content/Promo': 'low',
  'UI/UX': 'low',
};

function hasBudgetChangeSignal(item = {}) {
  const text = `${item.action_area || ''} ${item.recommendation || ''}`.toLowerCase();
  if (!text.trim()) return false;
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
  return signals.some((signal) => text.includes(signal));
}

function classifyQueueType(item) {
  const risk = RISK_MAP[item.action_area] || 'low';
  const priority = (item.priority || '').toLowerCase();

  if (hasBudgetChangeSignal(item)) return 'human';

  // High-risk or critical priority → requires human approval
  if (risk === 'high' || priority === 'critical') return 'human';
  // High priority with medium risk → human
  if (priority === 'high' && risk === 'medium') return 'human';
  // Already approved & has worker → worker queue
  if (item.approval_status === 'approved' && item.delegated_worker) return 'worker';
  // Default: brain queue (AI review first)
  return 'brain';
}

function isAutoApproveEligible(item) {
  if (hasBudgetChangeSignal(item)) return 0;
  const risk = RISK_MAP[item.action_area] || 'low';
  // Low-risk items with low/medium priority can auto-approve after timeout
  return risk === 'low' && ['low', 'medium'].includes((item.priority || '').toLowerCase()) ? 1 : 0;
}

function queuePriorityRank(value) {
  const key = String(value || '').trim().toLowerCase();
  if (key === 'critical') return 0;
  if (key === 'high') return 1;
  if (key === 'warning') return 2;
  if (key === 'medium') return 3;
  if (key === 'info') return 4;
  return 5;
}

function queueAgeHours(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function sortHumanQueueItems(a, b) {
  const byPriority = queuePriorityRank(a?.priority) - queuePriorityRank(b?.priority);
  if (byPriority !== 0) return byPriority;

  const byAge = queueAgeHours(b?.age_hours) - queueAgeHours(a?.age_hours);
  if (byAge !== 0) return byAge;

  return String(a?.created_at || '').localeCompare(String(b?.created_at || ''));
}

async function classifyExistingItems() {
  // Only classify items that still have default 'brain' and haven't been manually set
  const unclassified = await dbAll(
    `SELECT id, action_area, priority, approval_status, delegated_worker, status
     FROM strategy_action_queue
     WHERE queue_type = 'brain' AND status IN ('proposed', 'running')`
  );

  if (unclassified.length === 0) return;

  for (const item of unclassified) {
    const qt = classifyQueueType(item);
    const ae = isAutoApproveEligible(item);
    await dbRun(
      `UPDATE strategy_action_queue SET queue_type = ?, auto_approve_eligible = ? WHERE id = ?`,
      [qt, ae, item.id]
    );
  }
  console.log(`[Queue] Classified ${unclassified.length} existing items`);
}

// ═══════════════════════════════════════════════════════════════
// 4B — BRAIN QUEUE: AI Self-Improvement Proposals
// ═══════════════════════════════════════════════════════════════

/**
 * Get Brain Queue items — AI-proposed actions awaiting triage
 * These are auto-populated by pipeline-strategist and other AI workers
 */
async function getBrainQueue(opts = {}) {
  const limit = Math.min(Number(opts.limit) || 100, 500);
  const items = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.report_type, q.action_area,
            q.priority, q.recommendation, q.delegated_worker, q.expected_outcome,
            q.primary_metric, q.status, q.approval_status, q.queue_type,
            q.auto_approve_eligible, q.created_at, COALESCE(q.risk_level, 'MEDIUM') AS risk_level,
            CAST((julianday('now') - julianday(q.created_at)) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'brain' AND q.approval_status = 'pending' AND q.status = 'proposed'
     ORDER BY CASE q.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              q.created_at ASC
     LIMIT ?`,
    [limit]
  );

  const stats = await dbGet(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN priority='critical' THEN 1 ELSE 0 END) AS critical,
            SUM(CASE WHEN priority='high' THEN 1 ELSE 0 END) AS high,
            SUM(CASE WHEN auto_approve_eligible=1 THEN 1 ELSE 0 END) AS auto_eligible
     FROM strategy_action_queue WHERE queue_type='brain' AND approval_status='pending' AND status='proposed'`
  );

  return { items, stats: stats || {}, queue: 'brain' };
}

/**
 * Promote brain item → human queue (needs manual approval)
 */
async function promoteToBrain(itemId) {
  return dbRun(
    `UPDATE strategy_action_queue SET queue_type = 'human', escalated_at = CURRENT_TIMESTAMP, escalation_count = escalation_count + 1 WHERE id = ? AND queue_type = 'brain'`,
    [itemId]
  );
}

/**
 * Auto-approve brain items that are low-risk and old enough
 */
async function autoApproveBrainItems(maxAgeHours = 72) {
  const result = await dbRun(
    `UPDATE strategy_action_queue
     SET approval_status = 'approved', queue_type = 'worker', 
         approved_at = CURRENT_TIMESTAMP, approval_note = 'Auto-approved (low-risk, aged ${maxAgeHours}h)',
         worker_assigned_at = CURRENT_TIMESTAMP
     WHERE queue_type = 'brain' AND approval_status = 'pending' AND status = 'proposed'
           AND auto_approve_eligible = 1
           AND created_at < datetime('now', '-${maxAgeHours} hours')`,
    []
  );
  if (result.changes > 0) {
    console.log(`[Queue] Auto-approved ${result.changes} brain items (aged > ${maxAgeHours}h)`);
  }
  return result.changes;
}

// ═══════════════════════════════════════════════════════════════
// 4C — HUMAN QUEUE: Strategic Approval Required
// ═══════════════════════════════════════════════════════════════

/**
 * Get Human Queue items — high-risk actions needing admin decision
 */
async function getHumanQueue(opts = {}) {
  const limit = Math.min(Number(opts.limit) || 100, 500);

  const [
    strategyItems,
    strategyTotals,
    reportItems,
    reportTotals,
    negKeywordItems,
    negKeywordTotals,
    systemEvents,
    systemEventTotals,
  ] = await Promise.all([
    dbAll(
      `SELECT q.id, q.client_id, c.nama AS client_name, q.report_type, q.action_area,
              q.priority, q.recommendation, q.delegated_worker, q.expected_outcome,
              q.primary_metric, q.status, q.approval_status, q.queue_type,
              q.escalated_at, q.escalation_count, q.created_at,
              COALESCE(q.risk_level, 'MEDIUM') AS risk_level,
              'strategy_action' AS source_type,
              CAST((julianday('now') - julianday(q.created_at)) * 24 AS INTEGER) AS age_hours
       FROM strategy_action_queue q
       LEFT JOIN clients c ON c.client_id = q.client_id
       WHERE q.queue_type = 'human' AND q.approval_status = 'pending' AND q.status = 'proposed'
       ORDER BY CASE q.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                q.created_at ASC
       LIMIT ?`,
      [limit]
    ),
    dbGet(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN datetime(created_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
              SUM(CASE WHEN datetime(created_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM strategy_action_queue
       WHERE queue_type = 'human' AND approval_status = 'pending' AND status = 'proposed'`
    ),
    dbAll(
      `SELECT r.id, r.client_id, c.nama AS client_name, r.report_type,
              'medium' AS priority, r.email_target, r.status, r.status AS approval_status,
              r.requested_at AS created_at, r.notes, 'report_approval' AS source_type,
              CAST((julianday('now') - julianday(r.requested_at)) * 24 AS INTEGER) AS age_hours
       FROM report_approval_queue r
       LEFT JOIN clients c ON c.client_id = r.client_id
       WHERE r.status = 'pending'
       ORDER BY r.requested_at ASC
       LIMIT ?`,
      [limit]
    ),
    dbGet(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN datetime(requested_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
              SUM(CASE WHEN datetime(requested_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM report_approval_queue
       WHERE status = 'pending'`
    ),
    dbAll(
      `SELECT n.id, n.client_id, c.nama AS client_name, n.search_term, n.clicks, n.spend,
              'high' AS priority, n.reason, n.status,
              n.status AS approval_status, n.requested_at AS created_at,
              'negative_keyword' AS source_type,
              CAST((julianday('now') - julianday(n.requested_at)) * 24 AS INTEGER) AS age_hours
       FROM negative_keyword_approval_queue n
       LEFT JOIN clients c ON c.client_id = n.client_id
       WHERE n.status = 'pending'
       ORDER BY n.spend DESC, n.requested_at ASC
       LIMIT ?`,
      [limit]
    ),
    dbGet(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN datetime(requested_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
              SUM(CASE WHEN datetime(requested_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM negative_keyword_approval_queue
       WHERE status = 'pending'`
    ),
    dbAll(
      `SELECT se.id, se.event_id, se.client_id, COALESCE(c.nama, se.client_id, 'System') AS client_name,
              se.event_type, se.severity AS priority, se.summary, se.status,
              se.detected_at AS created_at, se.occurrence_count, 'system_event' AS source_type,
              CAST((julianday('now') - julianday(se.detected_at)) * 24 AS INTEGER) AS age_hours
       FROM system_events se
       LEFT JOIN clients c ON c.client_id = se.client_id
       WHERE se.status = 'open'
       ORDER BY CASE se.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
                se.detected_at ASC
       LIMIT ?`,
      [limit]
    ),
    dbGet(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN datetime(detected_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
              SUM(CASE WHEN datetime(detected_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM system_events
       WHERE status = 'open'`
    ),
  ]);

  const annotatedStrategyItems = (strategyItems || []).map((item) => annotateStaleApprovalTriage(item));

  // system_events are informational alerts — keep them SEPARATE from actionable approval items
  // so they don't flood the approval queue and hide real work items
  const approvalItems = [...annotatedStrategyItems, ...reportItems, ...negKeywordItems]
    .sort(sortHumanQueueItems)
    .slice(0, limit);

  const allItems = approvalItems;

  const stats = {
    total: Number(strategyTotals?.total || 0) + Number(reportTotals?.total || 0) + Number(negKeywordTotals?.total || 0),
    strategy: Number(strategyTotals?.total || 0),
    reports: Number(reportTotals?.total || 0),
    negativeKeywords: Number(negKeywordTotals?.total || 0),
    systemEvents: Number(systemEventTotals?.total || 0),
    stale24h:
      Number(strategyTotals?.stale24h || 0) +
      Number(reportTotals?.stale24h || 0) +
      Number(negKeywordTotals?.stale24h || 0),
    stale72h:
      Number(strategyTotals?.stale72h || 0) +
      Number(reportTotals?.stale72h || 0) +
      Number(negKeywordTotals?.stale72h || 0),
  };

  // system_events exposed separately so UI can show them in /alerts, not mixed with approvals
  return { items: allItems, stats, queue: 'human', systemAlerts: systemEvents };
}

/**
 * Approve/Reject a human queue item (unified across all source types)
 */
async function processHumanAction(itemId, action, sourceType, note = '') {
  const isApprove = action === 'approve';

  if (sourceType === 'strategy_action') {
    const { markActionApprovalStatus } = require('./pipeline-strategist');
    const normalizedNote = note || (isApprove ? 'Approved by admin queue' : 'Rejected by admin queue');
    const approvalStatus = isApprove ? 'approved' : 'rejected';

    await markActionApprovalStatus(itemId, approvalStatus, QUEUE_HUMAN_ACTION_ACTOR, normalizedNote);

    if (isApprove) {
      await dbRun(
        `UPDATE strategy_action_queue
         SET queue_type = 'worker', worker_assigned_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND approval_status = 'approved'`,
        [itemId]
      );
    }
  } else if (sourceType === 'report_approval') {
    await dbRun(
      `UPDATE report_approval_queue SET status = ?, approved_at = CURRENT_TIMESTAMP, notes = ? WHERE id = ?`,
      [isApprove ? 'approved' : 'rejected', note, itemId]
    );
  } else if (sourceType === 'negative_keyword') {
    const { ensureQueueTable } = require('./negative-keyword-approval');
    await ensureQueueTable(db);
    await dbRun(
      `UPDATE negative_keyword_approval_queue
       SET status = ?,
           approved_at = CASE WHEN ? = 'approve' THEN CURRENT_TIMESTAMP ELSE approved_at END,
           resolved_at = CASE WHEN ? = 'approve' THEN NULL ELSE CURRENT_TIMESTAMP END,
           apply_error = NULL,
           approved_by_chat_id = ?,
           decision_note = ?
       WHERE id = ?`,
      [isApprove ? 'approved' : 'rejected', action, action, QUEUE_HUMAN_ACTION_ACTOR, note, itemId]
    );
  } else if (sourceType === 'system_event') {
    await dbRun(
      `UPDATE system_events SET status = ? WHERE id = ?`,
      [isApprove ? 'resolved' : 'dismissed', itemId]
    );
  }

  return { success: true, itemId, action, sourceType };
}

/**
 * Bulk approve/reject multiple items at once
 */
async function bulkProcessHuman(items, action, note = '') {
  const results = [];
  for (const { id, sourceType } of items) {
    try {
      const r = await processHumanAction(id, action, sourceType, note);
      results.push(r);
    } catch (e) {
      results.push({ success: false, itemId: id, error: e.message });
    }
  }
  return results;
}

// ═══════════════════════════════════════════════════════════════
// 4C — ESCALATION: Telegram notifications for stale items
// ═══════════════════════════════════════════════════════════════

async function checkAndEscalate() {
  const stale24h = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority, q.recommendation,
            q.escalation_count, q.queue_type,
            CAST((julianday('now') - julianday(q.created_at)) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.approval_status = 'pending' AND q.status = 'proposed'
           AND q.created_at < datetime('now', '-24 hours')
           AND (q.escalated_at IS NULL OR q.escalated_at < datetime('now', '-24 hours'))
     ORDER BY q.priority ASC
     LIMIT 20`
  );

  if (stale24h.length === 0) return { escalated: 0, autoApproved: 0 };

  let escalated = 0;
  let autoApproved = 0;

  for (const item of stale24h) {
    if (item.age_hours >= 72 && item.escalation_count >= 2) {
      // 72h+ and already escalated twice → auto-approve if low-risk brain, else keep escalating
      const risk = RISK_MAP[item.action_area] || 'low';
      if (risk === 'low' && item.queue_type === 'brain') {
        await dbRun(
          `UPDATE strategy_action_queue
           SET approval_status = 'approved', queue_type = 'worker',
               approved_at = CURRENT_TIMESTAMP, approval_note = 'Auto-approved (72h timeout, low-risk)',
               worker_assigned_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [item.id]
        );
        autoApproved++;
        continue;
      }
    }

    // Escalate: move brain→human if still in brain, or re-notify if already human
    if (item.queue_type === 'brain') {
      await dbRun(
        `UPDATE strategy_action_queue SET queue_type = 'human', escalated_at = CURRENT_TIMESTAMP, escalation_count = escalation_count + 1 WHERE id = ?`,
        [item.id]
      );
    } else {
      await dbRun(
        `UPDATE strategy_action_queue SET escalated_at = CURRENT_TIMESTAMP, escalation_count = escalation_count + 1 WHERE id = ?`,
        [item.id]
      );
    }
    escalated++;
  }

  // Send Telegram notification if any escalated
  if (escalated > 0) {
    await sendEscalationNotification(stale24h.slice(0, 5), escalated);
  }

  return { escalated, autoApproved };
}

async function sendEscalationNotification(items, totalCount) {
  try {
    const { NotificationSystem } = require('./middleware/notification-system');
    const notifier = new NotificationSystem();

    const topItems = items.slice(0, 5).map(i =>
      `• [${i.priority}] ${i.client_name || 'Unknown'}: ${(i.recommendation || i.action_area || '').substring(0, 60)}`
    ).join('\n');

    await notifier.sendCritical(
      `${totalCount} Queue Item Perlu Approval`,
      `Item menunggu > 24 jam:\n${topItems}\n\nBuka /beriklanos/queues → Queue Management`
    );
    console.log(`[Queue] Escalation notification sent for ${totalCount} items`);
  } catch (e) {
    console.error('[Queue] Notification failed:', e.message);
  }
}

function formatQueueSlaItems(items = [], mode = 'human') {
  return items.map((item) => {
    const priority = String(item.priority || 'medium').toUpperCase();
    const age = Number(item.age_hours || 0);
    const client = item.client_name || item.client_id || 'Unknown';
    if (mode === 'worker') {
      return `• [${priority}] ${client} | ${item.action_area || 'N/A'} | wait ${age}h | id=${item.id}`;
    }
    return `• [${priority}] ${client} | ${item.action_area || 'N/A'} | pending ${age}h | id=${item.id}`;
  }).join('\n');
}

async function checkQueueSlaAndEscalate() {
  if (!getQueueSlaEnabled()) {
    return {
      enabled: false,
      humanPending: { breached: 0, alerted: false, deduped: false, escalatedRows: 0 },
      workerWaiting: { breached: 0, alerted: false, deduped: false, escalatedRows: 0 },
      runningStale: { breached: 0, alerted: false, deduped: false, deadLetteredRows: 0 },
      cooldownMinutes: 0,
    };
  }

  await ensureSystemEventsTable();

  const pendingHours = getQueueSlaHumanPendingHours();
  const workerWaitHours = getQueueSlaWorkerWaitingHours();
  const runningHours = getQueueSlaRunningHours();
  const cooldownMinutes = getQueueSlaCooldownMinutes();
  const topLimit = getQueueSlaTopItems();

  const stalePending = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority, q.recommendation,
            q.escalation_count, q.queue_type,
            CAST((julianday('now') - julianday(q.created_at)) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.approval_status = 'pending' AND q.status = 'proposed'
           AND datetime(q.created_at) < datetime('now', ?)
     ORDER BY q.created_at ASC
     LIMIT 100`,
    [toMinuteWindow(pendingHours)]
  );

  const staleWorkerWaiting = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority, q.recommendation,
            q.escalation_count, q.queue_type,
            CAST((julianday('now') - julianday(COALESCE(q.worker_assigned_at, q.approved_at, q.updated_at, q.created_at))) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'worker'
           AND q.approval_status = 'approved'
           AND q.status = 'proposed'
           AND datetime(COALESCE(q.worker_assigned_at, q.approved_at, q.updated_at, q.created_at)) < datetime('now', ?)
     ORDER BY COALESCE(q.worker_assigned_at, q.approved_at, q.updated_at, q.created_at) ASC
     LIMIT 100`,
    [toMinuteWindow(workerWaitHours)]
  );

  const staleRunning = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority, q.recommendation,
            q.escalation_count, q.queue_type, q.status,
            CAST((julianday('now') - julianday(COALESCE(q.last_run_at, q.updated_at, q.worker_assigned_at, q.approved_at, q.created_at))) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'worker'
           AND q.approval_status = 'approved'
           AND q.status IN ('running', 'executing', 'in-progress')
           AND datetime(COALESCE(q.last_run_at, q.updated_at, q.worker_assigned_at, q.approved_at, q.created_at)) < datetime('now', ?)
     ORDER BY COALESCE(q.last_run_at, q.updated_at, q.worker_assigned_at, q.approved_at, q.created_at) ASC
     LIMIT 100`,
    [toMinuteWindow(runningHours)]
  );

  const humanSummary = {
    breached: stalePending.length,
    alerted: false,
    deduped: false,
    escalatedRows: 0,
  };
  const workerSummary = {
    breached: staleWorkerWaiting.length,
    alerted: false,
    deduped: false,
    escalatedRows: 0,
  };
  const runningSummary = {
    breached: staleRunning.length,
    alerted: false,
    deduped: false,
    deadLetteredRows: 0,
  };

  const humanDedupeKey = `${QUEUE_SLA_HUMAN_EVENT}:${pendingHours}h`;
  if (stalePending.length > 0) {
    const topItems = stalePending.slice(0, topLimit);
    const oldest = Math.max(...stalePending.map((item) => Number(item.age_hours || 0)));
    const evt = await emitSystemEvent({
      clientId: null,
      source: 'queue-system',
      severity: 'warning',
      eventType: QUEUE_SLA_HUMAN_EVENT,
      dedupeKey: humanDedupeKey,
      cooldownMinutes,
      payload: {
        summary: `Queue SLA breach: ${stalePending.length} pending approval > ${pendingHours}h`,
        pendingHours,
        breachedCount: stalePending.length,
        oldestHours: oldest,
        topItemIds: topItems.map((i) => i.id),
      },
    });
    humanSummary.deduped = Boolean(evt?.deduped);
    if (!evt?.deduped) {
      await sendAlert(
        'WARNING',
        'QUEUE_SLA_HUMAN_PENDING',
        'System',
        `${stalePending.length} item pending approval melewati ${pendingHours} jam`,
        formatQueueSlaItems(topItems, 'human'),
        'Review Human Queue dan approve/reject item tertua.',
        null,
        stalePending.length
      );
      humanSummary.alerted = true;
    }
  } else {
    await resolveSystemEvent({ dedupeKey: humanDedupeKey });
  }

  const workerDedupeKey = `${QUEUE_SLA_WORKER_EVENT}:${workerWaitHours}h`;
  if (staleWorkerWaiting.length > 0) {
    const topItems = staleWorkerWaiting.slice(0, topLimit);
    const oldest = Math.max(...staleWorkerWaiting.map((item) => Number(item.age_hours || 0)));
    const evt = await emitSystemEvent({
      clientId: null,
      source: 'queue-system',
      severity: 'warning',
      eventType: QUEUE_SLA_WORKER_EVENT,
      dedupeKey: workerDedupeKey,
      cooldownMinutes,
      payload: {
        summary: `Queue SLA breach: ${staleWorkerWaiting.length} approved items waiting execution > ${workerWaitHours}h`,
        workerWaitHours,
        breachedCount: staleWorkerWaiting.length,
        oldestHours: oldest,
        topItemIds: topItems.map((i) => i.id),
      },
    });

    workerSummary.deduped = Boolean(evt?.deduped);
    if (!evt?.deduped) {
      const ids = staleWorkerWaiting.map((item) => Number(item.id)).filter(Number.isFinite);
      if (ids.length > 0) {
        const placeholders = ids.map(() => '?').join(',');
        const escalationResult = await dbRun(
          `UPDATE strategy_action_queue
           SET escalation_count = COALESCE(escalation_count, 0) + 1,
               escalated_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id IN (${placeholders})`,
          ids
        );
        workerSummary.escalatedRows = Number(escalationResult?.changes || 0);
      }

      await sendAlert(
        'WARNING',
        'QUEUE_SLA_WORKER_WAITING',
        'System',
        `${staleWorkerWaiting.length} item approved belum dieksekusi > ${workerWaitHours} jam`,
        formatQueueSlaItems(topItems, 'worker'),
        'Cek worker queue/dispath flow agar item approved segera dieksekusi.',
        null,
        staleWorkerWaiting.length
      );
      workerSummary.alerted = true;
    }
  } else {
    await resolveSystemEvent({ dedupeKey: workerDedupeKey });
  }

  const runningDedupeKey = `${QUEUE_SLA_RUNNING_EVENT}:${runningHours}h`;
  if (staleRunning.length > 0) {
    const topItems = staleRunning.slice(0, topLimit);
    const oldest = Math.max(...staleRunning.map((item) => Number(item.age_hours || 0)));
    const evt = await emitSystemEvent({
      clientId: null,
      source: 'queue-system',
      severity: 'urgent',
      eventType: QUEUE_SLA_RUNNING_EVENT,
      dedupeKey: runningDedupeKey,
      cooldownMinutes,
      payload: {
        summary: `Queue stale running: ${staleRunning.length} worker items > ${runningHours}h`,
        runningHours,
        breachedCount: staleRunning.length,
        oldestHours: oldest,
        topItemIds: topItems.map((i) => i.id),
      },
    });

    runningSummary.deduped = Boolean(evt?.deduped);
    if (!evt?.deduped) {
      const ids = staleRunning.map((item) => Number(item.id)).filter(Number.isFinite);
      if (ids.length > 0) {
        const placeholders = ids.map(() => '?').join(',');
        const reason = `stale_running_timeout_${runningHours}h`;
        const fallbackResult = `Auto dead-letter: status running/executing stale > ${runningHours}h`;
        const deadResult = await dbRun(
          `UPDATE strategy_action_queue
           SET status = 'dead_letter',
               dead_letter_reason = COALESCE(dead_letter_reason, ?),
               dead_letter_at = COALESCE(dead_letter_at, CURRENT_TIMESTAMP),
               last_error_type = COALESCE(last_error_type, 'stale_running'),
               escalation_count = COALESCE(escalation_count, 0) + 1,
               last_result = CASE
                 WHEN last_result IS NULL OR TRIM(last_result) = '' THEN ?
                 ELSE last_result
               END,
               worker_completed_at = COALESCE(worker_completed_at, CURRENT_TIMESTAMP),
               updated_at = CURRENT_TIMESTAMP
           WHERE id IN (${placeholders})
             AND status IN ('running', 'executing', 'in-progress')`,
          [reason, fallbackResult, ...ids]
        );
        runningSummary.deadLetteredRows = Number(deadResult?.changes || 0);
      }

      await sendAlert(
        'URGENT',
        'QUEUE_SLA_RUNNING_STALE',
        'System',
        `${staleRunning.length} item running/executing stale > ${runningHours} jam`,
        formatQueueSlaItems(topItems, 'worker'),
        'Item stale dipindahkan ke dead_letter agar tidak menggantung tanpa visibilitas.',
        null,
        staleRunning.length
      );
      runningSummary.alerted = true;
    }
  } else {
    await resolveSystemEvent({ dedupeKey: runningDedupeKey });
  }

  return {
    enabled: true,
    humanPending: humanSummary,
    workerWaiting: workerSummary,
    runningStale: runningSummary,
    runningHours,
    cooldownMinutes,
  };
}

async function buildStaleApprovalReport(options = {}) {
  const staleHours = Math.max(24, Number(options.staleHours || 72));
  const itemLimit = Math.max(5, Math.min(50, Number(options.itemLimit || 25)));
  const duplicateLimit = Math.max(3, Math.min(30, Number(options.duplicateLimit || 15)));

  const summaryRow = await dbGet(
    `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN queue_type='human' THEN 1 ELSE 0 END) AS human_count,
        SUM(CASE WHEN queue_type='brain' THEN 1 ELSE 0 END) AS brain_count,
        SUM(CASE WHEN queue_type='worker' THEN 1 ELSE 0 END) AS worker_count,
        MIN(datetime(created_at)) AS oldest_created_at
     FROM strategy_action_queue
     WHERE approval_status='pending'
       AND status='proposed'
       AND datetime(created_at) < datetime('now', ?)`,
    [toMinuteWindow(staleHours)]
  );

  const items = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.report_type, q.division, q.queue_type,
            q.action_area, q.priority, q.delegated_worker, q.recommendation,
            q.created_at,
            CAST((julianday('now') - julianday(q.created_at)) * 24 AS INTEGER) AS age_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.approval_status='pending'
       AND q.status='proposed'
       AND datetime(q.created_at) < datetime('now', ?)
     ORDER BY q.created_at ASC
     LIMIT ?`,
    [toMinuteWindow(staleHours), itemLimit]
  );

  const duplicates = await dbAll(
    `SELECT client_id, action_area, delegated_worker, recommendation,
            COUNT(*) AS count,
            MIN(datetime(created_at)) AS oldest_created_at,
            GROUP_CONCAT(id, ',') AS ids
     FROM strategy_action_queue
     WHERE approval_status='pending'
       AND status='proposed'
       AND datetime(created_at) < datetime('now', ?)
     GROUP BY client_id, action_area, delegated_worker, recommendation
     HAVING COUNT(*) > 1
     ORDER BY count DESC, oldest_created_at ASC
     LIMIT ?`,
    [toMinuteWindow(staleHours), duplicateLimit]
  );

  const junkRows = await dbAll(
    `SELECT id, client_id, recommendation, created_at
     FROM strategy_action_queue
     WHERE approval_status='pending'
       AND status='proposed'
       AND datetime(created_at) < datetime('now', ?)
       AND (
         lower(COALESCE(recommendation, '')) LIKE '%temporarily overloaded%'
         OR lower(COALESCE(recommendation, '')) LIKE '%please try again in a moment%'
       )
     ORDER BY datetime(created_at) ASC`,
    [toMinuteWindow(staleHours)]
  );

  const byDivision = await dbAll(
    `SELECT COALESCE(division, '<null>') AS division, COUNT(*) AS count
     FROM strategy_action_queue
     WHERE approval_status='pending'
       AND status='proposed'
       AND datetime(created_at) < datetime('now', ?)
     GROUP BY division
     ORDER BY count DESC, division ASC`,
    [toMinuteWindow(staleHours)]
  );

  return {
    generatedAt: new Date().toISOString(),
    staleHours,
    summary: {
      total: Number(summaryRow?.total || 0),
      human: Number(summaryRow?.human_count || 0),
      brain: Number(summaryRow?.brain_count || 0),
      worker: Number(summaryRow?.worker_count || 0),
      oldestCreatedAt: summaryRow?.oldest_created_at || null,
      junkRows: junkRows.length,
      exactDuplicateGroups: duplicates.length,
    },
    byDivision: (byDivision || []).map((row) => ({
      division: String(row.division || '<null>'),
      count: Number(row.count || 0),
    })),
    items: (items || []).map((row) => ({
      id: Number(row.id),
      clientId: row.client_id,
      clientName: row.client_name || null,
      reportType: row.report_type,
      division: row.division,
      queueType: row.queue_type,
      actionArea: row.action_area,
      priority: row.priority,
      delegatedWorker: row.delegated_worker,
      ageHours: Number(row.age_hours || 0),
      createdAt: row.created_at,
      recommendation: normalizeReportText(row.recommendation, 500),
    })),
    duplicateGroups: (duplicates || []).map((row) => ({
      clientId: row.client_id,
      actionArea: row.action_area,
      delegatedWorker: row.delegated_worker,
      count: Number(row.count || 0),
      oldestCreatedAt: row.oldest_created_at,
      ids: String(row.ids || '').split(',').map((id) => Number(id)).filter(Number.isFinite),
      recommendation: normalizeReportText(row.recommendation, 500),
    })),
    junkRows: (junkRows || []).map((row) => ({
      id: Number(row.id),
      clientId: row.client_id,
      createdAt: row.created_at,
      recommendation: normalizeReportText(row.recommendation, 500),
    })),
  };
}

function staleApprovalReportToMarkdown(report) {
  const lines = [];
  lines.push('# Queue Approval Backlog >72h');
  lines.push('');
  lines.push(`Generated at: ${formatReportTimestamp(report?.generatedAt)}`);
  lines.push(`Window: > ${Number(report?.staleHours || 72)} hours`);
  lines.push('');
  lines.push('## Summary');
  lines.push(`- Total: ${Number(report?.summary?.total || 0)}`);
  lines.push(`- Human: ${Number(report?.summary?.human || 0)}`);
  lines.push(`- Brain: ${Number(report?.summary?.brain || 0)}`);
  lines.push(`- Worker: ${Number(report?.summary?.worker || 0)}`);
  lines.push(`- Oldest created_at: ${formatReportTimestamp(report?.summary?.oldestCreatedAt)}`);
  lines.push(`- Junk rows: ${Number(report?.summary?.junkRows || 0)}`);
  lines.push(`- Exact duplicate groups: ${Number(report?.summary?.exactDuplicateGroups || 0)}`);
  lines.push('');
  lines.push('## By Division');
  for (const row of (report?.byDivision || [])) {
    lines.push(`- ${row.division}: ${row.count}`);
  }
  lines.push('');
  lines.push('## Oldest Items');
  for (const item of (report?.items || [])) {
    lines.push(`- id=${item.id} | ${item.clientName || item.clientId || 'Unknown'} | ${item.division || 'n/a'} | ${item.actionArea || 'n/a'} | ${item.ageHours}h | ${item.recommendation}`);
  }
  lines.push('');
  lines.push('## Exact Duplicates');
  for (const row of (report?.duplicateGroups || [])) {
    lines.push(`- ${row.clientId} | ${row.actionArea || 'n/a'} | ${row.delegatedWorker || 'n/a'} | count=${row.count} | keep=${row.ids[0] || 'n/a'} | dupes=${row.ids.slice(1).join(',') || '-'}`);
  }
  lines.push('');
  lines.push('## Junk Rows');
  for (const row of (report?.junkRows || [])) {
    lines.push(`- id=${row.id} | ${row.clientId} | ${row.recommendation}`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function writeStaleApprovalReport(options = {}) {
  const report = await buildStaleApprovalReport(options);
  ensureParentDir(STALE_APPROVAL_REPORT_PATH);
  fs.writeFileSync(STALE_APPROVAL_REPORT_PATH, JSON.stringify(report, null, 2));
  fs.writeFileSync(STALE_APPROVAL_REPORT_MD_PATH, staleApprovalReportToMarkdown(report));
  return report;
}

async function checkCriticalPendingApprovalReport(options = {}) {
  const staleHours = Math.max(24, Number(options.staleHours || 72));
  const cooldownMinutes = Math.max(30, Number(options.cooldownMinutes || getQueueSlaCooldownMinutes() * 2));
  const report = await writeStaleApprovalReport({ staleHours, itemLimit: 25, duplicateLimit: 15 });
  const total = Number(report?.summary?.total || 0);

  const summary = {
    generated: Boolean(report),
    total,
    alerted: false,
    deduped: false,
    reportPath: STALE_APPROVAL_REPORT_MD_PATH,
  };

  const dedupeKey = `${QUEUE_SLA_HUMAN_72H_EVENT}:${staleHours}h`;
  if (total <= 0) {
    await resolveSystemEvent({ dedupeKey });
    return summary;
  }

  const evt = await emitSystemEvent({
    clientId: null,
    source: 'queue-system',
    severity: 'warning',
    eventType: QUEUE_SLA_HUMAN_72H_EVENT,
    dedupeKey,
    cooldownMinutes,
    payload: {
      summary: `Queue backlog report: ${total} pending approval > ${staleHours}h`,
      staleHours,
      total,
      human: Number(report?.summary?.human || 0),
      brain: Number(report?.summary?.brain || 0),
      duplicateGroups: Number(report?.summary?.exactDuplicateGroups || 0),
      junkRows: Number(report?.summary?.junkRows || 0),
      reportPath: STALE_APPROVAL_REPORT_MD_PATH,
      topItemIds: (report?.items || []).slice(0, 10).map((item) => item.id),
    },
  });
  summary.deduped = Boolean(evt?.deduped);

  if (!evt?.deduped) {
    const topItems = (report?.items || []).slice(0, 5)
      .map((item) => `• [${String(item.priority || 'medium').toUpperCase()}] ${item.clientName || item.clientId || 'Unknown'} | ${item.actionArea || 'n/a'} | ${item.ageHours}h | id=${item.id}`)
      .join('\n');
    await sendAlert(
      'WARNING',
      'QUEUE_PENDING_72H_REPORT',
      'System',
      `${total} pending approval melewati ${staleHours} jam`,
      `${topItems}\n\nReport: ${STALE_APPROVAL_REPORT_MD_PATH}`,
      'Bersihkan duplicate/junk dan review Human Queue tertua.',
      null,
      total
    );
    summary.alerted = true;
  }

  return summary;
}

// ═══════════════════════════════════════════════════════════════
// 4D — WORKER QUEUE: Auto-Execute Approved Tasks
// ═══════════════════════════════════════════════════════════════

/**
 * Get Worker Queue — approved tasks waiting for/in execution
 */
async function getWorkerQueue(opts = {}) {
  const limit = Math.min(Number(opts.limit) || 100, 500);

  // Approved strategy actions ready for execution
  const pending = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority,
       q.recommendation, q.delegated_worker, q.expected_outcome, q.status,
       q.approval_status, q.queue_type, q.worker_assigned_at, q.approved_at,
       q.created_at, q.updated_at, q.execution_output, q.last_result,
       q.status AS worker_status,
            CAST((julianday('now') - julianday(COALESCE(q.worker_assigned_at, q.approved_at))) * 24 AS INTEGER) AS wait_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'worker' AND q.approval_status = 'approved' AND q.status IN ('proposed', 'pending')
     ORDER BY CASE q.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
     LIMIT ?`,
    [limit]
  );

  // Currently running
  const running = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority,
       q.recommendation, q.delegated_worker, q.status, q.last_run_at,
       q.worker_assigned_at, q.approved_at, q.created_at, q.updated_at,
       q.execution_output, q.last_result,
       q.status AS worker_status,
       CAST((julianday('now') - julianday(COALESCE(q.worker_assigned_at, q.last_run_at, q.approved_at, q.updated_at, q.created_at))) * 24 AS INTEGER) AS wait_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'worker' AND q.approval_status = 'approved'
      AND q.status IN ('running', 'executing', 'delegated', 'in-progress')
     ORDER BY COALESCE(q.last_run_at, q.updated_at, q.worker_assigned_at, q.approved_at, q.created_at) DESC
     LIMIT ?`,
    [limit]
  );

  // Recently completed (last 24h)
  const completed = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.delegated_worker,
       q.priority, q.status, q.last_result, q.execution_output, q.last_run_at, q.worker_completed_at,
       q.approved_at, q.created_at, q.updated_at,
       q.status AS worker_status,
            q.metric_value_before, q.metric_value_after, q.metric_delta_pct,
       CAST((julianday('now') - julianday(COALESCE(q.worker_completed_at, q.last_run_at, q.updated_at, q.created_at))) * 24 AS INTEGER) AS wait_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'worker'
      AND q.status IN ('done', 'completed', 'executed', 'noted')
      AND COALESCE(q.worker_completed_at, q.last_run_at, q.updated_at, q.created_at) > datetime('now', '-24 hours')
     ORDER BY COALESCE(q.worker_completed_at, q.last_run_at, q.updated_at, q.created_at) DESC
     LIMIT ?`,
    [limit]
  );

  const failed = await dbAll(
    `SELECT q.id, q.client_id, c.nama AS client_name, q.action_area, q.priority,
       q.recommendation, q.delegated_worker, q.status, q.last_result,
       q.execution_output, q.last_run_at, q.worker_completed_at,
       q.approved_at, q.created_at, q.updated_at,
       q.status AS worker_status,
       CAST((julianday('now') - julianday(COALESCE(q.updated_at, q.last_run_at, q.worker_completed_at, q.created_at))) * 24 AS INTEGER) AS wait_hours
     FROM strategy_action_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.queue_type = 'worker'
      AND q.status IN ('failed', 'dead_letter', 'rolled_back')
      AND COALESCE(q.updated_at, q.last_run_at, q.worker_completed_at, q.created_at) > datetime('now', '-7 days')
     ORDER BY COALESCE(q.updated_at, q.last_run_at, q.worker_completed_at, q.created_at) DESC
     LIMIT ?`,
    [Math.min(limit, 50)]
  );

  // Worker health from worker_status table
  const workerHealth = await dbAll(
    `SELECT key, worker_name, status, last_run, last_success, consecutive_failures, error_message,
            CAST((julianday('now') - julianday(COALESCE(updated_at, '2000-01-01'))) * 24 * 60 AS INTEGER) AS age_minutes
     FROM worker_status ORDER BY worker_name ASC`
  );

  const stats = {
    pendingExecution: pending.length,
    running: running.length,
    completed24h: completed.length,
    failed7d: failed.length,
    totalWorkers: workerHealth.length,
    healthyWorkers: workerHealth.filter(w => !/error|fail|stalled/i.test(w.status)).length,
    erroredWorkers: workerHealth.filter(w => /error|fail/i.test(w.status)).length,
  };

  return { pending, running, completed, failed, workerHealth, stats, queue: 'worker' };
}

function normalizeDispatchExecutionResult(execResult, rows = []) {
  if (execResult && typeof execResult === 'object') {
    const resultRows = Array.isArray(execResult.rowResults) ? execResult.rowResults : [];
    const byId = new Map();
    for (const item of resultRows) {
      const id = Number(item?.id);
      if (!Number.isFinite(id)) continue;
      byId.set(id, {
        id,
        success: Boolean(item?.success),
        skillUsed: String(item?.skillUsed || item?.skill_used || 'unknown'),
        output: String(item?.output || ''),
        error: String(item?.error || ''),
      });
    }

    const summary = String(execResult.summary || '').trim() || rows
      .map((row) => {
        const found = byId.get(Number(row.id));
        if (!found) return '';
        return `[${found.id}] ${found.success ? 'OK' : 'FAIL'}: ${found.skillUsed} — ${(found.output || found.error || '').slice(0, 200)}`;
      })
      .filter(Boolean)
      .join('\n');

    return { summary, byId, hasRowResults: byId.size > 0 };
  }

  return {
    summary: String(execResult || ''),
    byId: new Map(),
    hasRowResults: false,
  };
}

/**
 * Dispatch worker queue items to their delegated workers
 * Called by cron or manually
 */
async function dispatchWorkerQueue(maxBatch = 10) {
  const items = await dbAll(
    `SELECT id, client_id, action_area, priority, recommendation, delegated_worker,
            expected_outcome, primary_metric, snapshot_id, report_type
     FROM strategy_action_queue
     WHERE queue_type = 'worker' AND approval_status = 'approved' AND status = 'proposed'
     ORDER BY CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              created_at ASC
     LIMIT ?`,
    [maxBatch]
  );

  if (items.length === 0) return { dispatched: 0, success: 0, failed: 0, details: [] };

  const results = { dispatched: items.length, success: 0, failed: 0, details: [] };

  // Group by (client_id, delegated_worker) for batch execution
  const groups = {};
  for (const item of items) {
    const key = `${item.client_id}|${item.delegated_worker || 'default'}`;
    if (!groups[key]) groups[key] = { clientId: item.client_id, delegatedWorker: item.delegated_worker, rows: [] };
    groups[key].rows.push(item);
  }

  for (const group of Object.values(groups)) {
    const ids = group.rows.map(r => r.id);
    const ph = ids.map(() => '?').join(',');

    for (const row of group.rows) {
      assertActionStatusTransition('proposed', 'running', `queue-dispatch:${row.id}`);
    }

    // Mark as running
    await dbRun(
      `UPDATE strategy_action_queue
       SET status = 'running',
           last_run_at = CURRENT_TIMESTAMP,
           worker_assigned_at = COALESCE(worker_assigned_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE id IN (${ph})`,
      ids
    );

    try {
      // Execute via pipeline-strategist's executeDelegatedWorker
      const { executeDelegatedWorker } = require('./pipeline-strategist');
      const execResult = await executeDelegatedWorker(group);
      const normalizedExec = normalizeDispatchExecutionResult(execResult, group.rows);
      const summaryText = String(normalizedExec.summary || 'Execution finished').slice(0, 1000);
      let groupSuccess = 0;
      let groupFailed = 0;

      for (const row of group.rows) {
        const rowExec = normalizedExec.byId.get(Number(row.id));
        const rowSucceeded = rowExec
          ? Boolean(rowExec.success)
          : !normalizedExec.hasRowResults;
        const nextStatus = rowSucceeded ? 'done' : 'failed';
        const rowOutput = rowExec ? String(rowExec.output || rowExec.error || '').slice(0, 1000) : summaryText;
        const rowResult = rowExec
          ? `[${row.id}] ${rowExec.success ? 'OK' : 'FAIL'}: ${rowExec.skillUsed} — ${(rowExec.output || rowExec.error || '').slice(0, 200)}`
          : summaryText;

        assertActionStatusTransition('running', nextStatus, `queue-dispatch-complete:${row.id}`);

        // ── P0.4: Capture metric AFTER execution + calculate delta ──
        let metricAfter = null;
        let metricDelta = null;
        let metricDeltaPct = null;
        try {
          const { getMetricValue } = require('./metric-monitor');
          metricAfter = await getMetricValue(row.client_id, row.primary_metric).catch(() => null);
          if (metricAfter !== null && row.metric_value_before !== null && row.metric_value_before !== 0) {
            metricDelta = metricAfter - row.metric_value_before;
            metricDeltaPct = ((metricAfter - row.metric_value_before) / Math.abs(row.metric_value_before)) * 100;
          }
        } catch (me) {
          console.warn(`[Queue] metric after capture failed for action ${row.id}: ${me.message}`);
        }
        // ── End P0.4 ─────────────────────────────────────────────────

        await dbRun(
          `UPDATE strategy_action_queue
           SET status = ?,
               last_result = ?,
               execution_skill = COALESCE(?, execution_skill),
               execution_output = ?,
               last_run_at = CURRENT_TIMESTAMP,
               worker_completed_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP,
               metric_value_after = ?,
               metric_delta = ?,
               metric_delta_pct = ?,
               metric_checked_at = CURRENT_TIMESTAMP,
               metric_status = CASE WHEN ? IS NOT NULL THEN 'completed' ELSE metric_status END
           WHERE id = ? AND status = 'running'`,
          [
            nextStatus,
            String(rowResult).slice(0, 1000),
            rowExec ? String(rowExec.skillUsed || '').slice(0, 120) : null,
            rowOutput,
            metricAfter,
            metricDelta,
            metricDeltaPct,
            metricDelta,
            row.id,
          ]
        );

        if (rowSucceeded) groupSuccess += 1;
        else groupFailed += 1;
      }

      results.success += groupSuccess;
      results.failed += groupFailed;
      results.details.push({
        worker: group.delegatedWorker,
        clientId: group.clientId,
        count: ids.length,
        success: groupSuccess,
        failed: groupFailed,
        status: groupFailed > 0 ? (groupSuccess > 0 ? 'partial' : 'failed') : 'done',
      });
    } catch (e) {
      for (const row of group.rows) {
        assertActionStatusTransition('running', 'failed', `queue-dispatch-fail:${row.id}`);
      }
      await dbRun(
        `UPDATE strategy_action_queue
         SET status = 'failed',
             last_result = ?,
             execution_output = ?,
             last_run_at = CURRENT_TIMESTAMP,
             worker_completed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id IN (${ph}) AND status = 'running'`,
        ['FAILED: ' + e.message, String(e.stack || e.message || '').slice(0, 1000), ...ids]
      );
      results.failed += ids.length;
      results.details.push({ worker: group.delegatedWorker, clientId: group.clientId, count: ids.length, status: 'failed', error: e.message });
      console.error(`[Queue] Worker dispatch failed for ${group.delegatedWorker}:`, e.message);
    }
  }

  return results;
}

// ═══════════════════════════════════════════════════════════════
// UNIFIED QUEUE STATS
// ═══════════════════════════════════════════════════════════════

async function getQueueStats() {
  const [brainRow, humanStrategyRow, reportRow, negativeRow, systemRow, workerRow, staleStrategyRow, staleReportRow, staleNegativeRow, staleSystemRow, completedRow] = await Promise.all([
    dbGet(
      `SELECT COUNT(*) AS total
       FROM strategy_action_queue
       WHERE queue_type='brain' AND approval_status='pending' AND status='proposed'`
    ),
    dbGet(
      `SELECT COUNT(*) AS total
       FROM strategy_action_queue
       WHERE queue_type='human' AND approval_status='pending' AND status='proposed'`
    ),
    dbGet(`SELECT COUNT(*) AS total FROM report_approval_queue WHERE status='pending'`),
    dbGet(`SELECT COUNT(*) AS total FROM negative_keyword_approval_queue WHERE status='pending'`),
    dbGet(`SELECT COUNT(*) AS total FROM system_events WHERE status='open'`),
    dbGet(
      `SELECT COUNT(*) AS total
       FROM strategy_action_queue
       WHERE queue_type='worker' AND approval_status='approved'
             AND status IN ('proposed', 'pending', 'running', 'executing', 'delegated', 'in-progress')`
    ),
    dbGet(
      `SELECT
         SUM(CASE WHEN approval_status='pending' AND status='proposed' AND datetime(created_at) < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale24h,
         SUM(CASE WHEN approval_status='pending' AND status='proposed' AND datetime(created_at) < datetime('now','-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM strategy_action_queue`
    ),
    dbGet(
      `SELECT
         SUM(CASE WHEN status='pending' AND datetime(requested_at) < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale24h,
         SUM(CASE WHEN status='pending' AND datetime(requested_at) < datetime('now','-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM report_approval_queue`
    ),
    dbGet(
      `SELECT
         SUM(CASE WHEN status='pending' AND datetime(requested_at) < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale24h,
         SUM(CASE WHEN status='pending' AND datetime(requested_at) < datetime('now','-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM negative_keyword_approval_queue`
    ),
    dbGet(
      `SELECT
         SUM(CASE WHEN status='open' AND datetime(detected_at) < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale24h,
         SUM(CASE WHEN status='open' AND datetime(detected_at) < datetime('now','-72 hours') THEN 1 ELSE 0 END) AS stale72h
       FROM system_events`
    ),
    dbGet(
      `SELECT COUNT(*) AS total
       FROM strategy_action_queue
       WHERE queue_type='worker'
             AND status IN ('done', 'completed', 'executed', 'noted')
             AND COALESCE(worker_completed_at, last_run_at, updated_at, created_at) > datetime('now','-24 hours')`
    ),
  ]);

  return {
    brain_count: Number(brainRow?.total || 0),
    human_count:
      Number(humanStrategyRow?.total || 0) +
      Number(reportRow?.total || 0) +
      Number(negativeRow?.total || 0) +
      Number(systemRow?.total || 0),
    worker_count: Number(workerRow?.total || 0),
    stale_24h:
      Number(staleStrategyRow?.stale24h || 0) +
      Number(staleReportRow?.stale24h || 0) +
      Number(staleNegativeRow?.stale24h || 0) +
      Number(staleSystemRow?.stale24h || 0),
    stale_72h:
      Number(staleStrategyRow?.stale72h || 0) +
      Number(staleReportRow?.stale72h || 0) +
      Number(staleNegativeRow?.stale72h || 0) +
      Number(staleSystemRow?.stale72h || 0),
    completed_24h: Number(completedRow?.total || 0),
  };
}

// ═══════════════════════════════════════════════════════════════
// NEW ITEM INSERTION (used by pipeline-strategist and other workers)
// ═══════════════════════════════════════════════════════════════

/**
 * Add item to queue with auto-classification
 */
async function addToQueue(item) {
  const qt = classifyQueueType(item);
  const ae = isAutoApproveEligible(item);

  const result = await dbRun(
    `INSERT INTO strategy_action_queue
     (snapshot_id, client_id, report_type, action_area, priority, recommendation,
      delegated_worker, expected_outcome, primary_metric, status, approval_status,
      queue_type, auto_approve_eligible, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', 'pending', ?, ?, CURRENT_TIMESTAMP)`,
    [
      item.snapshot_id || 0, item.client_id, item.report_type || 'strategy',
      item.action_area, item.priority || 'medium', item.recommendation,
      item.delegated_worker, item.expected_outcome || '', item.primary_metric || '',
      qt, ae
    ]
  );

  return { id: result.lastID, queue_type: qt, auto_approve_eligible: ae };
}

// ═══════════════════════════════════════════════════════════════
// CRON: Process queues periodically
// ═══════════════════════════════════════════════════════════════

async function processQueues() {
  console.log('[Queue] Running queue processor...');
  const start = Date.now();

  await ensureQueueSchema();

  // 1. Auto-approve eligible brain items (>72h, low-risk)
  const autoApproved = await autoApproveBrainItems(72);

  // 1.5. Fix orphaned approved items stuck in wrong queue_type
  let orphanFixed = 0;
  try {
    const orphanResult = await dbRun(
      `UPDATE strategy_action_queue
       SET queue_type = 'worker', worker_assigned_at = COALESCE(worker_assigned_at, CURRENT_TIMESTAMP)
       WHERE approval_status = 'approved' AND status = 'proposed'
             AND queue_type IN ('human', 'brain')`,
      []
    );
    orphanFixed = orphanResult.changes || 0;
    if (orphanFixed > 0) console.log(`[Queue] Fixed ${orphanFixed} orphaned approved items → worker queue`);
  } catch (e) {
    console.warn('[Queue] Orphan fix error:', e.message);
  }

  // 2. Check escalations (>24h pending)
  const escalation = await checkAndEscalate();

  // 2.5. SLA monitoring for stale queues (deduped/cooldown alerts)
  const sla = await checkQueueSlaAndEscalate();

  // 2.6. Generate critical >72h approval backlog report + deduped alert
  const staleApprovalReport = await checkCriticalPendingApprovalReport({ staleHours: 72 });

  // 2.7. Generate stale approval triage artifact for admin/dashboard review
  const staleApprovalTriage = await writeStaleApprovalTriageReport({ staleHours: 72, itemLimit: 100, clientLimit: 12 });

  // 3. Dispatch worker queue items (SEO/Content delegation)
  const dispatch = await dispatchWorkerQueue(10);

  // 4. Execute approved Ads/Meta strategy items via strategy-executor
  let executorResult = { run: 0, success: 0 };
  try {
    const { runPendingApproved } = require('./strategy-executor');
    const execResults = await runPendingApproved({ limit: 10 });
    executorResult = {
      run: execResults.length,
      success: execResults.filter(r => r.success || r.delegated || r.skipped).length,
    };
  } catch (e) {
    console.error('[Queue] strategy-executor error:', e.message);
  }

  // 5. Get stats
  const stats = await getQueueStats();

  const duration = Date.now() - start;
  console.log(`[Queue] Processed in ${duration}ms: auto-approved=${autoApproved}, escalated=${escalation.escalated}, sla(human=${sla.humanPending.breached},worker=${sla.workerWaiting.breached},running=${sla.runningStale.breached}/dead=${sla.runningStale.deadLetteredRows}), stale72h=${staleApprovalReport.total}, triage(safe=${staleApprovalTriage.summary.safeToClose},owner=${staleApprovalTriage.summary.needsOwner},refresh=${staleApprovalTriage.summary.needsRefresh}), dispatched=${dispatch.dispatched}, executed=${executorResult.success}/${executorResult.run}`);

  return {
    autoApproved,
    escalation,
    sla,
    staleApprovalReport,
    staleApprovalTriage,
    dispatch,
    executorResult,
    stats,
    duration,
  };
}

// ═══════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════
module.exports = {
  ensureQueueSchema,
  classifyQueueType,
  classifyExistingItems,
  getBrainQueue,
  getHumanQueue,
  getWorkerQueue,
  getQueueStats,
  processHumanAction,
  bulkProcessHuman,
  promoteToBrain,
  autoApproveBrainItems,
  checkAndEscalate,
  checkQueueSlaAndEscalate,
  buildStaleApprovalReport,
  writeStaleApprovalReport,
  buildStaleApprovalTriageReport,
  writeStaleApprovalTriageReport,
  checkCriticalPendingApprovalReport,
  dispatchWorkerQueue,
  addToQueue,
  processQueues,
};
