const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

const customerId = '4081527631'; // Best Property Listing

async function countCampaigns() {
    try {
        const query = `
            SELECT campaign.id, campaign.name 
            FROM campaign 
            WHERE campaign.status = 'ENABLED'
        `;
        const rows = await adsApi.query(customerId, query);
        
        // Handle different API response structures
        const campaigns = Array.isArray(rows) ? rows : (rows?.results || []);
        
        console.log(JSON.stringify(campaigns, null, 2));
    } catch (error) {
        console.error('Error fetching campaigns:', error);
    }
}

countCampaigns();
