#!/usr/bin/env node
const { GoogleAdsApi } = require('/root/.openclaw/workspace/scripts/middleware/skill-bridge.js');
require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const api = new GoogleAdsApi({
  client_id: process.env.GOOGLE_ADS_CLIENT_ID,
  client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET,
  developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN,
  refresh_token: process.env.GOOGLE_ADS_REFRESH_TOKEN,
});

const customerId = '8321978664';

api.campaigns.list({ customer_id: customerId, page_size: 100 })
  .then(campaigns => {
    campaigns.forEach(c => {
      if (c.name.includes('For Your Trip')) {
        console.log('ID:', c.id);
        console.log('Name:', c.name);
        console.log('Status:', c.status);
        console.log('---');
      }
    });
  })
  .catch(e => console.error('Error:', e.message));