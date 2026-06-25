#!/usr/bin/env node
require('dotenv').config();

const BASE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID;
const REDIRECT = 'http://localhost';

const services = [
  { name: 'Google Ads', scope: 'https://www.googleapis.com/auth/adwords' },
  { name: 'GA4 Analytics', scope: 'https://www.googleapis.com/auth/analytics.readonly' },
  { name: 'Search Console GSC', scope: 'https://www.googleapis.com/auth/webmasters.readonly' },
  { name: 'Drive Sheets Docs', scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/documents' }
];

console.log('\n╔════════════════════════════════════════════════════════════╗');
console.log('║        OAUTH LINKS FOR DESKTOP APP                        ║');
console.log('╚════════════════════════════════════════════════════════════╝\n');

console.log('STEPS:');
console.log('1. Copy link below');
console.log('2. Open in browser');
console.log('3. Login & Authorize');
console.log('4. URL will show ?code=XXXX - COPY THE CODE');
console.log('5. Send code to me\n');

console.log('─'.repeat(60));

services.forEach((svc, i) => {
  const url = `${BASE_URL}?client_id=${CLIENT_ID}&redirect_uri=${REDIRECT}&response_type=code&scope=${encodeURIComponent(svc.scope)}&access_type=offline&prompt=consent`;
  console.log(`\n${i+1}. ${svc.name}:`);
  console.log(url);
});

console.log('\n' + '─'.repeat(60));
console.log('\nExample - URL you will see after auth:');
console.log('http://localhost/?code=4/0AXxxxxxxxxxxxxx');
console.log('\nCopy the code after = and send to me\n');
