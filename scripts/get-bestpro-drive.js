const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.get("SELECT nama, drive_folder_id FROM clients WHERE nama LIKE '%Best Property%'", (err, row) => {
    if (err) {
        console.error(err);
    } else {
        console.log(row ? JSON.stringify(row) : 'No client found');
    }
    db.close();
});
