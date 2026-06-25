// scripts/middleware/notify.js
// Standardized job lifecycle notifications for Agency OS
// Use these helpers to ensure consistent, non-spammy notifications

const { sendAlert } = require('./alert');

const DIVISIONS = {
    ADS: 'ADS',
    META: 'META',
    SEO: 'SEO',
    ANALYTICS: 'ANALYTICS',
    OUTBOUND: 'OUTBOUND',
    BRIEFING: 'BRIEFING',
    SYSTEM: 'SYSTEM'
};

function jobStarted(division, client = 'System', details = '') {
    const eventMap = {
        ADS: 'ADS_PATROL_START',
        META: 'META_PATROL_START',
        SEO: 'SEO_WRITER_START',
        ANALYTICS: 'ANALYTICS_WORKER_START',
        OUTBOUND: 'OUTBOUND_PIPELINE_START',
        BRIEFING: 'BRIEFING_START',
        SYSTEM: 'WORKER_STARTED'
    };
    const event = eventMap[division] || 'WORKER_STARTED';
    const messages = {
        ADS: `🔄 Patrol Google Ads dimulai${details ? `: ${details}` : ''}`,
        META: `🔄 Patrol Meta Ads dimulai${details ? `: ${details}` : ''}`,
        SEO: `🔄 SEO Writer dimulai${details ? `: ${details}` : ''}`,
        ANALYTICS: `🔄 Analytics worker dimulai${details ? `: ${details}` : ''}`,
        OUTBOUND: `🔄 Outbound pipeline dimulai${details ? `: ${details}` : ''}`,
        BRIEFING: `🔄 Briefing dimulai${details ? `: ${details}` : ''}`,
        SYSTEM: `🔄 Worker dimulai${details ? `: ${details}` : ''}`
    };
    return sendAlert('INFO', event, client, messages[division] || messages.SYSTEM);
}

function jobCompleted(division, client = 'System', details = '') {
    const eventMap = {
        ADS: 'ADS_PATROL_COMPLETE',
        META: 'META_PATROL_COMPLETE',
        SEO: 'SEO_WRITER_COMPLETE',
        ANALYTICS: 'ANALYTICS_WORKER_COMPLETE',
        OUTBOUND: 'OUTBOUND_PIPELINE_COMPLETE',
        BRIEFING: 'BRIEFING_COMPLETE',
        SYSTEM: 'WORKER_SUCCESS'
    };
    const event = eventMap[division] || 'WORKER_SUCCESS';
    const messages = {
        ADS: `✅ Patrol Google Ads selesai${details ? `: ${details}` : ''}`,
        META: `✅ Patrol Meta Ads selesai${details ? `: ${details}` : ''}`,
        SEO: `✅ SEO Writer selesai${details ? `: ${details}` : ''}`,
        ANALYTICS: `✅ Analytics worker selesai${details ? `: ${details}` : ''}`,
        OUTBOUND: `✅ Outbound pipeline selesai${details ? `: ${details}` : ''}`,
        BRIEFING: `✅ Briefing selesai${details ? `: ${details}` : ''}`,
        SYSTEM: `✅ Worker selesai${details ? `: ${details}` : ''}`
    };
    return sendAlert('SUCCESS', event, client, messages[division] || messages.SYSTEM);
}

function jobFailed(division, client, error, context = '') {
    const event = 'WORKER_ERROR';
    const msg = `🔴 ${division} gagal${context ? ` (${context})` : ''}: ${error}`;
    return sendAlert('ERROR', event, client, msg);
}

function dataStale(client, dataType, hoursStale) {
    return sendAlert('CRITICAL', 'DATA_STALE', client,
        `⚠️ Data ${dataType} sudah ${hoursStale} jam tidak diperbarui!`,
        `Data terakhir diperbarui ${hoursStale} jam yang lalu. Worker terkait mungkin perlu di-restart.`);
}

function credentialProblem(division, client, credential, error = '') {
    return sendAlert('URGENT', 'CREDENTIAL_FAILED', client,
        `🔴 Credential ${credential} bermasalah${error ? `: ${error}` : ''}`,
        `Cek koneksi ${credential} di Dashboard → Akses Platform.`);
}

function emailSent(client, recipient, subject) {
    return sendAlert('INFO', 'OUTBOUND_EMAIL_SENT', client,
        `📧 Email terkirim`,
        `To: ${recipient}\nSubject: ${subject}`);
}

function dmSent(client, platform, recipient) {
    return sendAlert('INFO', 'OUTBOUND_DM_SENT', client,
        `💬 DM terkirim via ${platform}`,
        `To: ${recipient}`);
}

function campaignIdle(client, daysSinceLastActivity) {
    return sendAlert('CRITICAL', 'CAMPAIGN_IDLE', client,
        `🚨 Campaign outbound tidak aktif selama ${daysSinceLastActivity} hari!`,
        `Pipeline outbound mungkin perlu di-restart atau ada masalah dengan credential.`);
}

function gscIndexEscalation(client, url, status) {
    return sendAlert('WARNING', 'GSC_INDEX_ESCALATION', client,
        `⚠️ GSC Indexing escalation: ${url}`,
        `Status: ${status}. Mungkin perlu submit manual atau cek quota.`);
}

module.exports = {
    DIVISIONS,
    jobStarted,
    jobCompleted,
    jobFailed,
    dataStale,
    credentialProblem,
    emailSent,
    dmSent,
    campaignIdle,
    gscIndexEscalation
};