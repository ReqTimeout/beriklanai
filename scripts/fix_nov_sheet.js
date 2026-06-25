const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();
const adsApi = new GoogleAdsApi();
const fs = require('fs');
const { execSync } = require('child_process');

const SPREADSHEET_ID = '1a8mlKTM7iP61LYAcFQ1VT_AsNfjDE2mkVwlGmV1bxUs';
const TAB = 'November 2025';
const CREDENTIALS_PATH = '/root/.openclaw/workspace/config/service_account.json';
const CLI_PATH = '/root/.openclaw/workspace/skills/google-sheets-api/scripts/sheets-cli.js';

const HEADERS_V1 = [
    'Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager', 'TOTAL IMPR', 'TOTAL CLICKS', 'TOTAL CONV', 
    'TOTAL SPEND', 'OVERALL CPA', 'TOTAL WASTE'
];

const SUMMARY_ROW = [
    'SUMMARY_LEGACY_1', '', '', '', '-', '', '', '', '', '', 
    33915, 1561, 45, 3270912, 72687, 569856
];

const HEADERS_V2 = [
    'Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 
    'Ad Spend (Rp)', 'Waste (Zero Conv)', 'CPA (Rp)', 'Status Kesehatan', 
    'Analisis Manager'
];

const dailyData = [
    ["2025-11-01", 32, 3, 0, "-", 1506, 1506, 0, "🚨 BAD (Waste)", "💸 Budget terbakar."],
    ["2025-11-02", 68, 6, 1, "list property", 24133, 0, 24133, "✅ GOOD", "✅ Performa stabil."],
    ["2025-11-03", 430, 24, 2, "malaysia property", 99839, 0, 49919, "✅ GOOD", "⚠️ CPA Mahal."],
    ["2025-11-04", 1173, 53, 0, "-", 98879, 98879, 0, "🚨 BAD (Waste)", "💸 Budget terbakar."],
    ["2025-11-05", 371, 17, 0, "-", 62385, 62385, 0, "🚨 BAD (Waste)", "💸 Budget terbakar."],
    ["2025-11-06", 3685, 75, 2, "free rental", 126808, 0, 63404, "✅ GOOD", "⚠️ CPA Mahal."],
    ["2025-11-07", 4125, 93, 1, "free rental", 91416, 0, 68562, "✅ GOOD", "⚠️ CPA Mahal."]
];

async function run() {
    const payload = [
        HEADERS_V1,
        SUMMARY_ROW,
        [...HEADERS_V2, ...Array(6).fill('')],
        ...dailyData.map(row => [...row, ...Array(6).fill('')])
    ];

    fs.writeFileSync('clean_data.json', JSON.stringify(payload));
    
    console.log('Writing clean payload to Sheet...');
    
    // Using append because clear + write is tricky with CLI tool
    execSync(`export GOOGLE_SERVICE_ACCOUNT_KEY=${CREDENTIALS_PATH} && node ${CLI_PATH} append ${SPREADSHEET_ID} "'${TAB}'!A1" @clean_data.json`, { stdio: 'inherit' });
    console.log('Done.');
}

run();
