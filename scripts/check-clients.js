const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.all("SELECT nama FROM clients WHERE status = 'active'", (err, rows) => {
    console.log(rows);
    db.close();
});
