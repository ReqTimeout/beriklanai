
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

async function listAll() {
    try {
        console.log('Listing all accessible customer accounts...');
        // Usually listAccessibleCustomers is a separate method in library, 
        // but if not, we can try to query from a manager if we have one.
        // Assuming the current auth has access to multiple.
        const res = await adsApi.listAccounts(); 
        console.log(JSON.stringify(res, null, 2));
    } catch (e) {
        console.log('Error:', e.message);
    }
}
listAll();
