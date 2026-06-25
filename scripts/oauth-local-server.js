/**
 * oauth-local-server.js
 * Starts a local OAuth callback server
 *
 * Usage: node oauth-local-server.js
 *
 * Will print the OAuth URL to visit, then wait for callback
 */

require('dotenv').config();

const http = require('http');
const url = require('url');
const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const redirectUri = 'http://localhost:3000/oauth/callback';

const scopes = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly'
].join(' ');

const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
  `client_id=${clientId}` +
  `&redirect_uri=${encodeURIComponent(redirectUri)}` +
  `&response_type=code` +
  `&access_type=offline` +
  `&prompt=consent` +
  `&scope=${encodeURIComponent(scopes)}`;

console.log('\n🔑 GOOGLE OAUTH LOCAL SERVER');
console.log('═══════════════════════════════════════════════════════════════\n');
console.log('1️⃣  Copy URL below, paste in browser\n');
console.log(authUrl);
console.log('\n═══════════════════════════════════════════════════════════════\n');

// Start local server
const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);

  if (parsedUrl.pathname === '/oauth/callback') {
    const code = parsedUrl.query.code;
    const error = parsedUrl.query.error;

    if (error) {
      console.log('\n❌ OAuth Error:', error);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body><h1>OAuth Failed</h1><p>Check console for details.</p></body></html>');
      server.close();
      process.exit(1);
    }

    if (code) {
      console.log('\n✅ RECEIVED AUTH CODE!\n');
      console.log('─'.repeat(60));
      console.log('CODE:', code);
      console.log('─'.repeat(60));
      console.log('\n📝 Copy this code and send to Claude.\n');

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<html><body>
        <h1>✅ Authorization Successful!</h1>
        <p>Code received. Check the terminal/console for the code value.</p>
        <p><strong>CODE:</strong><br><code style="background:#f0f0f0;padding:10px;display:block;word-break:break-all;">${code}</code></p>
        <p>Send this code to Claude to exchange for refresh token.</p>
      </body></html>`);

      server.close();
    }
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(3000, () => {
  console.log('🌐 Listening for OAuth callback on http://localhost:3000');
  console.log('   Waiting for browser redirect...\n');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log('❌ Port 3000 already in use. Try: lsof -ti:3000 | xargs kill');
  } else {
    console.log('Server error:', err.message);
  }
});