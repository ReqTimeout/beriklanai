#!/usr/bin/env node
/**
 * Generate OAuth Links for Re-authentication
 * Run: node scripts/generate-oauth-links.js
 */

require('dotenv').config();

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║         GOOGLE OAUTH RE-AUTHENTICATION LINKS               ║');
console.log('╚════════════════════════════════════════════════════════════╝');
console.log('');

// Google Ads OAuth
const GOOGLE_ADS_CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID || 'YOUR_CLIENT_ID';
const GOOGLE_ADS_CLIENT_SECRET = process.env.GOOGLE_ADS_CLIENT_SECRET || 'YOUR_SECRET';
const REDIRECT_URI = 'urn:ietf:wg:oauth:2.0:oob';

const { google } = require('googleapis');

const oauth2Client = new google.auth.OAuth2(
  GOOGLE_ADS_CLIENT_ID,
  GOOGLE_ADS_CLIENT_SECRET,
  REDIRECT_URI
);

// ============================================================
// 1. GOOGLE ADS
// ============================================================
console.log('📊 GOOGLE ADS');
console.log('─'.repeat(60));
const googleAdsAuthUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: ['https://www.googleapis.com/auth/adwords'],
  prompt: 'consent',
});
console.log('1. Open this URL:');
console.log(googleAdsAuthUrl);
console.log('');
console.log('2. After authorizing, copy the code shown');
console.log('3. Run: node scripts/exchange-token.js google_ads <CODE>');
console.log('');

// ============================================================
// 2. GOOGLE ANALYTICS (GA4)
// ============================================================
console.log('📈 GOOGLE ANALYTICS (GA4)');
console.log('─'.repeat(60));
const ga4AuthUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: ['https://www.googleapis.com/auth/analytics.readonly'],
  prompt: 'consent',
});
console.log('1. Open this URL:');
console.log(ga4AuthUrl);
console.log('');
console.log('2. After authorizing, copy the code shown');
console.log('3. Run: node scripts/exchange-token.js ga4 <CODE>');
console.log('');

// ============================================================
// 3. GOOGLE SEARCH CONSOLE (GSC)
// ============================================================
console.log('🔍 GOOGLE SEARCH CONSOLE');
console.log('─'.repeat(60));
const gscAuthUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: ['https://www.googleapis.com/auth/webmasters.readonly'],
  prompt: 'consent',
});
console.log('1. Open this URL:');
console.log(gscAuthUrl);
console.log('');
console.log('2. After authorizing, copy the code shown');
console.log('3. Run: node scripts/exchange-token.js gsc <CODE>');
console.log('');

// ============================================================
// 4. GOOGLE DRIVE
// ============================================================
console.log('📁 GOOGLE DRIVE');
console.log('─'.repeat(60));
const driveAuthUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/documents',
  ],
  prompt: 'consent',
});
console.log('1. Open this URL:');
console.log(driveAuthUrl);
console.log('');
console.log('2. After authorizing, copy the code shown');
console.log('3. Run: node scripts/exchange-token.js drive <CODE>');
console.log('');

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║                    META AUTHENTICATION                       ║');
console.log('╚════════════════════════════════════════════════════════════╝');
console.log('');
console.log('📱 META BUSINESS API');
console.log('─'.repeat(60));
console.log('1. Go to: https://business.facebook.com/settings/system-users');
console.log('2. Select your app and generate a new access token');
console.log('3. Run: node scripts/exchange-token.js meta <TOKEN>');
console.log('');
console.log('Or use Business Manager:');
console.log('https://developers.facebook.com/apps/<APP_ID>/marketing-api/tools/');
console.log('');

// ============================================================
// CLIENT STATUS
// ============================================================
console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║                   CURRENT CREDENTIAL STATUS                 ║');
console.log('╚════════════════════════════════════════════════════════════╝');

const BetterSqlite = require('better-sqlite3');
const db = new BetterSqlite('./agency.db');

const clients = db.prepare(`
  SELECT c.nama, cc.platform, cc.is_valid, cc.last_checked_at
  FROM client_credentials cc
  JOIN clients c ON cc.client_id = c.client_id
  WHERE cc.is_active = 1
  ORDER BY c.nama, cc.platform
`).all();

const status = {
  valid: [],
  invalid: []
};

for (const row of clients) {
  if (row.is_valid) {
    status.valid.push(row);
  } else {
    status.invalid.push(row);
  }
}

console.log('\n🔴 INVALID (need re-auth):');
if (status.invalid.length === 0) {
  console.log('   None - all credentials valid!');
} else {
  status.invalid.forEach(r => {
    console.log(`   ❌ ${r.nama} - ${r.platform} (last checked: ${r.last_checked_at || 'never'})`);
  });
}

console.log('\n🟢 VALID:');
if (status.valid.length === 0) {
  console.log('   None');
} else {
  status.valid.forEach(r => {
    console.log(`   ✅ ${r.nama} - ${r.platform}`);
  });
}

db.close();

console.log('\n============================================================');
console.log('After re-authenticating, run: node scripts/health-audit.js');
console.log('============================================================\n');
