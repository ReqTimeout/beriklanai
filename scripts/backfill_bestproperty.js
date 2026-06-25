const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();
const adsApi = new GoogleAdsApi();

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';

const HEADERS = [
    'Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager', 'TOTAL IMPR', 'TOTAL CLICKS', 'TOTAL CONV', 
    'TOTAL SPEND', 'OVERALL CPA', 'TOTAL WASTE'
];

function getMonthName(date) {
    return date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

async function fetchAndWrite() {
    console.log('Fetching data...');
    const query = `
        SELECT segments.date, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
        FROM campaign
        WHERE segments.date BETWEEN '2025-11-01' AND '2026-03-31'
    `;
    const response = await adsApi.query(CUSTOMER_ID, query);
    const rows = Array.isArray(response) ? response : (response?.results || []);

    const grouped = {};
    rows.forEach(row => {
        const d = new Date(row.campaign?.date || row.segments?.date);
        const month = getMonthName(d);
        if (!grouped[month]) grouped[month] = [];
        // Add logic to calculate metrics, then rowValues
        grouped[month].push([
            d.toLocaleDateString('id-ID'),
            row.metrics.impressions,
            row.metrics.clicks,
            row.metrics.conversions,
            '-',
            row.metrics.cost_micros / 1000000,
            0, 0, 'HEALTHY', 'Analisis otomatis', 0, 0, 0, 0, 0, 0
        ]);
    });

    for (const [month, data] of Object.entries(grouped)) {
        console.log(`Writing to tab: ${month}`);
        const tabName = month; // Keep title as is
        const encodedRange = encodeURIComponent(`'${month}'!A1`);
        try {
            await drive.addSheet(SPREADSHEET_ID, month);
        } catch (e) { /* Tab might exist */ }
        
        await drive.appendRowsToSheet(SPREADSHEET_ID, encodedRange, [HEADERS, ...data]);
    }
    console.log('Done.');
}

fetchAndWrite();
