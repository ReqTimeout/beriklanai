#!/bin/bash
# DB RECOVERY SOP — When SQLite corruption detected
# Usage: bash scripts/db-recovery.sh

set -e
cd /root/.openclaw/workspace

echo "=== STEP 1: Diagnose ==="
sqlite3 agency.db "PRAGMA integrity_check" 2>&1 || echo "DB CORRUPT CONFIRMED"

echo ""
echo "=== STEP 2: Identify bad tables ==="
node -e "
const Database = require('better-sqlite3');
const db = new Database('agency.db', {readonly: true});
const tables = db.prepare(\"SELECT name FROM sqlite_master WHERE type='table'\").all();
const bad = [];
for (const t of tables) {
  try { db.prepare('SELECT COUNT(*) FROM \"' + t.name + '\"').get(); }
  catch (e) { bad.push(t.name); }
}
console.log('Bad tables:', bad.length ? bad.join(', ') : 'NONE');
db.close();
"

echo ""
echo "=== STEP 3: Backup corrupt DB ==="
TS=$(date +%Y%m%d_%H%M%S)
cp agency.db "agency.db.malformed.${TS}"

echo ""
echo "=== STEP 4: Drop bad tables (auto-detect) ==="
node -e "
const Database = require('better-sqlite3');
const db = new Database('agency.db');
const tables = db.prepare(\"SELECT name FROM sqlite_master WHERE type='table'\").all();
for (const t of tables) {
  try { db.prepare('SELECT COUNT(*) FROM \"' + t.name + '\"').get(); }
  catch (e) { 
    console.log('Dropping:', t.name);
    db.exec('DROP TABLE \"' + t.name + '\"');
  }
}
db.close();
"

echo ""
echo "=== STEP 5: Dump + Rebuild ==="
sqlite3 agency.db ".dump" > /tmp/agency_dump_$TS.sql
LINES=$(wc -l < /tmp/agency_dump_$TS.sql)
echo "Dump: $LINES lines"
sqlite3 agency.db.rebuilt < /tmp/agency_dump_$TS.sql
rm /tmp/agency_dump_$TS.sql

echo ""
echo "=== STEP 6: Verify rebuilt ==="
sqlite3 agency.db.rebuilt "PRAGMA integrity_check"

echo ""
echo "=== STEP 7: Stop PM2, swap, restart ==="
pm2 stop agency-web agency-os
mv agency.db agency.db.malformed.fatal.${TS}
mv agency.db.rebuilt agency.db
pm2 start agency-web agency-os
sleep 3
pm2 list

echo ""
echo "=== STEP 8: Final check ==="
sqlite3 agency.db "PRAGMA integrity_check"
echo "✅ RECOVERY DONE"
