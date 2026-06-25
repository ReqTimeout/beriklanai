'use strict';

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { ensureSystemEventsTable, emitSystemEvent, resolveSystemEvent } = require('./system-events');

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

function normalizeServiceName(service) {
  const value = String(service || '').trim().toLowerCase();
  if (!value) return '';
  if (['google_ads', 'googleads', 'ads'].includes(value)) return 'google-ads';
  if (['meta_ads', 'metaads', 'meta'].includes(value)) return 'meta-ads';
  if (['search-console', 'search_console'].includes(value)) return 'gsc';
  if (['ga4', 'google-analytics', 'google_analytics'].includes(value)) return 'analytics';
  if (value === 'backlinks') return 'backlink';
  return value;
}

async function ensureReconciliationTables(db) {
  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS daily_reconciliation_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_key TEXT NOT NULL,
      client_id TEXT NOT NULL,
      service TEXT NOT NULL,
      status TEXT NOT NULL,
      issue_type TEXT,
      source_latest_at DATETIME,
      sheet_latest_at DATETIME,
      lag_hours REAL,
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`
  );
}

function serviceSourceQuery(service) {
  if (service === 'google-ads') {
    return {
      sql: `SELECT MAX(datetime(timestamp)) AS latest_at FROM ads_snapshots WHERE client_id = ? AND platform IN ('google_ads', 'google-ads')`,
      params: (clientId) => [clientId],
    };
  }
  if (service === 'meta-ads') {
    return {
      sql: `SELECT MAX(datetime(timestamp)) AS latest_at FROM ads_snapshots WHERE client_id = ? AND platform IN ('meta_ads', 'meta-ads', 'meta', 'facebook_ads')`,
      params: (clientId) => [clientId],
    };
  }
  if (service === 'analytics') {
    return {
      sql: `SELECT MAX(datetime(created_at)) AS latest_at FROM daily_funnel_audit WHERE client_id = ?`,
      params: (clientId) => [clientId],
    };
  }
  if (service === 'gsc' || service === 'seo') {
    return {
      sql: `SELECT MAX(datetime(COALESCE(published_at, created_at))) AS latest_at FROM keywords WHERE client_id = ?`,
      params: (clientId) => [clientId],
    };
  }
  if (service === 'backlink') {
    return {
      sql: `SELECT MAX(datetime(COALESCE(last_verified_at, submitted_at))) AS latest_at FROM backlink_submissions WHERE client_id = ?`,
      params: (clientId) => [clientId],
    };
  }

  return {
    sql: `SELECT NULL AS latest_at`,
    params: () => [],
  };
}

function serviceAuditNames(service) {
  if (service === 'google-ads') return ['ads', 'google-ads'];
  if (service === 'meta-ads') return ['meta-ads', 'meta_ads', 'meta'];
  if (service === 'analytics') return ['analytics'];
  if (service === 'gsc') return ['gsc'];
  if (service === 'seo') return ['seo'];
  if (service === 'backlink') return ['backlink'];
  return [service];
}

function parseDate(value) {
  if (!value) return null;
  const raw = String(value);
  const parsed = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function calcLagHours(sourceDate, sheetDate) {
  if (!sourceDate || !sheetDate) return null;
  return Number(((sourceDate.getTime() - sheetDate.getTime()) / 3600000).toFixed(2));
}

function thresholdHours(service) {
  if (service === 'google-ads' || service === 'meta-ads') return 8;
  if (service === 'analytics') return 12;
  if (service === 'gsc' || service === 'seo') return 24;
  if (service === 'backlink') return 24;
  return 12;
}

async function runDailyReconciliation(options = {}) {
  const db = openDb();
  const runKey = String(options.runKey || new Date().toISOString().slice(0, 10));
  const summary = {
    runKey,
    clients: 0,
    checked: 0,
    healthy: 0,
    mismatches: 0,
    details: [],
  };

  try {
    await ensureSystemEventsTable();
    await ensureReconciliationTables(db);

    const rows = await dbAll(
      db,
      `SELECT c.client_id, c.nama, s.service
       FROM clients c
       JOIN service_sheets s ON s.client_id = c.client_id
       WHERE c.status IN ('active', 'pending-data')
       GROUP BY c.client_id, c.nama, s.service
       ORDER BY c.client_id, s.service`
    );

    summary.clients = new Set(rows.map((r) => r.client_id)).size;

    for (const row of rows) {
      const service = normalizeServiceName(row.service);
      if (!service) continue;
      summary.checked += 1;

      const src = serviceSourceQuery(service);
      const sourceRow = await dbGet(db, src.sql, src.params(row.client_id));
      const sourceLatest = parseDate(sourceRow?.latest_at);

      const auditNames = serviceAuditNames(service);
      const placeholders = auditNames.map(() => '?').join(',');
      const sheetRow = await dbGet(
        db,
        `SELECT MAX(datetime(created_at)) AS latest_at
         FROM sheet_write_audit
         WHERE client_id = ? AND service IN (${placeholders}) AND status = 'success'`,
        [row.client_id, ...auditNames]
      );
      const sheetLatest = parseDate(sheetRow?.latest_at);
      const lagHours = calcLagHours(sourceLatest, sheetLatest);
      const threshold = thresholdHours(service);

      let status = 'healthy';
      let issueType = null;
      let note = 'source dan sheet sinkron';

      if (sourceLatest && !sheetLatest) {
        status = 'mismatch';
        issueType = 'sheet_missing';
        note = 'Data source ada tetapi belum ada jejak write sheet sukses.';
      } else if (sourceLatest && sheetLatest && lagHours !== null && lagHours > threshold) {
        status = 'mismatch';
        issueType = 'sheet_lagging';
        note = `Sheet tertinggal ${lagHours} jam dari source (${service}).`;
      }

      await dbRun(
        db,
        `INSERT INTO daily_reconciliation_audit
         (run_key, client_id, service, status, issue_type, source_latest_at, sheet_latest_at, lag_hours, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          runKey,
          row.client_id,
          service,
          status,
          issueType,
          sourceLatest ? sourceLatest.toISOString() : null,
          sheetLatest ? sheetLatest.toISOString() : null,
          lagHours,
          note,
        ]
      );

      if (status === 'mismatch') {
        summary.mismatches += 1;
        summary.details.push({ clientId: row.client_id, clientName: row.nama, service, issueType, lagHours, note });

        await emitSystemEvent({
          clientId: row.client_id,
          eventType: 'reconciliation_mismatch',
          source: 'reconciliation-daily',
          severity: 'warning',
          cooldownMinutes: 180,
          dedupeKey: `recon:${row.client_id}:${service}`,
          payload: {
            clientName: row.nama,
            service,
            issueType,
            lagHours,
            summary: `Reconciliation mismatch ${service} untuk ${row.nama}: ${note}`,
          },
        }).catch(() => null);
      } else {
        summary.healthy += 1;
        await resolveSystemEvent({ dedupeKey: `recon:${row.client_id}:${service}` }).catch(() => null);
      }
    }

    if (summary.mismatches > 0) {
      const preview = summary.details
        .slice(0, 5)
        .map((d) => `• ${d.clientName} (${d.service}) - ${d.note}`)
        .join('\n');

      await sendAlert(
        'WARNING',
        'DAILY_RECONCILIATION_MISMATCH',
        'System',
        `Ditemukan ${summary.mismatches} mismatch sinkronisasi source vs sheet.`,
        preview,
        'Jalankan pemeriksaan worker terkait dan re-run sinkronisasi.',
        null,
        null
      );
    } else {
      await sendAlert(
        'INFO',
        'DAILY_RECONCILIATION_OK',
        'System',
        `Reconciliation harian sehat: ${summary.healthy}/${summary.checked} service sinkron.`,
        '',
        '',
        null,
        null
      );
    }

    return summary;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  runDailyReconciliation()
    .then((result) => {
      console.log(JSON.stringify({ ok: true, result }, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(`[reconciliation-daily] ${err.message}`);
      process.exit(1);
    });
}

module.exports = {
  runDailyReconciliation,
};
