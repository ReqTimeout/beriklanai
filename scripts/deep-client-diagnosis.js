const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { sendAlert } = require('./middleware/alert');
const { formatJsonWithPhi } = require('./openrouter-client');

async function runClientDeepDiagnosis() {
    console.log("Starting deep diagnosis...");
    
    const clients = await new Promise(resolve => {
        db.all("SELECT * FROM clients WHERE status = 'active'", (err, rows) => resolve(rows || []));
    });

    for (const client of clients) {
        // Fetch snapshot-based metrics
        const metrics = await new Promise(resolve => {
            db.get(`SELECT 
                (SELECT SUM(conversions) FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-1 day')) as ads_conv,
                (SELECT SUM(spend) FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-1 day')) as ads_spend,
                (SELECT COUNT(*) FROM keywords WHERE client_id = ? AND status = 'pending') as seo_pending
            `, [client.client_id, client.client_id, client.client_id], (err, row) => resolve(row));
        });

        const prompt = `Client: ${client.nama}. Data: ${metrics.seo_pending} SEO keywords pending, Ads spend: Rp${(metrics.ads_spend||0).toLocaleString()}, Conv: ${metrics.ads_conv||0}. Berikan diagnosis tajam 1 kalimat untuk performa hari ini dengan emoji.`;
        
        let insight = "🎯 Performa stabil.";
        try {
            const res = await formatJsonWithPhi(prompt);
            if (res.success) insight = res.parsed;
        } catch (e) { console.error(e); }

        const detail = `• SEO: ${metrics.seo_pending} task pending\n• Ads: Rp${(metrics.ads_spend||0).toLocaleString()} (Conv: ${metrics.ads_conv||0})`;
        
        await sendAlert('INFO', `DIAGNOSIS: ${client.nama}`, client.nama, `🎯 *Objective Insight:* ${insight}`, detail, "🛠️ Pantau performa hari ini.", client.client_id);
    }
    db.close();
}

runClientDeepDiagnosis();
