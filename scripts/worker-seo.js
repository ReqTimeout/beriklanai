// scripts/worker-seo.js
// SEO Worker (Consolidated: Writer, Indexer, Backlink)
const cron = require('node-cron');
const { runSEO } = require('./seo_writer');
const { runGSCIndexer } = require('./gsc-submission');
const { processBacklinks } = require('./backlink-processor');
const { sendAlert } = require('./middleware/alert');
const { logPublicationsToSheet, logBacklinksToSheet } = require('./metric-logger');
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
    console.log(`[SEO-Worker] Executing: ${task.name}`);
    try {
        await task.fn();
        // ─── Log publikasi / backlink ke Sheet ───
        const clientIds = await getAllActiveClients();
        for (const clientId of clientIds) {
            if (task.name === 'SEO-Writer') {
                await logPublicationsToSheet(clientId).catch(e =>
                    console.warn(`[SEO-Worker] Publication log ${clientId}:`, e.message)
                );
            } else if (task.name === 'Backlink-Proc') {
                await logBacklinksToSheet(clientId).catch(e =>
                    console.warn(`[SEO-Worker] Backlink log ${clientId}:`, e.message)
                );
            }
        }
        await sendAlert('SUCCESS', 'WORKER_SUCCESS', 'SEO-Worker', `Task *${task.name}* selesai.`);
    } catch (e) {
        console.error(`[SEO-Worker] Task ${task.name} failed: ${e.message}`);
        await sendAlert('URGENT', 'WORKER_FAILED', 'SEO-Worker', `Task *${task.name}* gagal: ${e.message}`);
    }
    isProcessing = false;
    processQueue();
}

function addToQueue(name, fn) {
    queue.push({ name, fn });
    processQueue();
}

// SEO writer setiap 90 menit: 00:00, 01:30, 03:00, 04:30, dst.
cron.schedule('0 0,3,6,9,12,15,18,21 * * *', () => addToQueue('SEO-Writer', runSEO));
cron.schedule('30 1,4,7,10,13,16,19,22 * * *', () => addToQueue('SEO-Writer', runSEO));

// GSC checker setiap 2 jam (cek status index + sitemap)
cron.schedule('0 */2 * * *', () => addToQueue('GSC-Indexer', runGSCIndexer));

// Backlink queue processor setiap jam agar progres lebih cepat
cron.schedule('0 * * * *', () => addToQueue('Backlink-Proc', processBacklinks));

console.log("[SEO-Worker] Initialized (Sequential/Serial Queue).");
