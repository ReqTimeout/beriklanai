#!/usr/bin/env node
/**
 * Simple OAuth Link Generator
 * Run: node scripts/regenerate-google-token.js
 */

require('dotenv').config();

const { google } = require('googleapis');

const CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_ADS_CLIENT_SECRET;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.log('❌ Missing GOOGLE_ADS_CLIENT_ID or GOOGLE_ADS_CLIENT_SECRET in .env');
  process.exit(1);
}

console.log('\n╔════════════════════════════════════════════════════════════╗');
console.log('║        GOOGLE OAUTH TOKEN REGENERATION                      ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');

console.log('NOTE: If you get "400 Bad Request" error,');
console.log('the OAuth client may not be configured correctly.\n');

console.log('Steps to fix Google OAuth in Cloud Console:');
console.log('1. Go to: https://console.cloud.google.com/apis/credentials');
console.log('2. Find your OAuth 2.0 Client ID');
console.log('3. Add redirect URI: "urn:ietf:wg:oauth:2.0:oob"');
console.log('4. Also add: "http://localhost"\n');

// Create OAuth2 client
const oauth2Client = new google.auth.OAuth2(
  CLIENT_ID,
  CLIENT_SECRET,
  'urn:ietf:wg:oauth:2.0:oob'
);

// Generate URLs for different services
const services = [
  { name: 'Google Ads', scopes: ['https://www.googleapis.com/auth/adwords'] },
  { name: 'GA4 (Analytics)', scopes: ['https://www.googleapis.com/auth/analytics.readonly'] },
  { name: 'Search Console (GSC)', scopes: ['https://www.googleapis.com/auth/webmasters.readonly'] },
  { name: 'Drive/Sheets/Docs', scopes: ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/documents'] },
];

services.forEach((svc, i) => {
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: svc.scopes,
    prompt: 'consent',
  });
  
  console.log(`${i+1}. ${svc.name}:`);
  console.log('   ' + url.substring(0, 80) + '...');
  console.log('');
});

console.log('╔════════════════════════════════════════════════════════════╗');
console.log('║  META ACCESS TOKEN                                         ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');

console.log('Meta Business API:');
console.log('1. Go to: https://developers.facebook.com/apps');
console.log('2. Select your app → Marketing API → Tools');
console.log('3. Get a User Access Token with these permissions:');
console.log('   - ads_management');
console.log('   - ads_read');
console.log('   - business_management');
console.log('   - pages_read_engagement');
console.log('');
console.log('Then save it with:');
console.log('   node scripts/save-meta-token.js <ACCESS_TOKEN>\n');
