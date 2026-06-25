#!/usr/bin/env node
/**
 * Quick fix: Insert complete March 2026 template (01-31) with zero values
 * Format: Exact SOP columns, DD/MM/YYYY dates, correct structure
 */
const { GoogleDriveClient } = require('./middleware/skill-bridge');
require('dotenv').config({ override: true });
const drive = new GoogleDriveClient();

const SHEET_ID = '1FSquEs3bVv4Ba95T5eZvQNyrSHz3R7zo1Qzpo5jeSRg';
const TAB_NAME = 'Google Ads_March_2026';

const HEADERS = [
  'Tanggal',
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

async function main() {
  console.log('[quick-fix] Creating complete March 2026 template with proper format...\n');
  
  const rows = [HEADERS];
  
  // Add all 31 days with zero values
  for (let day = 1; day <= 31; day++) {
    const dateStr = `${String(day).padStart(2, '0')}/03/2026`;
    rows.push([
      dateStr,        // Tanggal (DD/MM/YYYY)
      '0',            // Tayangan
      '0',            // Klik
      '0',            // Konversi
      '-',            // Keyword Konversi
      'Rp 0',         // Ad Spend (Rp)
      'Rp 0',         // Waste (Zero Conv)
      'Rp 0',         // CPA (Rp)
      '🚨 BAD',       // Status Kesehatan
      'No activity yet',  // Analisis Manager
      '0',            // TOTAL IMPR
      '0',            // TOTAL CLICKS
      '0',            // TOTAL CONV
      'Rp 0',         // TOTAL SPEND
      'Rp 0',         // OVERALL CPA
      'Rp 0',         // TOTAL WASTE
    ]);
  }
  
  console.log(`Prepared ${rows.length} rows (1 header + 31 days)`);
  console.log(`Writing to sheet...`);
  
  try {
    const range = encodeURIComponent(`${TAB_NAME}!A1`);
    const writeReq = {
      values: rows,
      majorDimension: 'ROWS',
    };
    
    const res = await drive.call(
      'google-sheets',
      `v4/spreadsheets/${SHEET_ID}/values/${range}?valueInputOption=RAW`,
      'PUT',
      writeReq
    );
    
    console.log(`\n✅ Wrote ${res.updatedRows || rows.length} rows to sheet`);
    console.log(`\n✅ BestProperty March 2026 template created:`);
    console.log(`   - All 31 days: 01/03/2026 - 31/03/2026`);
    console.log(`   - Format: Exact SOP 16 columns`);
    console.log(`   - Initial values: All zeros (no API data due to quota)`);
    console.log(`   - Status: Ready for live updates via ads-patrol every 30min`);
    console.log(`   - Next refresh: data will auto-update from Google Ads when quota resets`);
    
    process.exit(0);
  } catch (err) {
    console.error(`\n❌ Write failed:`, err.message || err);
    process.exit(1);
  }
}

main();
