const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.serialize(() => {
    // 1. Buat tabel sementara untuk menampung data unik
    db.run(`CREATE TABLE keywords_new AS 
            SELECT * FROM keywords 
            GROUP BY client_id, keyword`);
    
    // 2. Hapus tabel lama
    db.run(`DROP TABLE keywords`);
    
    // 3. Rename tabel baru
    db.run(`ALTER TABLE keywords_new RENAME TO keywords`);
    
    console.log("Deduplikasi selesai.");
    db.close();
});
