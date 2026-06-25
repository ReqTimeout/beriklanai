/**
 * credential-resolver.js
 * 
 * Resolve OAuth credentials per-client per-platform.
 * Logic: client-specific token → global .env fallback
 * 
 * Usage:
 *   const { resolveCredential } = require('./middleware/credential-resolver');
 *   const cred = await resolveCredential(db, clientId, 'google_ads');
 *   // cred = { refresh_token, client_id, client_secret, account_id, source }
 */

const path = require('path');
const {
  encryptSecretJson,
  decryptSecretJson,
} = require('./credential-vault');

const WORKSPACE = '/root/.openclaw/workspace';

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { err ? reject(err) : resolve(this); });
  });
}

/**
 * Get the best credential for a specific client + platform.
 * Returns null if nothing available.
 */
async function resolveCredential(db, clientId, platform) {
  // 1. Try per-client token
  const row = await dbGet(db,
    `SELECT * FROM client_credentials 
     WHERE client_id = ? AND platform = ? AND is_active = 1 
     ORDER BY refresh_token IS NOT NULL DESC, updated_at DESC 
     LIMIT 1`,
    [clientId, platform]
  );

  let secretJson = null;
  if (row?.secret_encrypted) {
    try {
      secretJson = decryptSecretJson(row.secret_encrypted);
    } catch (err) {
      console.warn(`[credential-resolver] Failed to decrypt secret for ${clientId}/${platform}: ${err.message}`);
    }
  }

  if (row && row.refresh_token) {
    return {
      refresh_token: row.refresh_token,
      client_id: row.client_oauth_id || process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
      client_secret: row.client_oauth_secret || process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
      account_id: row.account_id,
      credential_id: row.id,
      secret_json: secretJson,
      source: 'per-client',
    };
  }

  if (row && secretJson) {
    return {
      refresh_token: row.refresh_token || null,
      client_id: row.client_oauth_id || process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
      client_secret: row.client_oauth_secret || process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
      account_id: row.account_id,
      credential_id: row.id,
      secret_json: secretJson,
      source: 'per-client-secret',
    };
  }

  // 2. Fallback to global .env token
  const globalToken = getGlobalToken(platform);
  if (globalToken) {
    return {
      refresh_token: globalToken,
      client_id: process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
      account_id: row ? row.account_id : null,
      credential_id: row ? row.id : null,
      secret_json: secretJson,
      source: 'global',
    };
  }

  return null;
}

function getGlobalToken(platform) {
  switch (platform) {
    case 'google_ads': return process.env.GOOGLE_ADS_REFRESH_TOKEN;
    case 'ga4': return process.env.GOOGLE_REFRESH_TOKEN;
    case 'gsc': return process.env.GOOGLE_REFRESH_TOKEN;
    case 'meta_ads': return process.env.META_ACCESS_TOKEN;
    default: return null;
  }
}

/**
 * Get ALL credentials for a client (all platforms).
 */
async function getClientCredentials(db, clientId) {
  return dbAll(db,
    `SELECT * FROM client_credentials WHERE client_id = ? ORDER BY platform, created_at DESC`,
    [clientId]
  );
}

/**
 * Get credential status summary for all clients.
 */
async function getCredentialOverview(db) {
  try {
    return await dbAll(db, `
      SELECT cc.id, cc.client_id, c.nama, c.domain, cc.platform, cc.account_id,
             cc.is_active, cc.is_valid, cc.last_error, cc.last_checked_at,
             cc.last_data_at, cc.google_email, cc.notes, cc.expires_at, cc.token_name,
             CASE WHEN cc.refresh_token IS NOT NULL THEN 1 ELSE 0 END AS has_own_token,
             CASE WHEN cc.secret_encrypted IS NOT NULL AND cc.secret_encrypted != '' THEN 1 ELSE 0 END AS has_secret
      FROM client_credentials cc
      JOIN clients c ON c.client_id = cc.client_id
      ORDER BY c.nama, cc.platform
    `);
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('no such column')) throw err;

    // Backward compatibility for databases not yet migrated with expires_at/token_name/secret_encrypted.
    return dbAll(db, `
      SELECT cc.id, cc.client_id, c.nama, c.domain, cc.platform, cc.account_id,
             cc.is_active, cc.is_valid, cc.last_error, cc.last_checked_at,
             cc.last_data_at, cc.google_email, cc.notes,
             CASE WHEN cc.refresh_token IS NOT NULL THEN 1 ELSE 0 END AS has_own_token,
             0 AS has_secret
      FROM client_credentials cc
      JOIN clients c ON c.client_id = cc.client_id
      ORDER BY c.nama, cc.platform
    `);
  }
}

/**
 * Update credential record after a successful data pull.
 */
async function markCredentialUsed(db, credentialId) {
  if (!credentialId) return;
  return dbRun(db,
    `UPDATE client_credentials SET last_data_at = datetime('now'), is_valid = 1, last_error = NULL WHERE id = ?`,
    [credentialId]
  );
}

/**
 * Update credential record after a failed data pull.
 */
async function markCredentialFailed(db, credentialId, error) {
  if (!credentialId) return;
  const errMsg = String(error || '').slice(0, 300);
  return dbRun(db,
    `UPDATE client_credentials SET is_valid = 0, last_error = ?, last_checked_at = datetime('now') WHERE id = ?`,
    [errMsg, credentialId]
  );
}

/**
 * Upsert a credential for a client.
 */
async function upsertCredential(db, {
  client_id: cid,
  platform,
  account_id,
  refresh_token,
  google_email,
  client_oauth_id,
  client_oauth_secret,
  notes,
  secret_json,
}) {
  const secretEncrypted = secret_json ? encryptSecretJson(secret_json) : null;

  const sqlWithSecret = `
    INSERT INTO client_credentials (
      client_id, platform, account_id, refresh_token, google_email,
      client_oauth_id, client_oauth_secret, notes, secret_encrypted,
      is_active, is_valid, updated_at, secret_updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, datetime('now'), CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE NULL END)
    ON CONFLICT(client_id, platform, account_id) DO UPDATE SET
      refresh_token = COALESCE(excluded.refresh_token, client_credentials.refresh_token),
      google_email = COALESCE(excluded.google_email, client_credentials.google_email),
      client_oauth_id = COALESCE(excluded.client_oauth_id, client_credentials.client_oauth_id),
      client_oauth_secret = COALESCE(excluded.client_oauth_secret, client_credentials.client_oauth_secret),
      notes = COALESCE(excluded.notes, client_credentials.notes),
      secret_encrypted = COALESCE(excluded.secret_encrypted, client_credentials.secret_encrypted),
      secret_updated_at = CASE
        WHEN excluded.secret_encrypted IS NOT NULL THEN datetime('now')
        ELSE client_credentials.secret_updated_at
      END,
      is_valid = 0,
      updated_at = datetime('now')
  `;

  const argsWithSecret = [
    cid,
    platform,
    account_id,
    refresh_token,
    google_email,
    client_oauth_id,
    client_oauth_secret,
    notes,
    secretEncrypted,
    secretEncrypted,
  ];

  try {
    return await dbRun(db, sqlWithSecret, argsWithSecret);
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('no such column')) throw err;

    // Backward compatibility for databases not yet migrated with secret_encrypted.
    return dbRun(db, `
      INSERT INTO client_credentials (client_id, platform, account_id, refresh_token, google_email, client_oauth_id, client_oauth_secret, notes, is_active, is_valid, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, datetime('now'))
      ON CONFLICT(client_id, platform, account_id) DO UPDATE SET
        refresh_token = COALESCE(excluded.refresh_token, client_credentials.refresh_token),
        google_email = COALESCE(excluded.google_email, client_credentials.google_email),
        client_oauth_id = COALESCE(excluded.client_oauth_id, client_credentials.client_oauth_id),
        client_oauth_secret = COALESCE(excluded.client_oauth_secret, client_credentials.client_oauth_secret),
        notes = COALESCE(excluded.notes, client_credentials.notes),
        is_valid = 0,
        updated_at = datetime('now')
    `, [cid, platform, account_id, refresh_token, google_email, client_oauth_id, client_oauth_secret, notes]);
  }
}

/**
 * Toggle credential active/inactive.
 */
async function toggleCredential(db, credentialId, isActive) {
  return dbRun(db,
    `UPDATE client_credentials SET is_active = ?, updated_at = datetime('now') WHERE id = ?`,
    [isActive ? 1 : 0, credentialId]
  );
}

/**
 * Delete a credential.
 */
async function deleteCredential(db, credentialId) {
  return dbRun(db, `DELETE FROM client_credentials WHERE id = ?`, [credentialId]);
}

module.exports = {
  resolveCredential,
  getClientCredentials,
  getCredentialOverview,
  markCredentialUsed,
  markCredentialFailed,
  upsertCredential,
  toggleCredential,
  deleteCredential,
};
