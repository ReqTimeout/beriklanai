const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.all("SELECT * FROM clients", (err, rows) => {
    console.log("Current Clients:", rows);
    db.close();
});
