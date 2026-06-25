
const https = require('https');

async function checkKey(name, key) {
    return new Promise((resolve) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`;
        const data = JSON.stringify({ contents: [{ parts: [{ text: "Hi" }] }] });
        const req = https.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
            let body = '';
            res.on('data', c => body += c);
            res.on('end', () => resolve({ name, status: res.statusCode, tier: res.headers['x-gemini-service-tier'], body }));
        });
        req.on('error', e => resolve({ name, error: e.message }));
        req.write(data);
        req.end();
    });
}

const keys = [
    ['GEMINI_API_KEY', process.env.GEMINI_API_KEY || 'YOUR_KEY_HERE'],
    ['GEMINI_API_KEY_BRAIN', process.env.GEMINI_API_KEY_BRAIN || 'YOUR_KEY_HERE'],
    ['GOOGLE_API_KEY', process.env.GEMINI_API_KEY || 'YOUR_KEY_HERE']
];

async function main() {
    for (const [name, key] of keys) {
        const res = await checkKey(name, key);
        console.log(`${name}: ${res.status || res.error} (Tier: ${res.tier})`);
    }
}
main();
