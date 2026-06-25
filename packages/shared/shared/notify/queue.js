// backend/shared/notify/queue.js
// Phase 2 — Notification queue persistence.
// Wraps writes to `notification_queue` table. Designed for DI (deps passed in)
// so it's testable without real SQLite.

'use strict';

/**
 * Default executor = a thin wrapper around db.run/db.all that returns Promises.
 * Caller injects { run, all, get } from a real DB or a fake.
 */
function makeQueue({ run, all, get } = {}) {
    if (!run || !all) {
        throw new Error('[notify.queue] Missing required deps: { run, all }');
    }

    /**
     * Insert one notification row.
     * @param {Object} row
     * @param {string} row.clientName - logical client (e.g. "PT ABC" or "System")
     * @param {string} row.message    - full text body
     * @param {string} [row.status]   - 'pending' | 'sent' | 'failed' | 'archived' (default: 'pending')
     * @param {string} [row.errorMsg] - error text (when status='failed')
     * @returns {Promise<{id:number}>}
     */
    async function insert(row) {
        if (!row || !row.message) {
            throw new Error('[notify.queue] insert: row.message is required');
        }
        const status = String(row.status || 'pending');
        const clientName = String(row.clientName || 'System');
        const errorMsg = row.errorMsg ? String(row.errorMsg) : null;
        const res = await run(
            `INSERT INTO notification_queue (client_name, message, status, sent_at, error_msg)
             VALUES (?, ?, ?, ${status === 'pending' ? 'NULL' : "datetime('now')"}, ?)`,
            [clientName, String(row.message), status, errorMsg]
        );
        return { id: res && (res.lastID || res.id) ? Number(res.lastID || res.id) : null };
    }

    /**
     * Mark a row as sent (or failed).
     */
    async function markStatus(id, status, errorMsg = null) {
        if (!id) return { changes: 0 };
        const ok = ['pending', 'sent', 'failed', 'archived'].includes(status);
        if (!ok) throw new Error(`[notify.queue] markStatus: invalid status "${status}"`);
        const res = await run(
            `UPDATE notification_queue
                SET status = ?,
                    sent_at = CASE WHEN ? IN ('sent','archived','failed') THEN datetime('now') ELSE sent_at END,
                    error_msg = ?
              WHERE id = ?`,
            [status, status, errorMsg ? String(errorMsg) : null, id]
        );
        return { changes: res && (res.changes != null) ? Number(res.changes) : 0 };
    }

    /**
     * Get counts by status. Used by /api/admin/system-health.
     */
    async function countByStatus() {
        const rows = await all(
            `SELECT status, COUNT(*) AS n
               FROM notification_queue
              GROUP BY status`
        );
        const out = { pending: 0, sent: 0, failed: 0, archived: 0, total: 0 };
        for (const r of (rows || [])) {
            const s = String(r.status || 'unknown');
            const n = Number(r.n || 0);
            if (s in out) out[s] = n;
            out.total += n;
        }
        return out;
    }

    /**
     * Read most-recent N rows. Used for client-facing or admin UIs.
     */
    async function recent(limit = 50) {
        const n = Math.max(1, Math.min(500, Number(limit) || 50));
        const rows = await all(
            `SELECT id, client_name, message, status, sent_at, error_msg, created_at
               FROM notification_queue
              ORDER BY datetime(created_at) DESC
              LIMIT ?`,
            [n]
        );
        return rows || [];
    }

    return { insert, markStatus, countByStatus, recent };
}

module.exports = { makeQueue };
