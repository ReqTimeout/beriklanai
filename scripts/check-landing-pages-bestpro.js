
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

async function checkCampaigns() {
    const id = '5727966750';
    console.log(`Checking landing pages for account ${id}...`);
    try {
        const query = `
            SELECT campaign.name, landing_page_view.unexpanded_final_url 
            FROM landing_page_view 
            LIMIT 5
        `;
        const res = await adsApi.query(id, query);
        console.log(JSON.stringify(res, null, 2));
    } catch (e) {
        console.log(`- Error: ${e.message}`);
    }
}
checkCampaigns();
