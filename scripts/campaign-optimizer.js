const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { sendAlertToChat } = require('./middleware/alert');
require('dotenv').config();

const adsApi = new GoogleAdsApi();

async function runCampaignOptimizer() {
    console.log('[Campaign-Optimizer] Checking queued execution...');

    return new Promise((resolve, reject) => {
        db.all("SELECT id, client_id, status, recommendation FROM strategy_action_queue WHERE queue_type='worker' AND approval_status='approved' AND (recommendation LIKE '%Ads Strategy:%' OR recommendation LIKE '%SHIFT BUDGET%' OR recommendation LIKE '%SCALE BUDGET%')", async (err, jobs) => {
            if (err) return reject(err);

            if (jobs.length === 0) {
                console.log('[Campaign-Optimizer] No approved ads strategy jobs found.');
                return resolve();
            }

            for (const job of jobs) {
                try {
                    const client = await new Promise((res, rej) => db.get('SELECT google_ads_customer_id, nama FROM clients WHERE client_id=?', [job.client_id], (e, row) => e ? rej(e) : res(row)));
                    
                    if (!client || !client.google_ads_customer_id) continue;
                    
                    console.log(`[Campaign-Optimizer] Executing Job Queue #${job.id} for client: ${client.nama}`);
                    
                    db.run("UPDATE strategy_action_queue SET status='done' WHERE id=?", [job.id]);
                } catch(e) {
                    console.error(`[Campaign-Optimizer] Error job #${job.id}: ${e.message}`);
                }
            }
            resolve();
        });
    });
}

if (require.main === module) {
    runCampaignOptimizer().then(() => process.exit(0)).catch((e) => {
        console.error(e);
        process.exit(1);
    });
}

module.exports = { runCampaignOptimizer };