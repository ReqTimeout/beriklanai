const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

function asArrayRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.results)) return payload.results;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.data?.results)) return payload.data.results;
    if (Array.isArray(payload?.data?.data)) return payload.data.data;
    return [];
}

async function inspectCampaigns() {
    const customerId = '5727966750';
    console.log(`Inspecting customer ${customerId}...`);
    
    try {
        const rawCampaigns = await adsApi.query(customerId, 
            `SELECT campaign.id, campaign.name, campaign.status FROM campaign`
        );
        const campaigns = asArrayRows(rawCampaigns);
        console.log(`Found ${campaigns.length} campaigns.`);
        if (campaigns.length > 0) {
            console.log("Sample Campaign:");
            console.log(JSON.stringify(campaigns[0], null, 2));
        }

        const rawAds = await adsApi.query(customerId,
            `SELECT campaign.id, ad_group_ad.ad.final_urls FROM ad_group_ad`
        );
        const ads = asArrayRows(rawAds);
        console.log(`\nFound ${ads.length} ads with URLs.`);
        if (ads.length > 0) {
            console.log("Sample Ad:");
            console.log(JSON.stringify(ads[0], null, 2));
        }
    } catch (e) {
        console.error(e);
    }
}

inspectCampaigns();
