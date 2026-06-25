#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env', override: true });

const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { execFileSync } = require('child_process');
const {
  normalizeClientDomain,
  buildClientMemoryArtifacts,
  normalizeGoogleAdsCustomerId,
  normalizeGa4PropertyId,
  normalizeGscSiteUrl,
  normalizeMetaAdAccountId,
} = require('./utils/client-awareness');
const { syncDomainMapping } = require('./sync-domain-mapping');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const MEMORY_MIGRATION_SCRIPT = path.join(__dirname, 'migrate-memory-client-paths.js');

function parseArgs(argv) {
  return {
    apply: argv.includes('--apply'),
    skipMemoryMigration: argv.includes('--skip-memory-migration'),
  };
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

function closeDb(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => (err ? reject(err) : resolve()));
  });
}

function nullableValue(value) {
  if (value == null) return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function valuesEqual(left, right) {
  return nullableValue(left) === nullableValue(right);
}

function buildCollisionCounts(rows) {
  const counts = new Map();
  for (const row of rows || []) {
    const canonicalDomain = normalizeClientDomain(row.domain);
    if (!canonicalDomain) continue;
    counts.set(canonicalDomain, Number(counts.get(canonicalDomain) || 0) + 1);
  }
  return counts;
}

function planClientUpdate(client, collisionCounts) {
  const changes = [];
  const warnings = [];
  const canonicalDomain = normalizeClientDomain(client.domain);
  const hasDomainCollision = canonicalDomain && Number(collisionCounts.get(canonicalDomain) || 0) > 1;

  if (!canonicalDomain) {
    warnings.push('invalid-domain');
  } else if (hasDomainCollision) {
    warnings.push(`domain-collision:${canonicalDomain}`);
  } else {
    const artifacts = buildClientMemoryArtifacts(canonicalDomain);
    for (const [field, target] of Object.entries({
      domain: canonicalDomain,
      memory_path: artifacts.profilePath,
      rag_path: artifacts.ragDir,
    })) {
      if (!valuesEqual(client[field], target)) {
        changes.push({ field, from: nullableValue(client[field]), to: nullableValue(target) });
      }
    }
  }

  for (const [field, target] of Object.entries({
    google_ads_customer_id: normalizeGoogleAdsCustomerId(client.google_ads_customer_id),
    ga4_property_id: normalizeGa4PropertyId(client.ga4_property_id),
    gsc_site_url: normalizeGscSiteUrl(client.gsc_site_url),
    meta_ad_account_id: normalizeMetaAdAccountId(client.meta_ad_account_id),
  })) {
    if (!valuesEqual(client[field], target)) {
      changes.push({ field, from: nullableValue(client[field]), to: nullableValue(target) });
    }
  }

  return {
    client,
    canonicalDomain,
    changes,
    warnings,
  };
}

function printPlan(plans) {
  const actionable = plans.filter((plan) => plan.changes.length > 0);
  const warned = plans.filter((plan) => plan.warnings.length > 0);

  console.log(`Scanned ${plans.length} client rows.`);
  console.log(`Rows with normalized updates: ${actionable.length}`);
  console.log(`Rows with warnings: ${warned.length}`);

  for (const plan of plans) {
    if (!plan.changes.length && !plan.warnings.length) continue;
    console.log(`\n- ${plan.client.client_id} | ${plan.client.nama || plan.client.domain || 'client'}`);
    if (plan.warnings.length) {
      console.log(`  warnings: ${plan.warnings.join(', ')}`);
    }
    for (const change of plan.changes) {
      console.log(`  ${change.field}: ${change.from || 'null'} -> ${change.to || 'null'}`);
    }
  }
}

function runMemoryMigration(apply) {
  if (!MEMORY_MIGRATION_SCRIPT) return;
  const args = [MEMORY_MIGRATION_SCRIPT];
  if (apply) args.push('--apply');
  execFileSync(process.execPath, args, {
    cwd: WORKSPACE,
    stdio: 'inherit',
  });
}

async function applyPlans(db, plans) {
  const actionable = plans.filter((plan) => plan.changes.length > 0);
  if (!actionable.length) return 0;

  await dbRun(db, 'BEGIN IMMEDIATE');
  try {
    for (const plan of actionable) {
      const setters = plan.changes.map((change) => `${change.field} = ?`);
      const values = plan.changes.map((change) => change.to);
      values.push(plan.client.client_id);
      await dbRun(
        db,
        `UPDATE clients SET ${setters.join(', ')} WHERE client_id = ?`,
        values,
      );
    }
    await dbRun(db, 'COMMIT');
    return actionable.length;
  } catch (err) {
    await dbRun(db, 'ROLLBACK').catch(() => null);
    throw err;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

  try {
    const clients = await dbAll(
      db,
      `SELECT client_id, nama, domain, memory_path, rag_path,
              google_ads_customer_id, ga4_property_id, gsc_site_url, meta_ad_account_id,
              created_at
       FROM clients
       ORDER BY datetime(created_at) DESC, client_id DESC`,
    );
    const collisionCounts = buildCollisionCounts(clients);
    const plans = clients.map((client) => planClientUpdate(client, collisionCounts));

    printPlan(plans);

    if (!args.apply) {
      console.log('\nDry-run only. Re-run with --apply to persist normalized client awareness state.');
      if (!args.skipMemoryMigration) {
        console.log('\nMemory artifact migration preview:');
        runMemoryMigration(false);
      }
      return;
    }

    if (!args.skipMemoryMigration) {
      console.log('\nApplying memory artifact migration...');
      runMemoryMigration(true);
    }

    const updatedRows = await applyPlans(db, plans);
    console.log(`\nUpdated ${updatedRows} client row(s).`);

    await syncDomainMapping();
    console.log('Domain mapping synchronized.');
  } finally {
    await closeDb(db);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});