const sqlite3 = require('sqlite3').verbose();
const { callGeminiStrategy } = require('./middleware/gemini-strategist');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

const all = (sql, params = []) => new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
    });
});

const get = (sql, params = []) => new Promise((resolve, reject) => {
    db.get(sql, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows || null);
    });
});

const run = (sql, params = []) => new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
        if (err) return reject(err);
        resolve(this);
    });
});

async function runDeepInsightWorker() {
    console.log("[Deep-Insights] Starting routine analysis over all clients...");
    const clients = await all("SELECT * FROM clients WHERE status = 'active'");

    for (const client of clients) {
        try {
            console.log(`[Deep-Insights] Analyzing client: ${client.nama}`);
            
            // 1. Gather comprehensive latest data
            const adsData = await all("SELECT platform, campaign_name, spend, conversions, cpa, clicks, impressions FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-30 days') ORDER BY timestamp DESC LIMIT 50", [client.client_id]);
            const ga4Data = await all("SELECT users, sessions, conversions, bounce_rate FROM daily_funnel_audit WHERE client_id = ? ORDER BY audit_date DESC LIMIT 7", [client.client_id]);
            const seoData = await all("SELECT keyword, gsc_clicks_30d, gsc_impressions_30d, url_publikasi FROM keywords WHERE client_id = ? ORDER BY gsc_clicks_30d DESC LIMIT 10", [client.client_id]);

            let totalAdsSpend = 0, totalAdsConv = 0, winningCampaing = 'N/A', highestConv = -1;
            let organicConv = 0, metaSpend = 0, googleSpend = 0, metaConv = 0, googleConv = 0;
            
            adsData.forEach(ad => {
                totalAdsSpend += (ad.spend || 0);
                totalAdsConv += (ad.conversions || 0);
                if (ad.conversions > highestConv) {
                    winningCampaing = ad.campaign_name;
                    highestConv = ad.conversions;
                }
                if(ad.platform === 'meta_ads' || ad.platform === 'meta') {
                    metaSpend += ad.spend; metaConv += ad.conversions;
                } else {
                    googleSpend += ad.spend; googleConv += ad.conversions;
                }
            });

            // Fallback roas metric assumption for lead gen
            let roasEstimate = totalAdsSpend > 0 && totalAdsConv > 0 ? ((totalAdsConv * 150000) / totalAdsSpend).toFixed(2) + "x" : "N/A (Lead Gen Only)";

            let latestGa4 = ga4Data[0] || {};

            const prompt = `Analisa data bisnis ${client.nama}. Ini adalah RAG data asli, dilarang halusinasi. Jawab dalam format JSON persis seperti struktur ini:
{
  "q1_google_ads_perform": "Analisis dari spend Rp"+${totalAdsSpend}+" vs konversi "+${totalAdsConv}+", efisiensi seperti apa?",
  "q2_konversi": "Apakah ada konversi bulan ini dari ads maupun web?",
  "q3_winning_campaign_channels": "Sebutkan "+'${winningCampaing}'+" apakah Google Ads, Meta Ads, atau SEO yang menang. G: "+${googleConv}+" M:"+${metaConv},
  "q4_roas": "Berapa ROAS atau cost-per-lead estimasi dari data diatas (Estimasi ${roasEstimate})",
  "q5_improvement": "Tarik insight tajam. 2 kalimat langkah perbaikan dan keyword negative list untuk ads.",
  "demographics": "Siapa konsumen dari data web (kota/device) jika ada."
}

Jawab hanya JSON yang valid, gunakan nada profesional untuk report Dashboard Klien (gunakan Bahasa Indonesia, informatif dan optimis). Jangan gunakan markdown \`\`\`json.`;

            // Prompt the LLM
            const SYSTEM_PROMPT = `Kamu adalah Digital Marketing Analyst untuk agensi. Analisis data klien dan berikan insight dalam format JSON yang diminta. Bahasa Indonesia profesional, data-driven, tanpa halusinasi.`;
            const geminiRes = await callGeminiStrategy(SYSTEM_PROMPT, prompt, { maxOutputTokens: 2000, temperature: 0.3 });
            let aiResponse = { success: geminiRes.success, content: geminiRes.content };
            let aiResult = "";
            let payloadData = {};
            if (aiResponse && aiResponse.success && aiResponse.content) {
                if (typeof aiResponse.content === 'object') {
                    payloadData = aiResponse.content;
                    aiResult = JSON.stringify(payloadData);
                } else {
                    aiResult = String(aiResponse.content);
                }
            } else {
                 console.log("Unexpected format:", aiResponse);
                 aiResult = "{}";
            }
            aiResult = aiResult.replace(/```json/gi, '').replace(/```/g, '').trim();
            if (Object.keys(payloadData).length === 0) {
                try {
                    payloadData = JSON.parse(aiResult);
                } catch (err) {
                    console.log("JSON Parse fallback on AI text...");
                    payloadData = { raw_analysis: aiResult };
                }
            }
            
            // Insert payload
            await run(`INSERT INTO client_deep_insights (client_id, insight_data, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(client_id) DO UPDATE SET insight_data=excluded.insight_data, updated_at=CURRENT_TIMESTAMP`, [client.client_id, JSON.stringify(payloadData)]);
            
            console.log(`[Deep-Insights] ${client.nama} completed.`);
        } catch(e) {
            console.error(`[Deep-Insights] Error processing ${client.nama}:`, e.message);
        }
    }
}

if (require.main === module) {
    runDeepInsightWorker().then(()=>process.exit(0)).catch(e=>{console.error(e); process.exit(1)});
}
module.exports = { runDeepInsightWorker };
