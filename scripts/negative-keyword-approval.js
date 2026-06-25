// scripts/negative-keyword-approval.js
'use strict';

const sqlite3 = require('sqlite3').verbose();
const { ensureDecisionLogTable, logNegativeKeywordDecision } = require('./negative-keyword-log');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
  return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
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

async function ensureQueueTable(db) {
  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS negative_keyword_approval_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      date_ymd TEXT NOT NULL,
      campaign_id TEXT,
      campaign_name TEXT,
      search_term TEXT NOT NULL,
      clicks INTEGER DEFAULT 0,
      spend REAL DEFAULT 0,
      reason TEXT,
      risk_level TEXT DEFAULT 'high',
      risk_reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      approved_at DATETIME,
      applied_at DATETIME,
      resolved_at DATETIME,
      apply_error TEXT,
      approved_by_chat_id TEXT,
      decision_note TEXT,
      UNIQUE(client_id, date_ymd, search_term, campaign_id, status)
    )`
  );

  const columns = await dbAll(db, `PRAGMA table_info(negative_keyword_approval_queue)`);
  const columnSet = new Set(columns.map((column) => String(column.name || '').toLowerCase()));
  const alterStatements = [];

  if (!columnSet.has('campaign_id')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN campaign_id TEXT`);
  if (!columnSet.has('campaign_name')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN campaign_name TEXT`);
  if (!columnSet.has('risk_level')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN risk_level TEXT DEFAULT 'high'`);
  if (!columnSet.has('risk_reason')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN risk_reason TEXT`);
  if (!columnSet.has('approved_at')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN approved_at DATETIME`);
  if (!columnSet.has('applied_at')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN applied_at DATETIME`);
  if (!columnSet.has('apply_error')) alterStatements.push(`ALTER TABLE negative_keyword_approval_queue ADD COLUMN apply_error TEXT`);

  for (const sql of alterStatements) {
    try {
      await dbRun(db, sql);
    } catch (err) {
      if (!String(err.message || '').toLowerCase().includes('duplicate column')) {
        throw err;
      }
    }
  }
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] || 'help';
  let id = Number.NaN;
  let optionStart = 1;
  if (args[1] && !String(args[1]).startsWith('--')) {
    id = Number(args[1]);
    optionStart = 2;
  }
  const options = {};

  for (let i = optionStart; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = args[i + 1];
    if (!next || String(next).startsWith('--')) {
      options[key] = true;
      continue;
    }
    options[key] = next;
    i += 1;
  }

  return {
    command,
    id,
    options,
  };
}

async function listQueue(db, options = {}) {
  const status = String(options.status || 'pending');
  const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
  const clientId = String(options['client-id'] || '').trim();

  if (clientId) {
    return dbAll(
      db,
      `SELECT q.*, c.nama AS client_name, c.domain
       FROM negative_keyword_approval_queue q
       LEFT JOIN clients c ON c.client_id = q.client_id
       WHERE q.status = ? AND q.client_id = ?
       ORDER BY q.requested_at DESC
       LIMIT ?`,
      [status, clientId, limit]
    );
  }

  return dbAll(
    db,
    `SELECT q.*, c.nama AS client_name, c.domain
     FROM negative_keyword_approval_queue q
     LEFT JOIN clients c ON c.client_id = q.client_id
     WHERE q.status = ?
     ORDER BY q.requested_at DESC
     LIMIT ?`,
    [status, limit]
  );
}

async function markQueueDecision(db, id, status, byChatId = '', note = '') {
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error('Invalid queue id');
  }
  if (!['approved', 'rejected'].includes(status)) {
    throw new Error('Invalid status');
  }

  const existing = await dbGet(
    db,
    `SELECT * FROM negative_keyword_approval_queue WHERE id = ? LIMIT 1`,
    [id]
  );
  if (!existing) {
    throw new Error(`Queue item not found: ${id}`);
  }
  if (existing.status !== 'pending') {
    throw new Error(`Queue item ${id} is already ${existing.status}`);
  }

  await dbRun(
    db,
    `UPDATE negative_keyword_approval_queue
     SET status = ?,
         approved_at = CASE WHEN ? = 'approved' THEN CURRENT_TIMESTAMP ELSE approved_at END,
         applied_at = CASE WHEN ? = 'approved' THEN NULL ELSE applied_at END,
         resolved_at = CASE WHEN ? = 'rejected' THEN CURRENT_TIMESTAMP ELSE NULL END,
         apply_error = NULL,
         approved_by_chat_id = ?,
         decision_note = ?
     WHERE id = ?`,
    [status, status, status, String(byChatId || ''), String(note || ''), id]
  );

  return dbGet(db, `SELECT * FROM negative_keyword_approval_queue WHERE id = ? LIMIT 1`, [id]);
}

async function runNegativeKeywordApprovalCli(argv = process.argv) {
  const { command, id, options } = parseArgs(argv);
  const db = openDb();

  try {
    await ensureQueueTable(db);
    await ensureDecisionLogTable();

    if (command === 'help' || command === '--help') {
      console.log('Usage: node scripts/negative-keyword-approval.js <list|approve|reject> [id] [options]');
      console.log('Commands:');
      console.log('  list [--status pending|approved|rejected] [--client-id client_x] [--limit 20]');
      console.log('  approve <id> [--by 1474849212] [--note "ok"]');
      console.log('  reject <id> [--by 1474849212] [--note "reason"]');
      return { ok: true, mode: 'help' };
    }

    if (command === 'list') {
      const rows = await listQueue(db, options);
      console.log(JSON.stringify({ ok: true, mode: 'list', total: rows.length, rows }, null, 2));
      return { ok: true, mode: 'list', rows };
    }

    if (command === 'approve') {
      const row = await markQueueDecision(db, id, 'approved', options.by, options.note || 'approved manually');
      await logNegativeKeywordDecision({
        clientId: row.client_id,
        dateYmd: row.date_ymd,
        searchTerm: row.search_term,
        decision: 'approved',
        reason: row.reason,
        source: 'negative-keyword-approval-cli',
        queueId: row.id,
        clicks: row.clicks,
        spend: row.spend,
        byChatId: options.by || '',
        note: options.note || 'approved manually',
      });
      console.log(JSON.stringify({ ok: true, mode: 'approve', row }, null, 2));
      return { ok: true, mode: 'approve', row };
    }

    if (command === 'reject') {
      const row = await markQueueDecision(db, id, 'rejected', options.by, options.note || 'rejected manually');
      await logNegativeKeywordDecision({
        clientId: row.client_id,
        dateYmd: row.date_ymd,
        searchTerm: row.search_term,
        decision: 'rejected',
        reason: row.reason,
        source: 'negative-keyword-approval-cli',
        queueId: row.id,
        clicks: row.clicks,
        spend: row.spend,
        byChatId: options.by || '',
        note: options.note || 'rejected manually',
      });
      console.log(JSON.stringify({ ok: true, mode: 'reject', row }, null, 2));
      return { ok: true, mode: 'reject', row };
    }

    throw new Error(`Unknown command: ${command}`);
  } finally {
    db.close();
  }
}

module.exports = {
  ensureQueueTable,
  listQueue,
  markQueueDecision,
  runNegativeKeywordApprovalCli,
};

if (require.main === module) {
  runNegativeKeywordApprovalCli()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[negative-keyword-approval] ${err.message}`);
      process.exit(1);
    });
}
