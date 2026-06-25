const { google } = require('googleapis');
const fs = require('fs');

// Auth setup using service account
const auth = new google.auth.GoogleAuth({
    keyFile: '/root/.openclaw/workspace/config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});

const sheets = google.sheets({ version: 'v4', auth });
const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';

async function nativeSync(tabName, data) {
    // 1. Ensure tab exists
    const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
    const exists = meta.data.sheets.some(s => s.properties.title === tabName);
    
    if (!exists) {
        await sheets.spreadsheets.batchUpdate({
            spreadsheetId: SPREADSHEET_ID,
            requestBody: { requests: [{ addSheet: { properties: { title: tabName } } }] }
        });
    }

    // 2. Clear then Write
    await sheets.spreadsheets.values.clear({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${tabName}'!A1:P1000`
    });

    await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${tabName}'!A1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: data }
    });
    console.log(`Successfully synced ${tabName}`);
}

// Test with November Data
const novData = [
    ['Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 'Analisis Manager'],
    ['2025-11-01', 32, 3, 0, '-', 1506, 1506, 0, '🚨 BAD', 'Budget terbakar.'],
    ['2025-11-02', 68, 6, 1, 'list property', 24133, 0, 24133, '✅ GOOD', 'Performa stabil.']
];

nativeSync('November 2025', novData).catch(console.error);
