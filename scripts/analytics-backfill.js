const { google } = require('googleapis');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');

const auth = new google.auth.GoogleAuth({
    keyFile: './config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/analytics.readonly']
});
const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
const drive = new GoogleDriveClient();

async function backfill(clientId, propertyId, sheetId, clientName) {
    console.log(`[Backfill] Starting for ${clientName}...`);
    let processedDays = 0;
    
    for (let i = 30; i >= 1; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const ymd = d.toISOString().split('T')[0];
        
        try {
            const response = await analyticsdata.properties.runReport({
                property: `properties/${propertyId}`,
                requestBody: {
                    dateRanges: [{ startDate: ymd, endDate: ymd }],
                    metrics: [{ name: 'activeUsers' }, { name: 'newUsers' }, { name: 'sessions' }, { name: 'averageSessionDuration' }, { name: 'bounceRate' }, { name: 'conversions' }]
                }
            });
            const rows = response.data.rows;
            const metrics = rows && rows.length > 0 ? rows[0].metricValues : Array(6).fill({ value: "0" });
            
            const rowValues = [
                d.toLocaleDateString('id-ID'), 'Organic', metrics[0].value, metrics[1].value, metrics[2].value,
                metrics[3].value, metrics[4].value, (Number(metrics[5].value)/Number(metrics[2].value || 1)).toFixed(2),
                metrics[5].value, "0", "Top Page", "Backfill", "None"
            ];
            await drive.appendToSheet(sheetId, 'Analysis!A1', rowValues);
            processedDays++;
            await new Promise(r => setTimeout(r, 1000));
        } catch (e) {
            console.error(`[Backfill] Error on ${ymd} for ${clientName}:`, e.message);
        }
    }
    const sheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
    
    await sendAlert(
        'INFO',
        'ANALYTICS_DAILY_SUMMARY',
        clientName,
        'Backfill analytics 30 hari berhasil.',
        `Total hari diproses: ${processedDays}\nSheet: ${sheetUrl}`,
        'Sistem akan log data harian secara otomatis mulai besok.'
    );
        
    console.log(`[Backfill] Finished for ${clientName}`);
}

async function start() {
    const clients = await new Promise(resolve => db.all("SELECT c.nama, c.client_id, c.ga4_property_id, s.sheet_id FROM clients c JOIN service_sheets s ON c.client_id = s.client_id WHERE s.service = 'analytics'", (err, rows) => resolve(rows || [])));
    
    await sendAlert(
        'INFO',
        'WORKER_START',
        'System',
        `Memulai backfill data untuk ${clients.length} klien.`,
        'Worker: analytics_backfill',
        'Pantau ringkasan hasil per client pada event analytics.'
    );
    
    for (const c of clients) {
        if (c.ga4_property_id) await backfill(c.client_id, c.ga4_property_id, c.sheet_id, c.nama);
    }
    db.close();
}
start();
