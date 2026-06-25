const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

try {
    require('dotenv').config({ path: '/root/.openclaw/workspace/.env', override: false });
} catch {}

const PUBLIC_DATA_DIR = '/root/.openclaw/workspace/public/data';

function deriveSecret(envName, scopeLabel) {
    const configured = String(process.env[envName] || '').trim();
    if (configured) return configured;

    const adminSecret = String(process.env.ADMIN_TOKEN_SECRET || '').trim();
    if (adminSecret) {
        return crypto.createHash('sha256').update(`${scopeLabel}:${adminSecret}`).digest('hex');
    }

    throw new Error(`Missing ${envName}. Set ${envName} or ADMIN_TOKEN_SECRET.`);
}

const ACCESS_KEY_SALT = deriveSecret('ACCESS_KEY_SALT', 'client-access-key-salt');
const TOKEN_SECRET = deriveSecret('AUTH_TOKEN_SECRET', 'client-auth-token-secret');
const TOKEN_TTL_SECONDS = 60 * 60 * 12;

function base64UrlEncode(value) {
    return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(value) {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padding = normalized.length % 4;
    const padded = padding ? normalized + '='.repeat(4 - padding) : normalized;
    return Buffer.from(padded, 'base64').toString('utf8');
}

function hmac(payload) {
    return crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex');
}

function hashAccessKey(accessKey) {
    return crypto.createHash('sha256').update(`${ACCESS_KEY_SALT}:${String(accessKey || '').trim()}`).digest('hex');
}

function loadClientPublicFiles() {
    try {
        const files = fs.readdirSync(PUBLIC_DATA_DIR).filter((name) => /^client_.+_public\.json$/.test(name));
        return files.map((name) => {
            const fullPath = path.join(PUBLIC_DATA_DIR, name);
            const raw = fs.readFileSync(fullPath, 'utf8');
            return JSON.parse(raw);
        });
    } catch {
        return [];
    }
}

function findClientByAccessKey(accessKey) {
    const keyHash = hashAccessKey(accessKey);
    const clients = loadClientPublicFiles();
    return clients.find((client) => client.accessKeyHash && client.accessKeyHash === keyHash) || null;
}

function createAccessToken(client) {
    const now = Math.floor(Date.now() / 1000);
    const payload = {
        clientId: client.id,
        slug: client.slug,
        name: client.nama,
        iat: now,
        exp: now + TOKEN_TTL_SECONDS,
    };
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signature = hmac(encodedPayload);
    return `${encodedPayload}.${signature}`;
}

function verifyAccessToken(token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;

    const [encodedPayload, signature] = token.split('.');
    if (!encodedPayload || !signature) return null;
    if (hmac(encodedPayload) !== signature) return null;

    try {
        const payload = JSON.parse(base64UrlDecode(encodedPayload));
        if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;

        const clients = loadClientPublicFiles();
        const matched = clients.find((client) => client.id === payload.clientId && client.slug === payload.slug);
        if (!matched) return null;
        return payload;
    } catch {
        return null;
    }
}

function getCookieValue(req, key) {
    const cookieHeader = String(req.headers.cookie || '');
    if (!cookieHeader) return '';
    const entries = cookieHeader.split(';').map((item) => item.trim());
    for (const entry of entries) {
        if (!entry.startsWith(`${key}=`)) continue;
        return decodeURIComponent(entry.slice(key.length + 1));
    }
    return '';
}

function shouldReturnJsonAuthError(req) {
    const originalUrl = String(req.originalUrl || req.path || '');
    if (originalUrl.startsWith('/api/')) return true;

    const accept = String(req.get('Accept') || '').toLowerCase();
    if (accept.includes('application/json')) return true;

    const contentType = String(req.get('Content-Type') || '').toLowerCase();
    if (contentType.includes('application/json')) return true;

    const requestedWith = String(req.get('X-Requested-With') || '').toLowerCase();
    if (requestedWith === 'xmlhttprequest') return true;

    return false;
}

function requireClientAuth(req, res, next) {
    const authHeader = String(req.get('Authorization') || '').trim();
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const tokenFromCookie = getCookieValue(req, 'access_token');
    const tokenFromHeader = String(req.get('X-Access-Token') || '').trim();
    const token = tokenFromCookie || tokenFromHeader || bearerToken;
    const payload = verifyAccessToken(token);

    if (!payload) {
        if (shouldReturnJsonAuthError(req)) {
            res.status(401).json({ error: 'Client authentication required.' });
            return;
        }
        const redirectPath = `/login.html?next=${encodeURIComponent(req.originalUrl || '/clients/')}`;
        res.redirect(302, redirectPath);
        return;
    }

    req.clientAuth = payload;
    next();
}

module.exports = {
    hashAccessKey,
    findClientByAccessKey,
    createAccessToken,
    verifyAccessToken,
    requireClientAuth,
};
