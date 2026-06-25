const { analyzeWebsiteWithGemini, fetchWebsiteContent, generateClientMemory } = require('./client-onboarding');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

async function regenAll() {
    return new Promise((resolve) => {
        db.all("SELECT client_id, domain, layanan FROM clients WHERE status = 'active'", async (err, rows) => {
            if (err) { console.error(err); return; }
            for (const row of rows) {
                console.log(`[Regen] Processing ${row.domain}...`);
                const html = await fetchWebsiteContent(row.domain);
                const discovery = await analyzeWebsiteWithGemini(row.domain, html);
                const services = JSON.parse(row.layanan);
                await generateClientMemory(row.client_id, row.domain, discovery, services);
            }
            db.close();
            resolve();
        });
    });
}
regenAll().then(() => console.log('Done'));
