const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.all("SELECT * FROM ads_snapshots WHERE client_id='client_1774622841058'", (err, rows) => {
    if (err) console.error(err.message);
    else console.log("Snapshots:", rows);
    db.close();
});
