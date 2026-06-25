require('dotenv').config();
const axios = require('axios');
const qs = require('querystring');
const fs = require('fs');
const path = require('path');
const BetterSqlite = require('better-sqlite3');

const WORKSPACE_ROOT = '/root/.openclaw/workspace';
const ENV_PATH = path.join(WORKSPACE_ROOT, '.env');
const DB_PATH = path.join(WORKSPACE_ROOT, 'agency.db');
const CLIENT_ID = process.env.GOOGLE_OAUTH_CLIENT_ID || process.env.GOOGLE_ADS_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_OAUTH_CLIENT_SECRET || process.env.GOOGLE_ADS_CLIENT_SECRET || '';
const REDIRECT_URI = process.env.GOOGLE_OAUTH_REDIRECT_URI || 'http://localhost';

function upsertEnvValue(envText, key, value) {
  const line = `${key}=${value}`;
  const matcher = new RegExp(`^${key}=.*$`, 'm');
  if (matcher.test(envText)) {
    return envText.replace(matcher, line);
  }
  return `${String(envText || '').replace(/\s*$/, '')}\n${line}\n`;
}

function parseClientIds(raw) {
  return [...new Set(String(raw || '').split(',').map((value) => value.trim()).filter(Boolean))];
}

function getBootstrapInputs() {
  return {
    googleAdsRefreshToken: String(process.env.BOOTSTRAP_GOOGLE_ADS_REFRESH_TOKEN || '').trim(),
    ga4AuthCode: String(process.env.BOOTSTRAP_GA4_AUTH_CODE || '').trim(),
    gscAuthCode: String(process.env.BOOTSTRAP_GSC_AUTH_CODE || '').trim(),
    clientIds: parseClientIds(process.env.BOOTSTRAP_CLIENT_IDS),
  };
}

async function exchangeCode(code) {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    throw new Error('Missing GOOGLE_OAUTH_CLIENT_ID/SECRET or GOOGLE_ADS_CLIENT_ID/SECRET');
  }

  try {
    const response = await axios.post('https://oauth2.googleapis.com/token',
      qs.stringify({
        code: code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    return response.data;
  } catch (error) {
    console.error('Error exchanging:', error.response?.data || error.message);
    return null;
  }
}

function markCredentialsValid(db, clientIds, platforms) {
  if (!clientIds.length || !platforms.length) return;

  const stmt = db.prepare(
    `UPDATE client_credentials
     SET is_valid = 1,
         last_checked_at = datetime('now')
     WHERE client_id = ? AND platform = ? AND is_active = 1`
  );

  for (const clientId of clientIds) {
    for (const platform of platforms) {
      stmt.run(clientId, platform);
    }
  }
}

async function main() {
  console.log('Processing OAuth tokens from env inputs...\n');

  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`.env not found: ${ENV_PATH}`);
  }

  const inputs = getBootstrapInputs();
  if (!inputs.googleAdsRefreshToken && !inputs.ga4AuthCode && !inputs.gscAuthCode) {
    throw new Error('Missing bootstrap inputs. Set BOOTSTRAP_GOOGLE_ADS_REFRESH_TOKEN and/or BOOTSTRAP_GA4_AUTH_CODE / BOOTSTRAP_GSC_AUTH_CODE.');
  }

  let env = fs.readFileSync(ENV_PATH, 'utf8');
  const updatedPlatforms = [];

  if (inputs.googleAdsRefreshToken) {
    env = upsertEnvValue(env, 'GOOGLE_ADS_REFRESH_TOKEN', inputs.googleAdsRefreshToken);
    updatedPlatforms.push('google_ads');
    console.log('✅ Google Ads refresh token staged from env');
  }

  if (inputs.ga4AuthCode) {
    console.log('\nExchanging GA4 code...');
    const ga4Result = await exchangeCode(inputs.ga4AuthCode);
    if (ga4Result?.refresh_token) {
      env = upsertEnvValue(env, 'GA4_REFRESH_TOKEN', ga4Result.refresh_token);
      updatedPlatforms.push('ga4');
      console.log('✅ GA4 refresh token saved');
    } else {
      console.log('⚠️  GA4 auth code exchange did not return a refresh token');
    }
  }

  if (inputs.gscAuthCode) {
    console.log('\nExchanging GSC code...');
    const gscResult = await exchangeCode(inputs.gscAuthCode);
    if (gscResult?.refresh_token) {
      env = upsertEnvValue(env, 'GSC_REFRESH_TOKEN', gscResult.refresh_token);
      updatedPlatforms.push('gsc');
      console.log('✅ GSC refresh token saved');
    } else {
      console.log('⚠️  GSC auth code exchange did not return a refresh token');
    }
  }

  fs.writeFileSync(ENV_PATH, env);
  console.log(`\n✅ Saved ${updatedPlatforms.length} credential update(s) to .env`);

  const db = new BetterSqlite(DB_PATH);
  if (inputs.clientIds.length && updatedPlatforms.length) {
    markCredentialsValid(db, inputs.clientIds, updatedPlatforms);
    console.log('✅ Credentials marked valid in database');
  } else {
    console.log('ℹ️  Skipped DB credential update (set BOOTSTRAP_CLIENT_IDS to update client_credentials rows)');
  }

  const credsQuery = inputs.clientIds.length
    ? `SELECT c.nama, cc.platform, cc.is_valid
       FROM client_credentials cc
       JOIN clients c ON cc.client_id = c.client_id
       WHERE cc.is_active = 1 AND cc.client_id IN (${inputs.clientIds.map(() => '?').join(',')})
       ORDER BY c.nama, cc.platform`
    : `SELECT c.nama, cc.platform, cc.is_valid
       FROM client_credentials cc
       JOIN clients c ON cc.client_id = c.client_id
       WHERE cc.is_active = 1
       ORDER BY c.nama, cc.platform`;
  const creds = db.prepare(credsQuery).all(...inputs.clientIds);
  console.log('\n📋 CREDENTIAL STATUS:');
  creds.forEach(r => console.log(`  ${r.is_valid ? '✅' : '❌'} ${r.nama} - ${r.platform}`));
  
  db.close();
  console.log('\n🎉 ALL DONE!');
}

main().catch(console.error);
