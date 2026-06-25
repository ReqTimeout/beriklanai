// scripts/negative-keyword-log.js
'use strict';

const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOG_TAB = 'Negative KW Log';
const LOG_HEADERS = [
  'Logged At',
  'Date',
  'Client ID',
  'Client Name',
  'Search Term',
  'Decision',
  'Reason',
  'Source',
  'Queue ID',
  'Clicks',
  'Spend',
  'By Chat ID',
  'Note',
];

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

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
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

async function ensureDecisionLogTable() {
  await dbRun(
    `CREATE TABLE IF NOT EXISTS negative_keyword_decision_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      date_ymd TEXT,
      search_term TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT,
      source TEXT,
      queue_id INTEGER,
      clicks INTEGER DEFAULT 0,
      spend REAL DEFAULT 0,
      approved_by_chat_id TEXT,
      note TEXT,
      sheet_logged INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`
  );
}

function toNowWib() {
  return new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
}

async function resolveClientContext(clientId) {
  if (!clientId) return null;
  return dbGet(
    `SELECT c.client_id, c.nama, c.domain, s.sheet_id
     FROM clients c
     LEFT JOIN service_sheets s ON s.client_id = c.client_id AND s.service = 'google-ads'
     WHERE c.client_id = ?
     LIMIT 1`,
    [clientId]
  );
}

async function ensureLogHeaders(sheetId) {
  if (!sheetId) return;
  try {
    const existing = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${LOG_TAB}!A1:M1`, 'GET');
    const first = Array.isArray(existing?.values) && existing.values[0] ? existing.values[0] : [];
    if (first.length >= LOG_HEADERS.length) return;
  } catch {
    // tab likely missing, continue with write that auto-creates via append helper behavior
  }

  await drive.call(
    'google-sheets',
    `v4/spreadsheets/${sheetId}/values/${LOG_TAB}!A1:M1?valueInputOption=USER_ENTERED`,
    'PUT',
    { values: [LOG_HEADERS] }
  );
}

async function appendDecisionToSheet(sheetId, rowValues) {
  if (!sheetId) return false;
  try {
    await ensureLogHeaders(sheetId);
    await drive.appendRowsToSheet(sheetId, `${LOG_TAB}!A1:M`, [rowValues]);
    return true;
  } catch {
    return false;
  }
}

async function logNegativeKeywordDecision(payload = {}) {
  const clientId = String(payload.clientId || '').trim();
  const searchTerm = String(payload.searchTerm || '').trim();
  const decision = String(payload.decision || '').trim();
  if (!clientId || !searchTerm || !decision) {
    throw new Error('clientId, searchTerm, and decision are required');
  }

  await ensureDecisionLogTable();
  const client = await resolveClientContext(clientId);
  const rowValues = [
    toNowWib(),
    String(payload.dateYmd || ''),
    clientId,
    String(client?.nama || ''),
    searchTerm,
    decision,
    String(payload.reason || ''),
    String(payload.source || ''),
    Number(payload.queueId || 0) || '',
    Math.round(Number(payload.clicks || 0)),
    Number(payload.spend || 0),
    String(payload.byChatId || ''),
    String(payload.note || ''),
  ];

  const sheetLogged = await appendDecisionToSheet(client?.sheet_id || '', rowValues);

  await dbRun(
    `INSERT INTO negative_keyword_decision_log
     (client_id, date_ymd, search_term, decision, reason, source, queue_id, clicks, spend, approved_by_chat_id, note, sheet_logged)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      clientId,
      String(payload.dateYmd || ''),
      searchTerm,
      decision,
      String(payload.reason || ''),
      String(payload.source || ''),
      Number(payload.queueId || 0) || null,
      Math.round(Number(payload.clicks || 0)),
      Number(payload.spend || 0),
      String(payload.byChatId || ''),
      String(payload.note || ''),
      sheetLogged ? 1 : 0,
    ]
  );

  return { ok: true, sheetLogged };
}

module.exports = {
  ensureDecisionLogTable,
  logNegativeKeywordDecision,
};
