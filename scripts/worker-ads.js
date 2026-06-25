// scripts/worker-ads.js
// Ads Worker (Consolidated: AdsMonitor, MetaMonitor)
const cron = require('node-cron');
const { runAdsPatrol } = require('./ads-monitor');
const { runMetaPatrol } = require('./meta-ads-monitor');
const { sendAlert } = require('./middleware/alert');
const { logAdsSnapshotsToSheet } = require('./metric-logger');
const Database = require('better-sqlite3');

const queue = [];
let isProcessing = false;

async function getAllActiveClients() {
    const db = new Database('/root/.openclaw/workspace/agency.db', { readonly: true });
    const rows = db.prepare("SELECT client_id FROM clients").all();
    db.close();
    return rows.map(r => r.client_id);
}

async function processQueue() {
    if (isProcessing || queue.length === 0) return;
    isProcessing = true;
    
    const task = queue.shift();
    console.log(`[Ads-Worker] Executing: ${task.name}`);
    try {
        await task.fn();
        // ─── Log metrik ke Sheet setelah patrol selesai ───
        const clientIds = await getAllActiveClients();
        for (const clientId of clientIds) {
            if (task.name === 'Ads-Patrol') {
                await logAdsSnapshotsToSheet(clientId, 'google-ads').catch(e =>
                    console.warn(`[Ads-Worker] Sheet log google-ads ${clientId}:`, e.message)
                );
            } else if (task.name === 'Meta-Patrol') {
                await logAdsSnapshotsToSheet(clientId, 'meta-ads').catch(e =>
                    console.warn(`[Ads-Worker] Sheet log meta-ads ${clientId}:`, e.message)
                );
            }
        }
        await sendAlert('SUCCESS', 'WORKER_SUCCESS', 'ADS-Worker', `Task *${task.name}* selesai dengan sukses.`);
    } catch (e) {
        console.error(`[Ads-Worker] Task ${task.name} failed: ${e.message}`);
        await sendAlert('URGENT', 'WORKER_FAILED', 'ADS-Worker', `Task *${task.name}* gagal: ${e.message}`);
    }
    isProcessing = false;
    processQueue();
}

function addToQueue(name, fn) {
    queue.push({ name, fn });
    processQueue();
}

// Ads Monitor (30m each)
cron.schedule('*/30 * * * *', () => addToQueue('Ads-Patrol', runAdsPatrol));
cron.schedule('5,35 * * * *', () => addToQueue('Meta-Patrol', runMetaPatrol));

console.log("[Ads-Worker] Initialized (Sequential/Serial Queue).");
