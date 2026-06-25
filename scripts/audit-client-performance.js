const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const fs = require('fs');
const path = require('path');
const { sendAlert } = require('./middleware/alert');
const { google } = require('googleapis');
const { GoogleDriveClient } = require('./middleware/skill-bridge');

const auth = new google.auth.GoogleAuth({
    keyFile: './config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/analytics.readonly', 'https://www.googleapis.com/auth/webmasters.readonly']
});

const webmasters = google.webmasters({ version: 'v3', auth });
const drive = new GoogleDriveClient();

async function savePerformanceMemory(client, report) {
    const slug = String(client.domain || '').replace(/[^a-zA-Z0-9.-]/g, '_');
    const memoryDir = `/root/.openclaw/workspace/memory/clients/${slug}_rag`;
    fs.mkdirSync(memoryDir, { recursive: true });
    fs.writeFileSync(path.join(memoryDir, 'latest_performance_audit.md'), report);
    console.log(`[Memory] Updated performance audit for ${client.nama}`);
}

async function runAudit() {
    const clients = await new Promise(resolve => {
        db.all("SELECT * FROM clients WHERE status = 'active'", (err, rows) => resolve(rows || []));
    });

    for (const client of clients) {
        const seo = await new Promise(resolve => {
            db.all("SELECT status, COUNT(*) as count FROM keywords WHERE client_id = ? GROUP BY status", [client.client_id], (err, rows) => resolve(rows));
        });
        const published = seo.find(r => r.status === 'published')?.count || 0;
        const pending = seo.find(r => r.status === 'pending')?.count || 0;

        const ads = await new Promise(resolve => {
            db.get(`SELECT SUM(spend) as spend, SUM(impressions) as impr, SUM(clicks) as clicks, SUM(conversions) as conv 
                    FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-7 day')`, [client.client_id], (err, row) => resolve(row || {}));
        });

        let page1Count = 0;
        if (client.gsc_site_url) {
            try {
                const res = await webmasters.searchanalytics.query({
                    siteUrl: client.gsc_site_url,
                    requestBody: { startDate: '2026-03-20', endDate: '2026-03-28', dimensions: ['query'], rowLimit: 1000 }
                });
                page1Count = (res.data.rows || []).filter(r => r.position < 10).length;
            } catch (e) { console.error(`GSC error for ${client.nama}:`, e.message); }
        }

        const report = `
🏢 <b>Audit Performa: ${client.nama}</b>
🕐 ${new Date().toLocaleString('id-ID')}

🔍 <b>SEO</b>
• Terpublikasi: ${published}
• Dalam Antrean: ${pending}
• Keyword di Halaman 1: ${page1Count}

💰 <b>Google Ads (7 Hari Terakhir)</b>
• Spend: Rp${(ads.spend||0).toLocaleString()}
• Impression: ${(ads.impr||0).toLocaleString()}
• Clicks: ${(ads.clicks||0).toLocaleString()}
• Conversions: ${ads.conv||0}
`;
        await savePerformanceMemory(client, report);
        await sendAlert('INFO', 'CLIENT_PERFORMANCE_AUDIT', client.nama, report, null, 'Audit lengkap tersimpan di memori klien.', client.client_id);
    }
    db.close();
}

if (require.main === module) {
    runAudit().catch(console.error);
}

module.exports = { runAudit };
