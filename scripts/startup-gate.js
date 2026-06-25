#!/usr/bin/env node
// startup-gate.js - Mandatory startup gate check
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

console.log('=== STARTUP GATE CHECK ===\n');

// 1. PM2 Status
console.log('1. PM2 Status:');
try {
  const pm2List = execSync('pm2 list --json 2>/dev/null', { encoding: 'utf8', timeout: 10000 });
  const pm2 = JSON.parse(pm2List);
  pm2.forEach(p => {
    const unstable = p.unstable_restarts || 0;
    console.log(`  ${p.name}: ${p.status} | unstable_restarts=${unstable}`);
  });
} catch(e) {
  console.log('  Error reading PM2:', e.message);
}

// 2. Cron jobs
console.log('\n2. Cron Jobs (active):');
try {
  const cronList = execSync('openclaw cron list --all --json 2>/dev/null', { encoding: 'utf8', timeout: 15000 });
  const cron = JSON.parse(cronList);
  const active = cron.filter(j => j.status === 'active' || j.status === 'ok');
  console.log(`  Total active: ${active.length}`);
  active.slice(0,5).forEach(j => console.log(`  - ${j.name}: ${j.schedule}`));
} catch(e) {
  console.log('  Error reading cron:', e.message);
}

// 3. Worker Queue Status
console.log('\n3. Worker Queue (via executor):');
try {
  const qOut = execSync('node scripts/executor.js queue-status 2>&1 | grep -v "dotenv"', { encoding: 'utf8', timeout: 20000 });
  console.log(qOut.slice(0,500));
} catch(e) {
  console.log('  Error:', e.message.slice(0,200));
}

// 4. Client data freshness
console.log('\n4. Client Ads Freshness:');
db.all(`SELECT c.client_id, c.nama, 
  ROUND((julianday('now')-julianday(MAX(a.timestamp)))*24,2) AS hours_stale 
  FROM clients c LEFT JOIN ads_snapshots a ON a.client_id=c.client_id 
  WHERE c.status='active' GROUP BY c.client_id,c.nama ORDER BY hours_stale DESC`, 
  [], (err, rows) => {
  if (err) console.log('Error:', err.message);
  else rows.forEach(r => console.log(`  ${r.nama}: ${r.hours_stale}h stale`));
  
  // 5. Pending queue
  console.log('\n5. Pending Queue:');
  db.all(`SELECT client_id, COUNT(*) as cnt, 
    ROUND((julianday('now')-julianday(MIN(created_at)))*24,1) as oldest 
    FROM strategy_action_queue WHERE approval_status='pending' 
    GROUP BY client_id ORDER BY oldest DESC`, 
    [], (err2, rows2) => {
    if (err2) console.log('Error:', err2.message);
    else rows2.forEach(r => console.log(`  ${r.client_id}: ${r.cnt} pending, oldest ${r.oldest}h`));
    
    console.log('\n=== GATE COMPLETE ===');
    db.close();
    process.exit(0);
  });
});