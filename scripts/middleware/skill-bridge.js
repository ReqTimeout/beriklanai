/**
 * skill-bridge.js — Direct Google API & Meta API client (no gateway)
 *
 * Uses:
 *  - Service Account (GOOGLE_SERVICE_ACCOUNT_JSON) for Sheets/Drive/Docs
 *  - OAuth2 refresh token for Google Ads API
 *  - META_ACCESS_TOKEN for Meta Graph API
 */
const https = require('https');
require('dotenv').config({ override: true });

// ─── Service Account auth for Sheets / Drive / Docs ─────────────────────────
const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const APP_MIN_INTERVAL_MS = {
    'google-ads': Math.max(0, Number(process.env.GOOGLE_ADS_MIN_INTERVAL_MS || 1200)),
    'meta-ads': Math.max(0, Number(process.env.META_ADS_MIN_INTERVAL_MS || 800)),
};
const SERIALIZED_APPS = new Set(['google-ads', 'meta-ads']);
const _appQueues = new Map();
const _appLastRequestTs = new Map();
const _appRateLimitedUntil = new Map();

function parseRetryAfterSeconds(headerValue) {
    if (!headerValue) return null;
    const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) return Math.ceil(asNumber);
    const asDate = Date.parse(String(raw));
    if (!Number.isNaN(asDate)) {
        const deltaSeconds = Math.ceil((asDate - Date.now()) / 1000);
        return deltaSeconds > 0 ? deltaSeconds : null;
    }
    return null;
}

async function waitForRateLimitWindow(app) {
    if (!app) return;
    const until = Number(_appRateLimitedUntil.get(app) || 0);
    const waitMs = until - Date.now();
    if (waitMs > 0) {
        await sleep(waitMs);
    }
}

function extendRateLimitWindow(app, delayMs) {
    if (!app) return;
    const safeDelay = Math.max(0, Number(delayMs || 0));
    const nextUntil = Date.now() + safeDelay;
    const previousUntil = Number(_appRateLimitedUntil.get(app) || 0);
    _appRateLimitedUntil.set(app, Math.max(previousUntil, nextUntil));
}

async function throttleByMinInterval(app) {
    const minInterval = Math.max(0, Number(APP_MIN_INTERVAL_MS[app] || 0));
    if (minInterval <= 0) return;
    const now = Date.now();
    const prevTs = Number(_appLastRequestTs.get(app) || 0);
    const waitMs = (prevTs + minInterval) - now;
    if (waitMs > 0) {
        await sleep(waitMs);
    }
    _appLastRequestTs.set(app, Date.now());
}

function runSerialized(app, work) {
    if (!SERIALIZED_APPS.has(app)) return work();
    const previous = _appQueues.get(app) || Promise.resolve();
    const next = previous
        .catch(() => null)
        .then(work);

    // Keep internal queue promise rejection-safe so handled API errors
    // do not become unhandled rejections at process level.
    const queueTail = next
        .catch(() => null)
        .finally(() => {
            if (_appQueues.get(app) === queueTail) {
                _appQueues.delete(app);
            }
        });

    _appQueues.set(
        app,
        queueTail
    );
    return next;
}

let _saAuth = null;
function getServiceAccountAuth() {
    if (_saAuth) return _saAuth;
    // Prefer service_account.json file (properly formatted key)
    const saFilePath = path.resolve(__dirname, '..', '..', 'config', 'service_account.json');
    let creds;
    if (fs.existsSync(saFilePath)) {
        creds = JSON.parse(fs.readFileSync(saFilePath, 'utf8'));
    } else {
        const saJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
        if (!saJson) throw new Error('No service account found: config/service_account.json or GOOGLE_SERVICE_ACCOUNT_JSON env');
        creds = typeof saJson === 'string' ? JSON.parse(saJson) : saJson;
    }
    _saAuth = new google.auth.GoogleAuth({
        credentials: creds,
        scopes: [
            'https://www.googleapis.com/auth/spreadsheets',
            'https://www.googleapis.com/auth/drive',
            'https://www.googleapis.com/auth/documents',
        ],
    });
    return _saAuth;
}

async function getSAAccessToken() {
    const auth = getServiceAccountAuth();
    const client = await auth.getClient();
    const { token } = await client.getAccessToken();
    return token;
}

// ─── OAuth2 user token for Sheets/Drive (GOOGLE_REFRESH_TOKEN = "super token") ─
let _userOAuthToken = null;
let _userOAuthExpiry = 0;

async function getUserOAuthToken() {
    if (_userOAuthToken && Date.now() < _userOAuthExpiry - 60000) return _userOAuthToken;
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
    if (!clientId || !clientSecret || !refreshToken) return null; // fallback to service account
    const body = JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
    });
    try {
        const data = await httpJson('POST', 'oauth2.googleapis.com', '/token', body, {
            'Content-Type': 'application/x-www-form-urlencoded',
        }, true);
        _userOAuthToken = data.access_token;
        _userOAuthExpiry = Date.now() + (data.expires_in || 3600) * 1000;
        return _userOAuthToken;
    } catch {
        return null; // fallback to service account
    }
}

// ─── OAuth2 for Google Ads ──────────────────────────────────────────────────
let _adsAccessToken = null;
let _adsTokenExpiry = 0;

async function getAdsAccessToken() {
    if (_adsAccessToken && Date.now() < _adsTokenExpiry - 60000) return _adsAccessToken;
    const clientId = process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;
    if (!clientId || !clientSecret || !refreshToken) {
        const err = new Error('Missing GOOGLE_ADS_CLIENT_ID / GOOGLE_ADS_CLIENT_SECRET / GOOGLE_ADS_REFRESH_TOKEN in .env');
        err.isMissing = true;
        throw err;
    }
    const body = JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
    });
    let data;
    try {
        data = await httpJson('POST', 'oauth2.googleapis.com', '/token', body, {
            'Content-Type': 'application/x-www-form-urlencoded',
        }, true);
    } catch (e) {
        // Detect invalid_grant: refresh token revoked/expired — surface as credential issue, don't crash
        const rawBody = e?.responseBody;
        const body = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody || '');
        const isInvalidGrant = body.includes('invalid_grant');
        if (isInvalidGrant) {
            console.error('[GoogleAdsOAuth] refresh_token invalid_grant — token revoked/expired. Update GOOGLE_ADS_REFRESH_TOKEN in .env');
            // Reset cache to force next caller to re-fetch (which will fail fast)
            _adsAccessToken = null;
            _adsTokenExpiry = 0;
            const err = new Error('Google Ads OAuth refresh_token invalid_grant — token revoked or expired. Update GOOGLE_ADS_REFRESH_TOKEN in /root/.openclaw/workspace/.env');
            err.isInvalidGrant = true;
            err.status = 400;
            throw err;
        }
        throw e;
    }
    // Google token endpoint accepts JSON body too
    _adsAccessToken = data.access_token;
    _adsTokenExpiry = Date.now() + (data.expires_in || 3600) * 1000;
    return _adsAccessToken;
}

// ─── Low-level HTTPS JSON helper ────────────────────────────────────────────
function httpJson(method, hostname, path, body, headers = {}, formEncoded = false) {
    return new Promise((resolve, reject) => {
        let payload = body;
        if (formEncoded && typeof body === 'string') {
            // Convert JSON body to form-encoded for token endpoint
            try {
                const obj = JSON.parse(body);
                payload = new URLSearchParams(obj).toString();
                headers['Content-Type'] = 'application/x-www-form-urlencoded';
            } catch { payload = body; }
        }
        const options = {
            hostname,
            port: 443,
            path,
            method,
            headers: {
                ...headers,
                ...(payload && !headers['Content-Type'] ? { 'Content-Type': 'application/json' } : {}),
            },
        };
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                let json = null;
                if (data) {
                    try {
                        json = JSON.parse(data);
                    } catch {
                        json = null;
                    }
                }

                if (res.statusCode >= 400) {
                    const details = json?.error?.details ? JSON.stringify(json.error.details) : '';
                    const msg = json?.error?.message
                        || json?.error?.status
                        || data.slice(0, 300)
                        || 'Unknown API error';
                    const err = new Error(`Google API ${res.statusCode}: ${msg}${details ? ` | Details: ${details}` : ''}`);
                    err.statusCode = Number(res.statusCode || 0);
                    err.retryAfterSeconds = parseRetryAfterSeconds(res.headers?.['retry-after']);
                    err.hostname = hostname;
                    err.requestPath = path;
                    err.responseBody = json || data.slice(0, 500);
                    return reject(err);
                }

                if (!data) {
                    resolve({});
                    return;
                }

                if (json !== null) {
                    resolve(json);
                    return;
                }

                reject(new Error(`Google API: Failed to parse response (${res.statusCode}): ${data.slice(0, 200)}`));
            });
        });
        req.on('error', (err) => reject(new Error(`Google API request error: ${err.message}`)));
        if (payload) req.write(typeof payload === 'string' ? payload : JSON.stringify(payload));
        req.end();
    });
}

// ─── Retry wrapper ──────────────────────────────────────────────────────────
async function withRetry(fn, options = {}) {
    const maxAttempts = typeof options === 'number'
        ? Math.max(1, options)
        : Math.max(1, Number(options.maxAttempts || 5));
    const app = typeof options === 'object' && options !== null ? options.app : null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        await waitForRateLimitWindow(app);
        try {
            return await fn();
        } catch (err) {
            const statusCode = Number(err?.statusCode || 0);
            const msg = String(err?.message || '');
            const isRateLimit = statusCode === 429 || /429|rate|quota|resource_exhausted|too many requests/i.test(msg);
            const isTransient = statusCode === 500 || statusCode === 502 || statusCode === 503 || statusCode === 504;

            if (attempt < maxAttempts - 1 && (isRateLimit || isTransient)) {
                const retryAfterSeconds = Number(err?.retryAfterSeconds);
                const delay = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
                    ? (retryAfterSeconds * 1000) + Math.floor(Math.random() * 500)
                    : (isRateLimit
                        ? (8000 + attempt * 4000 + Math.random() * 1500)
                        : (1200 * (2 ** attempt) + Math.random() * 400));

                extendRateLimitWindow(app, delay);
                const reasonLabel = isRateLimit ? '429/rate-limit' : `transient-${statusCode || 'error'}`;
                console.warn(`[skill-bridge] ${reasonLabel}, retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 1}/${maxAttempts})...`);
                await sleep(delay);
                continue;
            }
            throw err;
        }
    }
}

// ─── API base URL mapping ───────────────────────────────────────────────────
const API_HOSTS = {
    'google-sheets': 'sheets.googleapis.com',
    'google-drive': 'www.googleapis.com',
    'google-docs': 'docs.googleapis.com',
    'google-ads': 'googleads.googleapis.com',
};

const SHEETS_WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SHEETS_MIN_WRITE_INTERVAL_MS = Math.max(0, Number(process.env.SHEETS_MIN_WRITE_INTERVAL_MS || 1200));
let _lastSheetsWriteTs = 0;

async function throttleSheetsWrites(app, method) {
    if (app !== 'google-sheets') return;
    if (!SHEETS_WRITE_METHODS.has(String(method || 'GET').toUpperCase())) return;
    const now = Date.now();
    const waitMs = (_lastSheetsWriteTs + SHEETS_MIN_WRITE_INTERVAL_MS) - now;
    if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    _lastSheetsWriteTs = Date.now();
}

// ─── GoogleDriveClient (Sheets / Drive / Docs via Service Account) ──────────
class GoogleDriveClient {
    async _callWithToken(hostname, path, method, body, token, app) {
        const cleanPath = path.startsWith('/') ? path : `/${path}`;
        await throttleSheetsWrites(app, method);
        await throttleByMinInterval(app);
        return withRetry(() => httpJson(method, hostname, cleanPath, body, {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
        }), { app });
    }

    /**
     * Generic call method — compatible with old gateway interface.
     * app: 'google-sheets' | 'google-drive' | 'google-docs'
     * path: API path after the host, e.g. 'v4/spreadsheets/...'
     */
    async call(app, path, method = 'GET', body = null) {
        const hostname = API_HOSTS[app];
        if (!hostname) throw new Error(`Unknown Google app: ${app}`);
        // SA has higher project quota (300 write/min) vs user OAuth (60-100/min).
        // Use SA for Sheets/Drive; user OAuth (GOOGLE_REFRESH_TOKEN) as fallback only.
        let token;
        if (app === 'google-ads') {
            token = await getAdsAccessToken();
            return this._callWithToken(hostname, path, method, body, token, app);
        }

        let saToken = null;
        try {
            saToken = await getSAAccessToken();
        } catch {
            saToken = null;
        }

        if (saToken) {
            try {
                return await this._callWithToken(hostname, path, method, body, saToken, app);
            } catch (err) {
                const msg = String(err && err.message ? err.message : err).toLowerCase();
                const isPermissionError =
                    msg.includes('google api 401') ||
                    msg.includes('google api 403') ||
                    msg.includes('permission') ||
                    msg.includes('insufficient');
                if (!isPermissionError) throw err;

                const userToken = await getUserOAuthToken();
                if (!userToken) throw err;
                try {
                    return await this._callWithToken(hostname, path, method, body, userToken, app);
                } catch (fallbackErr) {
                    const fallbackMsg = String(fallbackErr && fallbackErr.message ? fallbackErr.message : fallbackErr).toLowerCase();
                    const oauthScopeError =
                        fallbackMsg.includes('access_token_scope_insufficient') ||
                        fallbackMsg.includes('authentication scopes');
                    if (oauthScopeError) throw err;
                    throw fallbackErr;
                }
            }
        }

        const userToken = await getUserOAuthToken();
        if (!userToken) throw new Error('No Google auth: need service_account.json or GOOGLE_REFRESH_TOKEN');
        return this._callWithToken(hostname, path, method, body, userToken, app);
    }

    async createSheet(title, parentId) {
        const spreadsheet = await this.call('google-sheets', 'v4/spreadsheets', 'POST', {
            properties: { title },
        });
        const spreadsheetId = spreadsheet.spreadsheetId || spreadsheet.id;
        if (!spreadsheetId) throw new Error('Google Sheets create response missing spreadsheetId');

        if (parentId) {
            // Use supportsAllDrives=true for Shared Drive access
            await this.call('google-drive',
                `drive/v3/files/${spreadsheetId}?addParents=${encodeURIComponent(parentId)}&supportsAllDrives=true&fields=id,parents`, 'PATCH', {});
        }
        return { ...spreadsheet, id: spreadsheetId, spreadsheetId };
    }

    async addSheet(spreadsheetId, title) {
        return this.call('google-sheets', `v4/spreadsheets/${spreadsheetId}:batchUpdate`, 'POST', {
            requests: [{ addSheet: { properties: { title } } }]
        });
    }

    async getSheetValues(spreadsheetId, range) {
        const safeRange = encodeURIComponent(String(range || ''));
        return this.call('google-sheets', `v4/spreadsheets/${spreadsheetId}/values/${safeRange}`, 'GET');
    }

    async updateSheetRange(spreadsheetId, range, values) {
        const safeRange = encodeURIComponent(String(range || ''));
        return this.call('google-sheets',
            `v4/spreadsheets/${spreadsheetId}/values/${safeRange}?valueInputOption=USER_ENTERED`, 'PUT', { values });
    }

    async appendToSheet(spreadsheetId, range, values) {
        const safeRange = encodeURIComponent(String(range || ''));
        return this.call('google-sheets',
            `v4/spreadsheets/${spreadsheetId}/values/${safeRange}:append?valueInputOption=USER_ENTERED`, 'POST', { values: [values] });
    }

    async appendRowsToSheet(spreadsheetId, range, rows) {
        const safeRange = encodeURIComponent(String(range || ''));
        return this.call('google-sheets',
            `v4/spreadsheets/${spreadsheetId}/values/${safeRange}:append?valueInputOption=USER_ENTERED`, 'POST', { values: rows });
    }

    async clearSheetRange(spreadsheetId, range) {
        const safeRange = encodeURIComponent(String(range || ''));
        return this.call('google-sheets',
            `v4/spreadsheets/${spreadsheetId}/values/${safeRange}:clear`, 'POST', {});
    }

    /**
     * Write multiple ranges in one API call — drastically reduces quota usage for bulk writes.
     * data: [{range: 'TabName!A2:P200', values: [[...row...], ...]}, ...]
     */
    async batchWriteSheetValues(spreadsheetId, data) {
        return this.call('google-sheets',
            `v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, 'POST',
            { valueInputOption: 'USER_ENTERED', data }
        );
    }

    async createDoc(title, parentId) {
        const docFile = await this.call('google-drive', 'drive/v3/files', 'POST', {
            name: title,
            mimeType: 'application/vnd.google-apps.document',
            parents: parentId ? [parentId] : [],
        });
        return { ...docFile, id: docFile.id };
    }

    async updateDoc(docId, content) {
        return this.call('google-docs', `v1/documents/${docId}:batchUpdate`, 'POST', {
            requests: [{ insertText: { location: { index: 1 }, text: String(content || '') } }],
        });
    }

    async replaceDoc(docId, content) {
        const document = await this.call('google-docs', `v1/documents/${docId}`, 'GET');
        const bodyContent = Array.isArray(document?.body?.content) ? document.body.content : [];
        const lastEndIndex = bodyContent.length > 0 ? Number(bodyContent[bodyContent.length - 1]?.endIndex || 1) : 1;
        const requests = [];
        const deleteEndIndex = Math.max(1, lastEndIndex - 1);
        if (deleteEndIndex > 1) {
            requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex: deleteEndIndex } } });
        }
        requests.push({ insertText: { location: { index: 1 }, text: String(content || '') } });
        return this.call('google-docs', `v1/documents/${docId}:batchUpdate`, 'POST', { requests });
    }

    /**
     * Upload a file (PDF, image, etc.) to Google Drive.
     * 
     * @param {string} localPath - Absolute path to local file
     * @param {string} fileName - Name for the file in Drive
     * @param {string|string[]} parentFolderId - Drive folder ID(s) to upload into
     * @param {string} mimeType - MIME type (default: application/pdf)
     * @returns {Promise<object>} Drive file metadata
     */
    async uploadFile(localPath, fileName, parentFolderId, mimeType = 'application/pdf') {
        // Try SA first, but fallback to user OAuth for regular Drive access
        let saToken = null;
        let token = null;

        try {
            saToken = await getSAAccessToken();
        } catch (_) {}

        // Try SA first
        if (saToken) {
            try {
                token = saToken;
                return await this._uploadFileWithToken(localPath, fileName, parentFolderId, mimeType, token);
            } catch (e) {
                // SA failed - likely 403 for non-Shared Drive folders
                const msg = String(e.message || '').toLowerCase();
                if (msg.includes('403') || msg.includes('permission') || msg.includes('storage quota')) {
                    // Fallback to user OAuth
                    try {
                        const userToken = await getUserOAuthToken();
                        if (userToken) {
                            token = userToken;
                            return await this._uploadFileWithToken(localPath, fileName, parentFolderId, mimeType, token);
                        }
                        // OAuth not available - throw clear error
                        throw new Error('SA upload failed (403 storage quota) AND OAuth unavailable: GOOGLE_REFRESH_TOKEN may be expired or OAuth credentials not set. Fix: Either (1) re-authorize OAuth at http://5.189.151.218:3000/beriklan-agency/credentials OR (2) move Drive folder to a Shared Drive');
                    } catch (oauthErr) {
                        // Re-throw with clearer message
                        throw new Error(`Drive upload failed: SA error (storage quota) + OAuth fallback failed. ${oauthErr.message}`);
                    }
                }
                throw e;
            }
        }

        // Try user OAuth directly
        try {
            const userToken = await getUserOAuthToken();
            if (!userToken) throw new Error('GOOGLE_REFRESH_TOKEN expired or revoked. Need to re-authorize OAuth at http://5.189.151.218:3000/beriklan-agency/credentials');
            return await this._uploadFileWithToken(localPath, fileName, parentFolderId, mimeType, userToken);
        } catch (e) {
            if (e.message.includes('GOOGLE_REFRESH_TOKEN')) throw e;
            throw new Error('Upload failed. OAuth token may be expired. Need to re-authorize at http://5.189.151.218:3000/beriklan-agency/credentials');
        }
    }

    async _uploadFileWithToken(localPath, fileName, parentFolderId, mimeType, token) {

        const fs2 = require('fs');
        if (!fs2.existsSync(localPath)) {
            throw new Error(`File not found: ${localPath}`);
        }

        const fileContent = fs2.readFileSync(localPath);
        const boundary = 'boundary_' + Date.now() + '_' + Math.random().toString(36).slice(2);
        
        const meta = {
            name: fileName,
            mimeType: mimeType,
        };
        
        if (parentFolderId) {
            meta.parents = Array.isArray(parentFolderId) ? parentFolderId : [parentFolderId];
        }

        const metaJson = JSON.stringify(meta);
        const fileB64 = fileContent.toString('base64');
        
        const body = [
            `--${boundary}`,
            'Content-Type: application/json',
            '',
            metaJson,
            `--${boundary}`,
            `Content-Type: ${mimeType}`,
            '',
            fileB64,
            `--${boundary}--`,
        ].join('\r\n');

        return new Promise((resolve, reject) => {
            const hostname = 'www.googleapis.com';
            // Add supportsAllDrives=true for Shared Drive access
            const path = '/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true';
            const options = {
                hostname,
                port: 443,
                path,
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': `multipart/related; boundary=${boundary}`,
                    'Content-Length': Buffer.byteLength(body),
                },
            };

            const req = https.request(options, (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => {
                    if (res.statusCode >= 400) {
                        reject(new Error(`Drive upload failed: ${res.statusCode} - ${data.slice(0, 300)}`));
                        return;
                    }
                    try {
                        const json = JSON.parse(data);
                        resolve({
                            id: json.id,
                            name: json.name,
                            mimeType: json.mimeType,
                            parents: json.parents,
                            webViewLink: json.webViewLink,
                            webContentLink: json.webContentLink,
                        });
                    } catch (e) {
                        reject(new Error(`Drive upload: failed to parse response: ${data.slice(0, 200)}`));
                    }
                });
            });

            req.on('error', (err) => reject(new Error(`Drive upload request error: ${err.message}`)));
            req.write(body);
            req.end();
        });
    }

    /**
     * Create a folder in Google Drive.
     * 
     * @param {string} name - Folder name
     * @param {string|string[]} parentId - Parent folder ID(s)
     * @returns {Promise<object>} Drive folder metadata
     */
    async createFolder(name, parentId) {
        return this.call('google-drive', 'drive/v3/files', 'POST', {
            name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: parentId ? (Array.isArray(parentId) ? parentId : [parentId]) : [],
        });
    }

    /**
     * Find or create a nested folder path.
     * 
     * @param {string[]} folderPath - Array of folder names, e.g. ['Reports', 'Weekly', '2026-W17']
     * @param {string} rootFolderId - Root folder ID to start from
     * @returns {Promise<string>} Final folder ID
     */
    async ensureFolderPath(folderPath, rootFolderId) {
        let currentParent = rootFolderId;
        for (const folderName of folderPath) {
            // Try to find existing folder
            const query = encodeURIComponent(
                `name='${folderName}' and '${currentParent}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`
            );
            try {
                const existing = await this.call('google-drive', `drive/v3/files?q=${query}`, 'GET');
                if (existing.files && existing.files.length > 0) {
                    currentParent = existing.files[0].id;
                    continue;
                }
            } catch (_) { /* continue to create */ }

            // Create folder
            const created = await this.createFolder(folderName, currentParent);
            currentParent = created.id;
        }
        return currentParent;
    }
}

const GOOGLE_ADS_QUERY_CACHE_TTL_MS = Math.max(0, Number(process.env.GOOGLE_ADS_QUERY_CACHE_TTL_MS || 45000));
const GOOGLE_ADS_QUERY_CACHE_MAX_ITEMS = Math.max(50, Number(process.env.GOOGLE_ADS_QUERY_CACHE_MAX_ITEMS || 400));
const _googleAdsQueryCache = new Map();
const _googleAdsQueryInflight = new Map();
let _googleAdsDefaultLoginCustomerId = null;

function getDefaultGoogleAdsLoginCustomerId() {
    if (_googleAdsDefaultLoginCustomerId !== null) return _googleAdsDefaultLoginCustomerId;

    const canonicalMcc = String(process.env.OPENCLAW_MCC_CUSTOMER_ID || '').replace(/-/g, '');
    if (canonicalMcc) {
        _googleAdsDefaultLoginCustomerId = canonicalMcc;
        return _googleAdsDefaultLoginCustomerId;
    }

    const canonicalDefaultMcc = '9678844213';
    _googleAdsDefaultLoginCustomerId = canonicalDefaultMcc;

    const envLogin = String(process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '').replace(/-/g, '');
    if (envLogin) {
        // Keep legacy env as secondary fallback only when mapping is unavailable.
        _googleAdsDefaultLoginCustomerId = canonicalDefaultMcc;
    }

    try {
        const mappingPath = path.resolve(__dirname, '..', '..', 'config', 'domain-mapping.json');
        if (fs.existsSync(mappingPath)) {
            const mapping = JSON.parse(fs.readFileSync(mappingPath, 'utf8'));
            const mappedLogin = String(mapping?.ads_shared_account?.login_customer_id || '').replace(/-/g, '');
            _googleAdsDefaultLoginCustomerId = mappedLogin || canonicalDefaultMcc;
            return _googleAdsDefaultLoginCustomerId;
        }
    } catch (_) {
        // Ignore mapping read/parse issues and fallback to path customer id.
    }

    _googleAdsDefaultLoginCustomerId = canonicalDefaultMcc;
    return _googleAdsDefaultLoginCustomerId;
}

function normalizeGaql(query) {
    return String(query || '').replace(/\s+/g, ' ').trim();
}

function readGoogleAdsQueryCache(cacheKey) {
    if (GOOGLE_ADS_QUERY_CACHE_TTL_MS <= 0) return null;
    const entry = _googleAdsQueryCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
        _googleAdsQueryCache.delete(cacheKey);
        return null;
    }
    return entry.payload;
}

function writeGoogleAdsQueryCache(cacheKey, payload) {
    if (GOOGLE_ADS_QUERY_CACHE_TTL_MS <= 0) return;
    _googleAdsQueryCache.set(cacheKey, {
        expiresAt: Date.now() + GOOGLE_ADS_QUERY_CACHE_TTL_MS,
        payload,
    });

    if (_googleAdsQueryCache.size <= GOOGLE_ADS_QUERY_CACHE_MAX_ITEMS) return;

    for (const [key, entry] of _googleAdsQueryCache.entries()) {
        if (entry.expiresAt <= Date.now()) _googleAdsQueryCache.delete(key);
    }
    while (_googleAdsQueryCache.size > GOOGLE_ADS_QUERY_CACHE_MAX_ITEMS) {
        const firstKey = _googleAdsQueryCache.keys().next().value;
        if (!firstKey) break;
        _googleAdsQueryCache.delete(firstKey);
    }
}

// ─── GoogleAdsApi (Direct REST with OAuth2 + Developer Token) ───────────────
class GoogleAdsApi {
    /**
     * Generic call method — compatible with old gateway interface.
     * app: 'google-ads'
     * path: e.g. 'v23/customers/1234567890/googleAds:search'
     */
    async call(app, path, method = 'GET', body = null, options = {}) {
        const hostname = API_HOSTS['google-ads'];
        const token = await getAdsAccessToken();
        const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
        if (!devToken) throw new Error('GOOGLE_ADS_DEVELOPER_TOKEN not set in .env');
        // Extract customer ID from path (e.g., 'v23/customers/1234567890/googleAds:search')
        const pathCustomerIdMatch = path.match(/customers\/(\d+)/);
        const pathCustomerId = pathCustomerIdMatch ? pathCustomerIdMatch[1] : null;
        // Prefer configured manager login-customer-id when available; fallback to target customer id.
        // This is required for manager->client calls to avoid USER_PERMISSION_DENIED.
        const configuredLoginCustomerId = String(options.loginCustomerId || '').replace(/-/g, '');
        const fallbackLoginCustomerId = getDefaultGoogleAdsLoginCustomerId();
        const loginCustomerId = configuredLoginCustomerId || fallbackLoginCustomerId || pathCustomerId;
        const cleanPath = path.startsWith('/') ? path : `/${path}`;
        const headers = {
            'Authorization': `Bearer ${token}`,
            'developer-token': devToken,
            'Content-Type': 'application/json',
        };
        if (loginCustomerId) headers['login-customer-id'] = loginCustomerId;
        return runSerialized('google-ads', async () => {
            await throttleByMinInterval('google-ads');
            return withRetry(() => httpJson(method, hostname, cleanPath, body, headers), {
                app: 'google-ads',
                maxAttempts: Math.max(1, Number(process.env.GOOGLE_ADS_MAX_RETRY_ATTEMPTS || 4)),
            });
        });
    }

    async query(customerId, query, options = {}) {
        const cleanId = customerId.replace(/-/g, '');
        const normalizedQuery = normalizeGaql(query);
        const loginCustomerId = String(options.loginCustomerId || getDefaultGoogleAdsLoginCustomerId() || '').replace(/-/g, '');
        const cacheKey = `${cleanId}::${loginCustomerId}::${normalizedQuery}`;
        const cached = readGoogleAdsQueryCache(cacheKey);
        if (cached) return cached;

        const existingInflight = _googleAdsQueryInflight.get(cacheKey);
        if (existingInflight) return existingInflight;

        const request = this.call(
            'google-ads',
            `v23/customers/${cleanId}/googleAds:search`,
            'POST',
            { query: normalizedQuery },
            options
        )
            .then((result) => {
                writeGoogleAdsQueryCache(cacheKey, result);
                return result;
            })
            .finally(() => {
                _googleAdsQueryInflight.delete(cacheKey);
            });

        _googleAdsQueryInflight.set(cacheKey, request);
        return request;
    }

    /** Generic mutate — send operations to any Google Ads resource (REST) */
    async mutate(customerId, resource, operations, options = {}) {
        const cleanId = customerId.replace(/-/g, '');
        return this.call('google-ads', `v23/customers/${cleanId}/${resource}:mutate`, 'POST', {
            operations,
        }, options);
    }

    /** Get a gRPC customer client (uses google-ads-api npm package) */
    _getGrpcCustomer(customerId, options = {}) {
        const { GoogleAdsApi: GrpcClient } = require('google-ads-api');
        const client = new GrpcClient({
            client_id: process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
            developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN,
        });
        const configuredLoginCustomerId = String(options.loginCustomerId || '').replace(/-/g, '');
        const fallbackLoginCustomerId = getDefaultGoogleAdsLoginCustomerId();
        return client.Customer({
            customer_id: customerId.replace(/-/g, ''),
            login_customer_id: configuredLoginCustomerId || fallbackLoginCustomerId || undefined,
            refresh_token: process.env.GOOGLE_ADS_REFRESH_TOKEN,
        });
    }

    /** Create a campaign budget, returns resource_name */
    async createBudget(customerId, { name, amountMicros, deliveryMethod = 2 /* STANDARD */ }) {
        const customer = this._getGrpcCustomer(customerId);
        const result = await customer.campaignBudgets.create([{
            name: name || `Budget-${Date.now()}`,
            amount_micros: amountMicros,
            delivery_method: deliveryMethod,
            explicitly_shared: false,
        }]);
        return result.results?.[0]?.resource_name;
    }

    /** Create a campaign, returns resource_name */
    async createCampaign(customerId, { name, budgetResourceName, channelType = 2 /* SEARCH */, status = 3 /* PAUSED */, biddingStrategy }) {
        const { enums } = require('google-ads-api');
        const customer = this._getGrpcCustomer(customerId);
        const campaignData = {
            name,
            advertising_channel_type: channelType,
            status,
            campaign_budget: budgetResourceName,
            contains_eu_political_advertising: enums.EuPoliticalAdvertisingStatus.DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING,
        };
        if (biddingStrategy === 'MAXIMIZE_CONVERSIONS') {
            campaignData.maximize_conversions = {};
        } else if (biddingStrategy === 'MAXIMIZE_CLICKS') {
            campaignData.maximize_clicks = {};
        } else {
            campaignData.manual_cpc = {};
        }
        const result = await customer.campaigns.create([campaignData]);
        return result.results?.[0]?.resource_name;
    }

    /** Create an ad group under a campaign */
    async createAdGroup(customerId, { campaignResourceName, name, cpcBidMicros, type = 2 /* SEARCH_STANDARD */, status = 2 /* ENABLED */ }) {
        const customer = this._getGrpcCustomer(customerId);
        const result = await customer.adGroups.create([{
            campaign: campaignResourceName,
            name,
            type,
            cpc_bid_micros: cpcBidMicros,
            status,
        }]);
        return result.results?.[0]?.resource_name;
    }

    /** Add keywords to an ad group */
    async addKeywords(customerId, adGroupResourceName, keywords) {
        const { enums } = require('google-ads-api');
        const matchMap = { EXACT: enums.KeywordMatchType.EXACT, PHRASE: enums.KeywordMatchType.PHRASE, BROAD: enums.KeywordMatchType.BROAD };
        const customer = this._getGrpcCustomer(customerId);
        const operations = keywords.map(kw => ({
            ad_group: adGroupResourceName,
            keyword: { text: kw.text, match_type: matchMap[kw.matchType] || enums.KeywordMatchType.BROAD },
            status: enums.AdGroupCriterionStatus.ENABLED,
        }));
        return customer.adGroupCriteria.create(operations);
    }

    /** Add negative keywords at campaign level */
    async addNegativeKeywords(customerId, campaignResourceName, keywords) {
        const { enums } = require('google-ads-api');
        const customer = this._getGrpcCustomer(customerId);
        const operations = keywords.map(kw => ({
            campaign: campaignResourceName,
            keyword: { text: kw, match_type: enums.KeywordMatchType.BROAD },
            negative: true,
        }));
        return customer.campaignCriteria.create(operations);
    }

    /** Create a responsive search ad */
    async createResponsiveSearchAd(customerId, { adGroupResourceName, headlines, descriptions, finalUrls }) {
        const customer = this._getGrpcCustomer(customerId);
        const result = await customer.adGroupAds.create([{
            ad_group: adGroupResourceName,
            ad: {
                responsive_search_ad: {
                    headlines: headlines.map(h => ({ text: h })),
                    descriptions: descriptions.map(d => ({ text: d })),
                },
                final_urls: finalUrls,
            },
            status: 2, // ENABLED
        }]);
        return result.results?.[0]?.resource_name;
    }

    /** Update campaign status (ENABLED=2 / PAUSED=3) or remove */
    async setCampaignStatus(customerId, campaignResourceName, status) {
        const customer = this._getGrpcCustomer(customerId);
        if (status === 'REMOVED' || status === 4) {
            return customer.campaigns.remove([campaignResourceName]);
        }
        const statusVal = status === 'ENABLED' ? 2 : status === 'PAUSED' ? 3 : status;
        return customer.campaigns.update([{
            resource_name: campaignResourceName,
            status: statusVal,
        }]);
    }

    /** Update campaign budget amount */
    async setBudget(customerId, budgetResourceName, amountMicros) {
        const customer = this._getGrpcCustomer(customerId);
        return customer.campaignBudgets.update([{
            resource_name: budgetResourceName,
            amount_micros: amountMicros,
        }]);
    }

    /** List accessible customers */
    async listAccessibleCustomers() {
        const { GoogleAdsApi: GrpcClient } = require('google-ads-api');
        const client = new GrpcClient({
            client_id: process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
            developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN,
        });
        return client.listAccessibleCustomers(process.env.GOOGLE_ADS_REFRESH_TOKEN);
    }
}

// ─── MetaAdsClient (Direct Graph API) ───────────────────────────────────────
class MetaAdsClient {
    async call(app, path, method = 'GET', body = null) {
        const token = process.env.META_ACCESS_TOKEN;
        if (!token) throw new Error('META_ACCESS_TOKEN not set in .env');
        const cleanPath = path.startsWith('/') ? path : `/${path}`;
        // Append access_token to query string
        const separator = cleanPath.includes('?') ? '&' : '?';
        const fullPath = `${cleanPath}${separator}access_token=${token}`;
        return runSerialized('meta-ads', async () => {
            await throttleByMinInterval('meta-ads');
            return withRetry(() => httpJson(method, 'graph.facebook.com', `/v21.0${fullPath}`, body, {
                'Content-Type': 'application/json',
            }), {
                app: 'meta-ads',
                maxAttempts: Math.max(1, Number(process.env.META_ADS_MAX_RETRY_ATTEMPTS || 4)),
            });
        });
    }

    async getInsights(adAccountId, params = {}) {
        const cleanId = String(adAccountId).startsWith('act_') ? adAccountId : `act_${adAccountId}`;
        const queryParams = new URLSearchParams(params).toString();
        return this.call('meta-ads', `${cleanId}/insights?${queryParams}`, 'GET');
    }
}

module.exports = { GoogleDriveClient, GoogleAdsApi, MetaAdsClient, getAdsAccessToken, getSAAccessToken, getUserOAuthToken };
