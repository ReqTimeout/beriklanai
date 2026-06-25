#!/usr/bin/env node
/**
 * Fix BestProperty March date formatting to consistent DD/MM/YYYY
 */
const { GoogleDriveClient } = require('./middleware/skill-bridge');
require('dotenv').config({ override: true });

const drive = new GoogleDriveClient();
const SHEET_ID = '1FSquEs3bVv4Ba95T5eZvQNyrSHz3R7zo1Qzpo5jeSRg';
const TAB_NAME = 'Google Ads_March_2026';

async function main() {
  console.log(`[date-fixer] Fixing March date format to DD/MM/YYYY...`);
  
  try {
    // Read current sheet
    const range = encodeURIComponent(`${TAB_NAME}!A1:Q32`);
    const res = await drive.call('google-sheets', `v4/spreadsheets/${SHEET_ID}/values/${range}`, 'GET');
    const rows = res.values || [];
    
    // Fix date formatting on data rows (rows 1+)
    for (let i = 1; i < rows.length; i++) {
      const dateStr = rows[i][0];
      if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        // Convert YYYY-MM-DD to DD/MM/YYYY
        const [y, m, d] = dateStr.split('-');
        rows[i][0] = `${d}/${m}/${y}`;
        console.log(`  Row ${i}: ${dateStr} → ${rows[i][0]}`);
      }
    }
    
    // Write back fixed dates
    console.log(`\n[date-fixer] Writing corrected dates back to sheet...`);
    await drive.call('google-sheets', `v4/spreadsheets/${SHEET_ID}/values/${range}:clear`, 'POST', {});
    
    const paramRange = `${range}?valueInputOption=RAW`;
    const updateReq = {
      values: rows,
      majorDimension: 'ROWS',
    };
    const writeRes = await drive.call('google-sheets', `v4/spreadsheets/${SHEET_ID}/values/${paramRange}`, 'PUT', updateReq);
    
    console.log(`[date-fixer] ✅ Updated ${writeRes.updatedRows || rows.length} rows`);
    console.log(`[date-fixer] ✅ Done!`);
  } catch (err) {
    console.error(`[date-fixer] ❌ Error:`, err.stack || err);
    process.exit(1);
  }
}

main();
