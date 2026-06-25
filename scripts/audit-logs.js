const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { sendAlert } = require('./middleware/alert');
const { GoogleDriveClient } = require('./middleware/skill-bridge');

const drive = new GoogleDriveClient();

function getPossibleTabs(service) {
    const now = new Date();
    const monthYear = now.toLocaleString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    }).replace(/\s+/g, '_');

    const mapping = {
        'google-ads': [`Ads_Log_${monthYear}`],
        'analytics': ['Analysis'],
        'gsc': ['GSC Index Log', 'GSC_Index_Log_Publish', 'GSC_Index_Log_Sitemap'],
        'backlink': ['Backlink_Log_Publish', 'Backlink_Log_Sitemap', 'Backlink Log'],
        'seo': ['Analysis']
    };

    return mapping[service] || ['Analysis'];
}

async function auditSheets() {
    console.log("Starting full sheet audit...");
    const clients = await new Promise(resolve => {
        db.all("SELECT c.nama, c.client_id, s.sheet_id, s.service FROM clients c JOIN service_sheets s ON c.client_id = s.client_id WHERE c.status = 'active'", (err, rows) => resolve(rows || []));
    });

    let report = "📊 *Audit Log Pencatatan Sheet*\n\n";
    for (const c of clients) {
        let status = "🔴 Kosong/Gagal";
        const tabs = getPossibleTabs(c.service);
        
        for (const tabName of tabs) {
            try {
                const range = `${tabName}!A2:A`;
                const res = await drive.call('google-sheets', `v4/spreadsheets/${c.sheet_id}/values/${range}`, 'GET');
                const lastRow = res.values && res.values.length > 0 ? res.values[res.values.length - 1] : null;
                if (lastRow) {
                    status = `✅ Terupdate (${lastRow[0]} via ${tabName})`;
                    break;
                }
            } catch (e) {
                // Ignore range errors, try next tab
            }
        }

        report += `🏢 *${c.nama}* (${c.service})\n• Status: ${status}\n\n`;
    }
    await sendAlert('INFO', 'SYSTEM_AUDIT_LOG', 'System', report, null, 'Cek kembali jika ada yang error.', null);
}

auditSheets().then(() => db.close());
