// scripts/master-analysis-worker.js
// Master Analysis Worker - SOP Agency OS v2
const cron = require('node-cron');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { sendAlert } = require('./middleware/alert');
const { optimizeRequest } = require('./middleware/token-optimizer');
const { GoogleAdsApi, GoogleDriveClient } = require('./middleware/skill-bridge');
const { generateAndSendDoc } = require('./report-generator');
require('dotenv').config();

const drive = new GoogleDriveClient();
const adsApi = new GoogleAdsApi();

async function runWeeklyInsight(clientId, email) {
    console.log(`[Weekly-Insight] Starting for: ${clientId}`);
    
    // 1. Ambil data client
    const client = await new Promise((resolve) => {
        db.get("SELECT * FROM clients WHERE client_id = ?", [clientId], (err, row) => resolve(row));
    });
    if (!client) return;

    // 2. Ambil data snapshot 7 hari terakhir
    const snapshotRows = await new Promise((resolve) => {
        db.all(`
            SELECT * FROM ads_snapshots 
            WHERE client_id = ? AND timestamp >= datetime('now', '-7 days')
        `, [client.client_id], (err, rows) => resolve(rows || []));
    });

    if (snapshotRows.length === 0) return;

    let totalSpend = 0, totalConv = 0;
    for (const row of snapshotRows) {
        totalSpend += row.spend;
        totalConv += row.conversions;
    }
    const avgCpa = totalConv > 0 ? totalSpend / totalConv : 0;

    // 3. Generate Insight via LLM with specific client branding and questions
    const prompt = `
Sebagai Senior Ads & Analytics Strategist, analisis data performa 7 hari terakhir untuk client ${client.nama}.

DATA PERFORMA:
- Spend: Rp${totalSpend.toLocaleString()}
- Konversi: ${totalConv}
- CPA: Rp${avgCpa.toLocaleString()}

TUGAS:
Berikan laporan singkat dan tajam (Bahasa Indonesia) yang menjawab:
1. Google Ads Performance (Overall)
2. Status Konversi & ROAS (Gunakan AOV Rp${client.average_order_value || 0} jika relevan)
3. Winning Campaigns vs Channels (Mana yang paling efisien?)
4. Audience & Behavior Insights (Device, Location, Time spend dari context)
5. 3 Rekomendasi Improvement (Audit flow, strategy changes, atau negative keywords)

Gunakan nada profesional namun "urgency-driven".`;
    
    const { prompt: analysis } = await optimizeRequest(prompt, { 
        client_id: client.client_id,
        snapshots: snapshotRows,
        goals: client.conversion_goals
    }, 'ads-weekly-insight');

    // 4. Generate & Send PDF/Doc
    const docPath = await generateAndSendDoc(client.client_id, email, client.nama, analysis);

    // 5. Upload to Drive (Analytics Weekly folder)
    // Find client folder first
    const clientFolder = await drive.call('google-drive', `drive/v3/files?q=${encodeURIComponent("name = '" + client.nama + "' and mimeType = 'application/vnd.google-apps.folder'")}`, 'GET');
    const fallbackFolderId = client.drive_folder_id || null;
    const folderId = clientFolder.files && clientFolder.files[0]
        ? clientFolder.files[0].id
        : fallbackFolderId;

    if (folderId) {
        const folderRes = await drive.call('google-drive', `drive/v3/files?q=${encodeURIComponent("'" + folderId + "' in parents and name = 'Analysis Weekly'")}`, 'GET');
        let analysisFolderId = folderRes.files && folderRes.files[0] ? folderRes.files[0].id : null;

        if (!analysisFolderId) {
            const created = await drive.createFolder('Analysis Weekly', folderId);
            analysisFolderId = created.id;
        }

        const body = { name: `Report_${client.nama}_${Date.now()}.docx`, parents: [analysisFolderId] };
        await drive.call('google-drive', 'drive/v3/files', 'POST', body);
    }

    await sendAlert('SUCCESS', 'WEEKLY_REPORT_SENT', client.nama, `Laporan mingguan terkirim ke ${email}.`);
}

module.exports = { runWeeklyInsight };
