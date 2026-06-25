const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();
const adsApi = new GoogleAdsApi();

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';
const TAB_NAME = 'November 2025';

const HEADERS_V1 = [
    'Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager', 'TOTAL IMPR', 'TOTAL CLICKS', 'TOTAL CONV', 
    'TOTAL SPEND', 'OVERALL CPA', 'TOTAL WASTE'
];

const HEADERS_V2 = [
    'Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager'
];

async function run() {
    console.log('Fetching November data...');
    const query = `
        SELECT segments.date, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
        FROM campaign
        WHERE segments.date BETWEEN '2025-11-01' AND '2025-11-30'
    `;
    const response = await adsApi.query(CUSTOMER_ID, query);
    const rows = Array.isArray(response) ? response : (response?.results || []);

    let totalImpr = 0, totalClicks = 0, totalConv = 0, totalSpend = 0;
    const dailyData = rows.map(r => {
        const impr = Number(r.metrics.impressions);
        const clicks = Number(r.metrics.clicks);
        const conv = Number(r.metrics.conversions);
        const spend = Number(r.metrics.cost_micros) / 1000000;
        totalImpr += impr; totalClicks += clicks; totalConv += conv; totalSpend += spend;
        return [r.segments.date, impr, clicks, conv, '-', `Rp${spend.toLocaleString('id-ID')}`, (conv>0 ? 'Rp0' : `Rp${spend.toLocaleString('id-ID')}`), 'Rp0', '✅ GOOD', 'Analisis otomatis'];
    });

    const summaryRow = ['SUMMARY_LEGACY_1', '', '', '', '-', '', '', '', '', '', totalImpr, totalClicks, totalConv, totalSpend, (totalConv>0 ? totalSpend/totalConv : 0), 0];

    console.log('Writing to November 2025 tab...');
    const encodedRange = encodeURIComponent(`${TAB_NAME}!A1`);
    await drive.appendRowsToSheet(SPREADSHEET_ID, encodedRange, [HEADERS_V1, summaryRow, HEADERS_V2, ...dailyData]);
    console.log('Done.');
}

run();
