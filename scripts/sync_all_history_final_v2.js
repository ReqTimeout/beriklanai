const { google } = require('googleapis');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';

const auth = new google.auth.GoogleAuth({
    keyFile: '/root/.openclaw/workspace/config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

const HEADERS = [
    'Tanggal', 'Campaign', 'Tayangan', 'Klik', 'Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 'Analisis Manager'
];

async function syncAll() {
    console.log('Fetching all campaign history...');
    const query = `
        SELECT segments.date, campaign.name, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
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
        // Force English month names to match sheet tab titles
        const monthLabel = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const tabName = monthLabel; 
        
        if (!grouped[tabName]) grouped[tabName] = [HEADERS];
        
        const spend = Number(r.metrics.cost_micros) / 1000000;
        const conv = Number(r.metrics.conversions);
        grouped[tabName].push([
            r.segments.date,
            r.campaign.name,
            Number(r.metrics.impressions),
            Number(r.metrics.clicks),
            conv,
            spend,
            (conv === 0 ? spend : 0),
            (conv > 0 ? spend / conv : 0),
            (conv === 0 && spend > 50000 ? '🚨 BAD' : '✅ GOOD'),
            'Analisis otomatis'
        ]);
    });

    for (const [tabName, data] of Object.entries(grouped)) {
        console.log(`Syncing tab: ${tabName}`);
        
        const range = `'${tabName}'!A1`;
        
        await sheets.spreadsheets.values.update({
            spreadsheetId: SPREADSHEET_ID,
            range: range,
            valueInputOption: 'USER_ENTERED',
            requestBody: { values: data }
        });
    }
    console.log('Done.');
}

syncAll().catch(console.error);
