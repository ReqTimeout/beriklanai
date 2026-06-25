
const https = require('https');

const API_KEY = process.env.GEMINI_API_KEY || 'YOUR_KEY_HERE';
const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${API_KEY}`;

const data = JSON.stringify({
  contents: [{ parts: [{ text: "Hello" }] }]
});

const options = {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  }
};

const req = https.request(url, options, (res) => {
  console.log(`Status: ${res.statusCode}`);
  console.log('Tier:', res.headers['x-gemini-service-tier']);
  res.on('data', () => {});
  res.on('end', () => {});
});

req.on('error', e => console.error(e));
req.write(data);
req.end();
