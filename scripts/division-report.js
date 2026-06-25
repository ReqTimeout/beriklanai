// scripts/division-report.js
// Kirim report setiap 2h ke Telegram Bos
// Cron: 0 */2 * * * (setiap 2 jam)

const { sendAlert } = require('./middleware/alert');
const { getClientStatusAll } = require('./utils/client-awareness');

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1474849212';

async function sendTelegram(message) {
    const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CHAT_ID, text: message, parse_mode: 'HTML' })
        });
        return res.ok;
    } catch (e) {
        console.error('[Division Report] Telegram error:', e.message);
        return false;
    }
}

async function getDivisionStatus() {
    const db = new (require('sqlite3').verbose()).Database('./agency.db');
    
    const adsSnap = await new Promise(r => db.get("SELECT COUNT(*) as cnt FROM ads_snapshots WHERE timestamp > datetime('now', '-3 hours')", [], (e, r) => r ? r.cnt : 0));
    const seoPending = await new Promise(r => db.get("SELECT COUNT(*) as cnt FROM keywords WHERE status='pending'", [], (e, r) => r ? r.cnt : 0));
    const seoPublished = await new Promise(r => db.get("SELECT COUNT(*) as cnt FROM keywords WHERE status='published' AND updated_at > datetime('now', '-24 hours')", [], (e, r) => r ? r.cnt : 0));
    const prospectsHot = await new Promise(r => db.get("SELECT COUNT(*) as cnt FROM prospect_database WHERE score_hot > 0", [], (e, r) => r ? r.cnt : 0));
    const queuePending = await new Promise(r => db.get("SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE approval_status='pending'", [], (e, r) => r ? r.cnt : 0));
    const clientCount = await new Promise(r => db.get("SELECT COUNT(*) as cnt FROM clients WHERE status='active'", [], (e, r) => r ? r.cnt : 0));
    
    db.close();
    return { adsSnap, seoPending, seoPublished, prospectsHot, queuePending, clientCount };
}

async function main() {
    const now = new Date();
    const waktu = now.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
    
    const status = await getDivisionStatus();
    
    const msg = [
        `📊 <b>AGENCY OS — DIVISION REPORT</b>`,
        `🕐 ${waktu} WIB`,
        ``,
        `👥 <b>Client Aktif:</b> ${status.clientCount}`,
        ``,
        `📺 <b>GOOGLE ADS</b>`,
        status.adsSnap > 0 ? `   ✅ Data fresh (${status.adsSnap} snapshots 3h)` : `   ⚠️ Data stale (>3h)`,
        ``,
        `📝 <b>SEO WRITER</b>`,
        `   📋 Pending: ${status.seoPending.toLocaleString('id-ID')} keywords`,
        status.seoPublished > 0 ? `   ✅ Published 24h: ${status.seoPublished} artikel` : `   ℹ️ Belum ada publish 24h`,
        ``,
        `📱 <b>META ADS</b>`,
        `   ℹ️ PT Lisaboy — auth blocked (token invalid)`,
        ``,
        `📈 <b>OUTBOUND</b>`,
        `   🔥 Hot prospects: ${status.prospectsHot}`,
        ``,
        `📋 <b>STRATEGY QUEUE</b>`,
        status.queuePending > 0 ? `   ⏳ Pending approval: ${status.queuePending}` : `   ✅ Queue clear`,
        ``,
        `━━━━━━━━━━━━━━━━`,
        `🤖 Agency OS — Beriklan`,
    ].join('\n');
    
    await sendTelegram(msg);
    console.log('[Division Report] Sent to Telegram');
}

main().catch(console.error);