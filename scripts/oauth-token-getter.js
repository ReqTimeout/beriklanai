const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const http = require('http');
const url = require('url');

// Load client_secret.json (sumber credentials yang benar)
const secret = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/client_secret.json'), 'utf8'));
const CLIENT_ID = secret.installed.client_id;
const CLIENT_SECRET = secret.installed.client_secret;
const REDIRECT_URI = 'http://localhost'; // Sesuai konfigurasi di Google Cloud Console
const OAUTH_PORT = 8749;

// Scopes lengkap untuk Google Ads API
const SCOPES = [
  'https://www.googleapis.com/auth/adwords',
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters',
  'https://www.googleapis.com/auth/drive.readonly'
];

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('❌ Client credentials not found in config/client_secret.json');
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);

// Generate auth URL
const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: SCOPES,
  prompt: 'consent',
});

console.log('='.repeat(70));
console.log('🔐 GOOGLE OAUTH TOKEN GENERATOR');
console.log('='.repeat(70));
console.log('\n📋 BUKA LINK INI DI BROWSER:\n');
console.log(authUrl);
console.log('\n⏳ Setelah login, copy FULL URL callback (diawali http://localhost) paste di sini\n');

// Server untuk menangkap callback
const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = url.parse(req.url, true);
    const code = parsedUrl.query.code;
    
    if (code) {
      const { tokens } = await oauth2Client.getToken(code);
      
      console.log('\n' + '='.repeat(70));
      console.log('✅ TOKEN BERHASIL DIPEROLEH!');
      console.log('='.repeat(70));
      console.log('\n📋 REFRESH TOKEN:');
      console.log(tokens.refresh_token);
      console.log('\n📋 COMMAND UNTUK UPDATE .env:');
      console.log(`GOOGLE_ADS_REFRESH_TOKEN=${tokens.refresh_token}`);
      console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
      console.log(`GA4_REFRESH_TOKEN=${tokens.refresh_token}`);
      console.log(`GSC_REFRESH_TOKEN=${tokens.refresh_token}`);
      
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <html>
          <body style="font-family: sans-serif; padding: 40px; text-align: center;">
            <h2>✅ Token Berhasil Diperoleh!</h2>
            <p>Refresh token sudah dicetak di console server.</p>
            <p>Tutup tab ini dan kembali ke terminal.</p>
          </body>
        </html>
      `);
      
      setTimeout(() => {
        server.close();
        process.exit(0);
      }, 100);
    } else {
      res.writeHead(400);
      res.end('No authorization code found');
    }
  } catch (error) {
    console.error('❌ Error:', error.message);
    res.writeHead(500);
    res.end('Error: ' + error.message);
  }
});

server.listen(OAUTH_PORT, () => {
  console.log(`🌐 Server listening on port ${OAUTH_PORT}`);
  console.log(`📡 Callback URL: http://localhost:${OAUTH_PORT}`);
});