const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();
const adsApi = new GoogleAdsApi();
const fs = require('fs');

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const CUSTOMER_ID = '4081527631';

const HEADERS = [
    'Tanggal', 'Campaign', 'Tayangan', 'Klik', 'Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 'Analisis Manager'
];

async function fetchAndWrite() {
    console.log('Fetching all available data...');
    // Broad query to get all data to find active ranges
    const query = `
        SELECT segments.date, campaign.name, metrics.impressions, metrics.clicks, metrics.conversions, metrics.cost_micros
        FROM campaign
        ORDER BY segments.date ASC
    `;
    const response = await adsApi.query(CUSTOMER_ID, query);
    const rows = response.results || [];
    
    if (rows.length === 0) {
        console.log('No data found for this Customer ID.');
        return;
    }

    const grouped = {};
    rows.forEach(r => {
        const d = new Date(r.segments.date);
        const monthLabel = d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
        const tabName = `Ads_Log_${monthLabel.replace(' ', '_')}`;
        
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
            (conv === 0 && spend > 50000 ? '🚨 BAD (Waste)' : '✅ GOOD'),
            'Analisis otomatis'
        ]);
    });

    for (const [tabName, data] of Object.entries(grouped)) {
        console.log(`Writing to tab: ${tabName}`);
        try {
            await drive.addSheet(SPREADSHEET_ID, tabName);
        } catch (e) { /* Tab exists */ }
        
        const encodedRange = encodeURIComponent(`'${tabName}'!A1`);
        await drive.appendRowsToSheet(SPREADSHEET_ID, encodedRange, data);
    }
    console.log('Done.');
}

fetchAndWrite().catch(console.error);
