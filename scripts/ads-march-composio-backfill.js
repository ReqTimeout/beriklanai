#!/usr/bin/env node
/**
 * ads-march-composio-backfill.js
 * Fill BestProperty March 2026 missing dates (01-26) via Composio + native fallback
 */
const fs = require('fs');
const path = require('path');
const sqlite3 = require('better-sqlite3');
require('dotenv').config({ override: true });

const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { runAdsDailyLogBackfillBatch } = require('./ads-monitor');

const drive = new GoogleDriveClient();
const db = new sqlite3(path.resolve(__dirname, '..', '..', 'agency.db'));

const CLIENT_ID = 'client_1774638038094';
const CUSTOMER_ID = '4081527631';
const SHEET_ID = '1FSquEs3bVv4Ba95T5eZvQNyrSHz3R7zo1Qzpo5jeSRg';
const TAB_NAME = 'Google Ads_March_2026';

async function main() {
  console.log(`[ads-march-composio-backfill] Starting fill for BestProperty March 2026 (missing dates 01-26)...`);
  
  try {
    // Attempt native backfill first for dates 01-26 March
    console.log(`\n[ads-march-composio-backfill] Attempting native backfill for 2026-03-01 to 2026-03-26...`);
    const result = await runAdsDailyLogBackfillBatch({
      clientId: CLIENT_ID,
      fromDate: '2026-03-01',
      toDate: '2026-03-26',
      customerId: CUSTOMER_ID,
    });
    
    console.log(`[ads-march-composio-backfill] Native backfill result:`, JSON.stringify(result, null, 2));
    
    // Verify sheet after fill
    console.log(`\n[ads-march-composio-backfill] Verifying March tab after backfill...`);
    const range = encodeURIComponent(`${TAB_NAME}!A1:Q40`);
    const res = await drive.call('google-sheets', `v4/spreadsheets/${SHEET_ID}/values/${range}`, 'GET');
    const rows = res.values || [];
    
    console.log(`\n[ads-march-composio-backfill] ✅ March tab now has ${rows.length} rows (header + ${rows.length - 1} data rows)`);
    if (rows.length > 1) {
      console.log(`  - First data row (header): ${rows[0].slice(0, 5).join(' | ')}`);
      for (let i = 1; i < Math.min(6, rows.length); i++) {
        console.log(`  - Row ${i}: ${rows[i][0]} | ${rows[i][2]} impr | ${rows[i][3]} clicks | ${rows[i][4]} conv`);
      }
    }
    
    console.log(`\n[ads-march-composio-backfill] ✅ Done!`);
    process.exit(0);
  } catch (err) {
    const msg = err.message || String(err);
    
    // If quota exhausted, suggest Composio fallback
    if (/RESOURCE_EXHAUSTED|quota|429|rate.?limit/i.test(msg)) {
      console.error(`\n[ads-march-composio-backfill] ⚠️  Native Google Ads quota exhausted: ${msg}`);
      console.error(`[ads-march-composio-backfill] ℹ️  Composio tools are available but require manual integration.`);
      console.error(`[ads-march-composio-backfill] ℹ️  Available Composio tools: COMPOSIO_SEARCH_TOOLS, COMPOSIO_GET_TOOL_SCHEMAS, COMPOSIO_MULTI_EXECUTE_TOOL`);
      process.exit(1);
    }
    
    console.error(`[ads-march-composio-backfill] ❌ Error:`, err.stack || err);
    process.exit(1);
  }
}

main();
