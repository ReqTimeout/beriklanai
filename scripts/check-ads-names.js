
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

async function checkNames() {
    const ids = ['5727966750', '4081527631'];
    for (const id of ids) {
        console.log(`Checking ID: ${id}`);
        try {
            const query = "SELECT customer.descriptive_name FROM customer LIMIT 1";
            const res = await adsApi.query(id, query);
            console.log(`- Result Raw: ${JSON.stringify(res)}`);
            const name = res?.[0]?.customer?.descriptiveName || 'Unknown';
            console.log(`- Result: ${name}`);
        } catch (e) {
            console.log(`- Error: ${e.message}`);
        }
    }
}
checkNames();
