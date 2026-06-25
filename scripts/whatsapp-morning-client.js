/**
 * whatsapp-morning-client.js
 * 
 * WhatsApp Morning Brief - REAL DATA dari validator
 * - All 4 clients
 * - Real data validation
 * - No skip - always send
 */

'use strict';

const sqlite3 = require('sqlite3').verbose();
const { execSync } = require('child_process');
const { sendAlert } = require('./middleware/alert');
const { buildMorningBrief } = require('./whatsapp-briefing-messages');
const { validateClientFull } = require('./real-data-validator');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WACLI = '/root/go/bin/wacli';

function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    return db;
}

function all(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function getYesterdayYmd() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    // Skip weekends (Sunday=0, Saturday=6)
    while (d.getDay() === 0 || d.getDay() === 6) {
        d.setDate(d.getDate() - 1);
    }
    return d.toISOString().split('T')[0];
}

function getTodayYmd() {
    return new Date().toISOString().split('T')[0];
}

async function getClientPhone(db, clientId) {
    const row = await new Promise((resolve, reject) => {
        db.get('SELECT whatsapp_number, telegram_chat_id FROM clients WHERE client_id = ?', [clientId], (err, r) => {
            if (err) reject(err);
            else resolve(r || null);
        });
    });
    
    if (row?.whatsapp_number) {
        return String(row.whatsapp_number).replace(/[^0-9]/g, '');
    }
    
    if (row?.telegram_chat_id) {
        const tid = String(row.telegram_chat_id);
        if (tid.startsWith('62') || tid.startsWith('+62')) {
            return tid.replace(/[^0-9]/g, '');
        }
    }
    
    return null;
}

function sendWA(phone, message) {
    const norm = String(phone || '').replace(/[^0-9]/g, '');
    if (!norm || norm.length < 8) {
        return { ok: false, reason: 'invalid-phone' };
    }
    
    const safe = String(message || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    const escaped = safe
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/`/g, '\\`')
        .replace(/\$/g, '\\$');
    
    try {
        execSync(`${WACLI} send text --to "${norm}" --message "${escaped}"`, {
            timeout: 15000, stdio: 'pipe'
        });
        console.log(`[WA] Sent to ${norm}`);
        return { ok: true };
    } catch (err) {
        console.error(`[WA] Failed ${norm}: ${err.message}`);
        return { ok: false, reason: err.message };
    }
}

async function runMorningBrief(options = {}) {
    const db = openDb();
    const forcedTestTo = String(options.testTo || '').replace(/[^0-9]/g, '');
    const yesterdayYmd = getYesterdayYmd();
    const todayYmd = getTodayYmd();
    
    const stats = { sent: 0, skipped: 0, failed: 0, clients: [] };
    
    console.log(`\n=== MORNING BRIEF ===`);
    console.log(`Date: ${yesterdayYmd}`);
    console.log(`Test mode: ${forcedTestTo ? 'ON - ' + forcedTestTo : 'OFF'}\n`);
    
    try {
        const clients = await all(db, `SELECT * FROM clients WHERE status = 'active'`);
        
        for (const client of clients) {
            console.log(`\n[${client.nama}]`);
            
            // Get phone
            const phone = forcedTestTo || await getClientPhone(db, client.client_id);
            if (!phone) {
                console.log('  SKIP: No WA number');
                stats.skipped++;
                continue;
            }
            
            // Validate data FIRST
            const validation = await validateClientFull(client.client_id, yesterdayYmd);
            
            console.log(`  Services: ${validation.services.join(', ')}`);
            
            // Build message with REAL data
            const message = await buildMorningBrief(db, client, yesterdayYmd);
            
            // Check if message has actual data
            const hasData = validation.canGenerateReport || 
                           (validation.divisions && Object.values(validation.divisions).some(d => d.available));
            
            if (!hasData) {
                console.log('  SKIP: No data available');
                stats.skipped++;
                continue;
            }
            
            // Send
            const result = sendWA(phone, message);
            if (result.ok) {
                stats.sent++;
                stats.clients.push({ nama: client.nama, phone });
            } else {
                stats.failed++;
            }
        }
        
        // Summary
        const msg = `<b>MORNING BRIEF ${todayYmd}</b>\n` +
            `Sent: ${stats.sent} | Skipped: ${stats.skipped} | Failed: ${stats.failed}\n` +
            stats.clients.map(c => `${c.nama}`).join(', ');
        
        await sendAlert('INFO', 'WA_MORNING_BRIEF', 'System', msg);
        
        console.log(`\n=== DONE ===`);
        console.log(`Sent: ${stats.sent} | Skipped: ${stats.skipped} | Failed: ${stats.failed}`);
        
        return stats;
        
    } finally {
        db.close();
    }
}

if (require.main === module) {
    const idx = process.argv.indexOf('--test-to');
    const testTo = idx >= 0 ? process.argv[idx + 1] : '';
    
    runMorningBrief({ testTo })
        .then(s => { console.log('[Complete]', s); process.exit(0); })
        .catch(e => { console.error('[Error]', e.message); process.exit(1); });
}

module.exports = { runMorningBrief };
