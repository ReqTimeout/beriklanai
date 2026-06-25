#!/usr/bin/env node
/**
 * STARTUP SEQUENCE - Beriklan AI Agent
 * Run automatically on session start
 * 
 * Based on OPENCLAW_PROACTIVE_SYSTEM.md Section 2 - AGENTS.md
 */

const fs = require('fs');
const { execSync } = require('child_process');

const LOG_FILE = '/root/.openclaw/workspace/logs/startup-sequence.log';

function log(msg) {
  const ts = new Date().toISOString();
  console.log(`[${ts}] ${msg}`);
  fs.appendFileSync(LOG_FILE, `[${ts}] ${msg}\n`);
}

function runCommand(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', timeout: 10000 }).trim();
  } catch(e) {
    return `ERROR: ${e.message}`;
  }
}

log('=== STARTUP SEQUENCE STARTING ===');

// Step 1: Read context files
const contextFiles = [
  '/root/.openclaw/workspace/SOUL.md',
  '/root/.openclaw/workspace/SOP-OPENCLAW.md',
  '/root/.openclaw/workspace/MEMORY.md',
  '/root/.openclaw/workspace/memory-tiering/HOT/current_work.md',
  '/root/.openclaw/workspace/memory-tiering/HOT/current_issues.md'
];

contextFiles.forEach(f => {
  if (fs.existsSync(f)) {
    log(`READ: ${f}`);
  } else {
    log(`MISSING: ${f}`);
  }
});

// Step 2: Scan environment
log('--- PM2 Status ---');
log(runCommand('pm2 list | grep -E "agency|online|errored"'));

log('--- DB Check ---');
log(runCommand('sqlite3 /root/.openclaw/workspace/agency.db "SELECT COUNT(*) as clients FROM clients WHERE status=\'active\'"'));

log('--- Alerts Active ---');
log(runCommand('sqlite3 /root/.openclaw/workspace/agency.db "SELECT COUNT(*) FROM cns_alerts WHERE resolved_at IS NULL"'));

log('--- Data Freshness ---');
log(runCommand('sqlite3 /root/.openclaw/workspace/agency.db "SELECT c.nama, ROUND((julianday(\'now\')-julianday(MAX(a.timestamp)))*24,2) AS hours_stale FROM clients c LEFT JOIN ads_snapshots a ON a.client_id=c.client_id WHERE c.status=\'active\' GROUP BY c.client_id,c.nama ORDER BY hours_stale DESC"'));

log('--- Worker Health ---');
log(runCommand('sqlite3 /root/.openclaw/workspace/agency.db "SELECT worker_name, consecutive_failures FROM worker_status WHERE consecutive_failures > 0"'));

log('--- Memory Tiering HOT Status ---');
const hotDir = '/root/.openclaw/workspace/memory-tiering/HOT';
if (fs.existsSync(hotDir)) {
  const hotFiles = fs.readdirSync(hotDir).filter(f => f.endsWith('.md'));
  hotFiles.forEach(f => {
    const stats = fs.statSync(`${hotDir}/${f}`);
    log(`HOT: ${f} - ${stats.mtime}`);
  });
}

log('=== STARTUP SEQUENCE COMPLETE ===\n');
