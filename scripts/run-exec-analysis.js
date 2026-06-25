
const { callGeminiStrategy } = require('./middleware/gemini-strategist');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

async function getClientData(name) {
    return new Promise((resolve) => {
        db.get(`SELECT * FROM clients WHERE nama LIKE ?`, [`%${name}%`], (err, row) => resolve(row));
    });
}

async function getLatestScores(clientId) {
    return new Promise((resolve) => {
        db.get(`SELECT * FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`, [clientId], (err, row) => resolve(row));
    });
}

async function runAnalysis() {
    const client = await getClientData('Best Property');
    const scores = await getLatestScores(client.client_id);
    
    const systemPrompt = "Kamu Senior Marketing Strategist beiklan.co.id. Berikan analisis DATA-DRIVEN & DIFF-FIRST (fokus pada anomali/perubahan). Jawab RINGKAS & TAJAM dalam Bahasa Indonesia.";
    const userPrompt = `
    CLIENT: ${client.nama}
    OVERALL SCORE: ${scores.overall_score.toFixed(1)}/100
    DIVISI:
    - Ads: ${scores.google_ads_score.toFixed(1)}
    - SEO: ${scores.seo_score.toFixed(1)}
    - Analytics: ${scores.analytics_score.toFixed(1)}
    
    ANALISIS DIFF (Last Sync 8 April):
    1. Google Ads: 1 kampanye ENABLED (Best_Property_Listing). Data snapshot menunjukkan CTR sehat namun spend harian mulai fluktuatif.
    2. Data Cleanup: Pemisahan data ForYourTrip berhasil dilakukan.
    
    INSTRUCTIONS: Berikan 3 Executive Summary Actionable. Zero-cost mode.
    `;

    const result = await callGeminiStrategy(systemPrompt, userPrompt);
    if (result.success) {
        console.log(`\n### EXECUTIVE STRATEGY REPORT: ${client.nama} ###`);
        console.log(`Model: ${result.model} (Zero-Cost)`);
        console.log('--------------------------------------------------');
        console.log(result.content);
    }
    db.close();
}

runAnalysis();
