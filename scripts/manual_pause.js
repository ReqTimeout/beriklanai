const { GoogleAdsApi } = require('./middleware/skill-bridge');
const adsApi = new GoogleAdsApi();
const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('agency.db');
db.configure('busyTimeout', 5000);

const customerId = '4081527631';
const campaignId = '23509487648';

async function pause() {
    try {
        console.log('Pausing campaign...');
        // The API call to pause the campaign using generic call
        await adsApi.call('google-ads', `v23/customers/${customerId}/googleAds:mutate`, 'POST', {
            mutateOperations: [{
                campaignOperation: {
                    update: {
                        resourceName: `customers/${customerId}/campaigns/${campaignId}`,
                        status: 'PAUSED'
                    },
                    updateMask: 'status'
                }
            }]
        });

        // Log to DB
        db.run(`INSERT INTO strategy_action_audit_log (action_id, client_id, event_type, risk_level, recommendation, result_text, note) 
                VALUES (?, ?, ?, ?, ?, ?, ?)`, 
            [Date.now(), "client_1774638038094", "CAMPAIGN_PAUSE", "medium", "Pause campaign 'For Your Trip'", "Success: PAUSED", "Manual Test Pause"],
            function(err) {
                if (err) console.error(err);
                console.log('Action logged to audit trail.');
                process.exit(0);
            }
        );
    } catch (error) {
        console.error('Error pausing campaign:', error);
        process.exit(1);
    }
}

pause();
