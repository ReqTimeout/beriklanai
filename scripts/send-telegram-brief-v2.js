
require('dotenv').config();
const { callGeminiStrategy } = require('./middleware/gemini-strategist');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const https = require('https');
const { getAllClients } = require('./utils/domain-resolver');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

async function getClientData(clientId) {
    return new Promise((resolve) => {
        db.get(`SELECT * FROM clients WHERE client_id = ?`, [clientId], (err, row) => resolve(row));
    });
}

async function getLatestScores(clientId) {
    return new Promise((resolve) => {
        db.get(`SELECT * FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`, [clientId], (err, row) => resolve(row));
    });
}

async function sendTelegram(text) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = getOwnerTelegramChatId();
    if (!token || !chatId) return console.log('No Telegram token or owner chat configured');
    
    const payload = JSON.stringify({
        chat_id: chatId,
        text: text,
        parse_mode: 'HTML'
    });

    return new Promise((resolve) => {
        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${token}/sendMessage`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, (res) => {
            let d = '';
            res.on('data', c => d += c);
            res.on('end', () => resolve(JSON.parse(d)));
        });
        req.write(payload);
        req.end();
    });
}

async function getBriefClients() {
    const canonicalClients = [...new Map(
        getAllClients()
            .filter((client) => client?.client_id && client.status === 'active')
            .map((client) => [
                client.client_id,
                {
                    id: client.client_id,
                    name: client.nama || client.normalized_domain || client.client_id,
                },
            ])
    ).values()];

    if (canonicalClients.length > 0) {
        return canonicalClients.sort((left, right) => String(left.name || '').localeCompare(String(right.name || ''), 'id'));
    }

    return new Promise((resolve) => {
        db.all(
            `SELECT client_id AS id, nama AS name FROM clients WHERE status = 'active' ORDER BY nama ASC`,
            [],
            (err, rows) => resolve(err ? [] : (rows || []))
        );
    });
}

async function runBrief() {
    const clients = await getBriefClients();
    if (clients.length === 0) {
        console.log('No active clients found for brief');
        db.close();
        return;
    }

    let fullBrief = `<b>🚀 DAILY BRIEF AGENCY OS - ${new Date().toLocaleDateString('id-ID')}</b>\n\n`;

    for (const c of clients) {
        const data = await getClientData(c.id);
        const scores = await getLatestScores(c.id);
        
        const systemPrompt = "Generate Telegram Brief. Format: 🏢 [NAMA KLIEN]\n📊 Score: [Score]\n✅ Done: [1 Poin]\n⚠️ Alert: [1 Poin]\n🎯 Next: [1 Poin]. RINGKAS, TAJAM, EXECUTIVE.";
        const userPrompt = `DATA: ${JSON.stringify(data)}\nSCORES: ${JSON.stringify(scores)}`;
        
        const ai = await callGeminiStrategy(systemPrompt, userPrompt);
        const content = String(typeof ai === 'string' ? ai : ai?.content || '').trim();
        if (!content) continue;
        fullBrief += content + "\n\n";
    }

    fullBrief += "<i>Sent via Zero-Cost Brain Ladder 🛡️</i>";
    const res = await sendTelegram(fullBrief);
    console.log('Telegram Result:', res?.ok ? 'SUCCESS' : 'FAILED');
    db.close();
}

runBrief();
