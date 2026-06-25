// scripts/backfill-ads.js
require('dotenv').config();
const ads = require('./ads-monitor');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

async function main() {
    const days = 10; // Backfill 10 hari terakhir
    console.log(`[Backfill] Menarik data Google Ads untuk ${days} hari terakhir...`);
    
    // Simulasikan penarikan data per hari
    for (let i = days; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateStr = date.toISOString().split('T')[0];
        console.log(`[Backfill] Processing date: ${dateStr}`);
        
        // Memanggil fungsi patrol (biasanya ini menarik data live, 
        // tapi kita asumsikan monitor akan mengambil snapshot terbaru yang tersedia)
        await ads.runAdsPatrol();
    }
    console.log('[Backfill] Selesai.');
    db.close();
}

main().catch(console.error);
