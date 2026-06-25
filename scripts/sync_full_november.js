const { google } = require('googleapis');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();
const fs = require('fs');

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';
const TAB = 'November 2025';

const auth = new google.auth.GoogleAuth({
    keyFile: '/root/.openclaw/workspace/config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

async function fullSync() {
    console.log('Fetching ALL November data...');
    const query = `
        SELECT segments.date, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
        FROM campaign
        WHERE segments.date BETWEEN '2025-11-01' AND '2025-11-30'
        ORDER BY segments.date ASC
    `;
    const response = await adsApi.query(CUSTOMER_ID, query);
    // Based on previous execution, response is { fieldMask: ..., results: [...] }
    const rows = response.results || [];

    const headers = ['Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 'Analisis Manager'];
    const data = rows.map(r => {
        const metrics = r.metrics;
        const spend = Number(metrics.cost_micros) / 1000000;
        const conv = Number(metrics.conversions);
        return [
            r.segments.date,
            Number(metrics.impressions),
            Number(metrics.clicks),
            conv,
            '-',
            spend,
            (conv === 0 ? spend : 0),
            (conv > 0 ? spend / conv : 0),
            (conv === 0 && spend > 50000 ? '🚨 BAD (Waste)' : '✅ GOOD'),
            (conv === 0 && spend > 50000 ? 'Budget terbakar.' : 'Performa stabil.')
        ];
    });

    console.log('Writing full data to November 2025 tab...');
    await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${TAB}'!A1`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [headers, ...data] }
    });
    console.log('Done.');
}

fullSync().catch(console.error);
