// filepath: backend/modules/auth/repository.js
// DB queries for auth module.
// Phase 1 of master.md rebuild, slice 5.
// NOTE: Auth is stateless (HMAC-signed tokens) — no DB queries for the
// 3 auth endpoints themselves. This file exists to keep module structure
// consistent and to provide a place for future auth-audit queries
// (e.g., login_history, failed_attempts, token_revocation_list).

const { dbAll, dbRun, dbGet } = require('../../shared/db');

async function recordLoginAttempt({ ip, success, userAgent }) {
    // Best-effort: if the table doesn't exist, swallow.
    return dbRun(
        `INSERT INTO auth_login_attempts (ip, success, user_agent, created_at)
         VALUES (?, ?, ?, datetime('now'))`,
        [ip || 'unknown', success ? 1 : 0, String(userAgent || '').slice(0, 512)]
    ).catch((err) => {
        // Table may not exist yet — don't crash the login flow.
        if (err && /no such table/i.test(String(err.message))) return null;
        throw err;
    });
}

async function getRecentFailedAttempts({ ip, windowMinutes = 15 }) {
    return dbAll(
        `SELECT ip, COUNT(*) AS c, MAX(created_at) AS last_attempt
         FROM auth_login_attempts
         WHERE success = 0
           AND created_at >= datetime('now', ?)
           AND ip = ?
         GROUP BY ip`,
        [`-${windowMinutes} minutes`, ip || '']
    ).catch(() => []);
}

async function getLastLoginByIp(ip) {
    return dbGet(
        `SELECT created_at, success FROM auth_login_attempts
         WHERE ip = ? ORDER BY id DESC LIMIT 1`,
        [ip || '']
    ).catch(() => null);
}

module.exports = {
    recordLoginAttempt,
    getRecentFailedAttempts,
    getLastLoginByIp,
};
