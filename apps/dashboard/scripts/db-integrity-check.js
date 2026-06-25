#!/usr/bin/env node
/**
 * DB Integrity Check Script
 * Verifies foreign key constraints, missing indexes, and data consistency
 * Run: node scripts/db-integrity-check.js
 */

const path = require('path');
const Database = require('better-sqlite3');

const DB_PATH = path.join(__dirname, '..', '..', '..', 'agency.db');

console.log('🔍 Database Integrity Check');
console.log('='.repeat(50));

let db;
try {
  db = new Database(DB_PATH, { readonly: true });
} catch (e) {
  console.error(`❌ Cannot open database at ${DB_PATH}`);
  console.error(e.message);
  process.exit(1);
}

let issues = [];
let warnings = [];
let passed = 0;

function check(name, condition, severity = 'error') {
  if (condition) {
    console.log(`  ✅ ${name}`);
    passed++;
  } else if (severity === 'error') {
    console.log(`  ❌ ${name}`);
    issues.push(name);
  } else {
    console.log(`  ⚠️  ${name}`);
    warnings.push(name);
  }
}

// 1. Check database file
console.log('\n📁 Database File');
const fs = require('fs');
check('Database file exists', fs.existsSync(DB_PATH));
const stats = fs.statSync(DB_PATH);
console.log(`   Size: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);

// 2. Check WAL mode
console.log('\n⚙️  Database Configuration');
const journalMode = db.pragma('journal_mode');
check('WAL mode enabled', journalMode[0]?.journal_mode === 'wal', 'warning');
const synchronous = db.pragma('synchronous');
check('Synchronous mode set', synchronous[0]?.synchronous !== 'OFF', 'warning');

// 3. Foreign key check
console.log('\n🔗 Foreign Key Constraints');
const fkEnabled = db.pragma('foreign_keys');
check('Foreign keys enabled', fkEnabled[0]?.foreign_keys === 1, 'warning');

// Verify foreign key integrity
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
for (const table of tables) {
  const fks = db.prepare(`PRAGMA foreign_key_list(${table.name})`).all();
  for (const fk of fks) {
    const orphanRows = db.prepare(`
      SELECT COUNT(*) as count FROM ${table.name} t
      LEFT JOIN ${fk.table} r ON t.${fk.from} = r.${fk.to}
      WHERE t.${fk.from} IS NOT NULL AND r.${fk.to} IS NULL
    `).get();
    if (orphanRows.count > 0) {
      console.log(`  ⚠️  ${table.name}.${fk.from}: ${orphanRows.count} orphan rows`);
      warnings.push(`${table.name}.${fk.from} orphan rows`);
    }
  }
}

// 4. Index analysis
console.log('\n📊 Index Analysis');
const indexes = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all();
check(`Indexes found (${indexes.length})`, indexes.length > 0, 'warning');

// Check for missing indexes on foreign keys
const fkColumns = [];
for (const table of tables) {
  const fks = db.prepare(`PRAGMA foreign_key_list(${table.name})`).all();
  fks.forEach(fk => fkColumns.push({ table: table.name, column: fk.from }));
}

for (const { table, column } of fkColumns) {
  const hasIndex = db.prepare(`
    SELECT 1 FROM sqlite_master WHERE type='index'
    AND tbl_name = ? AND sql LIKE ?
  `).get(table, `%${column}%`);
  if (!hasIndex) {
    console.log(`  ⚠️  Missing index on ${table}.${column}`);
    warnings.push(`Missing index: ${table}.${column}`);
  }
}

// 5. Table row counts
console.log('\n📈 Table Row Counts');
const importantTables = [
  'clients', 'ads_snapshots', 'keywords', 'strategy_action_queue',
  'notification_queue', 'watchdog_events', 'division_scores',
  'ai_learning_jobs', 'keyword_intelligence', 'client_credentials'
];
for (const t of importantTables) {
  try {
    const count = db.prepare(`SELECT COUNT(*) as count FROM ${t}`).get();
    const status = count.count > 0 ? '✅' : '⚠️';
    console.log(`  ${status} ${t}: ${count.count.toLocaleString()} rows`);
  } catch {
    console.log(`  ❌ ${t}: table not found`);
    issues.push(`${t} table missing`);
  }
}

// 6. Check for stale data
console.log('\n🕐 Data Freshness');
try {
  const latestSnapshot = db.prepare('SELECT MAX(timestamp) as latest FROM ads_snapshots').get();
  if (latestSnapshot.latest) {
    const hours = (Date.now() - new Date(latestSnapshot.latest).getTime()) / 3600000;
    check(`Latest ads snapshot < 48h old (${hours.toFixed(1)}h)`, hours < 48, 'warning');
  }
} catch {
  warnings.push('Cannot check ads snapshot freshness');
}

// 7. Check for large tables without pagination support
console.log('\n🔍 Performance Checks');
for (const t of importantTables) {
  try {
    const count = db.prepare(`SELECT COUNT(*) as count FROM ${t}`).get();
    if (count.count > 10000) {
      console.log(`  ⚠️  ${t} has ${count.count.toLocaleString()} rows — consider archiving`);
      warnings.push(`${t} large table (${count.count} rows)`);
    }
  } catch {}
}

// 8. Check for duplicate entries
console.log('\n🔄 Duplicate Check');
const uniqueChecks = [
  { table: 'clients', column: 'email' },
  { table: 'clients', column: 'domain' },
];
for (const { table, column } of uniqueChecks) {
  try {
    const dupes = db.prepare(`
      SELECT ${column}, COUNT(*) as cnt FROM ${table}
      GROUP BY ${column} HAVING cnt > 1
    `).all();
    if (dupes.length > 0) {
      console.log(`  ⚠️  ${table}: ${dupes.length} duplicate ${column} values`);
      warnings.push(`${table} duplicate ${column}`);
    } else {
      console.log(`  ✅ ${table}.${column} uniqueness`);
      passed++;
    }
  } catch {}
}

// Summary
console.log('\n' + '='.repeat(50));
console.log('📋 SUMMARY');
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ⚠️  Warnings: ${warnings.length}`);
console.log(`  ❌ Issues: ${issues.length}`);

if (issues.length > 0) {
  console.log('\n❌ Critical Issues:');
  issues.forEach(i => console.log(`   - ${i}`));
}

if (warnings.length > 0) {
  console.log('\n⚠️  Warnings:');
  warnings.forEach(w => console.log(`   - ${w}`));
}

db.close();

if (issues.length > 0) {
  console.log('\n🔴 Integrity check FAILED');
  process.exit(1);
} else {
  console.log('\n🟢 Integrity check PASSED');
  process.exit(0);
}