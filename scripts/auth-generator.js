const { google } = require('googleapis');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');

// ===== Parse CLI arguments =====
// Usage:
//   node auth-generator.js                           → global token (simpan ke .env)
//   node auth-generator.js --client <client_id>      → per-client token
//   node auth-generator.js --client <client_id> --platform google_ads --account-id 1234567890
//   node auth-generator.js --list                    → list semua client + credentials
//   node auth-generator.js --check                   → cek validitas semua token

const args = process.argv.slice(2);
const flags = {};
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) {
    const key = args[i].slice(2);
    flags[key] = (args[i + 1] && !args[i + 1].startsWith('--')) ? args[i + 1] : true;
    if (flags[key] !== true) i++;
  }
}

// ===== DB helpers =====
function openDb() {
  return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}
function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
  });
}
function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { err ? reject(err) : resolve(this); });
  });
}
function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
  });
}

// ===== Load OAuth config =====
const secrets = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'config/client_secret.json'), 'utf8'));
const { client_id, client_secret, redirect_uris } = secrets.installed;

function createOAuthClient(customClientId, customSecret) {
  return new google.auth.OAuth2(
    customClientId || client_id,
    customSecret || client_secret,
    redirect_uris[0]
  );
}

// ===== Scope mapping per platform =====
const PLATFORM_SCOPES = {
  google_ads: ['https://www.googleapis.com/auth/adwords'],
  ga4: ['https://www.googleapis.com/auth/analytics.readonly'],
  gsc: ['https://www.googleapis.com/auth/webmasters.readonly'],
  all: [
    'https://www.googleapis.com/auth/adwords',
    'https://www.googleapis.com/auth/analytics.readonly',
    'https://www.googleapis.com/auth/webmasters.readonly',
  ],
};

// ===== --list: show all clients + credentials =====
async function listCredentials() {
  const db = openDb();
  const clients = await dbAll(db, 'SELECT client_id, nama, domain, status FROM clients ORDER BY nama');
  const creds = await dbAll(db, 'SELECT * FROM client_credentials ORDER BY client_id, platform');
  
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║              CREDENTIAL STATUS PER CLIENT                   ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  
  for (const c of clients) {
    const clientCreds = creds.filter(cr => cr.client_id === c.client_id);
    console.log(`\n  📋 ${c.nama} (${c.domain}) [${c.status}]`);
    console.log(`     ID: ${c.client_id}`);
    if (clientCreds.length === 0) {
      console.log('     ⚠️  Belum ada credential tercatat');
    }
    for (const cr of clientCreds) {
      const status = cr.is_active 
        ? (cr.is_valid ? '🟢 AKTIF & VALID' : '🟡 AKTIF, belum divalidasi') 
        : '🔴 NONAKTIF';
      const hasToken = cr.refresh_token ? '🔑 Token tersimpan' : '⚠️ Pakai global token';
      console.log(`     ${cr.platform.padEnd(12)} | ${cr.account_id || '-'} | ${status} | ${hasToken}`);
      if (cr.last_error) console.log(`                  └─ Error: ${cr.last_error}`);
    }
  }
  console.log('\n╚══════════════════════════════════════════════════════════════╝\n');
  db.close();
}

// ===== --check: validate all tokens =====
async function checkAllCredentials() {
  const db = openDb();
  const creds = await dbAll(db, `
    SELECT cc.*, c.nama 
    FROM client_credentials cc
    JOIN clients c ON c.client_id = cc.client_id
    WHERE cc.is_active = 1
  `);
  
  // Load .env for fallback tokens
  require('dotenv').config({ path: path.join(WORKSPACE, '.env') });
  
  console.log(`\n🔍 Memvalidasi ${creds.length} credential aktif...\n`);
  
  for (const cr of creds) {
    const refreshToken = cr.refresh_token || getGlobalToken(cr.platform);
    const oauthId = cr.client_oauth_id || client_id;
    const oauthSecret = cr.client_oauth_secret || client_secret;
    
    if (!refreshToken) {
      await dbRun(db, `UPDATE client_credentials SET is_valid = 0, last_error = ?, last_checked_at = datetime('now') WHERE id = ?`,
        ['Tidak ada refresh token (global maupun per-client)', cr.id]);
      console.log(`  ❌ ${cr.nama} | ${cr.platform} | ${cr.account_id} → Tidak ada token`);
      continue;
    }
    
    try {
      const oauth = createOAuthClient(oauthId, oauthSecret);
      oauth.setCredentials({ refresh_token: refreshToken });
      const { token } = await oauth.getAccessToken();
      
      if (token) {
        await dbRun(db, `UPDATE client_credentials SET is_valid = 1, last_error = NULL, last_checked_at = datetime('now') WHERE id = ?`, [cr.id]);
        console.log(`  ✅ ${cr.nama} | ${cr.platform} | ${cr.account_id} → Token valid`);
      } else {
        throw new Error('No access token returned');
      }
    } catch (err) {
      const errMsg = (err.message || '').slice(0, 200);
      await dbRun(db, `UPDATE client_credentials SET is_valid = 0, last_error = ?, last_checked_at = datetime('now') WHERE id = ?`,
        [errMsg, cr.id]);
      console.log(`  ❌ ${cr.nama} | ${cr.platform} | ${cr.account_id} → ${errMsg}`);
    }
  }
  
  console.log('\n✅ Selesai. Hasil disimpan ke database.\n');
  db.close();
}

function getGlobalToken(platform) {
  switch (platform) {
    case 'google_ads': return process.env.GOOGLE_ADS_REFRESH_TOKEN;
    case 'ga4': return process.env.GOOGLE_REFRESH_TOKEN;
    case 'gsc': return process.env.GOOGLE_REFRESH_TOKEN;
    default: return null;
  }
}

// ===== Generate token flow =====
async function generateToken() {
  const clientId = flags.client;
  const platform = flags.platform || 'all';
  const accountId = flags['account-id'];
  
  const scopes = PLATFORM_SCOPES[platform] || PLATFORM_SCOPES.all;
  const oAuth2Client = createOAuthClient();
  
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: scopes,
  });
  
  if (clientId) {
    const db = openDb();
    const client = await dbGet(db, 'SELECT nama, domain FROM clients WHERE client_id = ?', [clientId]);
    if (!client) {
      console.log(`\n❌ Client "${clientId}" tidak ditemukan di database.`);
      console.log('Gunakan --list untuk melihat daftar client.\n');
      db.close();
      process.exit(1);
    }
    console.log(`\n🔐 Generate token untuk: ${client.nama} (${client.domain})`);
    console.log(`   Platform: ${platform}`);
    if (accountId) console.log(`   Account ID: ${accountId}`);
    db.close();
  } else {
    console.log('\n🔐 Generate GLOBAL token (akan disimpan ke .env)');
    console.log(`   Scope: ${platform}`);
  }
  
  console.log('\n1. Buka link ini di browser Anda:');
  console.log(`\n   ${authUrl}\n`);
  console.log('2. Login dengan akun Google yang memiliki akses ke layanan tersebut.');
  console.log('3. Copy code dari URL browser, paste di bawah ini:\n');
  
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Masukkan code: ', async (code) => {
    try {
      const { tokens } = await oAuth2Client.getToken(code);
      const refreshToken = tokens.refresh_token;
      
      if (!refreshToken) {
        console.log('\n⚠️  Google tidak mengembalikan refresh_token.');
        console.log('Kemungkinan akun ini sudah pernah diotorisasi sebelumnya.');
        console.log('Coba revoke akses di https://myaccount.google.com/permissions lalu ulangi.\n');
        process.exit(1);
      }
      
      if (clientId) {
        // Save per-client
        const db = openDb();
        const existing = await dbGet(db, 
          'SELECT id FROM client_credentials WHERE client_id = ? AND platform = ? AND (account_id = ? OR (account_id IS NULL AND ? IS NULL))',
          [clientId, platform === 'all' ? 'google_ads' : platform, accountId, accountId]
        );
        
        if (platform === 'all') {
          // Save for all Google platforms
          for (const p of ['google_ads', 'ga4', 'gsc']) {
            const accId = p === 'google_ads' ? accountId : null;
            await dbRun(db, `
              INSERT INTO client_credentials (client_id, platform, account_id, refresh_token, is_active, is_valid, updated_at)
              VALUES (?, ?, ?, ?, 1, 0, datetime('now'))
              ON CONFLICT(client_id, platform, account_id) DO UPDATE SET
                refresh_token = excluded.refresh_token,
                is_valid = 0,
                updated_at = datetime('now')
            `, [clientId, p, accId, refreshToken]);
          }
          console.log(`\n✅ Token disimpan untuk semua platform Google (client: ${clientId})`);
        } else {
          await dbRun(db, `
            INSERT INTO client_credentials (client_id, platform, account_id, refresh_token, is_active, is_valid, updated_at)
            VALUES (?, ?, ?, ?, 1, 0, datetime('now'))
            ON CONFLICT(client_id, platform, account_id) DO UPDATE SET
              refresh_token = excluded.refresh_token,
              is_valid = 0,
              updated_at = datetime('now')
          `, [clientId, platform, accountId, refreshToken]);
          console.log(`\n✅ Token disimpan untuk ${platform} (client: ${clientId})`);
        }
        
        db.close();
      } else {
        // Global mode — save to .env
        console.log('\n--- SUPER TOKEN (Refresh Token) ---');
        console.log(refreshToken);
        console.log('-----------------------------------');
        console.log('Simpan kode di atas ke .env sebagai GOOGLE_ADS_REFRESH_TOKEN atau GOOGLE_REFRESH_TOKEN.');
      }
      
      console.log('\nJalankan --check untuk validasi: node scripts/auth-generator.js --check\n');
      process.exit();
    } catch (err) {
      console.log('\n❌ Gagal generate token:', err.message);
      process.exit(1);
    }
  });
}

// ===== Main =====
(async () => {
  if (flags.list) return listCredentials();
  if (flags.check) return checkAllCredentials();
  return generateToken();
})();
