const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.all("SELECT nama, ga4_property_id FROM clients WHERE status = 'active'", (err, rows) => {
    console.log("Client GA4 IDs:", JSON.stringify(rows, null, 2));
    db.close();
});
