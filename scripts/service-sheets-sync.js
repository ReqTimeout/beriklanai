'use strict';

const sqlite3 = require('sqlite3').verbose();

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

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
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
    return raw.split(',').map((value) => value.trim()).filter(Boolean);
  }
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

function normalizeClientServices(raw) {
  const normalized = parseServices(raw)
    .map((item) => normalizeServiceName(item))
    .filter(Boolean);
  return [...new Set(normalized)];
}

async function ensureServiceSheetsTable(db) {
  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS service_sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT,
      service TEXT,
      folder_id TEXT,
      sheet_id TEXT,
      FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`
  );
}

async function syncServiceSheets(options = {}) {
  const db = openDb();
  const prune = Boolean(options.prune);
  const summary = {
    prune,
    clients: 0,
    inserted: 0,
    normalized: 0,
    pruned: 0,
    staleProtected: 0,
    details: [],
  };

  try {
    await ensureServiceSheetsTable(db);

    const clients = await dbAll(
      db,
      `SELECT client_id, nama, layanan
       FROM clients
       WHERE status IN ('active', 'pending-data')`
    );

    summary.clients = clients.length;

    for (const client of clients) {
      const expectedServices = normalizeClientServices(client.layanan);
      const rows = await dbAll(
        db,
        `SELECT id, service, folder_id, sheet_id
         FROM service_sheets
         WHERE client_id = ?
         ORDER BY id ASC`,
        [client.client_id]
      );

      const existingByService = new Map();
      for (const row of rows) {
        const normalized = normalizeServiceName(row.service);
        if (normalized !== row.service) {
          await dbRun(
            db,
            `UPDATE service_sheets SET service = ? WHERE id = ?`,
            [normalized, row.id]
          );
          summary.normalized += 1;
        }

        if (!normalized) continue;
        if (!existingByService.has(normalized)) {
          existingByService.set(normalized, row);
        }
      }

      for (const service of expectedServices) {
        if (existingByService.has(service)) continue;
        await dbRun(
          db,
          `INSERT INTO service_sheets (client_id, service, folder_id, sheet_id)
           VALUES (?, ?, NULL, NULL)`,
          [client.client_id, service]
        );
        summary.inserted += 1;
      }

      const staleRows = rows.filter((row) => {
        const normalized = normalizeServiceName(row.service);
        return normalized && !expectedServices.includes(normalized);
      });

      for (const stale of staleRows) {
        const hasLinkedSheet = Boolean(stale.sheet_id || stale.folder_id);
        if (prune || !hasLinkedSheet) {
          await dbRun(db, `DELETE FROM service_sheets WHERE id = ?`, [stale.id]);
          summary.pruned += 1;
          continue;
        }
        summary.staleProtected += 1;
      }

      if (staleRows.length > 0 || expectedServices.length > 0) {
        summary.details.push({
          clientId: client.client_id,
          clientName: client.nama,
          expectedServices,
          staleServices: staleRows.map((row) => normalizeServiceName(row.service)).filter(Boolean),
        });
      }
    }

    return summary;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const prune = process.argv.includes('--prune');
  syncServiceSheets({ prune })
    .then((result) => {
      console.log(JSON.stringify({ ok: true, result }, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(`[service-sheets-sync] ${err.message}`);
      process.exit(1);
    });
}

module.exports = {
  syncServiceSheets,
};