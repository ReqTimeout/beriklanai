#!/usr/bin/env node
/**
 * Exchange OAuth code for tokens
 * Usage: node scripts/exchange-google-token.js <code>
 */

require('dotenv').config();
const axios = require('axios');
const qs = require('querystring');

const CLIENT_ID = process.env.GOOGLE_ADS_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_ADS_CLIENT_SECRET;
const OAUTH_REDIRECT_URI = process.env.OAUTH_REDIRECT_URI || 'http://localhost';

async function exchangeCode(code, scope) {
  console.log('Exchanging code...\n');
  
  try {
    // Use direct HTTP request to token endpoint
    const response = await axios.post('https://oauth2.googleapis.com/token', 
      qs.stringify({
        code: code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: OAUTH_REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      }
    );

    console.log('✅ SUCCESS! Token obtained.\n');
    console.log('Response:', JSON.stringify(response.data, null, 2));
    
    return response.data;
  } catch (error) {
    console.error('❌ Error:', error.response?.data || error.message);
    return null;
  }
}

async function main() {
  const code = String(process.argv[2] || process.env.BOOTSTRAP_GOOGLE_AUTH_CODE || '').trim();
  
  if (!code) {
    console.log('Usage: node scripts/exchange-google-token.js <code>');
    console.log('Or set BOOTSTRAP_GOOGLE_AUTH_CODE in the environment.');
    console.log('\nExample:');
    console.log('node scripts/exchange-google-token.js <paste-oauth-code-here>');
    process.exit(1);
  }
  
  console.log('Code:', code.substring(0, 50) + '...');
  
  const result = await exchangeCode(code, 'adwords');
  
  if (result) {
    console.log('\n✅ NEXT STEPS:');
    console.log('1. Save the refresh_token securely');
    console.log('2. Update .env with:');
    console.log('   GOOGLE_REFRESH_TOKEN=' + result.refresh_token);
    console.log('\n3. Test with: node scripts/test-ads-api.js');
  }
}

main();
