// filepath: backend/shared/auth/admin.js
// Admin auth helpers for OpenClaw Agency OS.
// Extracted from scripts/chat-server.js (Phase 1 of master.md rebuild, slice 5).
// Used by:
//   - backend/modules/auth/* (login/logout/status routes)
//   - chat-server.js requireAdminAuth middleware (compat shim — still inline in chat-server)
// All tokens are HMAC-SHA256 signed JWT-style (base64url payload.sig).
// Token TTL: 12h.

const crypto = require('crypto');

const ADMIN_TOKEN_SECRET = String(process.env.ADMIN_TOKEN_SECRET || '').trim();
const ADMIN_ACCESS_KEY = String(process.env.ADMIN_ACCESS_KEY || '').trim();
const TOKEN_TTL_SECONDS = 60 * 60 * 12;

if (!ADMIN_ACCESS_KEY || !ADMIN_TOKEN_SECRET) {
    // Soft-fail: don't crash on require (chat-server.js does its own fatal-check),
    // but log so misconfig is visible.
    console.error('[shared/auth/admin] WARN: ADMIN_ACCESS_KEY or ADMIN_TOKEN_SECRET not set in env');
}

function base64UrlEncode(value) {
    return Buffer.from(value).toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

function base64UrlDecode(value) {
    const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    const padding = normalized.length % 4;
    const padded = padding ? normalized + '='.repeat(4 - padding) : normalized;
    return Buffer.from(padded, 'base64').toString('utf8');
}

function signAdminPayload(encodedPayload) {
    return crypto.createHmac('sha256', ADMIN_TOKEN_SECRET)
        .update(encodedPayload)
        .digest('hex');
}

function createAdminToken({ ttlSeconds = TOKEN_TTL_SECONDS } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const payload = { role: 'admin', iat: now, exp: now + ttlSeconds };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    return `${encoded}.${signAdminPayload(encoded)}`;
}

function verifyAdminToken(token) {
    const raw = String(token || '');
    if (!raw.includes('.')) return null;
    const [encoded, signature] = raw.split('.');
    if (!encoded || !signature) return null;
    if (signAdminPayload(encoded) !== signature) return null;
    try {
        const payload = JSON.parse(base64UrlDecode(encoded));
        if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
        if (payload.role !== 'admin') return null;
        return payload;
    } catch {
        return null;
    }
}

function readCookie(req, key) {
    const cookieHeader = String(req.headers.cookie || '');
    if (!cookieHeader) return '';
    const cookie = cookieHeader.split(';')
        .map((item) => item.trim())
        .find((item) => item.startsWith(`${key}=`));
    return cookie ? decodeURIComponent(cookie.slice(key.length + 1)) : '';
}

function extractToken(req) {
    return readCookie(req, 'admin_token')
        || String(req.get('X-Admin-Token') || '').trim();
}

function requireAdminAuth(req, res, next) {
    const token = extractToken(req);
    if (!verifyAdminToken(token)) {
        res.status(401).json({ error: 'Admin authentication required.' });
        return;
    }
    next();
}

function constantTimeEquals(a, b) {
    const aBuf = Buffer.from(String(a || ''));
    const bBuf = Buffer.from(String(b || ''));
    if (aBuf.length !== bBuf.length) return false;
    return crypto.timingSafeEqual(aBuf, bBuf);
}

function validateAccessKey(submitted) {
    const provided = String(submitted || '').trim();
    if (!provided) return false;
    if (!ADMIN_ACCESS_KEY) return false;
    return constantTimeEquals(provided, ADMIN_ACCESS_KEY);
}

function buildLoginCookie(token) {
    return `admin_token=${encodeURIComponent(token)}; Max-Age=${60 * 60 * 12}; Path=/; HttpOnly; SameSite=Lax`;
}

function buildLogoutCookie() {
    return 'admin_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax';
}

module.exports = {
    MODULE_VERSION: 'auth-1.0.0-phase1',
    TOKEN_TTL_SECONDS,
    createAdminToken,
    verifyAdminToken,
    signAdminPayload,
    base64UrlEncode,
    base64UrlDecode,
    readCookie,
    extractToken,
    requireAdminAuth,
    validateAccessKey,
    buildLoginCookie,
    buildLogoutCookie,
};
