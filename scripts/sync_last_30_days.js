const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();
const adsApi = new GoogleAdsApi();
const fs = require('fs');

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';
const TAB = 'Ads_Log_Maret_2026';

const HEADERS = [
    'Tanggal', 'Campaign', 'Tayangan', 'Klik', 'Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager'
];

async function sync() {
    console.log('Fetching recent data...');
    const query = `
        SELECT segments.date, campaign.name, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
        FROM campaign
        WHERE segments.date DURING LAST_30_DAYS
    `;
    const response = await adsApi.query(CUSTOMER_ID, query);
    const rows = response.results || [];
    
    const data = rows.map(r => {
        const spend = Number(r.metrics.cost_micros) / 1000000;
        const conv = Number(r.metrics.conversions);
        return [
            r.segments.date,
            r.campaign.name,
            Number(r.metrics.impressions),
            Number(r.metrics.clicks),
            conv,
            spend,
            (conv === 0 ? spend : 0),
            (conv > 0 ? spend / conv : 0),
            (conv === 0 && spend > 50000 ? '🚨 BAD (Waste)' : '✅ GOOD'),
            'Analisis otomatis'
        ];
    });

    console.log('Writing data...');
    const encodedRange = encodeURIComponent(`'${TAB}'!A2`);
    await drive.appendRowsToSheet(SPREADSHEET_ID, encodedRange, data);
    console.log('Done.');
}

sync().catch(console.error);
