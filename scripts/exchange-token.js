#!/usr/bin/env node
/**
 * Exchange OAuth Authorization Code for Refresh Token
 * Usage:
 *   node scripts/exchange-token.js google_ads <AUTH_CODE>
 *   node scripts/exchange-token.js ga4 <AUTH_CODE>
 *   node scripts/exchange-token.js gsc <AUTH_CODE>
 *   node scripts/exchange-token.js drive <AUTH_CODE>
 */

require('dotenv').config();
const { google } = require('googleapis');
const readline = require('readline');

const SERVICE = process.argv[2];
const AUTH_CODE = process.argv[3];

const SCOPE_MAP = {
  google_ads: { env: 'adwords', label: 'Google Ads' },
  ga4: { env: 'analytics.readonly', label: 'Google Analytics (GA4)' },
  gsc: { env: 'webmasters.readonly', label: 'Google Search Console' },
  drive: { env: 'drive,spreadsheets,documents', label: 'Google Drive' },
};

const ENV_VAR_MAP = {
  google_ads: 'GOOGLE_ADS_REFRESH_TOKEN',
  ga4: 'GOOGLE_ANALYTICS_REFRESH_TOKEN',
  gsc: 'GSC_REFRESH_TOKEN',
  drive: 'GOOGLE_DRIVE_REFRESH_TOKEN',
};

const REDIRECT_URI = 'urn:ietf:wg:oauth:2.0:oob';

async function getCodeInteractively() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question('Paste authorization code: ', ans => { rl.close(); resolve(ans.trim()); }));
}

async function main() {
  if (!SERVICE || !SCOPE_MAP[SERVICE]) {
    console.error('Usage: node scripts/exchange-token.js <service> [code]');
    console.error('Services: google_ads | ga4 | gsc | drive');
    process.exit(1);
  }

  const CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID;
  const CLIENT_SECRET = process.env.GOOGLE_ADS_CLIENT_SECRET;
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('Missing GOOGLE_ADS_CLIENT_ID or GOOGLE_ADS_CLIENT_SECRET in .env');
    process.exit(1);
  }

  const code = AUTH_CODE || await getCodeInteractively();
  if (!code) {
    console.error('No authorization code provided.');
    process.exit(1);
  }

  const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);

  console.log(`\nExchanging code for ${SCOPE_MAP[SERVICE].label} refresh token...\n`);
  try {
    const { tokens } = await oauth2Client.getToken(code);
    if (!tokens.refresh_token) {
      console.error('⚠️  No refresh_token in response. You may need to revoke the app permission first, then re-authorize with prompt=consent.');
      console.error('Response:', JSON.stringify(tokens, null, 2));
      process.exit(2);
    }
    console.log('✅ Refresh token obtained!');
    console.log('─'.repeat(60));
    console.log(tokens.refresh_token);
    console.log('─'.repeat(60));
    console.log(`\nTo save to .env, append this line:\n`);
    console.log(`${ENV_VAR_MAP[SERVICE]}=${tokens.refresh_token}\n`);

    // Auto-append to .env file
    const fs = require('fs');
    const envPath = '/root/.openclaw/workspace/.env';
    const envContent = fs.readFileSync(envPath, 'utf8');
    if (envContent.includes(`${ENV_VAR_MAP[SERVICE]}=`)) {
      console.log(`⚠️  ${ENV_VAR_MAP[SERVICE]} already exists in .env. Update manually if needed.`);
    } else {
      fs.appendFileSync(envPath, `\n${ENV_VAR_MAP[SERVICE]}=${tokens.refresh_token}\n`);
      fs.chmodSync(envPath, 0o600);
      console.log(`✅ Auto-saved to .env (chmod 600)`);
    }
  } catch (err) {
    console.error('❌ Token exchange failed:', err.message);
    if (err.response?.data) console.error(JSON.stringify(err.response.data, null, 2));
    process.exit(3);
  }
}

main();
