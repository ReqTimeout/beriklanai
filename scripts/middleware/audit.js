const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

async function logTaskStatus(clientId, service, sheetId, status, note = '') {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO sheet_write_audit (client_id, service, sheet_id, status, note) VALUES (?, ?, ?, ?, ?)`,
            [clientId, service, sheetId, status, note.slice(0, 500)],
            (err) => {
                if (err) console.error("Audit Log Failed:", err);
                resolve();
            }
        );
    });
}

module.exports = { logTaskStatus };
