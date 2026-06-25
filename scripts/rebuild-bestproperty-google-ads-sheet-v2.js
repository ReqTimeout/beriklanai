const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { runAdsDailyLogBackfill } = require('./ads-monitor');

const drive = new GoogleDriveClient();
const CLIENT_ID = 'client_1774638038094';
const SPREADSHEET_ID = '1FSquEs3bVv4Ba95T5eZvQNyrSHz3R7zo1Qzpo5jeSRg';
const START_DATE = '2025-11-01';
const HEADERS = [
  'Tanggal',
  'Campaign',
  'Tayangan',
  'Klik',
  'Konversi',
  'Keyword Konversi',
  'Ad Spend (Rp)',
  'Waste (Zero Conv)',
  'CPA (Rp)',
  'Status Kesehatan',
  'Analisis Manager',
  'TOTAL IMPR',
  'TOTAL CLICKS',
  'TOTAL CONV',
  'TOTAL SPEND',
  'OVERALL CPA',
  'TOTAL WASTE',
];

function monthTab(date) {
  const month = date.toLocaleString('en-US', { month: 'long', timeZone: 'Asia/Jakarta' });
  const year = date.toLocaleString('en-US', { year: 'numeric', timeZone: 'Asia/Jakarta' });
  return `Google Ads_${month}_${year}`;
}

function buildExpectedTabs(startYmd, endYmd) {
  const tabs = [];
  const cursor = new Date(`${startYmd}T00:00:00Z`);
  const end = new Date(`${endYmd}T00:00:00Z`);
  cursor.setUTCDate(1);
  end.setUTCDate(1);
  while (cursor <= end) {
    tabs.push(monthTab(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return tabs;
}

async function listSheets() {
  const meta = await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}`, 'GET');
  return meta.sheets || [];
}

async function deleteObsoleteTabs(expectedTabs) {
  const sheets = await listSheets();
  const requests = sheets
    .map((sheet) => sheet.properties || {})
    .filter((props) => props.sheetId && !expectedTabs.includes(props.title))
    .map((props) => ({ deleteSheet: { sheetId: props.sheetId } }));

  if (!requests.length) return;
  await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`, 'POST', { requests });
}

async function ensureTabs(expectedTabs) {
  const sheets = await listSheets();
  const titles = new Set(sheets.map((sheet) => sheet.properties?.title).filter(Boolean));
  for (const tab of expectedTabs) {
    if (!titles.has(tab)) {
      await drive.addSheet(SPREADSHEET_ID, tab);
    }
    await drive.updateSheetRange(SPREADSHEET_ID, `${tab}!A1`, [HEADERS]);
  }
}

async function clearTabs(expectedTabs) {
  for (const tab of expectedTabs) {
    const encoded = encodeURIComponent(`${tab}!A2:Q`);
    await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}/values/${encoded}:clear`, 'POST', {});
  }
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);
  const expectedTabs = buildExpectedTabs(START_DATE, today);
  await deleteObsoleteTabs(expectedTabs);
  await ensureTabs(expectedTabs);
  await clearTabs(expectedTabs);
  const result = await runAdsDailyLogBackfill({
    clientId: CLIENT_ID,
    fromDate: START_DATE,
    toDate: today,
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
