'use strict';

const crypto = require('crypto');

const ENC_VERSION = 'v1';
const ENC_ALGO = 'aes-256-gcm';
const IV_LENGTH = 12;

function getRawSecret() {
  return (
    process.env.CREDENTIAL_ENCRYPTION_KEY
    || process.env.ADMIN_TOKEN_SECRET
    || process.env.OPENCLAW_TOKEN
    || process.env.OPENCLAW_ACCESS_TOKEN
    || ''
  ).trim();
}

function hasEncryptionKey() {
  return Boolean(getRawSecret());
}

function getDerivedKey() {
  const raw = getRawSecret();
  if (!raw) {
    throw new Error('Missing encryption secret. Set CREDENTIAL_ENCRYPTION_KEY (or ADMIN_TOKEN_SECRET).');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function encryptSecretJson(secretJson) {
  if (secretJson === null || secretJson === undefined) return null;
  const key = getDerivedKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ENC_ALGO, key, iv);
  const payload = Buffer.from(JSON.stringify(secretJson), 'utf8');
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    ENC_VERSION,
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

function decryptSecretJson(secretEncrypted) {
  if (!secretEncrypted) return null;

  const parts = String(secretEncrypted).split(':');
  if (parts.length !== 4 || parts[0] !== ENC_VERSION) {
    throw new Error('Unsupported credential secret format.');
  }

  const [, ivBase64, tagBase64, cipherBase64] = parts;
  const key = getDerivedKey();
  const iv = Buffer.from(ivBase64, 'base64');
  const tag = Buffer.from(tagBase64, 'base64');
  const encrypted = Buffer.from(cipherBase64, 'base64');

  const decipher = crypto.createDecipheriv(ENC_ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);

  return JSON.parse(decrypted.toString('utf8'));
}

module.exports = {
  encryptSecretJson,
  decryptSecretJson,
  hasEncryptionKey,
};
