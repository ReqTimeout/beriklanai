const { GoogleAuth } = require('google-auth-library');
const { google } = require('googleapis');

async function checkBilling() {
  try {
    const auth = new GoogleAuth({
      keyFile: '/root/.openclaw/credentials/strategist-ads-17512c744109.json',
      scopes: ['https://www.googleapis.com/auth/cloud-platform']
    });
    
    const cloudbilling = google.cloudbilling({ version: 'v1', auth });
    
    // List billing accounts (this requires the SA to have access)
    const res = await cloudbilling.billingAccounts.list();
    
    console.log('Billing Accounts:', JSON.stringify(res.data, null, 2));
  } catch (err) {
    console.error('Error:', err.message);
  }
}

checkBilling();
