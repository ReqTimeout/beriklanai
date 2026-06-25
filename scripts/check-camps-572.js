
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

async function checkAllCampaigns() {
    const id = '5727966750';
    console.log(`Checking ALL campaigns for account ${id}...`);
    try {
        const query = `
            SELECT campaign.id, campaign.name, campaign.status 
            FROM campaign
        `;
        const res = await adsApi.query(id, query);
        console.log(JSON.stringify(res, null, 2));
    } catch (e) {
        console.log(`- Error: ${e.message}`);
    }
}
checkAllCampaigns();
