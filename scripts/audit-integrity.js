// scripts/audit-integrity.js
// Data Integrity Guardian
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

async function auditIntegrity() {
    console.log("[Audit] Starting integrity scan...");
    
    // Anomali detection
    const anomalies = await new Promise(resolve => {
        db.all("SELECT * FROM daily_activity WHERE articles_published=0 AND urls_indexed=0 AND backlinks_submitted=0", (err, rows) => resolve(rows || []));
    });

    for (const anomaly of anomalies) {
        await new Promise(resolve => {
            db.run("INSERT INTO error_logs (table_name, record_id, error_type, raw_data) VALUES (?, ?, ?, ?)", 
            ['daily_activity', anomaly.date, 'SUSPICIOUS_ZERO_ACTIVITY', JSON.stringify(anomaly)], () => resolve());
        });
    }

    // Sheet Write Audit
    const failedWrites = await new Promise(resolve => {
        db.all("SELECT * FROM sheet_write_audit WHERE status='failed'", (err, rows) => resolve(rows || []));
    });

    for (const fail of failedWrites) {
        await new Promise(resolve => {
            db.run("INSERT INTO error_logs (table_name, record_id, error_type, raw_data) VALUES (?, ?, ?, ?)", 
            ['sheet_write_audit', fail.id, 'SHEET_WRITE_FAILURE', fail.note], () => resolve());
        });
    }
    
    console.log(`[Audit] Integrity scan complete. ${anomalies.length + failedWrites.length} issues logged.`);
    db.close();
}

if (require.main === module) { auditIntegrity().catch(console.error); }
module.exports = { auditIntegrity };
