#!/usr/bin/env node
'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { GoogleAdsApi } = require('./middleware/skill-bridge');

const CUSTOMER_ID = process.argv[2] || '9678844213';
const CAMPAIGN_ID = process.argv[3];

if (!CAMPAIGN_ID) {
  console.log('Usage: node scripts/pause-campaign.js <customer_id> <campaign_id>');
  console.log('Example: node scripts/pause-campaign.js 9678844213 23738788515');
  process.exit(1);
}

const adsApi = new GoogleAdsApi();

async function pauseCampaign() {
  try {
    console.log(`⏸️  Pausing campaign ${CAMPAIGN_ID} on customer ${CUSTOMER_ID}...`);
    const response = await adsApi.pauseCampaign(CUSTOMER_ID, CAMPAIGN_ID);
    if (response && response.results) {
      console.log(`✅ Campaign ${CAMPAIGN_ID} paused successfully`);
    } else {
      console.log(`✅ Campaign ${CAMPAIGN_ID} pause command sent`);
    }
  } catch (e) {
    console.error(`❌ Failed to pause: ${e.message}`);
  }
}

pauseCampaign();
