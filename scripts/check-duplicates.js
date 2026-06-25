const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

// Cek duplikasi per client
db.all(`
    SELECT client_id, keyword, COUNT(*) as cnt 
    FROM keywords 
    GROUP BY client_id, keyword 
    HAVING cnt > 1
`, (err, rows) => {
    if (err) {
        console.error(err);
    } else {
        console.log("Duplikat terdeteksi (Client ID | Keyword | Jumlah):");
        console.log(JSON.stringify(rows, null, 2));
    }
    db.close();
});
