#!/usr/bin/env node
/**
 * Schema Validation Linter
 * 
 * Cek semua script di scripts/ yang reference `FROM table_name` atau `INTO table_name`
 * apakah tabelnya ada di DB. Lapor table yang missing.
 * 
 * Usage: node scripts/schema-validator.js
 * Exit codes: 0 = OK, 1 = ada missing tables
 */

const fs = require('fs');
const path = require('path');
const sqlite3 = require('better-sqlite3');

const DB_PATH = process.env.AGENCY_DB || '/root/.openclaw/workspace/agency.db';
const SCRIPTS_DIR = path.join(__dirname);

function getExistingTables() {
  const db = sqlite3(DB_PATH, { readonly: true });
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  db.close();
  return new Set(rows.map(r => r.name));
}

function extractTableReferences(scriptPath) {
  const content = fs.readFileSync(scriptPath, 'utf8');
  const refs = new Set();
  
  // Match: FROM tablename, INTO tablename, UPDATE tablename, JOIN tablename
  // Skip sqlite_*, dynamic refs (${...})
  const regex = /\b(FROM|INTO|UPDATE|JOIN|TRUNCATE|DELETE\s+FROM)\s+[`'"]?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
  let m;
  while ((m = regex.exec(content)) !== null) {
    const tableName = m[2];
    // Skip common SQL keywords and dynamic refs
    if (tableName.match(/^(SELECT|VALUES|WHERE|ORDER|GROUP|HAVING|LIMIT)$/i)) continue;
    refs.add(tableName);
  }
  return refs;
}

function walkScripts(dir, results = []) {
  const items = fs.readdirSync(dir);
  for (const item of items) {
    const fullPath = path.join(dir, item);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      if (item === 'node_modules' || item === '.git' || item === 'logs') continue;
      walkScripts(fullPath, results);
    } else if (item.endsWith('.js') && !item.endsWith('.bak') && !item.endsWith('.min.js')) {
      results.push(fullPath);
    }
  }
  return results;
}

function main() {
  console.log('🔍 Schema Validator — checking all scripts for missing table references\n');
  
  const existingTables = getExistingTables();
  console.log(`✓ Found ${existingTables.size} existing tables in ${DB_PATH}\n`);
  
  const scripts = walkScripts(SCRIPTS_DIR);
  console.log(`📂 Scanning ${scripts.length} script files...\n`);
  
  const issues = [];
  let totalRefs = 0;
  
  for (const script of scripts) {
    const refs = extractTableReferences(script);
    for (const ref of refs) {
      totalRefs++;
      if (!existingTables.has(ref)) {
        const relPath = path.relative(SCRIPTS_DIR, script);
        issues.push({ script: relPath, table: ref });
      }
    }
  }
  
  // Group issues by table
  const byTable = {};
  for (const issue of issues) {
    if (!byTable[issue.table]) byTable[issue.table] = [];
    byTable[issue.table].push(issue.script);
  }
  
  if (issues.length === 0) {
    console.log(`✅ All ${totalRefs} table references resolve correctly. No missing tables found.`);
    process.exit(0);
  }
  
  console.log(`❌ Found ${issues.length} references to ${Object.keys(byTable).length} MISSING tables:\n`);
  
  // Sort by count desc
  const sorted = Object.entries(byTable).sort((a, b) => b[1].length - a[1].length);
  
  for (const [table, scripts] of sorted) {
    console.log(`  📛 Table: \`${table}\` (referenced in ${scripts.length} script${scripts.length > 1 ? 's' : ''})`);
    for (const s of scripts.slice(0, 5)) {
      console.log(`     → ${s}`);
    }
    if (scripts.length > 5) {
      console.log(`     ... and ${scripts.length - 5} more`);
    }
    console.log();
  }
  
  console.log(`\n💡 Fix: Either CREATE the missing table, or UPDATE the script to use the correct table name.`);
  console.log(`   Run \`node scripts/schema-validator.js\` regularly to catch issues early.\n`);
  
  process.exit(1);
}

main();
