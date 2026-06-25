const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.get("SELECT drive_folder_id FROM clients WHERE nama = 'ForYourTrip Pariwisata'", (err, row) => {
    if (err) console.error(err);
    else console.log(row ? row.drive_folder_id : 'No drive folder found');
    db.close();
});
