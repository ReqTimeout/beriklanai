// scripts/client-ads-profile.js
// Manage client_ads_profile (upsert/show) for Ads strategy context.
'use strict';

const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const { normalizePhase, normalizeBudgetChangePolicy } = require('./phase-aware-bidding');
const { normalizeClientDomain } = require('./utils/client-awareness');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
  return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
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

function parseJsonSafe(raw, fallback = null) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function parseArray(value) {
  if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    const parsed = parseJsonSafe(value, null);
    if (Array.isArray(parsed)) return parsed.map((v) => String(v || '').trim()).filter(Boolean);
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function parseBool(value) {
  if (typeof value === 'boolean') return value;
  const v = String(value || '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'ya'].includes(v);
}

function parseIntSafe(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

async function ensureClientAdsProfileTable(db) {
  await dbRun(
    db,
    `CREATE TABLE IF NOT EXISTS client_ads_profile (
      client_id TEXT PRIMARY KEY,
      domain TEXT,
      produk TEXT,
      buyer_persona TEXT,
      target_kota TEXT,
      harga_min INTEGER,
      harga_max INTEGER,
      protected_keywords TEXT,
      competitor_domains TEXT,
      use_competitor_kw INTEGER DEFAULT 0,
      bahasa_iklan TEXT DEFAULT 'Indonesia',
      tujuan_konversi TEXT,
      target_cpa INTEGER,
      daily_budget INTEGER,
      budget_change_policy TEXT DEFAULT 'no-change',
      industri TEXT,
      phase TEXT DEFAULT 'learning',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`
  );

  try {
    await dbRun(db, `ALTER TABLE client_ads_profile ADD COLUMN budget_change_policy TEXT DEFAULT 'no-change'`);
  } catch (err) {
    if (!String(err.message || '').toLowerCase().includes('duplicate column')) {
      throw err;
    }
  }
}

async function resolveClient(db, clientRef) {
  if (!clientRef) return null;
  const ref = String(clientRef).trim();
  const canonicalRef = normalizeClientDomain(ref);

  if (ref.startsWith('client_')) {
    return dbGet(
      db,
      `SELECT client_id, nama, domain FROM clients WHERE client_id = ? LIMIT 1`,
      [ref]
    );
  }

  return dbGet(
    db,
    `SELECT client_id, nama, domain
     FROM clients
     WHERE domain = ? OR domain = ? OR LOWER(nama) = LOWER(?)
     LIMIT 1`,
    [ref, canonicalRef, ref]
  );
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] || '';
  let clientRef = '';

  if (args[1] && !String(args[1]).startsWith('--')) {
    clientRef = args[1];
  }

  const options = {};
  for (let i = clientRef ? 2 : 1; i < args.length; i += 1) {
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

  if (!clientRef) {
    clientRef = options['client-id'] || options['client-ref'] || options.client || '';
  }

  return { command, clientRef, options };
}

function buildPayload(options = {}) {
  let payload = {};
  if (options.json) {
    const parsed = parseJsonSafe(String(options.json), null);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid --json payload');
    }
    payload = { ...parsed };
  }

  if (options.file) {
    const raw = fs.readFileSync(String(options.file), 'utf8');
    const parsed = parseJsonSafe(raw, null);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid JSON in --file');
    }
    payload = { ...payload, ...parsed };
  }

  // Flag overrides (kebab-case)
  const map = {
    produk: 'produk',
    'buyer-persona': 'buyer_persona',
    'target-kota': 'target_kota',
    'harga-min': 'harga_min',
    'harga-max': 'harga_max',
    'protected-keywords': 'protected_keywords',
    'competitor-domains': 'competitor_domains',
    'use-competitor-kw': 'use_competitor_kw',
    'bahasa-iklan': 'bahasa_iklan',
    'tujuan-konversi': 'tujuan_konversi',
    'target-cpa': 'target_cpa',
    'daily-budget': 'daily_budget',
    'budget-change-policy': 'budget_change_policy',
    industri: 'industri',
    phase: 'phase',
  };

  for (const [flag, key] of Object.entries(map)) {
    if (Object.prototype.hasOwnProperty.call(options, flag)) {
      payload[key] = options[flag];
    }
  }

  // Normalize types
  if (Object.prototype.hasOwnProperty.call(payload, 'harga_min')) payload.harga_min = parseIntSafe(payload.harga_min, 0);
  if (Object.prototype.hasOwnProperty.call(payload, 'harga_max')) payload.harga_max = parseIntSafe(payload.harga_max, 0);
  if (Object.prototype.hasOwnProperty.call(payload, 'target_cpa')) payload.target_cpa = parseIntSafe(payload.target_cpa, 0);
  if (Object.prototype.hasOwnProperty.call(payload, 'daily_budget')) payload.daily_budget = parseIntSafe(payload.daily_budget, 0);
  if (Object.prototype.hasOwnProperty.call(payload, 'budget_change_policy')) payload.budget_change_policy = normalizeBudgetChangePolicy(payload.budget_change_policy);
  if (Object.prototype.hasOwnProperty.call(payload, 'use_competitor_kw')) payload.use_competitor_kw = parseBool(payload.use_competitor_kw) ? 1 : 0;
  if (Object.prototype.hasOwnProperty.call(payload, 'protected_keywords')) payload.protected_keywords = parseArray(payload.protected_keywords);
  if (Object.prototype.hasOwnProperty.call(payload, 'competitor_domains')) payload.competitor_domains = parseArray(payload.competitor_domains);
  if (Object.prototype.hasOwnProperty.call(payload, 'phase')) payload.phase = normalizePhase(payload.phase);

  return payload;
}

async function upsertClientAdsProfile(db, clientRef, payload) {
  const client = await resolveClient(db, clientRef);
  if (!client) {
    throw new Error(`Client not found: ${clientRef}`);
  }

  const profile = {
    client_id: client.client_id,
    domain: client.domain || '',
    produk: String(payload.produk || ''),
    buyer_persona: String(payload.buyer_persona || ''),
    target_kota: String(payload.target_kota || ''),
    harga_min: parseIntSafe(payload.harga_min, 0),
    harga_max: parseIntSafe(payload.harga_max, 0),
    protected_keywords: JSON.stringify(parseArray(payload.protected_keywords)),
    competitor_domains: JSON.stringify(parseArray(payload.competitor_domains)),
    use_competitor_kw: parseBool(payload.use_competitor_kw) ? 1 : 0,
    bahasa_iklan: String(payload.bahasa_iklan || 'Indonesia'),
    tujuan_konversi: String(payload.tujuan_konversi || ''),
    target_cpa: parseIntSafe(payload.target_cpa, 0),
    daily_budget: parseIntSafe(payload.daily_budget, 0),
    budget_change_policy: normalizeBudgetChangePolicy(payload.budget_change_policy || 'no-change'),
    industri: String(payload.industri || ''),
    phase: normalizePhase(payload.phase || 'learning'),
  };

  await dbRun(
    db,
    `INSERT INTO client_ads_profile (
      client_id, domain, produk, buyer_persona, target_kota,
      harga_min, harga_max, protected_keywords, competitor_domains,
      use_competitor_kw, bahasa_iklan, tujuan_konversi,
      target_cpa, daily_budget, budget_change_policy, industri, phase, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(client_id) DO UPDATE SET
      domain = excluded.domain,
      produk = excluded.produk,
      buyer_persona = excluded.buyer_persona,
      target_kota = excluded.target_kota,
      harga_min = excluded.harga_min,
      harga_max = excluded.harga_max,
      protected_keywords = excluded.protected_keywords,
      competitor_domains = excluded.competitor_domains,
      use_competitor_kw = excluded.use_competitor_kw,
      bahasa_iklan = excluded.bahasa_iklan,
      tujuan_konversi = excluded.tujuan_konversi,
      target_cpa = excluded.target_cpa,
      daily_budget = excluded.daily_budget,
      budget_change_policy = excluded.budget_change_policy,
      industri = excluded.industri,
      phase = excluded.phase,
      updated_at = CURRENT_TIMESTAMP`,
    [
      profile.client_id,
      profile.domain,
      profile.produk,
      profile.buyer_persona,
      profile.target_kota,
      profile.harga_min,
      profile.harga_max,
      profile.protected_keywords,
      profile.competitor_domains,
      profile.use_competitor_kw,
      profile.bahasa_iklan,
      profile.tujuan_konversi,
      profile.target_cpa,
      profile.daily_budget,
      profile.budget_change_policy,
      profile.industri,
      profile.phase,
    ]
  );

  return dbGet(db, `SELECT * FROM client_ads_profile WHERE client_id = ?`, [client.client_id]);
}

async function showClientAdsProfile(db, clientRef) {
  const client = await resolveClient(db, clientRef);
  if (!client) {
    throw new Error(`Client not found: ${clientRef}`);
  }
  return dbGet(db, `SELECT * FROM client_ads_profile WHERE client_id = ?`, [client.client_id]);
}

async function runAdsProfileCli(argv = process.argv) {
  const { command, clientRef, options } = parseArgs(argv);
  const db = openDb();

  try {
    await ensureClientAdsProfileTable(db);

    if (!command || command === 'help' || command === '--help') {
      console.log('Usage: node scripts/client-ads-profile.js <upsert|show> [<client_id|domain|nama>] [options]');
      console.log('Options:');
      console.log('  --client-id client_123 (or domain/nama)');
      console.log('  --json "{...}"');
      console.log('  --file /path/profile.json');
      console.log('  --produk ... --buyer-persona ... --target-kota ...');
      console.log('  --harga-min 0 --harga-max 0 --target-cpa 0 --daily-budget 0');
      console.log('  --budget-change-policy no-change|flexible');
      console.log('  --protected-keywords "kw1,kw2" --competitor-domains "a.com,b.com"');
      console.log('  --use-competitor-kw true|false --bahasa-iklan Indonesia --tujuan-konversi lead_form');
      console.log('  --industri properti --phase learning|optimize|scale');
      return { ok: true, mode: 'help' };
    }

    if (!clientRef) {
      throw new Error('Missing client reference');
    }

    if (command === 'show') {
      const row = await showClientAdsProfile(db, clientRef);
      console.log(JSON.stringify({ ok: true, mode: 'show', profile: row }, null, 2));
      return { ok: true, mode: 'show', profile: row };
    }

    if (command === 'upsert') {
      const payload = buildPayload(options);
      const row = await upsertClientAdsProfile(db, clientRef, payload);
      console.log(JSON.stringify({ ok: true, mode: 'upsert', profile: row }, null, 2));
      return { ok: true, mode: 'upsert', profile: row };
    }

    throw new Error(`Unknown command: ${command}`);
  } finally {
    db.close();
  }
}

module.exports = {
  ensureClientAdsProfileTable,
  upsertClientAdsProfile,
  showClientAdsProfile,
  runAdsProfileCli,
};

if (require.main === module) {
  runAdsProfileCli()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[client-ads-profile] ${err.message}`);
      process.exit(1);
    });
}
