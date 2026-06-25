const { runWeeklyInsight } = require('./master-analysis-worker');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

async function triggerAll() {
    return new Promise((resolve) => {
        db.all("SELECT client_id, email_reporting FROM clients WHERE status = 'active'", async (err, rows) => {
            if (err) { console.error(err); return; }
            for (const row of rows) {
                console.log(`[Master-Analysis] Triggering for: ${row.client_id}`);
                const email = row.email_reporting || 'boss.angga@beriklan.co.id';
                await runWeeklyInsight(row.client_id, email);
            }
            db.close();
            resolve();
        });
    });
}
triggerAll().then(() => console.log('Done'));
