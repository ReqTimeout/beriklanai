#!/usr/bin/env node
/**
 * winning-engine-alert.js
 * Send Telegram alerts for winning engine recommendations
 * 
 * Usage: node winning-engine-alert.js
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const https = require('https');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_OWNER_ID;

function sendTelegramMessage(text) {
    return new Promise((resolve, reject) => {
        if (!BOT_TOKEN || !CHAT_ID) {
            console.log('Telegram not configured, skipping alert');
            resolve(null);
            return;
        }

        const body = JSON.stringify({
            chat_id: CHAT_ID,
            text: text,
            parse_mode: 'Markdown'
        });

        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: `/bot${BOT_TOKEN}/sendMessage`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length
            }
        };

        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                try {
                    const response = JSON.parse(data);
                    if (response.ok) {
                        resolve(response);
                    } else {
                        reject(new Error(response.description || 'Telegram API error'));
                    }
                } catch (e) {
                    reject(e);
                }
            });
        });

        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

async function getLatestRecommendations() {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT r.client_id, r.recommendations_json, r.generated_at, c.nama, c.domain
            FROM winning_strategy_recommendations r
            JOIN clients c ON c.client_id = r.client_id
            WHERE r.status = 'pending'
            ORDER BY r.generated_at DESC
            LIMIT 10
        `, (err, rows) => {
            db.close();
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

function formatRecommendations(clientName, domain, recs) {
    let text = `🏆 *WINNING ENGINE REPORT*\n`;
    text += `📊 *${clientName}* (${domain})\n\n`;
    
    const byType = {};
    for (const rec of recs) {
        const type = rec.type || rec.action?.split(':')[0] || 'other';
        if (!byType[type]) byType[type] = [];
        byType[type].push(rec);
    }
    
    for (const [type, recs] of Object.entries(byType)) {
        const emoji = {
            'BID_MODIFIER': '📱',
            'location': '📍',
            'dayparting': '⏰',
            'bidding_strategy': '💰',
            'keywords': '🔑',
            'negative_keywords': '🚫'
        };
        
        const emojiStr = emoji[type] || '📌';
        text += `${emojiStr} *${type.replace('_', ' ').toUpperCase()}*\n`;
        
        for (const rec of recs) {
            const priority = rec.priority === 'critical' ? '🔴' : rec.priority === 'high' ? '🟡' : '🟢';
            text += `  ${priority} ${rec.action}\n`;
            text += `     └─ ${rec.reason}\n`;
            if (rec.expected_impact) {
                text += `     └─ Impact: ${rec.expected_impact}\n`;
            }
        }
        text += '\n';
    }
    
    return text;
}

async function main() {
    console.log('🏆 WINNING ENGINE ALERT');
    console.log('======================\n');
    
    try {
        const rows = await getLatestRecommendations();
        
        if (rows.length === 0) {
            console.log('No pending recommendations');
            return;
        }
        
        // Group by client
        const byClient = {};
        for (const row of rows) {
            if (!byClient[row.client_id]) {
                byClient[row.client_id] = {
                    nama: row.nama,
                    domain: row.domain,
                    recommendations: []
                };
            }
            
            try {
                const recs = JSON.parse(row.recommendations_json);
                byClient[row.client_id].recommendations.push(...recs);
            } catch (e) {
                console.error(`Error parsing recommendations for ${row.nama}: ${e.message}`);
            }
        }
        
        // Send alerts
        let totalRecs = 0;
        for (const [clientId, client] of Object.entries(byClient)) {
            console.log(`\n📊 ${client.nama}:`);
            console.log(`   ${client.recommendations.length} recommendations`);
            
            const message = formatRecommendations(client.nama, client.domain, client.recommendations);
            
            try {
                await sendTelegramMessage(message);
                console.log('   ✅ Telegram alert sent');
            } catch (e) {
                console.error(`   ❌ Telegram error: ${e.message}`);
            }
            
            totalRecs += client.recommendations.length;
        }
        
        console.log(`\n✅ Done: ${Object.keys(byClient).length} clients, ${totalRecs} recommendations`);
        
    } catch (error) {
        console.error('Fatal error:', error);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { sendTelegramMessage, getLatestRecommendations, formatRecommendations };
