
const https = require('https');
require('dotenv').config();

async function getAdsAccessToken() {
    const clientId = process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;
    
    const body = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
    }).toString();

    return new Promise((resolve, reject) => {
        const req = https.request({
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => resolve(JSON.parse(data).access_token));
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

async function listAll() {
    const token = await getAdsAccessToken();
    const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    
    const options = {
        hostname: 'googleads.googleapis.com',
        path: '/v23/customers:listAccessibleCustomers',
        method: 'GET',
        headers: {
            'Authorization': `Bearer ${token}`,
            'developer-token': devToken
        }
    };

    const req = https.request(options, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
            const json = JSON.parse(data);
            console.log('Resource Names:', json.resourceNames);
            checkNames(token, devToken, json.resourceNames);
        });
    });
    req.on('error', e => console.log(e));
    req.end();
}

async function checkNames(token, devToken, resourceNames) {
    for (const rn of resourceNames) {
        const cid = rn.split('/')[1];
        const body = JSON.stringify({ query: "SELECT customer.descriptive_name FROM customer" });
        await new Promise((resolve) => {
            const req = https.request({
                hostname: 'googleads.googleapis.com',
                path: `/v23/customers/${cid}/googleAds:search`,
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'developer-token': devToken,
                    'Content-Type': 'application/json'
                }
            }, (res) => {
                let data = '';
                res.on('data', c => data += c);
                res.on('end', () => {
                    try {
                        const j = JSON.parse(data);
                        console.log(`${cid}: ${j.results?.[0]?.customer?.descriptiveName || 'Unknown'}`);
                    } catch(e) {}
                    resolve();
                });
            });
            req.write(body);
            req.end();
        });
    }
}

listAll();
