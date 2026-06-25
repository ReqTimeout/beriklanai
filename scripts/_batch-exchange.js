#!/usr/bin/env node
/**
 * Batch exchange OAuth codes for refresh tokens + auto-detect scope
 * Usage: node scripts/_batch-exchange.js code1 code2 ...
 */
require('dotenv').config();
const { google } = require('googleapis');

const CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_ADS_CLIENT_SECRET;
const REDIRECT_URI = 'urn:ietf:wg:oauth:2.0:oob';

const SCOPE_TO_ENV = {
  'https://www.googleapis.com/auth/adwords': 'GOOGLE_ADS_REFRESH_TOKEN',
  'https://www.googleapis.com/auth/analytics.readonly': 'GOOGLE_ANALYTICS_REFRESH_TOKEN',
  'https://www.googleapis.com/auth/webmasters.readonly': 'GSC_REFRESH_TOKEN',
  'https://www.googleapis.com/auth/drive': 'GOOGLE_DRIVE_REFRESH_TOKEN',
};

const SCOPE_TO_LABEL = {
  'https://www.googleapis.com/auth/adwords': 'google_ads',
  'https://www.googleapis.com/auth/analytics.readonly': 'ga4',
  'https://www.googleapis.com/auth/webmasters.readonly': 'gsc',
  'https://www.googleapis.com/auth/drive': 'drive',
};

async function main() {
  const codes = process.argv.slice(2);
  if (codes.length === 0) {
    console.error('Usage: node scripts/_batch-exchange.js <code1> <code2> ...');
    process.exit(1);
  }
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('Missing GOOGLE_ADS_CLIENT_ID or GOOGLE_ADS_CLIENT_SECRET in .env');
    process.exit(1);
  }

  const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);
  const fs = require('fs');
  const envPath = '/root/.openclaw/workspace/.env';
  let envContent = fs.readFileSync(envPath, 'utf8');

  console.log(`\nProcessing ${codes.length} authorization code(s)...\n`);
  const results = [];
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    try {
      const { tokens } = await oauth2Client.getToken(code);
      const scope = tokens.scope || '';
      const matchedScope = Object.keys(SCOPE_TO_ENV).find(s => scope.includes(s));
      const label = matchedScope ? SCOPE_TO_LABEL[matchedScope] : 'unknown';
      const envVar = matchedScope ? SCOPE_TO_ENV[matchedScope] : null;

      console.log(`[${i + 1}/${codes.length}] Code ${code.slice(0, 15)}... → scope: ${label}`);
      console.log(`    refresh_token: ${tokens.refresh_token ? tokens.refresh_token.slice(0, 25) + '...' : 'MISSING'}`);
      console.log(`    scope: ${scope}`);
      console.log(`    env var: ${envVar || 'N/A'}`);

      if (tokens.refresh_token && envVar) {
        const envLine = `${envVar}=${tokens.refresh_token}`;
        if (envContent.includes(`${envVar}=`)) {
          // Replace existing line
          const regex = new RegExp(`^${envVar}=.*$`, 'm');
          envContent = envContent.replace(regex, envLine);
          console.log(`    ✅ Updated ${envVar} in .env (replaced existing)`);
        } else {
          envContent += `\n${envLine}\n`;
          console.log(`    ✅ Appended ${envVar} to .env`);
        }
        results.push({ label, envVar, success: true });
      } else {
        results.push({ label, envVar, success: false, reason: !tokens.refresh_token ? 'no_refresh_token' : 'unknown_scope' });
      }
    } catch (err) {
      console.log(`[${i + 1}/${codes.length}] Code ${code.slice(0, 15)}... → ❌ FAILED`);
      console.log(`    Error: ${err.message}`);
      if (err.response?.data) console.log(`    API: ${JSON.stringify(err.response.data)}`);
      results.push({ label: 'unknown', success: false, reason: err.message });
    }
    console.log('');
  }

  // Backup + write
  fs.writeFileSync(envPath + '.bak-pre-oauth-' + Date.now(), fs.readFileSync(envPath));
  fs.writeFileSync(envPath, envContent);
  fs.chmodSync(envPath, 0o600);
  console.log(`\n✅ .env updated. Backup saved as .env.bak-pre-oauth-<timestamp>`);
  console.log('\n=== Summary ===');
  results.forEach((r, i) => {
    console.log(`  [${i + 1}] ${r.label}: ${r.success ? '✅' : '❌'} ${r.reason || ''}`);
  });
}

main();
