
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

async function listAllAccessible() {
    console.log('Listing all accessible customers...');
    try {
        // We can query 'customer' table from any customer context to see other customers? 
        // No, we need the listAccessibleCustomers call which is not in the bridge.
        // Let's try to call the REST endpoint directly.
        const token = await require('./middleware/skill-bridge').getAdsAccessToken();
        const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
        
        const https = require('https');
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
                console.log(data);
            });
        });
        req.on('error', e => console.log(e));
        req.end();
    } catch (e) {
        console.log('Error:', e.message);
    }
}
listAllAccessible();
