// backend/shared/notify/alert.js
// Phase 2 — High-level notify.alert() API.
// Routes events to one of three sinks based on severity + queue_only flag:
//   - 'sent'    : immediate Telegram + queue row marked sent
//   - 'pending' : enqueue only, dispatcher cron will batch-deliver later
//   - 'failed'  : all retries failed, row marked failed for manual review
//
// Includes dedup (event:client → cooldown seconds) using in-memory cache +
// optional DB-backed dedup table.
//
// Coexists with scripts/middleware/alert.js (legacy sendAlert). This new API
// is the Phase 2 single source of truth. Legacy callers are NOT migrated in
// this slice — that's a later worker/cron migration (slice 5-6).

'use strict';

const { makeTelegram } = require('./telegram');
const { makeQueue } = require('./queue');

const DEFAULT_COOLDOWN_SEC = 1800; // 30 min

function makeAlert({
    db, // { run, all, get } — required
    botToken = process.env.TELEGRAM_BOT_TOKEN || '',
    defaultChatId = process.env.TELEGRAM_DEFAULT_CHAT_ID || process.env.TELEGRAM_OWNER_CHAT_ID || '',
    logger = require('../logger').logger,
    cooldowns = {},
    queueOnlyEvents = new Set(),
    skipEvents = new Set(),
    dedupTable = 'alert_dedup',
    maxRetries = 3,
} = {}) {
    if (!db) throw new Error('[notify.alert] db deps are required');
    const queue = makeQueue({ run: db.run, all: db.all, get: db.get });
    const telegram = makeTelegram({ botToken, logger });

    // In-memory dedup cache (warm path) backed by table.
    const memCache = new Map();
    let dedupTableReady = false;

    async function ensureDedupTable() {
        if (dedupTableReady) return;
        await db.run(
            `CREATE TABLE IF NOT EXISTS ${dedupTable} (
                dedup_key TEXT PRIMARY KEY,
                sent_at   DATETIME NOT NULL
            )`
        );
        dedupTableReady = true;
    }

    async function isDuplicate(key, cooldownSec) {
        await ensureDedupTable();
        const lastMs = memCache.get(key);
        const cooldownMs = cooldownSec * 1000;
        if (lastMs && (Date.now() - lastMs) < cooldownMs) return true;
        // Check DB for persistence across restarts.
        const row = await db.get(
            `SELECT 1 AS hit FROM ${dedupTable}
              WHERE dedup_key = ? AND sent_at > datetime('now', ?)`,
            [key, `-${cooldownSec} seconds`]
        );
        if (row && row.hit) {
            memCache.set(key, Date.now());
            return true;
        }
        return false;
    }

    async function markSent(key) {
        memCache.set(key, Date.now());
        try {
            await db.run(
                `INSERT INTO ${dedupTable} (dedup_key, sent_at) VALUES (?, datetime('now'))
                 ON CONFLICT(dedup_key) DO UPDATE SET sent_at = datetime('now')`,
                [key]
            );
        } catch (e) {
            logger.warn('notify.alert.markSent failed', { error: e.message, key });
        }
    }

    /**
     * Build Indonesian-friendly message body.
     */
    function buildMessage({ level = 'INFO', event = 'SYSTEM_NOTICE', client = 'System', summary = '', detail = '', action = '', now = null }) {
        const isCritical = ['CRITICAL', 'URGENT'].includes(level);
        const isWarning = level === 'WARNING';
        const em = isCritical ? '🚨' : isWarning ? '⚠️' : '✅';
        const stamp = (now || new Date()).toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
        });
        const lines = [];
        lines.push(`${em} ${event.replace(/_/g, ' ')}`);
        if (client && client !== 'System') lines.push(`Klien: ${client}`);
        lines.push(`${stamp} WIB`);
        if (summary) lines.push('', String(summary));
        if (detail) lines.push('', String(detail));
        if (action) lines.push('', `💡 ${String(action)}`);
        lines.push('', '— Tim Beriklan Agency');
        return lines.join('\n');
    }

    /**
     * Main public API.
     * @param {Object} opts
     * @param {string} [opts.level]   CRITICAL | URGENT | WARNING | INFO | SUCCESS
     * @param {string} [opts.event]   machine event name (e.g. 'WORKER_ERROR')
     * @param {string} [opts.client]  client name or 'System'
     * @param {string} [opts.summary] 1-line summary
     * @param {string} [opts.detail]  optional multi-line detail
     * @param {string} [opts.action]  optional guidance / next step
     * @param {string} [opts.chatId]  override default chat (default: defaultChatId)
     * @param {boolean}[opts.skipDedup] bypass cooldown check (for testing)
     * @returns {Promise<{ok:boolean, queued:boolean, sent:boolean, deduped:boolean, id:number|null}>}
     */
    async function alert(opts = {}) {
        const {
            level = 'INFO', event = 'SYSTEM_NOTICE', client = 'System',
            summary = '', detail = '', action = '',
            chatId, skipDedup = false,
        } = opts;
        const chat = chatId || defaultChatId;
        const isCritical = ['CRITICAL', 'URGENT'].includes(level);
        const dedupKey = `${event}:${client}`;

        // 1) skip noisy events entirely
        if (skipEvents.has(event)) {
            return { ok: true, queued: false, sent: false, deduped: true, id: null, skipped: true };
        }

        // 2) dedup
        if (!skipDedup && !isCritical) {
            const cooldown = cooldowns[event] || DEFAULT_COOLDOWN_SEC;
            const dup = await isDuplicate(dedupKey, cooldown);
            if (dup) {
                // Archive (history) but don't send.
                const row = await queue.insert({ clientName: client, message: buildMessage({ level, event, client, summary, detail, action }), status: 'archived' });
                return { ok: true, queued: false, sent: false, deduped: true, id: row.id };
            }
        }

        const message = buildMessage({ level, event, client, summary, detail, action });
        const queueOnly = queueOnlyEvents.has(event);

        // 3) enqueue first (audit trail — never lose a message)
        const inserted = await queue.insert({
            clientName: client,
            message,
            status: 'pending',
        });
        const id = inserted.id;

        // 4) critical or non-queue-only → send now
        if (isCritical || !queueOnly) {
            const result = await telegram.send(chat, message, { retries: maxRetries });
            if (result.ok) {
                await markSent(dedupKey);
                await queue.markStatus(id, 'sent');
                return { ok: true, queued: false, sent: true, deduped: false, id, msg_id: result.msg_id };
            }
            await queue.markStatus(id, 'failed', result.error || `attempts=${result.attempts}`);
            return { ok: false, queued: false, sent: false, deduped: false, id, error: result.error || 'send_failed' };
        }

        // 5) queue-only → just enqueue, dispatcher cron will handle
        await markSent(dedupKey);
        await queue.markStatus(id, 'pending');
        return { ok: true, queued: true, sent: false, deduped: false, id };
    }

    return {
        alert,
        buildMessage,
        queue,
        telegram,
        isDuplicate,
        markSent,
        ensureDedupTable,
    };
}

module.exports = { makeAlert, DEFAULT_COOLDOWN_SEC };
