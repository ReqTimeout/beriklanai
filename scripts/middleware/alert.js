// scripts/middleware/alert.js
const https = require('https');
const path = require('path');
const dotenv = require('dotenv');
const sqlite3 = require('sqlite3').verbose();
const { getOwnerTelegramChatId } = require('../utils/runtime-targets');
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });
dotenv.config({ path: '/root/.env' });

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = getOwnerTelegramChatId();

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

let schemaReadyPromise = null;
function ensureNotificationQueueSchema() {
    if (schemaReadyPromise) return schemaReadyPromise;

    schemaReadyPromise = (async () => {
        await dbRun(`
            CREATE TABLE IF NOT EXISTS notification_queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_name TEXT,
                message TEXT,
                status TEXT DEFAULT 'pending',
                sent_at DATETIME,
                error_msg TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        const cols = await dbAll(`PRAGMA table_info(notification_queue)`);
        const colSet = new Set(cols.map((c) => String(c.name || '').toLowerCase()));

        const alterStatements = [];
        if (!colSet.has('client_name')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN client_name TEXT`);
        if (!colSet.has('status')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN status TEXT DEFAULT 'pending'`);
        if (!colSet.has('sent_at')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN sent_at DATETIME`);
        if (!colSet.has('error_msg')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN error_msg TEXT`);

        for (const sql of alterStatements) {
            try { await dbRun(sql); } catch (_) {}
        }
    })().catch((err) => {
        schemaReadyPromise = null;
        throw err;
    });

    return schemaReadyPromise;
}

ensureNotificationQueueSchema().catch((err) => {
    console.error('[alert] Failed to ensure notification_queue schema:', err.message);
});

function escapeHTML(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ─── Event label mapping: technical → Indonesian business ────────────────────
const EVENT_LABELS = {
    'WORKER_NOT_RUNNING':       'Pekerja otomatis tidak berjalan',
    'WORKER_ERROR':             'Pekerja AI mengalami masalah',
    'WORKER_SUCCESS':           'Pekerja AI selesai',
    'GSC_INDEX_DELAYED':        'Halaman belum muncul di Google',
    'GSC_CHECKER_SUMMARY':      'Pengecekan Google Search Console selesai',
    'GSC_RESUBMIT':             'URL dikirim ulang ke Google',
    'SYSTEM_NOTICE':            'Info Sistem Beriklan',
    'WA_BRIEF_SUMMARY':         'Laporan harian terkirim',
    'OWNER_BRIEF':              'Brief Harian',
    'OWNER_WA_BRIEF':           'Brief Pemilik',
    'LP_AUDIT_COMPLETE':        'Audit landing page selesai',
    'LP_AUDIT_RUN':             'Memeriksa performa halaman website',
    'CREDENTIAL_EXPIRED':       'Akses platform perlu diperbarui',
    'CREDENTIAL_CHECK':         'Pengecekan koneksi platform',
    'CREDENTIAL_FAILED':        'Koneksi platform gagal',
    'STRATEGY_EXECUTED':        'Strategi berhasil dijalankan',
    'STRATEGY_PROPOSED':        'Strategi baru diusulkan',
    'BACKLINK_SUBMITTED':       'Backlink berhasil dikirim',
    'ARTICLE_PUBLISHED':        'Artikel berhasil tayang',
    'SEO_ARTICLE_PUBLISHED':    'Artikel SEO berhasil tayang',
    'SEO_ARTICLE_FAILED':       'Artikel SEO gagal diproses',
    'ADS_ALERT':                'Update Iklan',
    'META_ALERT':               'Update Meta Ads',
    'ADS_MONITOR':              'Update Data Iklan',
    'SYNC_COMPLETE':            'Sinkronisasi data selesai',
    'REPORT_GENERATED':         'Laporan berhasil dibuat',
    'ONBOARD_COMPLETE':         'Klien baru berhasil onboard',
    'CNS_INCIDENT':             'Ringkasan kejadian sistem',
    'WATCHDOG_ALERT':           'Pemantauan sistem: perlu perhatian',
    'RECONCILIATION':           'Pengecekan data harian selesai',
    'SHEET_WRITE_ERROR':        'Gagal tulis ke Google Sheet',
    'BACKFILL_COMPLETE':        'Data historis berhasil diimpor',
    // ── DIVISION JOB LIFECYCLE EVENTS (NEW) ────────────────────────────────
    'ADS_PATROL_START':         'Google Ads patrol dimulai',
    'ADS_PATROL_COMPLETE':      'Google Ads patrol selesai',
    'META_PATROL_START':        'Meta Ads patrol dimulai',
    'META_PATROL_COMPLETE':     'Meta Ads patrol selesai',
    'SEO_WRITER_START':         'SEO Writer dimulai',
    'SEO_WRITER_COMPLETE':      'SEO Writer selesai',
    'ANALYTICS_WORKER_START':   'Analytics worker dimulai',
    'ANALYTICS_WORKER_COMPLETE':'Analytics worker selesai',
    'OUTBOUND_PIPELINE_START':  'Outbound pipeline dimulai',
    'OUTBOUND_PIPELINE_COMPLETE':'Outbound pipeline selesai',
    'OUTBOUND_EMAIL_SENT':      'Email outbound terkirim',
    'OUTBOUND_DM_SENT':         'DM outbound terkirim',
    'BRIEFING_START':           'Briefing dimulai',
    'BRIEFING_COMPLETE':        'Briefing selesai',
    'CAMPAIGN_IDLE':            'Campaign tidak aktif!',
    'DATA_STALE':               'Data belum diperbarui',
    'GSC_INDEX_ESCALATION':     'GSC indexing butuh perhatian',
};

// ─── Actionable guidance per event ───────────────────────────────────────────
const EVENT_GUIDANCE = {
    'GSC_INDEX_DELAYED':    'Tidak perlu tindakan segera — sistem sudah coba kirim ulang ke Google. Halaman biasanya muncul dalam 3–14 hari.',
    'CREDENTIAL_EXPIRED':   'Buka Dashboard → Akses Platform → klik Test Koneksi untuk cek mana yang perlu reconnect.',
    'CREDENTIAL_FAILED':    'Buka Dashboard → Akses Platform → klik Reconnect untuk platform yang merah.',
    'WORKER_NOT_RUNNING':   'Sistem sedang memperbaiki sendiri. Jika warning muncul lagi besok, buka Dashboard → Pekerja & Jadwal.',
    'WORKER_ERROR':         'Sistem akan retry otomatis. Jika error berlanjut 3x, buka Dashboard → Pekerja & Jadwal.',
    'SEO_ARTICLE_FAILED':   'Cek ladder OpenRouter free, fallback OpenClaw Brain, kredensial publisher website, dan status antrean keyword client.',
    'SHEET_WRITE_ERROR':    'Data akan dicoba lagi di run berikutnya. Jika sudah 24 jam, cek koneksi Google Sheet di menu Pengaturan.',
    // ── NEW DIVISION JOB LIFECYCLE GUIDANCE ───────────────────────────────
    'ADS_PATROL_START':     'Patrol Google Ads sedang收集 data...',
    'ADS_PATROL_COMPLETE':  'Data Google Ads sudah diperbarui. Cek dashboard untuk detail.',
    'META_PATROL_START':    'Patrol Meta Ads sedang收集 data...',
    'META_PATROL_COMPLETE': 'Data Meta Ads sudah diperbarui.',
    'SEO_WRITER_START':     'SEO Writer sedang membuat artikel...',
    'SEO_WRITER_COMPLETE':  'Artikel SEO sudah dipublikasikan.',
    'ANALYTICS_WORKER_START': 'Analytics worker sedang memproses...',
    'ANALYTICS_WORKER_COMPLETE': 'Data analytics sudah diperbarui.',
    'OUTBOUND_PIPELINE_START': 'Outbound pipeline dijalankan...',
    'OUTBOUND_PIPELINE_COMPLETE': 'Outbound pipeline selesai.',
    'OUTBOUND_EMAIL_SENT':  'Email sudah dikirim ke prospect.',
    'OUTBOUND_DM_SENT':     'DM sudah dikirim ke prospect.',
    'BRIEFING_START':       'Briefing sedang dibuat...',
    'BRIEFING_COMPLETE':    'Briefing sudah dikirim.',
    'CAMPAIGN_IDLE':        '⚠️ Campaign tidak ada aktivitas! Cek apakah pipeline outbound masih berjalan.',
    'DATA_STALE':          'Data sudah lama tidak diperbarui. Cek worker terkait.',
    'GSC_INDEX_ESCALATION': 'GSC indexing butuh intervensi manual.',
};

// ─── Sanitize technical error text ───────────────────────────────────────────
function sanitizeTechnical(text) {
    if (!text) return '';
    const raw = String(text);
    return raw
        // Remove raw error codes / stack traces
        .replace(/Request had insufficient authentication scopes\./gi, 'Akses Google perlu diperbarui.')
        .replace(/insufficient[_\s]authentication[_\s]scopes?/gi, 'akses belum lengkap')
        .replace(/ECONNREFUSED|ETIMEDOUT|ENOTFOUND/g, 'koneksi gagal')
        .replace(/401|403|429|500|503/g, match => ({
            '401': 'akses ditolak', '403': 'tidak diizinkan',
            '429': 'terlalu banyak request', '500': 'server error',
            '503': 'server tidak tersedia'
        }[match] || match))
        .replace(/❓ Check Failed/g, 'belum bisa dicek')
        .replace(/\bsitemap\b/gi, 'peta halaman (sitemap)')
        .replace(/\bcron\b/gi, (match, offset, source) => {
            // Preserve CLI snippets such as "openclaw cron list ..." in error details.
            const lower = String(source || '').toLowerCase();
            const start = Math.max(0, Number(offset || 0) - 30);
            const end = Math.min(lower.length, Number(offset || 0) + 20);
            const window = lower.slice(start, end);

            const looksLikeCli =
                /openclaw(?:\s+|\s*"\s*")cron/.test(window) ||
                /cron(?:\s+|\s*"\s*")(list|add|rm|run|enable|disable|pause|resume|status)\b/.test(window);

            return looksLikeCli ? match : 'jadwal otomatis';
        })
        .replace(/\blastRun\b/g, 'terakhir jalan')
        .replace(/\bNULL\b/g, 'belum ada')
        .replace(/\[DEBUG\]/gi, '')
        .replace(/\[WARNING\]/gi, '⚠️')
        .replace(/\[INFO\]/gi, 'ℹ️')
        .replace(/GSC_INDEX_DELAYED|GSC_CHECKER_SUMMARY|SYSTEM_NOTICE|WORKER_NOT_RUNNING/g, '')
        .replace(/━+/g, '─────────────')
        // Clean up excessive newlines
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function parseAlertArgs(args = []) {
    const [a0, a1, a2, a3, a4, a5, a6, a7] = args;
    const rawLevel = String(a0 || '').trim();
    const normalizedLevel = rawLevel.toUpperCase();
    const knownLevels = new Set(['CRITICAL', 'URGENT', 'WARNING', 'INFO', 'SUCCESS']);

    // Legacy mode: sendAlert('free text message')
    if (args.length <= 1 || !knownLevels.has(normalizedLevel)) {
        const summary = String(a0 || '').trim();
        return {
            level: 'INFO',
            event: 'SYSTEM_NOTICE',
            client: 'System',
            summary: summary || 'Notifikasi sistem.',
            detail: '',
            action: '',
            clientId: null,
            pendingCount: null,
        };
    }

    // Structured mode: sendAlert(level, event, client, summary, ...)
    return {
        level: normalizedLevel,
        event: String(a1 || 'SYSTEM_NOTICE'),
        client: String(a2 || 'System'),
        summary: String(a3 || '').trim() || 'Notifikasi sistem.',
        detail: String(a4 || ''),
        action: String(a5 || ''),
        clientId: a6 || null,
        pendingCount: a7 || null,
    };
}

// ─── Skip noisy debug/summary alerts that add no value ──────────────────────
const SKIP_EVENTS = new Set([
    'GSC_CHECKER_SUMMARY',
    'WA_BRIEF_SUMMARY',
    'WORKER_SUCCESS',       // routine — too frequent
    // 'ADS_MONITOR' removed - operational awareness needed
    // 'SYNC_COMPLETE' removed - operational awareness needed
    'RECONCILIATION',       // daily routine
    'CREDENTIAL_CHECK',     // routine check — only failures matter
    'REPORT_GENERATED',     // internal — not client-facing
    // JOB_STARTED and JOB_COMPLETED removed - too noisy if every script
    // Use division-specific started/completed events with cooldowns below
]);

// Events that go to queue only (batched recap, not immediate Telegram)
const QUEUE_ONLY_EVENTS = new Set([
    'BACKLINK_SUBMITTED',
    'LP_AUDIT_COMPLETE',
    'LP_AUDIT_RUN',
    'STRATEGY_PROPOSED',
    'STRATEGY_EXECUTED',
    'BACKFILL_COMPLETE',
    'ONBOARD_COMPLETE',
    'SHEET_WRITE_ERROR',
    'OWNER_BRIEF',
    'OWNER_WA_BRIEF',
]);

// Cooldown windows (seconds) per event — dedup within window
const COOLDOWN_SECONDS = {
    'GSC_INDEX_DELAYED':    86400,   // max 1x per client per 24h
    'ADS_PATROL_ALERT':     14400,  // max 1x per client per 4h (was missing → defaulted to 30min)
    'GSC_RESUBMIT':         86400,
    'CREDENTIAL_EXPIRED':   21600,   // max 1x per 6h
    'CREDENTIAL_FAILED':    21600,
    'WORKER_NOT_RUNNING':   21600,
    'WORKER_ERROR':         10800,   // max 1x per 3h
    'WATCHDOG_ALERT':       21600,
    'CNS_INCIDENT':         3600,
    'ADS_ALERT':            3600,
    'META_ALERT':           3600,
    'SYSTEM_NOTICE':        300,     // 5 min dedup for generic notices
    // ── DIVISION JOB LIFECYCLE COOLDOWNS (NEW) ───────────────────────────
    'ADS_PATROL_START':     7200,    // max 1x per 2h
    'ADS_PATROL_COMPLETE':  7200,   // max 1x per 2h
    'META_PATROL_START':    3600,    // max 1x per hour
    'META_PATROL_COMPLETE': 3600,   // max 1x per hour
    'SEO_WRITER_START':     7200,    // max 1x per 2h
    'SEO_WRITER_COMPLETE':  7200,   // max 1x per 2h
    'ANALYTICS_WORKER_START': 21600, // max 1x per 6h
    'ANALYTICS_WORKER_COMPLETE': 21600,
    'OUTBOUND_PIPELINE_START': 43200, // max 1x per 12h
    'OUTBOUND_PIPELINE_COMPLETE': 43200,
    'OUTBOUND_EMAIL_SENT':  3600,    // max 1x per hour (batch)
    'OUTBOUND_DM_SENT':     3600,   // max 1x per hour (batch)
    'BRIEFING_START':        7200,    // max 1x per 2h
    'BRIEFING_COMPLETE':     7200,   // max 1x per 2h
    'CAMPAIGN_IDLE':        43200,  // max 1x per 12h (critical alert)
    'DATA_STALE':           14400,   // max 1x per 4h
    'GSC_INDEX_ESCALATION': 43200,  // max 1x per 12h
};
const DEFAULT_COOLDOWN = 1800; // 30 min for any unmapped event

// In-memory dedup map: key → last_sent timestamp (ms)
// Backed by DB for persistence across process restarts where critical
const _dedupCache = new Map();

async function isDuplicate(dedupKey, cooldownSec) {
    const nowMs = Date.now();
    const cooldownMs = cooldownSec * 1000;

    // Check in-memory first (fast path)
    const lastMs = _dedupCache.get(dedupKey);
    if (lastMs && (nowMs - lastMs) < cooldownMs) return true;

    // Check DB for persistence across runs
    return new Promise((resolve) => {
        db.get(
            `SELECT sent_at FROM alert_dedup WHERE dedup_key = ? AND sent_at > datetime('now', ?)`,
            [dedupKey, `-${cooldownSec} seconds`],
            (err, row) => {
                if (row) {
                    _dedupCache.set(dedupKey, nowMs); // warm the memory cache
                    resolve(true);
                } else {
                    resolve(false);
                }
            }
        );
    });
}

function markSent(dedupKey) {
    _dedupCache.set(dedupKey, Date.now());
    db.run(
        `INSERT INTO alert_dedup (dedup_key, sent_at) VALUES (?, datetime('now'))
         ON CONFLICT(dedup_key) DO UPDATE SET sent_at = datetime('now')`,
        [dedupKey]
    );
}

let _dedupTableReady = false;
async function ensureAlertDedupTable() {
    if (_dedupTableReady) return;
    await dbRun(`CREATE TABLE IF NOT EXISTS alert_dedup (
        dedup_key TEXT PRIMARY KEY,
        sent_at   DATETIME NOT NULL
    )`);
    _dedupTableReady = true;
}

async function sendAlert(level, event, client, summary, detail, action, clientId, pendingCount) {
    await ensureNotificationQueueSchema();
    await ensureAlertDedupTable();
    if (!BOT_TOKEN || !CHAT_ID) return;

    const parsed = parseAlertArgs([level, event, client, summary, detail, action, clientId, pendingCount]);

    // Skip noisy low-value alerts entirely
    if (SKIP_EVENTS.has(parsed.event)) return;

    // Suppress pure debug/run-summary legacy text
    const rawSummary = parsed.summary;
    if (/\[DEBUG\]|\[INFO\].*GSC_CHECKER|\⚙️.*GSC_CHECKER/i.test(rawSummary) && parsed.event === 'SYSTEM_NOTICE') return;

    const isCritical = ['CRITICAL', 'URGENT'].includes(parsed.level);
    const isWarning  = parsed.level === 'WARNING';
    const em = isCritical ? '🚨' : isWarning ? '⚠️' : '✅';

    const eventLabel = EVENT_LABELS[parsed.event] || sanitizeTechnical(parsed.event.replace(/_/g, ' ').toLowerCase());
    const clientLabel = parsed.client && parsed.client !== 'System' ? parsed.client : null;
    const guidance = EVENT_GUIDANCE[parsed.event] || null;

    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

    // Build human-readable message
    const lines = [];
    lines.push(`${em} ${eventLabel}`);
    if (clientLabel) lines.push(`Klien: ${clientLabel}`);
    lines.push(`${now} WIB`);
    lines.push('');

    const cleanSummary = sanitizeTechnical(rawSummary);
    if (cleanSummary) lines.push(cleanSummary);

    const cleanDetail = sanitizeTechnical(parsed.detail);
    if (cleanDetail) { lines.push(''); lines.push(cleanDetail); }

    if (guidance) {
        lines.push(''); lines.push(`💡 ${guidance}`);
    } else if (parsed.action) {
        const cleanAction = sanitizeTechnical(parsed.action);
        if (cleanAction) { lines.push(''); lines.push(`💡 ${cleanAction}`); }
    }

    lines.push(''); lines.push('— Tim Beriklan Agency');
    const msg = lines.join('\n');

    // ── Dedup check ──────────────────────────────────────────────────────────
    const dedupKey = `${parsed.event}:${String(parsed.client || 'System')}`;
    const cooldown  = COOLDOWN_SECONDS[parsed.event] || DEFAULT_COOLDOWN;
    const duplicate = !isCritical && await isDuplicate(dedupKey, cooldown);
    if (duplicate) {
        // Still log to queue as archived (so we have history) but don't send Telegram
        db.run(
            "INSERT INTO notification_queue (client_name, message, status, sent_at) VALUES (?, ?, 'archived', datetime('now'))",
            [String(parsed.client || 'System'), msg]
        );
        return;
    }

    // Batch non-critical events that aren't actionable right now
    const queueOnly = !isCritical && QUEUE_ONLY_EVENTS.has(parsed.event);

    if (isCritical) {
        // CRITICAL → send with retry (up to 3x with backoff)
        await sendAlertWithRetry(CHAT_ID, msg);
        markSent(dedupKey);
        db.run(
            "INSERT INTO notification_queue (client_name, message, status, sent_at) VALUES (?, ?, 'sent', datetime('now'))",
            [String(parsed.client || 'System'), msg]
        );
    } else if (queueOnly) {
        // Queue for batch recap — do NOT send immediately
        db.run(
            "INSERT INTO notification_queue (client_name, message, status) VALUES (?, ?, 'pending')",
            [String(parsed.client || 'System'), msg]
        );
        markSent(dedupKey);
    } else {
        // Send directly but non-blocking
        setImmediate(() => sendAlertWithRetry(CHAT_ID, msg).catch(() => {}));
        markSent(dedupKey);
        db.run(
            "INSERT INTO notification_queue (client_name, message, status, sent_at) VALUES (?, ?, 'sent', datetime('now'))",
            [String(parsed.client || 'System'), msg]
        );
    }
}

const MAX_RETRIES = 3;
const RETRY_DELAYS  = [5000, 15000, 30000]; // 5s → 15s → 30s

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Core send with delivery tracking ─────────────────────────────────────────
function sendAlertToChat(chatId, message) {
    if (!BOT_TOKEN || !chatId) return Promise.resolve(false);
    return new Promise((resolve) => {
        const payload = JSON.stringify({ chat_id: String(chatId), text: message });
        let msgId = null;
        const req = https.request({
            hostname: 'api.telegram.org',
            path: `/bot${BOT_TOKEN}/sendMessage`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        }, (res) => {
            res.on('data', () => {});
            res.on('end', () => {
                if (res.statusCode === 200) {
                    // Extract msg_id from response headers if available
                    const mid = res.headers['x-message-id'] || res.headers['message-id'];
                    if (mid) logDelivery(mid, 'delivered');
                    resolve({ ok: true, msg_id: mid || `sc-${Date.now()}` });
                } else {
                    resolve({ ok: false, statusCode: res.statusCode });
                }
            });
        });
        req.on('error', (e) => { console.error('[alert] Telegram send error:', e.message); resolve({ ok: false, error: e.message }); });
        req.write(payload);
        req.end();
    });
}

// ── Delivery logging ──────────────────────────────────────────────────────────
let _deliveryTableReady = false;
async function ensureDeliveryTable() {
    if (_deliveryTableReady) return;
    await dbRun(`CREATE TABLE IF NOT EXISTS alert_delivery (
        msg_id    TEXT PRIMARY KEY,
        sent_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
        status    TEXT DEFAULT 'sent',
        retries   INTEGER DEFAULT 0,
        last_retry_at DATETIME
    )`);
    _deliveryTableReady = true;
}

async function logDelivery(msgId, status, retries = 0) {
    try {
        await ensureDeliveryTable();
        await dbRun(
            `INSERT INTO alert_delivery (msg_id, status, retries, last_retry_at) VALUES (?, ?, ?, datetime('now'))
             ON CONFLICT(msg_id) DO UPDATE SET status = ?, retries = ?, last_retry_at = datetime('now')`,
            [String(msgId), status, retries, status, retries]
        );
    } catch (_) {}
}

// ── Retry wrapper ──────────────────────────────────────────────────────────────
async function sendAlertWithRetry(chatId, message) {
    await ensureAlertDedupTable();
    await ensureDeliveryTable();
    if (!BOT_TOKEN || !chatId) return false;

    let lastResult = { ok: false };

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (attempt > 0) {
            const delayMs = RETRY_DELAYS[attempt - 1] || 30000;
            console.log(`[alert] Retry ${attempt}/${MAX_RETRIES} in ${delayMs}ms…`);
            await sleep(delayMs);
        }

        lastResult = await sendAlertToChat(chatId, message);
        if (lastResult.ok) {
            if (lastResult.msg_id) logDelivery(lastResult.msg_id, 'delivered');
            return { ok: true, msg_id: lastResult.msg_id, attempts: attempt + 1 };
        }
    }

    // All retries failed → save to pending_queue for manual review
    console.error('[alert] All retries failed. Saving to pending_alerts queue.');
    logDelivery(`pending-${Date.now()}`, 'failed', MAX_RETRIES);
    try {
        await dbRun(`CREATE TABLE IF NOT EXISTS pending_alerts (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id    TEXT,
            message    TEXT,
            attempts   INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            status     TEXT DEFAULT 'pending'
        )`);
        await dbRun(
            `INSERT INTO pending_alerts (chat_id, message, attempts, status) VALUES (?, ?, ?, 'pending')`,
            [String(chatId), message, MAX_RETRIES]
        );
    } catch (_) {}

    return { ok: false, attempts: MAX_RETRIES + 1 };
}

module.exports = { sendAlert, sendAlertToChat, sendAlertWithRetry, logDelivery };

