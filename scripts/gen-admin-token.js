const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({ path: '/root/.openclaw/workspace/.env', override: true });

const ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET;

function base64UrlEncode(value) {
    return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signAdminPayload(encodedPayload) {
    return crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(encodedPayload).digest('hex');
}

function createAdminToken() {
    const now = Math.floor(Date.now() / 1000);
    const payload = { role: 'admin', iat: now, exp: now + 60 * 60 * 12 };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    return `${encoded}.${signAdminPayload(encoded)}`;
}

console.log(createAdminToken());
