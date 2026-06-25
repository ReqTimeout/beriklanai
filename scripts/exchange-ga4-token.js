#!/usr/bin/env node
require('dotenv').config();
const axios = require('axios');
const qs = require('querystring');
const fs = require('fs');
const path = require('path');

const CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_ADS_CLIENT_SECRET;
const ENV_PATH = path.resolve(__dirname, '..', '.env');
const OAUTH_REDIRECT_URI = process.env.OAUTH_REDIRECT_URI || 'http://localhost';

function upsertEnvValue(fileText, key, value) {
  const normalized = String(fileText || '');
  const nextLine = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, 'm');

  if (pattern.test(normalized)) {
    return normalized.replace(pattern, nextLine);
  }

  const trimmed = normalized.replace(/\s*$/, '');
  return trimmed ? `${trimmed}\n${nextLine}\n` : `${nextLine}\n`;
}

async function main() {
  const code = String(process.argv[2] || process.env.BOOTSTRAP_GA4_AUTH_CODE || '').trim();

  if (!code) {
    console.log('Usage: node scripts/exchange-ga4-token.js <code>');
    console.log('Or set BOOTSTRAP_GA4_AUTH_CODE in the environment.');
    process.exit(1);
  }
  
  console.log('Exchanging GA4 code...\n');
  
  try {
    const response = await axios.post('https://oauth2.googleapis.com/token', 
      qs.stringify({
        code: code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: OAUTH_REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    console.log('✅ SUCCESS! GA4 Token obtained.\n');
    console.log('refresh_token:', response.data.refresh_token?.substring(0, 30) + '...');
    console.log('access_token:', response.data.access_token?.substring(0, 20) + '...');
    
    // Save to .env
    const currentEnv = fs.existsSync(ENV_PATH)
      ? fs.readFileSync(ENV_PATH, 'utf8')
      : '';
    const nextEnv = upsertEnvValue(currentEnv, 'GA4_REFRESH_TOKEN', response.data.refresh_token);
    fs.writeFileSync(ENV_PATH, nextEnv);
    console.log(`\n✅ Saved GA4_REFRESH_TOKEN to ${ENV_PATH}`);
    
  } catch (error) {
    console.error('❌ Error:', error.response?.data || error.message);
  }
}

main();
