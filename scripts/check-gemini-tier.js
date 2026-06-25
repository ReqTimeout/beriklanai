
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
  let body = '';
  res.on('data', chunk => body += chunk);
  res.on('end', () => {
    try {
        const json = JSON.parse(body);
        console.log('Response:', json.candidates[0].content.parts[0].text);
    } catch(e) {
        console.log('Error parsing body');
        console.log(body);
    }
  });
});

req.on('error', e => console.error(e));
req.write(data);
req.end();
