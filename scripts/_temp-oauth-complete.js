// 5-menit OAuth completion script
// Usage: node scripts/_temp-oauth-complete.js <NEW_CLIENT_SECRET> <AUTH_CODE>
require('dotenv').config();
const fs = require('fs');
const { google } = require('google-ads-api'); // Try first, fallback below
const https = require('https');

const NEW_SECRET = process.argv[2];
const AUTH_CODE = process.argv[3];

if (!NEW_SECRET || !AUTH_CODE) {
  console.error('Usage: node scripts/_temp-oauth-complete.js <NEW_CLIENT_SECRET> <AUTH_CODE>');
  process.exit(1);
}

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID';
const REDIRECT_URI = 'urn:ietf:wg:oauth:2.0:oob';

async function main() {
  // Exchange code for tokens
  console.log('[1/3] Exchanging auth code for tokens...');
  const postData = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: NEW_SECRET,
    code: AUTH_CODE,
    grant_type: 'authorization_code',
    redirect_uri: REDIRECT_URI
  }).toString();
  
  const tokens = await new Promise((resolve, reject) => {
    const req = https.request({
      host: 'oauth2.googleapis.com',
      path: '/token',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': postData.length
      }
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try { resolve(JSON.parse(d)); } catch(e) { reject(new Error('Bad response: ' + d)); }
      });
    });
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
  
  if (tokens.error) {
    console.error('❌ Token exchange failed:', tokens.error_description || tokens.error);
    process.exit(1);
  }
  
  console.log('✅ Got tokens!');
  console.log('  - access_token:', tokens.access_token?.substring(0, 30) + '...');
  console.log('  - refresh_token:', tokens.refresh_token?.substring(0, 30) + '...');
  console.log('  - expires_in:', tokens.expires_in, 'sec');
  console.log('  - scope:', tokens.scope);
  
  // Update .env
  console.log('\n[2/3] Updating .env...');
  const envPath = '/root/.openclaw/workspace/.env';
  const envBackup = envPath + `.backup-pre-fix-${Date.now()}`;
  fs.copyFileSync(envPath, envBackup);
  console.log('  Backup:', envBackup);
  
  let envContent = fs.readFileSync(envPath, 'utf8');
  
  // Update CLIENT_SECRET
  envContent = envContent.replace(
    /^GOOGLE_ADS_CLIENT_SECRET=.*$/m,
    `GOOGLE_ADS_CLIENT_SECRET=${NEW_SECRET}`
  );
  
  // Update REFRESH_TOKEN
  envContent = envContent.replace(
    /^GOOGLE_ADS_REFRESH_TOKEN=.*$/m,
    `GOOGLE_ADS_REFRESH_TOKEN=${tokens.refresh_token}`
  );
  
  // Also update generic GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN
  envContent = envContent.replace(
    /^GOOGLE_CLIENT_SECRET=.*$/m,
    `GOOGLE_CLIENT_SECRET=${NEW_SECRET}`
  );
  envContent = envContent.replace(
    /^GOOGLE_REFRESH_TOKEN=.*$/m,
    `GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`
  );
  
  fs.writeFileSync(envPath, envContent);
  console.log('  ✅ .env updated');
  
  // Test with Google Ads API
  console.log('\n[3/3] Testing Google Ads API access...');
  try {
    const { GoogleAdsApi } = require('google-ads-api');
    const client = new GoogleAdsApi({
      client_id: CLIENT_ID,
      client_secret: NEW_SECRET,
      developer_token: 'qalXWdK_GX1wrJ4MsKYjtQ',
      login_customer_id: '9678844213',
    });
    const customer = client.Customer({
      customer_id: '9678844213',
      refresh_token: tokens.refresh_token,
    });
    const result = await customer.query('SELECT customer.id, customer.descriptive_name FROM customer LIMIT 1');
    console.log('✅ API test PASSED!');
    console.log('  Result:', JSON.stringify(result, null, 2).substring(0, 500));
  } catch (e) {
    console.error('❌ API test failed:', e.message);
    if (e.errors) console.error('  Details:', JSON.stringify(e.errors, null, 2));
    console.log('\n⚠️  .env sudah diupdate. Cek error di atas — biasanya project scope atau API belum di-enable.');
  }
  
  console.log('\n=== DONE ===');
  console.log('Token expiry: ~1 hour. Refresh token valid until revoked.');
}

main().catch(e => { console.error('Fatal:', e.message); console.error(e.stack); process.exit(1); });
