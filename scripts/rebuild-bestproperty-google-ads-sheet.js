const { GoogleAdsApi, GoogleDriveClient } = require('./middleware/skill-bridge');

const adsApi = new GoogleAdsApi();
const drive = new GoogleDriveClient();

const SPREADSHEET_ID = '1FSquEs3bVv4Ba95T5eZvQNyrSHz3R7zo1Qzpo5jeSRg';
const CUSTOMER_ID = '4081527631';
const START_DATE = '2025-11-01';

const HEADERS = [
  'date',
  'campaign_id',
  'campaign_name',
  'status',
  'budget',
  'impressions',
  'clicks',
  'ctr',
  'avg_cpc',
  'cost',
  'spend',
  'conversions',
  'cpa',
  'conv_value',
  'roas',
  'reach',
  'frequency',
  'cpm',
  'cpc',
  'health',
  'snapshot_time',
  'negative_count',
  'top_keywords',
  'search_impression_share',
  'quality_score',
  'ad_set',
  'budget_micros',
];

function monthLabel(dateYmd) {
  const date = new Date(`${dateYmd}T00:00:00Z`);
  const month = date.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const year = date.getUTCFullYear();
  return `Google Ads_${month}_${year}`;
}

function buildMonthTabs(startYmd, endYmd) {
  const tabs = [];
  const cursor = new Date(`${startYmd}T00:00:00Z`);
  const end = new Date(`${endYmd}T00:00:00Z`);
  cursor.setUTCDate(1);
  end.setUTCDate(1);
  while (cursor <= end) {
    tabs.push(monthLabel(cursor.toISOString().slice(0, 10)));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return tabs;
}

function parseNumber(value, scale = 1) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num / scale : 0;
}

function buildHealth(impressions, clicks, conversions, spend) {
  if (impressions === 0) return 'NO TRAFFIC';
  if (spend > 0 && conversions <= 0) return 'BAD';
  if (conversions > 0) return 'GOOD';
  return 'NORMAL';
}

function toRow(row) {
  const metrics = row.metrics || {};
  const campaign = row.campaign || {};
  const dateYmd = row.segments?.date || '';
  const impressions = parseNumber(metrics.impressions);
  const clicks = parseNumber(metrics.clicks);
  const spend = parseNumber(metrics.costMicros ?? metrics.cost_micros, 1000000);
  const conversions = Math.max(
    parseNumber(metrics.conversions),
    parseNumber(metrics.allConversions ?? metrics.all_conversions)
  );
  const ctr = impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;
  const cpc = clicks > 0 ? Math.round(spend / clicks) : 0;
  const cpa = conversions > 0 ? Number((spend / conversions).toFixed(2)) : spend;
  return {
    monthTab: monthLabel(dateYmd),
    values: [
      dateYmd,
      String(campaign.id || ''),
      campaign.name || '',
      campaign.status || 'UNKNOWN',
      0,
      impressions,
      clicks,
      ctr,
      cpc,
      spend,
      spend,
      conversions,
      cpa,
      0,
      0,
      0,
      0,
      0,
      cpc,
      buildHealth(impressions, clicks, conversions, spend),
      `${dateYmd} 23:59:00`,
      0,
      '',
      0,
      0,
      '',
      0,
    ],
  };
}

async function ensureTab(tabName) {
  const meta = await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}`, 'GET');
  const exists = (meta.sheets || []).some((sheet) => sheet.properties?.title === tabName);
  if (!exists) {
    await drive.addSheet(SPREADSHEET_ID, tabName);
  }
  await drive.updateSheetRange(SPREADSHEET_ID, `${tabName}!A1`, [HEADERS]);
}

async function clearAndWriteTab(tabName, rows) {
  await ensureTab(tabName);
  const encoded = encodeURIComponent(`${tabName}!A2:Z`);
  await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}/values/${encoded}:clear`, 'POST', {});
  if (rows.length) {
    await drive.appendRowsToSheet(SPREADSHEET_ID, `${tabName}!A1`, rows);
  }
}

async function deleteObsoleteTabs(keepTitles) {
  const meta = await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}`, 'GET');
  const deletions = (meta.sheets || [])
    .map((sheet) => sheet.properties || {})
    .filter((props) => props.sheetId && !keepTitles.has(props.title))
    .map((props) => ({ deleteSheet: { sheetId: props.sheetId } }));
  if (!deletions.length) return [];
  await drive.call('google-sheets', `v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`, 'POST', { requests: deletions });
  return deletions.map((req) => req.deleteSheet.sheetId);
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);
  const expectedTabs = buildMonthTabs(START_DATE, today);
  const query = `
    SELECT segments.date, campaign.id, campaign.name, campaign.status,
           metrics.impressions, metrics.clicks, metrics.cost_micros,
           metrics.conversions, metrics.all_conversions
    FROM campaign
    WHERE segments.date BETWEEN '${START_DATE}' AND '${today}'
    ORDER BY segments.date ASC
  `;

  const response = await adsApi.query(CUSTOMER_ID, query);
  const rows = Array.isArray(response) ? response : (response?.results || []);
  const monthly = new Map();
  for (const tabName of expectedTabs) {
    monthly.set(tabName, []);
  }

  for (const row of rows) {
    const mapped = toRow(row);
    if (!monthly.has(mapped.monthTab)) monthly.set(mapped.monthTab, []);
    monthly.get(mapped.monthTab).push(mapped.values);
  }

  const keepTitles = new Set();
  for (const tabName of monthly.keys()) keepTitles.add(tabName);
  await deleteObsoleteTabs(keepTitles);

  for (const [tabName, tabRows] of monthly.entries()) {
    await clearAndWriteTab(tabName, tabRows);
    console.log(`Rebuilt ${tabName} with ${tabRows.length} rows`);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});