// scripts/notification-dispatcher.js
// Batch success alerts into one recap every 3 hours
require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const { sendAlertToChat } = require('./middleware/alert');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

const TELEGRAM_MESSAGE_LIMIT = 4000;

function splitMessage(text, limit = TELEGRAM_MESSAGE_LIMIT) {
    const lines = text.split('\n');
    const chunks = [];
    let current = '';
    for (const line of lines) {
        const candidate = current + line + '\n';
        if (candidate.length > limit && current) {
            chunks.push(current.trimEnd());
            current = line + '\n';
        } else {
            current = candidate;
        }
    }
    if (current.trim()) chunks.push(current.trimEnd());
    return chunks.length > 0 ? chunks : [text.slice(0, limit)];
}

async function sendChunked(chatId, text) {
    const chunks = splitMessage(text);
    for (const chunk of chunks) {
        const ok = await sendAlertToChat(chatId, chunk);
        if (!ok) return false;
    }
    return true;
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function getNotificationSlaMinutes() {
    const raw = Number(process.env.OPENCLAW_NOTIFICATION_QUEUE_SLA_MINUTES || 60);
    if (!Number.isFinite(raw)) return 60;
    return Math.max(1, Math.min(24 * 60, Math.round(raw)));
}

async function ensureNotificationDispatchColumns() {
    const cols = await dbAll(`PRAGMA table_info(notification_queue)`);
    const colSet = new Set(cols.map((c) => String(c.name || '').toLowerCase()));
    const alterStatements = [];
    if (!colSet.has('queued_at')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN queued_at DATETIME`);
    if (!colSet.has('dispatched_at')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN dispatched_at DATETIME`);
    if (!colSet.has('delivered_at')) alterStatements.push(`ALTER TABLE notification_queue ADD COLUMN delivered_at DATETIME`);
    for (const sql of alterStatements) {
        try { await dbRun(sql); } catch (_) {}
    }
    await dbRun(
        `UPDATE notification_queue
         SET queued_at = COALESCE(queued_at, created_at, CURRENT_TIMESTAMP)
         WHERE queued_at IS NULL`
    );
    await dbRun(
        `UPDATE notification_queue
         SET dispatched_at = COALESCE(dispatched_at, sent_at, created_at),
             delivered_at = COALESCE(delivered_at, sent_at)
         WHERE COALESCE(status,'pending') = 'sent'
           AND (dispatched_at IS NULL OR delivered_at IS NULL)`
    );
}

async function getNotificationDeliveryProof() {
    const slaMinutes = getNotificationSlaMinutes();
    const rows = await dbAll(
        `SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN queued_at IS NOT NULL THEN 1 ELSE 0 END) AS queued,
            SUM(CASE WHEN dispatched_at IS NOT NULL THEN 1 ELSE 0 END) AS dispatched,
            SUM(CASE WHEN delivered_at IS NOT NULL THEN 1 ELSE 0 END) AS delivered,
            SUM(CASE WHEN status='sent' AND delivered_at IS NULL THEN 1 ELSE 0 END) AS mismatch_sent_vs_delivered,
            AVG(CASE WHEN queued_at IS NOT NULL AND delivered_at IS NOT NULL
                     THEN (julianday(delivered_at) - julianday(queued_at)) * 24 * 60 END) AS avg_queue_to_delivery_minutes,
            SUM(CASE WHEN queued_at IS NOT NULL AND delivered_at IS NOT NULL
                       AND ((julianday(delivered_at) - julianday(queued_at)) * 24 * 60) > ?
                     THEN 1 ELSE 0 END) AS sla_breaches
         FROM notification_queue
         WHERE COALESCE(status,'pending') IN ('pending','sent','failed')`,
        [slaMinutes]
    );
    const stats = rows[0] || {};
    return {
        total: Number(stats.total || 0),
        queued: Number(stats.queued || 0),
        dispatched: Number(stats.dispatched || 0),
        delivered: Number(stats.delivered || 0),
        mismatchSentVsDelivered: Number(stats.mismatch_sent_vs_delivered || 0),
        avgQueueToDeliveryMinutes: Number(stats.avg_queue_to_delivery_minutes || 0),
        slaBreaches: Number(stats.sla_breaches || 0),
        slaMinutes,
    };
}

async function dispatchNotifications() {
    await ensureNotificationDispatchColumns();
    const db2 = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    // Get all clients with their WA numbers
    const clients = await new Promise((resolve, reject) => {
        db2.all(`SELECT nama, telegram_chat_id FROM clients WHERE status = 'active' AND telegram_chat_id IS NOT NULL AND telegram_chat_id != ''`, [], (err, rows) => {
            if (err) reject(err); else resolve(rows || []);
        });
    });
    
    // Get pending notifications grouped by client_name
    const rows = await dbAll(
        `SELECT id, client_name, message, created_at
         FROM notification_queue
         WHERE COALESCE(status, 'pending') = 'pending'
         ORDER BY datetime(created_at) ASC
         LIMIT 100`
    );

    if (rows.length === 0) return { dispatched: 0, pending: 0 };

    // Group notifications by client
    const byClient = {};
    for (const row of rows) {
        const client = row.client_name || 'System';
        if (!byClient[client]) byClient[client] = [];
        byClient[client].push(row);
    }

    let totalSent = 0;
    let totalFailed = 0;
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    for (const [clientName, clientRows] of Object.entries(byClient)) {
        // Find client's WA number from clients table
        const clientInfo = clients.find(c => c.nama === clientName);
        const waNumber = String(clientInfo?.telegram_chat_id || getOwnerTelegramChatId() || '').trim();

        if (!waNumber) {
            const ids = clientRows.map(r => r.id);
            const placeholders = ids.map(() => '?').join(', ');
            await dbRun(
                `UPDATE notification_queue
                 SET status = 'failed', error_msg = ?
                 WHERE id IN (${placeholders})`,
                ['missing_chat_target', ...ids]
            );
            totalFailed += clientRows.length;
            console.error(`[Notifier] ❌ Failed ${clientName}: missing chat target`);
            continue;
        }
        
        // Build client-specific summary
        let summary = `🟢 [RECAP] ${clientName} (${now})\n\n`;
        for (const row of clientRows) {
            summary += `• ${row.message}\n`;
        }

        try {
            const ids = clientRows.map(r => r.id);
            const placeholders = ids.map(() => '?').join(', ');
            await dbRun(
                `UPDATE notification_queue
                 SET dispatched_at = COALESCE(dispatched_at, CURRENT_TIMESTAMP)
                 WHERE id IN (${placeholders})`,
                ids
            );

            const delivered = await sendChunked(waNumber, summary);
            if (delivered) {
                await dbRun(
                    `UPDATE notification_queue
                     SET status = 'sent',
                         sent_at = CURRENT_TIMESTAMP,
                         delivered_at = CURRENT_TIMESTAMP
                     WHERE id IN (${placeholders})`,
                    ids
                );
                totalSent += clientRows.length;
                console.log(`[Notifier] ✅ Sent ${clientRows.length} notifs to ${clientName} (${waNumber})`);
            } else {
                throw new Error('send_failed');
            }
        } catch (error) {
            const ids = clientRows.map(r => r.id);
            const placeholders = ids.map(() => '?').join(', ');
            await dbRun(
                `UPDATE notification_queue
                 SET status = 'failed', error_msg = ?
                 WHERE id IN (${placeholders})`,
                [String(error.message || 'dispatch_failed'), ...ids]
            );
            totalFailed += clientRows.length;
            console.error(`[Notifier] ❌ Failed ${clientName}: ${error.message}`);
        }
    }

    const pendingRow = await dbAll(
        `SELECT COUNT(*) AS count
         FROM notification_queue
         WHERE COALESCE(status, 'pending') = 'pending'`
    );
    const deliveryProof = await getNotificationDeliveryProof();
    return { dispatched: totalSent, failed: totalFailed, pending: Number(pendingRow[0]?.count || 0), deliveryProof };
}

module.exports = { dispatchNotifications };

if (require.main === module) {
    dispatchNotifications()
        .then((result) => {
            console.log('[notification-dispatcher] done:', result);
            db.close();
        })
        .catch((error) => {
            console.error('[notification-dispatcher] failed:', error.message);
            db.close();
            process.exit(1);
        });
}
