// scripts/strategy-logger.js
// Strategy Logger — Double-write strategy actions to Google Sheet + RAG memory.
// Ensures the AI system has full strategy history per client for decision-making.
//
// Flow:
//   1. Strategy action completes (done/failed) → logStrategyToSheet() + syncStrategyMemory()
//   2. Approval events (approved/rejected) → logStrategyToSheet()
//   3. Pending write queue → retry failed sheet writes on next cycle
//   4. Memory indexer hook → buildStrategyHistoryMd() untuk RAG context
//
// Sheet tab: "Strategy_Logs" per client analytics sheet
// Memory file: memory/clients/{domain}_rag/strategy_history.md

'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');
const { appendDailyLog } = require('./self-improving');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MEMORY_CLIENTS_DIR = '/root/.openclaw/workspace/memory/clients';
const STRATEGY_TAB = 'Strategy_Logs';
const STRATEGY_HEADERS = [
  'Timestamp',
  'Action_ID',
  'Channel',
  'Action_Type',
  'Recommendation',
  'Reasoning',
  'Status',
  'Risk_Level',
  'Delegated_Worker',
  'Result',
  'Rollback_ID',
  'Approved_By',
];

let _db;
function getDb() {
  if (!_db) _db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
  return _db;
}
function dbRun(sql, params = []) {
  return new Promise((r, j) => getDb().run(sql, params, function onDone(e) { if (e) j(e); else r(this); }));
}
function dbGet(sql, params = []) {
  return new Promise((r, j) => getDb().get(sql, params, (e, row) => e ? j(e) : r(row || null)));
}
function dbAll(sql, params = []) {
  return new Promise((r, j) => getDb().all(sql, params, (e, rows) => e ? j(e) : r(rows || [])));
}

// ---------------------------------------------------------------------------
// Pending Write Queue — retry failed sheet writes
// ---------------------------------------------------------------------------
async function ensurePendingWriteTable() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS strategy_sheet_pending_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      sheet_id TEXT NOT NULL,
      row_json TEXT NOT NULL,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 5,
      last_error TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      next_retry_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function enqueuePendingWrite(clientId, sheetId, row, error) {
  await ensurePendingWriteTable();
  await dbRun(
    `INSERT INTO strategy_sheet_pending_queue (client_id, sheet_id, row_json, last_error, next_retry_at)
     VALUES (?, ?, ?, ?, datetime('now', '+10 minutes'))`,
    [clientId, sheetId, JSON.stringify(row), String(error || '')]
  );
}

async function processPendingWrites() {
  await ensurePendingWriteTable();
  const pending = await dbAll(
    `SELECT * FROM strategy_sheet_pending_queue
     WHERE retry_count < max_retries AND next_retry_at <= datetime('now')
     ORDER BY created_at ASC LIMIT 20`
  );
  if (!pending.length) return { processed: 0, success: 0, failed: 0 };

  const drive = new GoogleDriveClient();
  let success = 0;
  let failed = 0;

  for (const item of pending) {
    try {
      const row = JSON.parse(item.row_json);
      await writeRowToSheet(drive, item.sheet_id, row);
      await dbRun(`DELETE FROM strategy_sheet_pending_queue WHERE id = ?`, [item.id]);
      success++;
    } catch (err) {
      const backoff = Math.min(10 * Math.pow(2, item.retry_count), 1440); // max 24h
      await dbRun(
        `UPDATE strategy_sheet_pending_queue
         SET retry_count = retry_count + 1,
             last_error = ?,
             next_retry_at = datetime('now', '+' || ? || ' minutes')
         WHERE id = ?`,
        [String(err.message || err), backoff, item.id]
      );
      failed++;
    }
  }

  // Purge exhausted entries
  const purged = await dbRun(
    `DELETE FROM strategy_sheet_pending_queue WHERE retry_count >= max_retries`
  );
  if (purged.changes > 0) {
    console.log(`[StrategyLogger] Purged ${purged.changes} exhausted pending writes`);
  }

  return { processed: pending.length, success, failed };
}

// ---------------------------------------------------------------------------
// Sheet Write Helpers
// ---------------------------------------------------------------------------
function colToLetter(col) {
  let n = Number(col);
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - m) / 26);
  }
  return s;
}

async function ensureStrategyTab(drive, sheetId) {
  const safeTab = STRATEGY_TAB;
  const endCol = colToLetter(STRATEGY_HEADERS.length);
  const headerRange = `${safeTab}!A1:${endCol}1`;

  let existingHeader = [];
  try {
    const rangeParam = encodeURIComponent(headerRange);
    const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${rangeParam}`, 'GET');
    existingHeader = Array.isArray(res?.values?.[0]) ? res.values[0] : [];
  } catch {
    existingHeader = [];
  }

  if (!existingHeader.length) {
    try {
      await drive.addSheet(sheetId, safeTab);
    } catch (error) {
      const msg = String(error.message || '').toLowerCase();
      if (!msg.includes('already exists') && !msg.includes('sudah ada')) throw error;
    }
  }

  // Write header if missing or changed
  const needHeader = existingHeader.length === 0 ||
    STRATEGY_HEADERS.some((h, i) => existingHeader[i] !== h);
  if (needHeader) {
    await drive.updateSheetRange(sheetId, headerRange, [STRATEGY_HEADERS]);
  }

  return safeTab;
}

async function writeRowToSheet(drive, sheetId, row) {
  await ensureStrategyTab(drive, sheetId);
  await drive.appendToSheet(sheetId, `${STRATEGY_TAB}!A1`, row);
}

// ---------------------------------------------------------------------------
// Resolve analytics sheet for client
// ---------------------------------------------------------------------------
async function getAnalyticsSheetId(clientId) {
  // Strategy logs go to the analytics sheet (same as GA4/GSC data)
  const row = await dbGet(
    `SELECT sheet_id FROM service_sheets WHERE client_id = ? AND service IN ('analytics', 'ga4')`,
    [clientId]
  );
  if (row?.sheet_id) return row.sheet_id;

  // Fallback to main client sheet
  const client = await dbGet('SELECT sheet_id FROM clients WHERE client_id = ?', [clientId]);
  return client?.sheet_id || null;
}

// ---------------------------------------------------------------------------
// Core: Log strategy event to Sheet
// ---------------------------------------------------------------------------
async function logStrategyToSheet(event) {
  const {
    clientId, actionId, channel, actionType, recommendation,
    reasoning, status, riskLevel, delegatedWorker, result,
    rollbackId, approvedBy,
  } = event;

  const sheetId = await getAnalyticsSheetId(clientId);
  if (!sheetId) {
    console.warn(`[StrategyLogger] No sheet for client ${clientId}, skipping sheet write`);
    return;
  }

  const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  const row = [
    timestamp,
    String(actionId || ''),
    String(channel || ''),
    String(actionType || ''),
    String(recommendation || '').slice(0, 500),
    String(reasoning || '').slice(0, 500),
    String(status || ''),
    String(riskLevel || 'low'),
    String(delegatedWorker || ''),
    String(result || '').slice(0, 500),
    String(rollbackId || ''),
    String(approvedBy || ''),
  ];

  try {
    const drive = new GoogleDriveClient();
    await writeRowToSheet(drive, sheetId, row);
    console.log(`[StrategyLogger] ✅ Sheet write: action=${actionId} status=${status}`);
  } catch (err) {
    console.error(`[StrategyLogger] ❌ Sheet write failed: ${err.message} — queuing for retry`);
    await enqueuePendingWrite(clientId, sheetId, row, err.message);
  }
}

// ---------------------------------------------------------------------------
// Core: Sync strategy history to RAG memory file
// ---------------------------------------------------------------------------
function slugDomain(domain) {
  return String(domain || '').replace(/[^a-zA-Z0-9.-]/g, '_');
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

async function syncStrategyMemory(clientId) {
  const client = await dbGet(
    `SELECT client_id, domain, nama FROM clients WHERE client_id = ?`,
    [clientId]
  );
  if (!client?.domain) return;

  const slug = slugDomain(client.domain);
  const ragDir = path.join(MEMORY_CLIENTS_DIR, `${slug}_rag`);
  ensureDir(ragDir);

  const md = await buildStrategyHistoryMd(clientId, client.domain, client.nama);
  const filePath = path.join(ragDir, 'strategy_history.md');
  fs.writeFileSync(filePath, md, 'utf8');
  console.log(`[StrategyLogger] ✅ Memory sync: ${filePath}`);
  return filePath;
}

async function buildStrategyHistoryMd(clientId, domain, clientName) {
  const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

  // Recent actions (last 90 days, max 100)
  const actions = await dbAll(
    `SELECT q.id, q.action_area, q.priority, q.recommendation, q.delegated_worker,
            q.expected_outcome, q.primary_metric, q.status, q.approval_status,
            q.approval_note, q.last_result, q.last_run_at, q.created_at,
            q.queued_at, q.dispatched_at, q.delivered_at,
            q.report_type
     FROM strategy_action_queue q
     WHERE q.client_id = ? AND q.created_at >= datetime('now', '-90 days')
     ORDER BY q.created_at DESC
     LIMIT 100`,
    [clientId]
  );

  // Summary stats
  const stats = await dbGet(
    `SELECT
       COUNT(*) total,
       SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) done,
       SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) failed,
       SUM(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) dead_letter,
       SUM(CASE WHEN status='proposed' AND approval_status='pending' THEN 1 ELSE 0 END) pending_approval,
       SUM(CASE WHEN status='proposed' AND approval_status='approved' THEN 1 ELSE 0 END) approved_waiting,
       SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END) rejected,
       SUM(CASE WHEN delivered_at IS NOT NULL THEN 1 ELSE 0 END) delivered,
       SUM(CASE WHEN status IN ('done','dead_letter') AND delivered_at IS NULL THEN 1 ELSE 0 END) mismatch_done_vs_delivered,
       AVG(CASE WHEN queued_at IS NOT NULL AND dispatched_at IS NOT NULL
                THEN (julianday(dispatched_at) - julianday(queued_at)) * 24 * 60 END) avg_queue_to_dispatch_minutes,
       AVG(CASE WHEN queued_at IS NOT NULL AND delivered_at IS NOT NULL
                THEN (julianday(delivered_at) - julianday(queued_at)) * 24 * 60 END) avg_queue_to_delivery_minutes
     FROM strategy_action_queue
     WHERE client_id = ? AND created_at >= datetime('now', '-90 days')`,
    [clientId]
  );

  // Recent audit events for context
  const audits = await dbAll(
    `SELECT event_type, risk_level, delegated_worker, recommendation, result_text, note, created_at
     FROM strategy_action_audit_log
     WHERE client_id = ? AND created_at >= datetime('now', '-30 days')
     ORDER BY created_at DESC
     LIMIT 50`,
    [clientId]
  );

  // Latest snapshots for executive summaries
  const snapshots = await dbAll(
    `SELECT report_type, executive_summary, confidence_score, created_at
     FROM client_strategy_snapshots
     WHERE client_id = ?
     ORDER BY created_at DESC LIMIT 5`,
    [clientId]
  );

  let md = `# Strategy History — ${domain} (${clientName || ''})
*Auto-generated: ${time} WIB*
*Sumber: strategy_action_queue + strategy_action_audit_log*

## Ringkasan 90 Hari Terakhir
| Metrik | Jumlah |
|--------|--------|
| Total Actions | ${stats?.total || 0} |
| ✅ Done | ${stats?.done || 0} |
| ❌ Failed | ${stats?.failed || 0} |
| ☠️ Dead Letter | ${stats?.dead_letter || 0} |
| ⏳ Pending Approval | ${stats?.pending_approval || 0} |
| ✅ Approved (waiting exec) | ${stats?.approved_waiting || 0} |
| 🚫 Rejected | ${stats?.rejected || 0} |
| 📬 Delivered | ${stats?.delivered || 0} |
| ⚠️ Done/DeadLetter tanpa Delivered | ${stats?.mismatch_done_vs_delivered || 0} |
| ⏱️ Avg Queue→Dispatch (menit) | ${Number(stats?.avg_queue_to_dispatch_minutes || 0).toFixed(2)} |
| ⏱️ Avg Queue→Delivery (menit) | ${Number(stats?.avg_queue_to_delivery_minutes || 0).toFixed(2)} |

`;

  // Executive summaries from latest snapshots
  if (snapshots.length > 0) {
    md += `## Executive Summaries (Terakhir)\n`;
    for (const snap of snapshots) {
      const date = snap.created_at ? snap.created_at.split('T')[0] : '-';
      md += `### ${snap.report_type} — ${date} (confidence: ${((snap.confidence_score || 0) * 100).toFixed(0)}%)\n`;
      md += `${snap.executive_summary || 'No summary available.'}\n\n`;
    }
  }

  // Action history table
  if (actions.length > 0) {
    md += `## Riwayat Aksi Strategi\n`;
    md += `| ID | Area | Priority | Worker | Status | Approval | Created | Queue→Dispatch (m) | Queue→Delivery (m) | Recommendation |\n`;
    md += `|----|------|----------|--------|--------|----------|---------|--------------------|--------------------|----------------|\n`;
    for (const a of actions) {
      const date = a.created_at ? a.created_at.split('T')[0].replace(/^\d{4}-/, '') : '-';
      const dispatchMin = a.queued_at && a.dispatched_at
        ? (((new Date(String(a.dispatched_at).replace(' ', 'T') + 'Z')).getTime() - (new Date(String(a.queued_at).replace(' ', 'T') + 'Z')).getTime()) / 60000)
        : null;
      const deliveryMin = a.queued_at && a.delivered_at
        ? (((new Date(String(a.delivered_at).replace(' ', 'T') + 'Z')).getTime() - (new Date(String(a.queued_at).replace(' ', 'T') + 'Z')).getTime()) / 60000)
        : null;
      md += `| ${a.id} | ${a.action_area} | ${a.priority} | ${a.delegated_worker || '-'} | ${a.status} | ${a.approval_status} | ${date} | ${dispatchMin !== null && Number.isFinite(dispatchMin) ? dispatchMin.toFixed(2) : '-'} | ${deliveryMin !== null && Number.isFinite(deliveryMin) ? deliveryMin.toFixed(2) : '-'} | ${(a.recommendation || '').slice(0, 80)} |\n`;
    }
    md += '\n';
  }

  // Lessons from failed actions
  const failedActions = actions.filter(a => a.status === 'failed' && a.last_result);
  if (failedActions.length > 0) {
    md += `## ⚠️ Aksi Gagal — Pelajaran\n`;
    for (const a of failedActions) {
      md += `- **Action #${a.id}** (${a.action_area}/${a.delegated_worker}): ${(a.last_result || '').slice(0, 200)}\n`;
    }
    md += '\n';
  }

  // Risk events
  const highRiskAudits = audits.filter(a => a.risk_level === 'high');
  if (highRiskAudits.length > 0) {
    md += `## 🔴 High-Risk Events (30 Hari)\n`;
    for (const a of highRiskAudits) {
      const date = a.created_at ? a.created_at.split('T')[0] : '-';
      md += `- [${date}] ${a.event_type} — ${a.delegated_worker}: ${(a.recommendation || a.note || '').slice(0, 150)}\n`;
    }
    md += '\n';
  }

  md += `---\n*File ini di-update otomatis setiap kali strategy action selesai dieksekusi.*\n`;
  md += `*Digunakan oleh AI OpenClaw untuk konteks RAG saat membuat rekomendasi baru.*\n`;

  return md;
}

// ---------------------------------------------------------------------------
// Combined handler — called after strategy events
// ---------------------------------------------------------------------------
async function onStrategyEvent(event) {
  try {
    await logStrategyToSheet(event);
  } catch (err) {
    console.error(`[StrategyLogger] Sheet log error: ${err.message}`);
  }

  // Only sync memory on terminal events (done/failed/rejected) to avoid thrashing
  const terminalStatuses = ['done', 'failed', 'rejected'];
  if (terminalStatuses.includes(event.status)) {
    try {
      await syncStrategyMemory(event.clientId);
    } catch (err) {
      console.error(`[StrategyLogger] Memory sync error: ${err.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Batch sync — rebuild all client strategy memories + process pending writes
// ---------------------------------------------------------------------------
async function runStrategyLogSync() {
  console.log(`[StrategyLogger] Starting batch sync at ${new Date().toISOString()}`);

  // 1. Process pending sheet writes
  const pendingResult = await processPendingWrites();
  console.log(`[StrategyLogger] Pending writes: ${pendingResult.success} ok, ${pendingResult.failed} failed`);

  // 2. Rebuild strategy_history.md for all active clients
  const clients = await dbAll(`SELECT client_id, domain, nama FROM clients WHERE status = 'active'`);
  let synced = 0;

  for (const client of clients) {
    try {
      await syncStrategyMemory(client.client_id);
      synced++;
    } catch (err) {
      console.error(`[StrategyLogger] Memory sync failed for ${client.domain}: ${err.message}`);
    }
  }

  // 3. Log for self-improving
  appendDailyLog('STRATEGY-LOG-SYNC',
    `clients=${synced}/${clients.length}, pending_writes=${pendingResult.processed}(ok=${pendingResult.success})`);

  const result = { synced, total: clients.length, pendingWrites: pendingResult };
  console.log(`[StrategyLogger] Done:`, JSON.stringify(result));
  return result;
}

module.exports = {
  logStrategyToSheet,
  syncStrategyMemory,
  buildStrategyHistoryMd,
  onStrategyEvent,
  runStrategyLogSync,
  processPendingWrites,
  ensurePendingWriteTable,
  ensureStrategyTab,
  STRATEGY_HEADERS,
  STRATEGY_TAB,
};

if (require.main === module) {
  runStrategyLogSync()
    .then(r => {
      console.log('[StrategyLogger] Result:', JSON.stringify(r, null, 2));
      process.exit(0);
    })
    .catch(e => {
      console.error('[StrategyLogger] Fatal:', e.message);
      process.exit(1);
    });
}
