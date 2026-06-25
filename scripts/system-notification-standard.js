// scripts/system-notification-standard.js
// Standard notification functions for ALL divisions
// Usage: const { sendSuccessNotification, sendDailySummary, sendStaleDataAlert, sendQueueApprovalAlert } = require('./system-notification-standard');

const { sendAlert, sendAlertToChat } = require('./middleware/alert');
const { logDelivery } = require('./middleware/alert');
const { getQueueApprovalUrl } = require('./utils/runtime-targets');

const OWNER_CHAT_ID = '1474849212';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';

// ─── SUCCESS NOTIFICATION ──────────────────────────────────────────────────────
// Trigger when task completes successfully
async function sendSuccessNotification(client, divisi, task, details = '') {
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const taskLower = task.toLowerCase();
    
    // Determine emoji based on task type
    let emoji = '✅';
    if (taskLower.includes('patrol') || taskLower.includes('monitor') || taskLower.includes('analysis')) emoji = '📊';
    else if (taskLower.includes('mining') || taskLower.includes('discovery')) emoji = '⛏️';
    else if (taskLower.includes('optimization') || taskLower.includes('optimizer')) emoji = '⚙️';
    else if (taskLower.includes('error') || taskLower.includes('fail')) emoji = '🚨';
    
    const lines = [
        `${emoji} ${divisi.toUpperCase()} — ${task}`,
        `Klien: ${client}`,
        `${now} WIB`,
        '',
        details ? `📋 Results:\n${details}` : '',
        '',
        '— Tim Beriklan Agency'
    ].filter(Boolean).join('\n');

    const result = await sendAlertToChat(OWNER_CHAT_ID, lines);
    if (result && result.msg_id) {
        await logDelivery(result.msg_id, 'delivered').catch(() => {});
    }
    return { ok: true, client, divisi, task, msg_id: result?.msg_id };
}

// ─── DAILY SUMMARY ───────────────────────────────────────────────────────────
// Trigger at 08:00 and 18:00 WIB — summary of all divisions
async function sendDailySummary(divisiStats = {}) {
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    
    // Default stats if none provided
    const stats = {
        seo: divisiStats.seo || { published: 0, pending: 0 },
        gsc: divisiStats.gsc || { submitted: 0, errors: 0 },
        backlink: divisiStats.backlink || { submitted: 0, pending: 0 },
        ads: divisiStats.ads || { campaigns: 0, spend: 0, conv: 0 },
        meta: divisiStats.meta || { campaigns: 0, spend: 0 },
        analytics: divisiStats.analytics || { sessions: 0, conv: 0 }
    };

    const lines = [
        `📊 DAILY SUMMARY — ${now} WIB`,
        '',
        `🔍 SEO:`,
        `   Published: ${stats.seo.published} | Pending: ${stats.seo.pending}`,
        '',
        `🌐 GSC:`,
        `   Submitted: ${stats.gsc.submitted} | Errors: ${stats.gsc.errors}`,
        '',
        `🔗 Backlink:`,
        `   Submitted: ${stats.backlink.submitted} | Pending: ${stats.backlink.pending}`,
        '',
        `📢 Google Ads:`,
        `   Campaigns: ${stats.ads.campaigns} | Spend: Rp${(stats.ads.spend || 0).toLocaleString('id-ID')} | Conv: ${stats.ads.conv || 0}`,
        '',
        `📱 Meta Ads:`,
        `   Campaigns: ${stats.meta.campaigns} | Spend: Rp${(stats.meta.spend || 0).toLocaleString('id-ID')}`,
        '',
        `📈 Analytics:`,
        `   Sessions: ${stats.analytics.sessions || 0} | Conv: ${stats.analytics.conv || 0}`,
        '',
        '— Tim Beriklan Agency'
    ];

    await sendAlertToChat(OWNER_CHAT_ID, lines.join('\n'));
    return { ok: true, timestamp: now };
}

// ─── STALE DATA ALERT ────────────────────────────────────────────────────────
// Trigger when data >24h old
async function sendStaleDataAlert(client, dataType, hours, threshold = 24) {
    const severity = hours > threshold * 2 ? 'CRITICAL' : hours > threshold ? 'WARNING' : 'INFO';
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    
    const message = [
        `${severity === 'CRITICAL' ? '🚨' : severity === 'WARNING' ? '⚠️' : 'ℹ️'} Data Stale Alert [${severity}]`,
        `Klien: ${client}`,
        `${now} WIB`,
        '',
        `📊 Data Type: ${dataType}`,
        `⏱️ Age: ${hours} jam (threshold: ${threshold}h)`,
        '',
        `💡 Action: Check data collector for ${client}`,
        '',
        '— Tim Beriklan Agency'
    ].join('\n');

    await sendAlert(severity, 'DATA_STALE', client, message);
    return { ok: true, client, dataType, hours, severity };
}

// ─── QUEUE APPROVAL ALERT ─────────────────────────────────────────────────────
// Trigger when pending items >72h
async function sendQueueApprovalAlert(pendingCount, oldestHours, clients = []) {
    const severity = oldestHours > 168 ? 'CRITICAL' : oldestHours > 120 ? 'URGENT' : oldestHours > 72 ? 'WARNING' : 'INFO';
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    
    let clientList = '';
    if (clients.length > 0) {
        clientList = '\n' + clients.slice(0, 5).map(c => `   • ${c.name}: ${c.pending} items`).join('\n');
        if (clients.length > 5) clientList += `\n   ... dan ${clients.length - 5} klien lainnya`;
    }

    const message = [
        `${severity === 'CRITICAL' ? '🚨' : severity === 'URGENT' ? '🚨' : severity === 'WARNING' ? '⚠️' : 'ℹ️'} Queue Approval Stale [${severity}]`,
        `Klien: System`,
        `${now} WIB`,
        '',
        `📊 Total Pending: ${pendingCount} items`,
        `⏱️ Oldest: ${oldestHours} jam (threshold: 72h)${clientList}`,
        '',
        `💡 Action: Review pending items at ${getQueueApprovalUrl()}`,
        '',
        '— Tim Beriklan Agency'
    ].join('\n');

    await sendAlert(severity, 'QUEUE_STALE', 'System', message);
    return { ok: true, pendingCount, oldestHours };
}

// ─── ERROR NOTIFICATION ───────────────────────────────────────────────────────
// Trigger on any script error
async function sendErrorNotification(client, divisi, error, context = '') {
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    
    const message = [
        `🚨 ERROR — ${divisi.toUpperCase()}`,
        `Klien: ${client}`,
        `${now} WIB`,
        '',
        `❌ Error: ${error.message || error}`,
        context ? `\n📍 Context: ${context}` : '',
        '',
        `💡 Action: Check logs and fix error`,
        '',
        '— Tim Beriklan Agency'
    ].filter(Boolean).join('\n');

    await sendAlert('CRITICAL', 'SCRIPT_ERROR', client, message);
    return { ok: true, client, divisi, error };
}

// ─── DIVISION SUCCESS WRAPPERS ───────────────────────────────────────────────
async function seoWriterComplete(divisi, message) {
    return sendSuccessNotification('SEO', divisi, message, message);
}

async function seoPublishSuccess(client, keyword, url, gscStatus = '', backlinkStatus = '', sheetId = '') {
    const sheetUrl = sheetId ? `\n📊 Sheet: https://docs.google.com/spreadsheets/d/${sheetId}` : '';
    const extraInfo = [gscStatus || backlinkStatus ? `\n📍 GSC: ${gscStatus || '-'} | Backlink: ${backlinkStatus || '-'}` : '', sheetUrl].filter(Boolean).join('');
    return sendSuccessNotification(client, 'SEO', `Artikel published: "${keyword}"`, `🔗 ${url}${extraInfo}`);
}

async function gscIndexSuccess(client, url, status = 'submitted') {
    return sendSuccessNotification(client, 'GSC', `URL indexed: ${url}`, `📊 Status: ${status}`);
}

async function backlinkSubmitSuccess(client, keyword, sourceCount) {
    return sendSuccessNotification(client, 'Backlink', `Backlink submitted for: "${keyword}"`, `🔗 Sources: ${sourceCount}`);
}

async function adsPatrolSuccess(client, campaigns, spend, conv) {
    return sendSuccessNotification(client, 'Google Ads', `Patrol complete`, 
        `📢 Campaigns: ${campaigns} | Spend: Rp${spend.toLocaleString('id-ID')} | Conv: ${conv}`);
}

async function metaPatrolSuccess(client, campaigns, spend) {
    return sendSuccessNotification(client, 'Meta Ads', `Patrol complete`, 
        `📱 Campaigns: ${campaigns} | Spend: Rp${spend.toLocaleString('id-ID')}`);
}

async function analyticsReportSuccess(client, sessions, conv) {
    return sendSuccessNotification(client, 'Analytics', `Report generated`, 
        `📈 Sessions: ${sessions} | Conv: ${conv}`);
}

module.exports = {
    sendSuccessNotification,
    sendDailySummary,
    sendStaleDataAlert,
    sendQueueApprovalAlert,
    sendErrorNotification,
    // Division-specific wrappers
    seoWriterComplete,
    seoPublishSuccess,
    gscIndexSuccess,
    backlinkSubmitSuccess,
    adsPatrolSuccess,
    metaPatrolSuccess,
    analyticsReportSuccess
};
