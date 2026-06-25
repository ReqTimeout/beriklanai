const { google } = require('googleapis');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();
const fs = require('fs');

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';
const auth = new google.auth.GoogleAuth({
    keyFile: '/root/.openclaw/workspace/config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

const HEADERS = [
    'Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager', 'TOTAL IMPR', 'TOTAL CLICKS', 'TOTAL CONV', 
    'TOTAL SPEND', 'OVERALL CPA', 'TOTAL WASTE'
];

async function syncAll() {
    console.log('Fetching all campaign history...');
    const query = `
        SELECT segments.date, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
        FROM campaign
        WHERE segments.date BETWEEN '2025-11-01' AND '2026-03-31'
        ORDER BY segments.date ASC
    `;
    const response = await adsApi.query(CUSTOMER_ID, query);
    const rows = response.results || [];
    
    // Grouping by month
    const grouped = {};
    rows.forEach(r => {
        const d = new Date(r.segments.date);
        const monthLabel = d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
        if (!grouped[monthLabel]) grouped[monthLabel] = [];
        
        const spend = Number(r.metrics.cost_micros) / 1000000;
        const conv = Number(r.metrics.conversions);
        
        // Map to headers: Tanggal, Tayangan, Klik, Konversi, Keyword, Spend, Waste, CPA, Status, Analisis, [TOTALS (empty)]
        grouped[monthLabel].push([
            r.segments.date,
            Number(r.metrics.impressions),
            Number(r.metrics.clicks),
            conv,
            '-',
            spend,
            (conv === 0 ? spend : 0),
            (conv > 0 ? spend / conv : 0),
            (conv === 0 && spend > 50000 ? '🚨 BAD' : '✅ GOOD'),
            'Analisis otomatis',
            0, 0, 0, 0, 0, 0 // Placeholder for totals
        ]);
    });

    for (const [month, data] of Object.entries(grouped)) {
        console.log(`Writing to tab: ${month}`);
        // Clear and Write
        await sheets.spreadsheets.values.clear({ spreadsheetId: SPREADSHEET_ID, range: `'${month}'!A1:P1000` });
        await sheets.spreadsheets.values.update({
            spreadsheetId: SPREADSHEET_ID,
            range: `'${month}'!A1`,
            valueInputOption: 'USER_ENTERED',
            requestBody: { values: [HEADERS, ...data] }
        });
    }
    console.log('Sync complete.');
}

syncAll().catch(console.error);
