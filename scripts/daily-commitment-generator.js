'use strict';

const sqlite3 = require('sqlite3').verbose();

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

function dateKeyJakarta() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
}

function normalizeDivision(row = {}) {
  const raw = String(row.division || row.action_area || row.delegated_worker || '').toLowerCase();
  if (raw.includes('seo') || raw.includes('gsc') || raw.includes('backlink')) return 'seo';
  if (raw.includes('meta')) return 'meta_ads';
  if (raw.includes('ads') || raw.includes('google')) return 'google_ads';
  if (raw.includes('analytics') || raw.includes('tracking')) return 'analytics';
  return 'growth';
}

function compactText(text, maxLen = 180) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function buildCommitments(rows = []) {
  const out = [];
  const seen = new Set();

  for (const row of rows) {
    const recommendation = compactText(row.recommendation || row.last_result || '', 180);
    if (!recommendation) continue;

    const key = `${normalizeDivision(row)}|${recommendation}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      division: normalizeDivision(row),
      actionArea: compactText(row.action_area || '', 80),
      worker: compactText(row.delegated_worker || '', 80),
      recommendation,
      status: compactText(row.status || '', 32),
      updatedAt: row.updated_at || row.last_run_at || row.created_at || null,
    });

    if (out.length >= 6) break;
  }

  return out;
}

async function ensureDailyDivisionCommitmentTable(db) {
  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS daily_division_commitment (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      commitments_json TEXT NOT NULL DEFAULT '[]',
      progress_json TEXT NOT NULL DEFAULT '{}',
      next_strategy TEXT,
      morning_brief_preview TEXT,
      evening_brief_preview TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(client_id, date_key)
    )`
  );
}

async function upsertCommitmentSnapshot(db, clientId, dateKey, payload = {}) {
  const commitments = JSON.stringify(Array.isArray(payload.commitments) ? payload.commitments : []);
  const progress = JSON.stringify(payload.progress && typeof payload.progress === 'object' ? payload.progress : {});
  const nextStrategy = compactText(payload.nextStrategy || '', 220) || null;

  await dbRun(
    db,
    `INSERT INTO daily_division_commitment
     (client_id, date_key, commitments_json, progress_json, next_strategy, updated_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(client_id, date_key) DO UPDATE SET
       commitments_json = excluded.commitments_json,
       progress_json = excluded.progress_json,
       next_strategy = excluded.next_strategy,
       updated_at = CURRENT_TIMESTAMP`,
    [clientId, dateKey, commitments, progress, nextStrategy]
  );
}

async function syncClientCommitments(db, clientId, dateKey) {
  const rows = await dbAll(
    db,
    `SELECT id, action_area, delegated_worker, recommendation, last_result, status, division,
            last_run_at, updated_at, created_at
     FROM strategy_action_queue
     WHERE client_id = ?
       AND queue_type = 'worker'
       AND (
            (approval_status = 'approved' AND status IN ('proposed', 'running'))
            OR status = 'done'
       )
     ORDER BY
       CASE status WHEN 'running' THEN 0 WHEN 'proposed' THEN 1 ELSE 2 END,
       CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
       datetime(COALESCE(last_run_at, updated_at, created_at)) DESC
     LIMIT 40`,
    [clientId]
  );

  const commitments = buildCommitments(rows);
  const doneCount = rows.filter((row) => String(row.status || '').toLowerCase() === 'done').length;
  const runningCount = rows.filter((row) => String(row.status || '').toLowerCase() === 'running').length;
  const proposedCount = rows.filter((row) => String(row.status || '').toLowerCase() === 'proposed').length;

  const nextStrategy = commitments[0]?.recommendation
    || 'Fokuskan resource pada aktivitas lintas divisi dengan peluang konversi tertinggi.';

  await upsertCommitmentSnapshot(db, clientId, dateKey, {
    commitments,
    progress: {
      done: doneCount,
      running: runningCount,
      proposed: proposedCount,
      totalRows: rows.length,
    },
    nextStrategy,
  });

  return {
    clientId,
    commitments: commitments.length,
    doneCount,
    runningCount,
    proposedCount,
    sourceRows: rows.length,
  };
}

async function syncAllCommitments(options = {}) {
  const db = openDb();
  const dateKey = String(options.dateKey || dateKeyJakarta());

  try {
    await ensureDailyDivisionCommitmentTable(db);

    const clients = await dbAll(
      db,
      `SELECT client_id
       FROM clients
       WHERE status = 'active'`
    );

    let updated = 0;
    const details = [];

    for (const client of clients) {
      const clientId = String(client.client_id || '').trim();
      if (!clientId) continue;

      const result = await syncClientCommitments(db, clientId, dateKey);
      details.push(result);
      updated += 1;
    }

    const sample = details.slice(0, 3).map((item) => `${item.clientId}:${item.commitments}`).join(', ');
    console.log(`[CommitmentSync] synced=${updated}, dateKey=${dateKey}${sample ? `, sample=${sample}` : ''}`);

    return {
      ok: true,
      dateKey,
      clients: clients.length,
      updated,
      details,
    };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  syncAllCommitments()
    .then((result) => {
      console.log('[CommitmentSync] done:', JSON.stringify(result));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[CommitmentSync] failed:', err.message);
      process.exit(1);
    });
}

module.exports = {
  syncAllCommitments,
};
