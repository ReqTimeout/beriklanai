'use strict';

const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
  return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function stableHash(value) {
  return crypto.createHash('sha1').update(JSON.stringify(value || {})).digest('hex').slice(0, 16);
}

function normalizeSeverity(level = '') {
  const value = String(level || '').toLowerCase();
  if (['critical', 'warning', 'info'].includes(value)) return value;
  if (['error', 'urgent'].includes(value)) return 'critical';
  return 'info';
}

function inferSeverity(eventType, payload = {}) {
  const explicit = normalizeSeverity(payload.severity || payload.level || '');
  if (explicit !== 'info' || String(payload.severity || payload.level || '').trim()) return explicit;

  const event = String(eventType || '').toLowerCase();
  const text = JSON.stringify(payload || {}).toLowerCase();
  if (/failed|critical|stuck|drop|spike|error|dispatch/.test(event) || /failed|critical|error/.test(text)) return 'critical';
  if (/warning|approval|cooldown|retry|queue/.test(event)) return 'warning';
  return 'info';
}

function scoreImpact(eventType, severity, payload = {}) {
  const event = String(eventType || '').toLowerCase();
  const sev = normalizeSeverity(severity);
  let base = sev === 'critical' ? 85 : sev === 'warning' ? 60 : 30;

  if (/briefing/.test(event)) base += 5;
  if (/action/.test(event)) base += 10;
  if (/conversion|cpa|roas|spend/.test(event)) base += 15;
  if (/worker|cron|connector/.test(event)) base += 8;
  if (Number(payload.occurrenceCount || 0) > 1) base += Math.min(10, Number(payload.occurrenceCount || 0) * 2);

  return Math.max(0, Math.min(100, base));
}

function deriveEventSummary(eventType, payload = {}) {
  if (payload.summary) return String(payload.summary);
  if (payload.title) return String(payload.title);

  const event = String(eventType || '').replace(/_/g, ' ');
  const parts = [];
  if (payload.briefKey) parts.push(`brief=${payload.briefKey}`);
  if (payload.worker) parts.push(`worker=${payload.worker}`);
  if (payload.actionId) parts.push(`action=${payload.actionId}`);
  if (payload.error) parts.push(`error=${String(payload.error).slice(0, 120)}`);
  return [event, ...parts].join(' | ').trim();
}

async function ensureSystemEventsTable() {
  const db = openDb();
  try {
    await dbRun(
      db,
      `CREATE TABLE IF NOT EXISTS system_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        client_id TEXT,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        impact_score INTEGER NOT NULL DEFAULT 0,
        source TEXT,
        summary TEXT,
        payload_json TEXT,
        dedupe_key TEXT,
        cooldown_minutes INTEGER NOT NULL DEFAULT 0,
        occurrence_count INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'open',
        detected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        resolved_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    );
  } finally {
    db.close();
  }
}

async function emitSystemEvent(input = {}) {
  const db = openDb();
  try {
    await ensureSystemEventsTable();

    const clientId = input.clientId ? String(input.clientId) : null;
    const eventType = String(input.eventType || '').trim();
    if (!eventType) throw new Error('eventType is required');

    const payload = { ...(input.payload || {}) };
    const source = String(input.source || 'system');
    const severity = inferSeverity(eventType, { ...payload, severity: input.severity });
    const cooldownMinutes = Math.max(0, Number(input.cooldownMinutes || payload.cooldownMinutes || 0));
    const dedupeBase = String(input.dedupeKey || payload.dedupeKey || `${clientId || 'global'}:${eventType}:${stableHash(payload)}`);
    const summary = deriveEventSummary(eventType, payload);

    if (cooldownMinutes > 0) {
      const existing = await dbGet(
        db,
        `SELECT *
         FROM system_events
         WHERE dedupe_key = ?
           AND status = 'open'
           AND datetime(last_seen_at) >= datetime('now', ?)
         ORDER BY last_seen_at DESC
         LIMIT 1`,
        [dedupeBase, `-${cooldownMinutes} minutes`]
      );
      if (existing) {
        const occurrenceCount = Number(existing.occurrence_count || 1) + 1;
        const impactScore = scoreImpact(eventType, severity, { ...payload, occurrenceCount });
        await dbRun(
          db,
          `UPDATE system_events
           SET occurrence_count = ?,
               last_seen_at = CURRENT_TIMESTAMP,
               impact_score = ?,
               payload_json = ?,
               summary = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [occurrenceCount, impactScore, JSON.stringify(payload), summary, existing.id]
        );
        return { ok: true, deduped: true, eventId: existing.event_id, id: existing.id, occurrenceCount };
      }
    }

    const eventId = input.eventId || `evt_${Date.now()}_${stableHash({ clientId, eventType, dedupeBase })}`;
    const impactScore = scoreImpact(eventType, severity, payload);
    await dbRun(
      db,
      `INSERT INTO system_events
       (event_id, client_id, event_type, severity, impact_score, source, summary, payload_json,
        dedupe_key, cooldown_minutes, occurrence_count, status, detected_at, last_seen_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'open', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [eventId, clientId, eventType, severity, impactScore, source, summary, JSON.stringify(payload), dedupeBase, cooldownMinutes]
    );
    return { ok: true, deduped: false, eventId, impactScore, severity };
  } finally {
    db.close();
  }
}

async function resolveSystemEvent(input = {}) {
  const db = openDb();
  try {
    await ensureSystemEventsTable();
    const dedupeKey = String(input.dedupeKey || '').trim();
    const eventId = String(input.eventId || '').trim();
    if (!dedupeKey && !eventId) {
      throw new Error('eventId or dedupeKey is required');
    }
    const sql = eventId
      ? `UPDATE system_events SET status='resolved', resolved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE event_id = ? AND status='open'`
      : `UPDATE system_events SET status='resolved', resolved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE dedupe_key = ? AND status='open'`;
    const arg = eventId || dedupeKey;
    const result = await dbRun(db, sql, [arg]);
    return { ok: true, resolved: Number(result.changes || 0) };
  } finally {
    db.close();
  }
}

async function listSystemEvents(options = {}) {
  const db = openDb();
  try {
    await ensureSystemEventsTable();
    const limit = Math.max(1, Math.min(200, Number(options.limit || 50)));
    const status = String(options.status || '').trim();
    const clientId = String(options.clientId || '').trim();
    const where = [];
    const params = [];
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    if (clientId) {
      where.push('client_id = ?');
      params.push(clientId);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    params.push(limit);
    return dbAll(
      db,
      `SELECT * FROM system_events ${clause} ORDER BY datetime(last_seen_at) DESC LIMIT ?`,
      params
    );
  } finally {
    db.close();
  }
}

module.exports = {
  ensureSystemEventsTable,
  emitSystemEvent,
  resolveSystemEvent,
  listSystemEvents,
};