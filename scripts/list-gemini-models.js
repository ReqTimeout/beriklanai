
const https = require('https');

const API_KEY = process.env.GEMINI_API_KEY || 'YOUR_KEY_HERE';
const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${API_KEY}`;

const req = https.get(url, (res) => {
  let body = '';
  res.on('data', (chunk) => body += chunk);
  res.on('end', () => {
    console.log(`Status: ${res.statusCode}`);
    console.log('Body:', body);
  });
});

req.on('error', (e) => {
  console.error(e);
});
