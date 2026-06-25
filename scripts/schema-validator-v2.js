#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const sqlite3 = require('better-sqlite3');

const db = sqlite3('/root/.openclaw/workspace/agency.db', { readonly: true });
const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
db.close();

const FALSE_POSITIVES = new Set([
  'SET', 'DB', 'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'VALUES', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'CROSS',
  'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'AS', 'ON', 'AND', 'OR', 'ALL', 'DISTINCT',
  'NULL', 'TRUE', 'FALSE', 'IS', 'IN', 'EXISTS', 'BETWEEN', 'LIKE', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'COALESCE', 'IFNULL', 'CAST', 'Date', 'JSON', 'String', 'Number', 'Boolean', 'Object',
  'Promise', 'Array', 'Map', 'Set', 'Error', 'Math', 'Google', 'cron', 'argv', 'process', 'env',
  'console', 'require', 'module', 'exports', 'value', 'config', 'options', 'params',
  'DateTime', 'sqlite_master', 'info', 'rows', 'row', 'result', 'response', 'body', 'headers', 'code', 'message', 'name', 'type', 'level',
  'path', 'fs', 'http', 'https', 'url', 'query', 'data', 'status', 'campaign',
  'CRITICAL_CREDENTIALS', 'memory', 'credential', 'mode', 'opts', 'req', 'res'
]);

const refs = new Set();
const files = process.argv.slice(2);
if (files.length === 0) {
  // Walk all .js
  function walk(d) {
    for (const item of fs.readdirSync(d)) {
      const p = path.join(d, item);
      if (fs.statSync(p).isDirectory() && !['node_modules','.git','logs'].includes(item)) walk(p);
      else if (item.endsWith('.js') && !item.endsWith('.bak')) {
        const c = fs.readFileSync(p, 'utf8');
        // Match: FROM tablename, INTO tablename, UPDATE tablename, JOIN tablename
        const re = /\b(?:FROM|INTO|UPDATE|JOIN)\s+["'`]?([a-z_][a-z0-9_]+)["'`]?/gi;
        let m; while ((m = re.exec(c)) !== null) {
          if (!FALSE_POSITIVES.has(m[1])) refs.add({table: m[1], file: path.relative('/root/.openclaw/workspace', p)});
        }
      }
    }
  }
  walk('/root/.openclaw/workspace/scripts');
}

const missing = [...new Set([...refs].map(r => r.table))].filter(t => !existing.has(t));
console.log(`📊 Total unique table refs found: ${refs.size}`);
console.log(`📊 Existing tables: ${existing.size}`);
console.log(`❌ Missing tables: ${missing.length}`);
console.log('');
if (missing.length > 0) {
  console.log('Missing tables (likely real issues):');
  for (const t of missing.slice(0, 30)) {
    const count = [...refs].filter(r => r.table === t).length;
    console.log(`  - ${t} (${count} ref${count > 1 ? 's' : ''})`);
  }
  if (missing.length > 30) console.log(`  ... and ${missing.length - 30} more`);
}
