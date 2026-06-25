const http = require('http');
const url = require('url');
const crypto = require('crypto');

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET';
const REDIRECT_URI = 'http://localhost:3000/callback';
const SCOPES = [
  'https://www.googleapis.com/auth/adwords',
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters'
];

const STATE = crypto.randomBytes(16).toString('hex');
const AUTH_URL = `https://accounts.google.com/o/oauth2/v2/auth?` +
  `client_id=${CLIENT_ID}&` +
  `response_type=code&` +
  `redirect_uri=${REDIRECT_URI}&` +
  `scope=${encodeURIComponent(SCOPES.join(' '))}&` +
  `access_type=offline&` +
  `prompt=consent&` +
  `state=${STATE}`;

console.log('='.repeat(60));
console.log('GOOGLE OAUTH AUTHORIZATION URL');
console.log('='.repeat(60));
console.log(AUTH_URL);
console.log('\n'.repeat(2));
console.log('CARA PAKAI:');
console.log('1. Buka link di atas di browser');
console.log('2. Login dengan akun Google yang punya akses ke client accounts');
console.log('3. Setelah redirect ke http://localhost:3000/callback');
console.log('4. Copy FULL URL callback, paste di sini');
console.log('\nCONTOH URL CALLBACK:');
console.log('http://localhost:3000/callback?code=4/0AXXXXXXXXXXXXXXXX&scope=...&state=' + STATE);