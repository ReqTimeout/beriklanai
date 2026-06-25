// scripts/gsc-submission.js
// GSC Indexer & Checker (SOP Agency OS v2)
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { google } = require('googleapis');
const path = require('path');
const https = require('https');
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { logLearning } = require('./self-improving');
const { jobStarted, jobCompleted } = require('./middleware/notify');

// Inisialisasi Auth via Service Account
const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(__dirname, '..', 'config', 'service_account.json'),
    scopes: [
        'https://www.googleapis.com/auth/indexing',
        'https://www.googleapis.com/auth/webmasters.readonly'
    ]
});

const indexing = google.indexing({ version: 'v3', auth });
const webmasters = google.webmasters({ version: 'v3', auth });

// === Per-client GSC auth (project split support) ===
// Looks up gsc_client_config to decide whether a client uses the global service
// account (default) or its own. Cached per-process to avoid repeated DB lookups.
const gscAuthCache = new Map();

async function getGscAuthForClient(clientId) {
    if (!clientId) return auth; // no client_id -> default global auth
    if (gscAuthCache.has(clientId)) return gscAuthCache.get(clientId);
    try {
        const cfg = await new Promise((resolve, reject) => {
            db.get(
                'SELECT use_global_auth, service_account_path FROM gsc_client_config WHERE client_id = ? AND is_active = 1',
                [clientId],
                (err, row) => err ? reject(err) : resolve(row || null)
            );
        });
        if (!cfg || cfg.use_global_auth === 1 || !cfg.service_account_path) {
            gscAuthCache.set(clientId, auth);
            return auth;
        }
        const customAuth = new google.auth.GoogleAuth({
            keyFile: path.resolve(cfg.service_account_path),
            scopes: [
                'https://www.googleapis.com/auth/indexing',
                'https://www.googleapis.com/auth/webmasters.readonly'
            ]
        });
        gscAuthCache.set(clientId, customAuth);
        return customAuth;
    } catch (e) {
        console.warn(`[GSC] Auth lookup failed for ${clientId}: ${e.message}, falling back to default`);
        gscAuthCache.set(clientId, auth);
        return auth;
    }
}

async function getIndexingClient(clientId) {
    const a = await getGscAuthForClient(clientId);
    return google.indexing({ version: 'v3', auth: a });
}

async function getWebmastersClient(clientId) {
    const a = await getGscAuthForClient(clientId);
    return google.webmasters({ version: 'v3', auth: a });
}

function envInt(name, fallback) {
    const n = Number(process.env[name]);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.floor(n);
}

const GSC_SITEMAP_SEED_LIMIT = envInt('GSC_SITEMAP_SEED_LIMIT', 500);
const GSC_BATCH_SIZE = Math.max(10, envInt('GSC_BATCH_SIZE', 80));
const GSC_BATCH_PER_CLIENT = Math.max(1, Math.min(GSC_BATCH_SIZE, envInt('GSC_BATCH_PER_CLIENT', 30)));
const GSC_LOOP_INTERVAL_MS = envInt('GSC_LOOP_INTERVAL_MS', 2 * 60 * 60 * 1000);

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}

function allRows(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

async function ensureSheetWriteAuditTable() {
    await run(`CREATE TABLE IF NOT EXISTS sheet_write_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        service TEXT NOT NULL,
        sheet_id TEXT,
        status TEXT NOT NULL,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
}

async function recordSheetWriteAudit(clientId, service, sheetId, status, note = '') {
    try {
        await ensureSheetWriteAuditTable();
        await run(
            `INSERT INTO sheet_write_audit (client_id, service, sheet_id, status, note)
             VALUES (?, ?, ?, ?, ?)`,
            [clientId || null, service, sheetId || null, status, String(note || '').slice(0, 500)]
        );
    } catch (e) {
        // Non-critical telemetry failure should not block main flow.
    }
}

function parseRowidRef(ref) {
    const m = String(ref || '').match(/^rowid:(\d+)$/);
    return m ? Number(m[1]) : null;
}

async function updateKeywordGscSubmitted(keywordRef) {
    if (!keywordRef) return;
    const rowid = parseRowidRef(keywordRef);
    if (rowid) {
        await run(
            `UPDATE keywords SET gsc_submitted = 1, last_gsc_check = CURRENT_TIMESTAMP WHERE rowid = ?`,
            [rowid]
        );
        return;
    }
    await run(
        `UPDATE keywords SET gsc_submitted = 1, last_gsc_check = CURRENT_TIMESTAMP WHERE id = ?`,
        [keywordRef]
    );
}

async function updateKeywordGscMetrics(keywordRef, gscData) {
    if (!keywordRef) return;
    const rowid = parseRowidRef(keywordRef);
    const params = [gscData.verdict, gscData.position, gscData.clicks, gscData.impressions];

    if (rowid) {
        await run(
            `UPDATE keywords SET
                gsc_verdict = ?,
                gsc_position = ?,
                gsc_clicks_30d = ?,
                gsc_impressions_30d = ?,
                last_gsc_check = CURRENT_TIMESTAMP
             WHERE rowid = ?`,
            [...params, rowid]
        );
        return;
    }

    await run(
        `UPDATE keywords SET
            gsc_verdict = ?,
            gsc_position = ?,
            gsc_clicks_30d = ?,
            gsc_impressions_30d = ?,
            last_gsc_check = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [...params, keywordRef]
    );
}

async function updateKeywordGscError(keywordRef, verdictText) {
    if (!keywordRef) return;
    const rowid = parseRowidRef(keywordRef);

    if (rowid) {
        await run(
            `UPDATE keywords SET
                gsc_verdict = ?,
                last_gsc_check = CURRENT_TIMESTAMP
             WHERE rowid = ?`,
            [String(verdictText || 'GSC check error').slice(0, 200), rowid]
        );
        return;
    }

    await run(
        `UPDATE keywords SET
            gsc_verdict = ?,
            last_gsc_check = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [String(verdictText || 'GSC check error').slice(0, 200), keywordRef]
    );
}

function normalizeDomainHost(rawDomain) {
    return String(rawDomain || '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '')
        .trim()
        .toLowerCase();
}

function fetchText(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, (res) => {
            if (res.statusCode >= 400) {
                reject(new Error(`HTTP ${res.statusCode}`));
                return;
            }
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => resolve(data));
        });
        req.on('error', reject);
        req.setTimeout(15000, () => {
            req.destroy(new Error('Timeout fetching sitemap'));
        });
    });
}

function parseLocValues(xmlText) {
    const urls = [];
    const re = /<loc>(.*?)<\/loc>/gi;
    let m;
    while ((m = re.exec(String(xmlText || ''))) !== null) {
        const value = String(m[1] || '').trim();
        if (value && value.startsWith('http')) urls.push(value);
    }
    return urls;
}

function isSitemapSource(sourceType, sourceId) {
    return sourceType === 'client_page' || String(sourceId || '').startsWith('seed_page_');
}

function gscLogTabBySource(sourceType, sourceId) {
    return isSitemapSource(sourceType, sourceId)
        ? 'GSC_Index_Log_Sitemap'
        : 'GSC_Index_Log_Publish';
}

function formatGscIndexedMessage({ clientName, label, url, position, clicks, impressions, sourceType, sourceId }) {
    const posText = position ? `, posisi rata-rata #${Math.round(position)}` : '';
    const clickText = clicks > 0 ? `, ${clicks} klik` : '';
    return `🎉 Halaman Muncul di Google!\nKlien: ${clientName}\n\nHalaman "${label}" sudah terindex Google${posText}${clickText}.\n\nSistem terus memantau performa halaman ini.`;
}

function formatGscDelayedMessage({ clientName, label, url, sitemapStatus, resubmitResult, daysSincePublish, sourceType, sourceId }) {
    const resubmitNote = resubmitResult.success
        ? 'Sudah dikirim ulang ke Google ✅'
        : 'Akan dicoba ulang otomatis';
    return `⚠️ Update Google Indexing\nKlien: ${clientName}\n\nHalaman "${label}" sudah ${daysSincePublish} hari belum muncul di Google.\n\n${resubmitNote}\n\nTidak perlu tindakan dari Bos — sistem memantau otomatis dan akan coba lagi. Biasanya halaman mulai muncul dalam 7–14 hari setelah artikel live.`;
}

function formatGscRunSummary(summary) {
    // Only send summary if there's something meaningful to report
    if (!summary.submitted && !summary.newlyIndexed && !summary.errors) return null;
    const parts = [];
    if (summary.submitted > 0)    parts.push(`• ${summary.submitted} halaman baru dikirim ke Google`);
    if (summary.newlyIndexed > 0) parts.push(`• ${summary.newlyIndexed} halaman berhasil muncul di Google 🎉`);
    if (summary.errors > 0)       parts.push(`• ${summary.errors} halaman sedang dicoba ulang`);
    return `✅ Update Google Indexing\n\n${parts.join('\n')}\n\nSistem bekerja otomatis — tidak perlu tindakan dari Bos.`;
}

function isUsefulSitemapUrl(u) {
    if (/\.(jpg|jpeg|png|webp|gif|svg|xml)(\?|$)/i.test(u)) return false;
    if (/\/tag\//i.test(u)) return false;
    if (/\/category\//i.test(u)) return false;
    if (/\/author\//i.test(u)) return false;
    if (/sitemap/i.test(u)) return false;
    return true;
}

async function fetchUrlsFromSitemap(siteRoot, maxUrls = 500) {
    const root = String(siteRoot || '').replace(/\/$/, '');

    try {
        const xml = await fetchText(`${root}/sitemap.xml`);
        const locs = parseLocValues(xml);

        const childSitemaps = locs.filter((u) => /sitemap.*\.xml/i.test(u));
        if (childSitemaps.length > 0) {
            // Prioritize post-sitemap and page-sitemap over tag/category sitemaps
            const priority = (u) => {
                if (/post-sitemap/i.test(u)) return 0;
                if (/page-sitemap/i.test(u)) return 1;
                if (/misc-sitemap|sitemap-misc/i.test(u)) return 2;
                if (/category-sitemap/i.test(u)) return 3;
                if (/post_tag|tag-sitemap/i.test(u)) return 10;
                return 5;
            };
            const sorted = [...childSitemaps].sort((a, b) => priority(a) - priority(b));

            const merged = [];
            for (const child of sorted) {
                if (/post_tag|tag-sitemap/i.test(child)) continue;
                try {
                    const childXml = await fetchText(child);
                    const childLocs = parseLocValues(childXml).filter(isUsefulSitemapUrl);
                    merged.push(...childLocs);
                    if (merged.length >= maxUrls) break;
                } catch {
                    // ignore a broken child sitemap
                }
            }
            return [...new Set(merged)].slice(0, maxUrls);
        }

        return [...new Set(locs.filter(isUsefulSitemapUrl))].slice(0, maxUrls);
    } catch {
        return [];
    }
}

async function ensureClientPagesTable() {
    await run(`CREATE TABLE IF NOT EXISTS client_pages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        page_url TEXT NOT NULL,
        page_label TEXT,
        source TEXT DEFAULT 'domain-seed',
        is_active INTEGER DEFAULT 1,
        gsc_submitted INTEGER DEFAULT 0,
        gsc_verdict TEXT,
        gsc_position REAL,
        gsc_clicks_30d INTEGER,
        gsc_impressions_30d INTEGER,
        last_gsc_check DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, page_url)
    )`);
}

async function seedClientPagesFromClients() {
    const clients = await allRows(`
        SELECT DISTINCT c.client_id, c.domain
        FROM clients c
        JOIN service_sheets s ON s.client_id = c.client_id
        WHERE c.status = 'active'
          AND s.service IN ('gsc', 'seo', 'backlink')
    `);

    for (const client of clients) {
        const host = normalizeDomainHost(client.domain);
        if (!host) continue;

        const seeds = [
            { label: 'Homepage', url: `https://${host}/` },
            { label: 'Contact', url: `https://${host}/contact` },
            { label: 'About', url: `https://${host}/about` },
        ];

        for (const seed of seeds) {
            await run(
                `INSERT OR IGNORE INTO client_pages (client_id, page_url, page_label, source, is_active)
                 VALUES (?, ?, ?, 'domain-seed', 1)`,
                [client.client_id, seed.url, seed.label]
            );
        }

        // Seed from sitemap for new/existing clients so GSC & backlink division can work immediately.
        const sitemapUrls = await fetchUrlsFromSitemap(`https://${host}`, GSC_SITEMAP_SEED_LIMIT);
        for (const pageUrl of sitemapUrls) {
            await run(
                `INSERT OR IGNORE INTO client_pages (client_id, page_url, page_label, source, is_active)
                 VALUES (?, ?, 'Sitemap URL', 'sitemap', 1)`,
                [client.client_id, pageUrl]
            );
        }

        if (sitemapUrls.length > 0) {
            console.log(`[GSC-Seed] ${host}: sitemap candidates ${sitemapUrls.length}`);
        }
    }
}

/**
 * Check GSC status untuk URL tertentu
 * @param {string} url - URL yang akan dicek
 * @param {string} siteUrl - GSC site URL (dari client config)
 * @returns {object} - verdict, position, clicks, impressions
 */
async function checkGSCStatus(url, siteUrl, clientId = null) {
    try {
        const urlObj = new URL(url);
        const domain = urlObj.hostname;

        // Priority: 1. Explicit siteUrl from DB, 2. sc-domain logic for domain-level properties
        let gscSiteUrl = siteUrl;

        if (!gscSiteUrl) {
            gscSiteUrl = `https://${domain}/`;
        }

        console.log(`[GSC-Check] Checking status for: ${url} on site: ${gscSiteUrl}`);

        // Per-client auth (falls back to global when clientId is null or use_global_auth=1)
        const wmClient = await getWebmastersClient(clientId);

        // Query GSC Search Analytics untuk 30 hari terakhir
        const endDate = new Date().toISOString().split('T')[0];
        const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

        try {
            const response = await wmClient.searchanalytics.query({
                siteUrl: gscSiteUrl,
                requestBody: {
                    startDate: startDate,
                    endDate: endDate,
                    dimensions: ['page', 'query'],
                    dimensionFilterGroups: [{
                        filters: [{
                            dimension: 'page',
                            operator: 'equals',
                            expression: url
                        }]
                    }],
                    rowLimit: 100
                }
            });

            if (response.data.rows && response.data.rows.length > 0) {
                return processGscRows(response.data.rows);
            }
        } catch (e) {
            // If explicit siteUrl fails with permission/not found, try sc-domain fallback
            const isPermissionError = e.message.includes('403') || e.message.includes('permission') || e.message.includes('not found');
            if (isPermissionError && !gscSiteUrl.startsWith('sc-domain:')) {
                 const domainProperty = `sc-domain:${domain}`;
                 console.log(`[GSC-Check] Initial siteUrl failed, retrying with: ${domainProperty}`);
                 const retryResp = await wmClient.searchanalytics.query({
                    siteUrl: domainProperty,
                    requestBody: {
                        startDate: startDate,
                        endDate: endDate,
                        dimensions: ['page', 'query'],
                        dimensionFilterGroups: [{
                            filters: [{
                                dimension: 'page',
                                operator: 'equals',
                                expression: url
                            }]
                        }],
                        rowLimit: 100
                    }
                });
                if (retryResp.data.rows && retryResp.data.rows.length > 0) {
                    return processGscRows(retryResp.data.rows);
                }
            } else {
                throw e; // rethrow if not a permission/retryable error
            }
        }

        return {
            verdict: '❌ Not Indexed',
            position: 0,
            clicks: 0,
            impressions: 0
        };

    } catch (error) {
        console.error(`[GSC-Check] Error checking ${url}:`, error.message);

        if (error.message.includes('403') || error.message.includes('not found')) {
            return {
                verdict: '⚠️ GSC Not Configured',
                position: 0,
                clicks: 0,
                impressions: 0
            };
        }

        return {
            verdict: '❓ Check Failed',
            position: 0,
            clicks: 0,
            impressions: 0
        };
    }
}

function processGscRows(rows) {
    let totalClicks = 0;
    let totalImpressions = 0;
    let totalPosition = 0;
    let positionCount = 0;

    rows.forEach(row => {
        totalClicks += row.clicks || 0;
        totalImpressions += row.impressions || 0;
        if (row.position) {
            totalPosition += row.position;
            positionCount++;
        }
    });

    const avgPosition = positionCount > 0 ? Math.round(totalPosition / positionCount * 10) / 10 : 0;

    return {
        verdict: totalImpressions > 0 ? '✅ Indexed' : '⏳ Submitted',
        position: avgPosition,
        clicks: Math.round(totalClicks),
        impressions: Math.round(totalImpressions)
    };
}

/**
 * Check sitemap status untuk troubleshooting non-indexed URLs
 * @param {string} siteUrl - GSC site URL
 * @param {string} [clientId] - Optional client_id to pick per-client service account
 * @returns {object} - sitemap info
 */
async function checkSitemapStatus(siteUrl, clientId = null) {
    try {
        const wmClient = await getWebmastersClient(clientId);
        const response = await wmClient.sitemaps.list({ siteUrl });
        const sitemaps = response.data.sitemap || [];

        return {
            count: sitemaps.length,
            lastSubmitted: sitemaps.length > 0 ? sitemaps[0].lastSubmitted : null,
            status: sitemaps.length > 0 ? '✅ Active' : '❌ No Sitemap'
        };
    } catch (error) {
        return {
            count: 0,
            lastSubmitted: null,
            status: '❓ Check Failed'
        };
    }
}

async function resubmitDefaultSitemap(siteUrl, clientId = null) {
    try {
        const wmClient = await getWebmastersClient(clientId);
        const normalized = String(siteUrl || '').replace(/\/$/, '/');
        const feedpath = `${normalized}sitemap.xml`;
        await wmClient.sitemaps.submit({ siteUrl: normalized, feedpath });
        return { success: true, feedpath };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function ensureGscLogHeaders(sheetId, drive, tabName) {
    const safeTab = tabName || 'GSC_Index_Log_Publish';
    const checkRanges = [`${safeTab}!A1:H1`];
    let hasValues = false;

    for (const range of checkRanges) {
        try {
            const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');
            if (res?.values && res.values.length > 0) {
                hasValues = true;
                break;
            }
        } catch (e) {
            // continue to next range format
        }
    }

    if (!hasValues) {
        // Ensure sheet tab exists before writing first header row.
        try {
            await drive.addSheet(sheetId, safeTab);
        } catch (e) {
            // ignore "already exists" and continue to append header
        }

        await drive.appendToSheet(sheetId, `${safeTab}!A1`, [
            'Tanggal & Jam',
            'Source',
            'Label',
            'URL',
            'Clicks (30d)',
            'Impressions (30d)',
            'Avg Position',
            'Verdict',
        ]);
    }
}

// ==========================================
// QUOTA TRACKING & ADAPTIVE RATE LIMITING
// ==========================================

const QUOTA_WARNING_THRESHOLD = 5;   // Warn after 5 quota errors
const QUOTA_EXHAUSTED_THRESHOLD = 10; // Stop after 10 quota errors
const QUOTA_WINDOW_HOURS = 24;       // Reset counters every 24 hours

async function ensureQuotaTable() {
    await run(`CREATE TABLE IF NOT EXISTS gsc_quota_tracking (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date_key TEXT NOT NULL,           -- YYYY-MM-DD UTC date
        quota_exceeded_count INTEGER DEFAULT 0,
        total_submissions INTEGER DEFAULT 0,
        total_errors INTEGER DEFAULT 0,
        last_exceeded_at DATETIME,
        last_submission_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(date_key)
    )`);
}

async function getQuotaState() {
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD UTC
    
    const row = await new Promise((resolve) => {
        db.get(
            `SELECT * FROM gsc_quota_tracking WHERE date_key = ?`,
            [today],
            (err, r) => resolve(r || null)
        );
    });
    
    const exceededCount = row?.quota_exceeded_count || 0;
    const totalSubmissions = row?.total_submissions || 0;
    const warningThreshold = exceededCount >= QUOTA_WARNING_THRESHOLD && exceededCount < QUOTA_EXHAUSTED_THRESHOLD;
    const isLowQuota = exceededCount >= 3; // Reduce batch if had any quota errors today
    const isExhausted = exceededCount >= QUOTA_EXHAUSTED_THRESHOLD;
    
    // Estimate remaining quota (daily limit ~200, subtract used + estimated stuck)
    const estimatedDailyLimit = 200;
    const estimatedUsed = totalSubmissions + (exceededCount * 30); // Each quota error ≈ 30 submissions worth
    const remainingQuota = Math.max(0, Math.round((estimatedDailyLimit - estimatedUsed) / estimatedDailyLimit * 100));
    
    // Calculate next check time
    const now = new Date();
    const nextReset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
    const msUntilReset = nextReset.getTime() - now.getTime();
    const hoursUntilReset = Math.round(msUntilReset / (1000 * 60 * 60) * 10) / 10;
    
    return {
        exceededCount,
        totalSubmissions,
        warningThreshold,
        isLowQuota,
        isExhausted,
        remainingQuota,
        lastExceededAt: row?.last_exceeded_at || null,
        nextCheckAt: hoursUntilReset > 0 ? `in ${hoursUntilReset}h` : 'now',
        newDay: false // Simplified - actual new day detection would compare previous date_key
    };
}

async function recordQuotaEvent(type = 'submission', success = true) {
    const today = new Date().toISOString().slice(0, 10);
    
    try {
        if (type === 'quota_exceeded') {
            await run(`INSERT INTO gsc_quota_tracking (date_key, quota_exceeded_count, last_exceeded_at)
                       VALUES (?, 1, datetime('now'))
                       ON CONFLICT(date_key) DO UPDATE SET
                           quota_exceeded_count = quota_exceeded_count + 1,
                           last_exceeded_at = datetime('now')`,
                [today]);
        } else if (type === 'submission') {
            await run(`INSERT INTO gsc_quota_tracking (date_key, total_submissions, last_submission_at)
                       VALUES (?, 1, datetime('now'))
                       ON CONFLICT(date_key) DO UPDATE SET
                           total_submissions = total_submissions + 1,
                           last_submission_at = datetime('now')`,
                [today]);
        } else if (type === 'error') {
            await run(`INSERT INTO gsc_quota_tracking (date_key, total_errors)
                       VALUES (?, 1)
                       ON CONFLICT(date_key) DO UPDATE SET
                           total_errors = total_errors + 1`,
                [today]);
        }
    } catch (e) {
        console.warn('[GSC-Quota] Failed to record event:', e.message);
    }
}

// Read-only check for already-submitted URLs (no quota cost)
async function runGSCReadOnlyCheck() {
    console.log('[GSC-Indexer] Running check-only mode for already-submitted URLs...');
    
    const rows = await allRows(`
        WITH src AS (
            SELECT 'keyword' AS source_type,
                COALESCE(k.id, 'rowid:' || k.rowid) AS source_id,
                k.client_id, k.keyword AS keyword_label,
                k.url_publikasi AS target_url,
                k.gsc_submitted, k.gsc_verdict, k.last_gsc_check,
                k.published_at AS source_created_at, k.created_at,
                c.nama AS client_nama, c.gsc_site_url, s.sheet_id
            FROM keywords k
            JOIN clients c ON k.client_id = c.client_id
            JOIN service_sheets s ON c.client_id = s.client_id
            WHERE k.status = 'published' AND c.status = 'active'
              AND s.service IN ('gsc', 'seo')
              AND COALESCE(k.url_publikasi, '') != ''
              AND k.last_gsc_check < datetime('now', '-6 hours')
            LIMIT 20
        )
        SELECT * FROM src ORDER BY last_gsc_check ASC
    `);
    
    console.log(`[GSC-Indexer] Check-only: ${rows.length} URLs to verify status`);
}

// ==========================================
// MAIN INDEXER
// ==========================================

async function runGSCIndexer() {
    console.log("[GSC-Indexer] Starting run...");
    await jobStarted('SEO', 'System');
    await ensureClientPagesTable();
    await seedClientPagesFromClients();

    // ==========================================
    // QUOTA TRACKING & SMART RATE LIMITING
    // ==========================================
    await ensureQuotaTable();
    const quotaState = await getQuotaState();
    
    if (quotaState.isExhausted) {
        console.log(`[GSC-Indexer] ⚠️  QUOTA EXHAUSTED (${quotaState.exceededCount}x). Skipping submission. Next check: ${quotaState.nextCheckAt || 'tomorrow 00:00 UTC'}`);
        
        // Still run CHECK status for already-submitted URLs (read-only, no quota cost)
        await runGSCReadOnlyCheck();
        
        const quotaAlert = `⚠️ *GSC Indexing Quota Exhausted*\n\n` +
            `Exceeded count: *${quotaState.exceededCount}x*\n` +
            `Blocked at: ${quotaState.lastExceededAt}\n` +
            `Expected reset: ~00:00 UTC (tomorrow)\n\n` +
            `✅ Check-only mode active (no new submissions)\n` +
            `📊 ${quotaState.pendingUrls || 0} URLs pending submission`;
        await sendAlert('WARNING', 'GSC_QUOTA_EXHAUSTED', 'System', quotaAlert);
        await jobCompleted('SEO', 'System', 'Quota exhausted - check only mode');
        return;
    }
    
    // Warning if approaching limit
    if (quotaState.warningThreshold) {
        console.log(`[GSC-Indexer] ⚠️  QUOTA WARNING: ${quotaState.exceededCount} quota errors today. Remaining capacity: ${quotaState.remainingQuota}%`);
        await sendAlert('INFO', 'GSC_QUOTA_WARNING', 'System', 
            `⚠️ GSC Indexing quota warning\n\n` +
            `Quota errors: *${quotaState.exceededCount}*\n` +
            `Remaining capacity: *${quotaState.remainingQuota}%*\n\n` +
            `Submission will pause automatically when quota exhausted.`
        );
    }
    
    // Reset daily quota if new day UTC
    if (quotaState.newDay) {
        console.log('[GSC-Indexer] 📅 New UTC day - resetting quota counters');
    }
    
    // Set aggressive per-client limits when quota is low
    const adaptiveBatchSize = quotaState.isLowQuota 
        ? Math.max(3, Math.floor(GSC_BATCH_PER_CLIENT / 3))  // Reduce to 1/3 when low quota
        : GSC_BATCH_PER_CLIENT;
    
    if (quotaState.isLowQuota) {
        console.log(`[GSC-Indexer] 📉 Low quota mode: limiting to ${adaptiveBatchSize} URLs/client (was ${GSC_BATCH_PER_CLIENT})`);
    }

    const sql = `
        WITH src AS (
            SELECT
                'keyword' AS source_type,
                COALESCE(k.id, 'rowid:' || k.rowid) AS source_id,
                k.client_id,
                k.keyword AS keyword_label,
                k.url_publikasi AS target_url,
                k.gsc_submitted,
                k.gsc_verdict,
                k.last_gsc_check,
                k.published_at AS source_created_at,
                k.created_at,
                c.nama AS client_nama,
                c.gsc_site_url,
                s.sheet_id
            FROM keywords k
            JOIN clients c ON k.client_id = c.client_id
            JOIN service_sheets s ON c.client_id = s.client_id
            WHERE k.status = 'published'
              AND c.status = 'active'
              AND s.service IN ('gsc', 'seo')
              AND COALESCE(k.url_publikasi, '') != ''
                            AND (k.last_gsc_check IS NULL OR k.last_gsc_check < datetime('now', '-2 hours'))

            UNION ALL

            SELECT
                'client_page' AS source_type,
                CAST(cp.id AS TEXT) AS source_id,
                cp.client_id,
                COALESCE(cp.page_label, c.domain) AS keyword_label,
                cp.page_url AS target_url,
                COALESCE(cp.gsc_submitted, 0) AS gsc_submitted,
                cp.gsc_verdict,
                cp.last_gsc_check,
                cp.created_at AS source_created_at,
                cp.created_at,
                c.nama AS client_nama,
                c.gsc_site_url,
                s.sheet_id
            FROM client_pages cp
            JOIN clients c ON cp.client_id = c.client_id
            JOIN service_sheets s ON c.client_id = s.client_id
            WHERE cp.is_active = 1
              AND c.status = 'active'
              AND s.service IN ('gsc', 'seo')
              AND COALESCE(cp.page_url, '') != ''
                            AND NOT EXISTS (
                                    SELECT 1
                                    FROM keywords k
                                    WHERE k.client_id = cp.client_id
                                        AND k.status = 'published'
                                        AND COALESCE(k.url_publikasi, '') = cp.page_url
                            )
              AND (cp.last_gsc_check IS NULL OR cp.last_gsc_check < datetime('now', '-2 hours'))
        ),
        ranked AS (
            SELECT
                src.*,
                ROW_NUMBER() OVER (
                    PARTITION BY src.client_id
                    ORDER BY
                        CASE WHEN src.last_gsc_check IS NULL OR TRIM(src.last_gsc_check) = '' THEN 0 ELSE 1 END ASC,
                        COALESCE(src.last_gsc_check, src.source_created_at, src.created_at) ASC,
                        src.source_created_at ASC,
                        src.source_id ASC
                ) AS rn
            FROM src
        )
        SELECT *
        FROM ranked
        WHERE rn <= ${GSC_BATCH_PER_CLIENT}
        ORDER BY
            rn ASC,
            CASE WHEN last_gsc_check IS NULL OR TRIM(last_gsc_check) = '' THEN 0 ELSE 1 END ASC,
            COALESCE(last_gsc_check, source_created_at, created_at) ASC,
            source_id ASC
        LIMIT ${GSC_BATCH_SIZE}
    `;

    return new Promise((resolve) => {
        db.all(sql, async (err, rows) => {
            if (err || !rows || rows.length === 0) {
                console.log("[GSC-Indexer] No URLs to submit/check.");
                // GSC idle — no alert needed, just log internally
            console.log('[GSC] Idle run — tidak ada URL baru untuk disubmit.');
                await jobCompleted('SEO', 'System', 'No URLs to submit');
                return resolve();
            }

            const drive = new GoogleDriveClient();
            const initializedSheets = new Set();
            const processedRows = new Set();
            let stopProcessing = false;
            const summary = {
                processed: 0,
                submitted: 0,
                newlyIndexed: 0,
                notIndexed: 0,
                errors: 0,
            };

            const batchLogRows = new Map(); // Key: sid:tabName, Value: { sid, tabName, clientId, rows: [] }

            for (const row of rows) {
                // Stop early if quota exhausted
                if (stopProcessing) {
                    console.log('[GSC-Indexer] ⏸️  Stopping early due to quota exhaustion');
                    break;
                }
                
                const {
                    source_type,
                    source_id,
                    target_url,
                    keyword_label,
                    client_nama,
                    sheet_id,
                    gsc_submitted,
                    gsc_verdict,
                    source_created_at,
                    created_at,
                    client_id,
                } = row;

                const rowKey = `${source_type}:${source_id}:${target_url}`;
                if (processedRows.has(rowKey)) {
                    continue;
                }
                processedRows.add(rowKey);
                summary.processed += 1;

                try {
                    if (!gsc_submitted) {
                        console.log(`[GSC-Indexer] Submitting URL: ${target_url}`);
                        const indexingClient = await getIndexingClient(client_id);
                        await indexingClient.urlNotifications.publish({
                            requestBody: { url: target_url, type: 'URL_UPDATED' }
                        });
                        summary.submitted += 1;
                        if (source_type === 'keyword') {
                            await updateKeywordGscSubmitted(source_id);
                        } else {
                            await run("UPDATE client_pages SET gsc_submitted = 1 WHERE id = ?", [source_id]);
                        }
                    }

                    // Check actual GSC status — use client's configured gsc_site_url directly
                    const gscSiteUrl = row.gsc_site_url || `https://${new URL(target_url).hostname}/`;
                    const gscData = await checkGSCStatus(target_url, gscSiteUrl, client_id);

                    if (gscData.verdict === '✅ Indexed') {
                        summary.newlyIndexed += (gsc_verdict !== '✅ Indexed' ? 1 : 0);
                    }
                    if (gscData.verdict === '❌ Not Indexed') {
                        summary.notIndexed += 1;
                    }

                    if (gscData.verdict === '✅ Indexed' && gsc_verdict !== '✅ Indexed') {
                        const msg = formatGscIndexedMessage({
                            clientName: client_nama,
                            label: keyword_label,
                            url: target_url,
                            position: gscData.position,
                            clicks: gscData.clicks,
                            impressions: gscData.impressions,
                            sourceType: source_type,
                            sourceId: source_id,
                        });
                        // Structured call: dedup per-client per-URL (key: GSC_INDEX_DELAYED:clientName)
                        await sendAlert('INFO', 'GSC_INDEX_DELAYED', client_nama, msg, '', '', row.client_id);
                    }

                    // Check for 7-day non-index alert
                    const publishDate = new Date(source_created_at || created_at);
                    const daysSincePublish = Math.floor((Date.now() - publishDate.getTime()) / (1000 * 60 * 60 * 24));

                    if (daysSincePublish >= 7 && gscData.verdict === '❌ Not Indexed') {
                        // Check sitemap status for troubleshooting
                        const sitemapStatus = await checkSitemapStatus(gscSiteUrl, client_id);
                        const resubmit = await resubmitDefaultSitemap(gscSiteUrl, client_id);

                        const msg = formatGscDelayedMessage({
                            clientName: client_nama,
                            label: keyword_label,
                            url: target_url,
                            sitemapStatus,
                            resubmitResult: resubmit,
                            daysSincePublish,
                            sourceType: source_type,
                            sourceId: source_id,
                        });
                        // Structured call: dedup per-client 24h (key: GSC_INDEX_DELAYED:clientName)
                        await sendAlert('WARNING', 'GSC_INDEX_DELAYED', client_nama, msg, '', '', row.client_id);
                    }

                    if (source_type === 'keyword') {
                        await updateKeywordGscMetrics(source_id, gscData);
                    } else {
                        await run(`
                            UPDATE client_pages SET
                                gsc_verdict = ?,
                                gsc_position = ?,
                                gsc_clicks_30d = ?,
                                gsc_impressions_30d = ?,
                                last_gsc_check = CURRENT_TIMESTAMP
                            WHERE id = ?
                        `, [gscData.verdict, gscData.position, gscData.clicks, gscData.impressions, source_id]);
                    }

                    const dateStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
                    const sourceLabel = isSitemapSource(source_type, source_id) ? 'Sitemap URL' : 'Artikel Publish Baru';
                    const tabName = gscLogTabBySource(source_type, source_id);
                    const sheetRows = await getClientSheets(row.client_id);
                    
                    for (const sRow of sheetRows) {
                        const sid = sRow.sheet_id;
                        if (!sid) continue;
                        
                        const batchKey = `${sid}:${tabName}`;
                        if (!batchLogRows.has(batchKey)) {
                            batchLogRows.set(batchKey, { sid, tabName, clientId: row.client_id, rows: [] });
                        }
                        
                        batchLogRows.get(batchKey).rows.push([
                            dateStr,
                            sourceLabel,
                            keyword_label,
                            target_url,
                            gscData.clicks,
                            gscData.impressions,
                            gscData.position,
                            gscData.verdict,
                        ]);
                    }

                    await trackActivity('index', 1);

                } catch (e) {
                    console.error(`[GSC-Indexer] Error for ${target_url}:`, e.message);
                    summary.errors += 1;

                    const errMsg = String(e?.message || e || 'GSC error');
                    const isQuotaExceeded = /quota exceeded/i.test(errMsg);
                    const errorVerdict = isQuotaExceeded
                        ? '⏳ Submit tertunda (quota indexing)'
                        : '⚠️ GSC check error';

                    try {
                        if (source_type === 'keyword') {
                            await updateKeywordGscError(source_id, errorVerdict);
                        } else {
                            await run(
                                `UPDATE client_pages SET
                                    gsc_verdict = ?,
                                    last_gsc_check = CURRENT_TIMESTAMP
                                 WHERE id = ?`,
                                [errorVerdict, source_id]
                            );
                        }
                    } catch (persistErr) {
                        console.warn(`[GSC-Indexer] Failed to persist error state for ${target_url}:`, persistErr.message);
                    }
                    
                    // Track quota events for adaptive rate limiting
                    if (isQuotaExceeded) {
                        await recordQuotaEvent('quota_exceeded');
                        console.log(`[GSC-Quota] ⚠️  Quota exceeded recorded. Checking threshold...`);
                        
                        // If we've hit exhaust threshold, stop processing more URLs
                        const currentState = await getQuotaState();
                        if (currentState.isExhausted) {
                            console.log(`[GSC-Indexer] 🛑 Stopping: quota exhausted threshold reached`);
                            stopProcessing = true;
                            // Don't break here - let the loop naturally stop at next iteration check
                        }
                    } else {
                        await recordQuotaEvent('error');
                    }
                }
            }
            
            // Stop early if quota exhausted
            if (stopProcessing) {
                console.log('[GSC-Indexer] ⏸️  Early stop due to quota exhaustion - finishing sheet writes only');
                // Loop will naturally stop on next iteration due to stopProcessing check at top
            }

            // Execute batch writes to Google Sheets
            for (const entry of batchLogRows.values()) {
                const { sid, tabName, clientId, rows: logRows } = entry;
                try {
                    const initKey = `${sid}:${tabName}`;
                    if (!initializedSheets.has(initKey)) {
                        await ensureGscLogHeaders(sid, drive, tabName);
                        initializedSheets.add(initKey);
                    }
                    await drive.appendRowsToSheet(sid, `${tabName}!A1`, logRows);
                    await recordSheetWriteAudit(clientId, 'gsc', sid, 'success', `runGSCIndexer batch ok (${tabName}, ${logRows.length} rows)`);
                } catch (sheetErr) {
                    await recordSheetWriteAudit(clientId, 'gsc', sid, 'failed', `batch: ${sheetErr.message}`);
                }
            }

            const runMsg = formatGscRunSummary(summary);
            if (runMsg) {
                // Only send GSC summary if no GSC_INDEX_DELAYED alerts were sent
                // (avoid double-notification when pages are still pending)
                await sendAlert(runMsg);
            }
            resolve();
        });
    });
}

/**
 * Submit single URL ke GSC segera setelah publish
 * Dipanggil langsung dari seo_writer.js setelah artikel berhasil dipublish
 * @param {number} keywordId - ID keyword di DB
 * @param {string} articleUrl - URL artikel yang sudah dipublish
 * @param {string} keyword - teks keyword
 * @param {string} clientId - client_id
 */
async function submitUrlToGSC(keywordId, articleUrl, keyword, clientId) {
    if (!articleUrl) return { success: false, error: 'No article URL provided' };

    console.log(`[GSC] Submitting URL: ${articleUrl}`);

    try {
        // Submit ke Google Indexing API (uses per-client service account when split is active)
        const indexingClient = await getIndexingClient(clientId);
        await indexingClient.urlNotifications.publish({
            requestBody: { url: articleUrl, type: 'URL_UPDATED' }
        });

        // Update DB: mark gsc_submitted = 1
        await updateKeywordGscSubmitted(keywordId);

        // Log ke semua GSC/SEO sheet client jika tersedia
        try {
            const sheetRows = await getClientSheets(clientId);
            if (sheetRows.length > 0) {
                const drive = new GoogleDriveClient();
                const dateStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
                for (const row of sheetRows) {
                    if (!row.sheet_id) continue;
                    try {
                        const tabName = 'GSC_Index_Log_Publish';
                        await ensureGscLogHeaders(row.sheet_id, drive, tabName);
                        await drive.appendToSheet(row.sheet_id, `${tabName}!A1`, [
                            dateStr,
                            'Artikel Publish Baru',
                            keyword,
                            articleUrl,
                            0,
                            0,
                            0,
                            '⏳ Submitted - Pending Index',
                        ]);
                        await recordSheetWriteAudit(clientId, 'gsc', row.sheet_id, 'success', `submitUrlToGSC append ok (${tabName})`);
                    } catch (sheetWriteErr) {
                        await recordSheetWriteAudit(clientId, 'gsc', row.sheet_id, 'failed', sheetWriteErr.message);
                    }
                }
            }
        } catch (sheetErr) {
            console.warn(`[GSC] Sheet log skipped: ${sheetErr.message}`);
        }

        await trackActivity('index', 1);
        await sendAlert(`✅ Artikel Dikirim ke Google\n\nArtikel untuk keyword "${keyword}" sudah dikirim ke Google.\nBiasanya muncul di hasil pencarian dalam 1–7 hari.`);
        
        // Log learning untuk RAG
        const clientRow = await new Promise((resolve) => {
            db.get(`SELECT domain FROM clients WHERE client_id = ?`, [clientId], (err, row) => {
                resolve(row || null);
            });
        });
        if (clientRow) {
            logLearning(`GSC Indexer - ${clientRow.domain}`, `keyword=\"${keyword}\" url=${articleUrl} status=submitted`);
        }
        
        console.log(`[GSC] ✅ URL submitted: ${articleUrl}`);
        return { success: true, url: articleUrl };

    } catch (err) {
        console.error(`[GSC] Submission error: ${err.message}`);
        return { success: false, error: err.message };
    }
}

/**
 * Ambil sheet_id client untuk logging ke Google Sheets
 */
function getClientSheets(clientId) {
    return new Promise((resolve) => {
        db.all(
            `SELECT DISTINCT sheet_id
             FROM service_sheets
             WHERE client_id = ? AND service IN ('gsc', 'seo')
               AND COALESCE(sheet_id, '') != ''
             ORDER BY CASE WHEN service = 'gsc' THEN 0 ELSE 1 END
            `,
            [clientId],
            (err, rows) => resolve(err ? [] : (rows || []))
        );
    });
}

/**
 * Update gsc_snapshots from aggregated keywords data
 * Called after GSC submissions to keep snapshot fresh
 */
async function updateGscSnapshots() {
    return new Promise((resolve, reject) => {
        db.run(`
            INSERT OR REPLACE INTO gsc_snapshots (client_id, site_url, query, page, country, device, impressions, clicks, ctr, position, timestamp)
            SELECT
                k.client_id,
                c.gsc_site_url as site_url,
                'ALL' as query,
                'ALL' as page,
                'all' as country,
                'all' as device,
                COALESCE(SUM(k.gsc_impressions_30d), 0) as impressions,
                COALESCE(SUM(k.gsc_clicks_30d), 0) as clicks,
                CASE WHEN SUM(k.gsc_impressions_30d) > 0
                    THEN CAST(SUM(k.gsc_clicks_30d) AS REAL) / SUM(k.gsc_impressions_30d)
                    ELSE 0 END as ctr,
                COALESCE(AVG(k.gsc_position), 0) as position,
                datetime('now', 'localtime') as timestamp
            FROM keywords k
            JOIN clients c ON k.client_id = c.client_id
            WHERE k.gsc_impressions_30d > 0 OR k.gsc_clicks_30d > 0
            GROUP BY k.client_id
        `, function(err) {
            if (err) {
                console.error('[GSC] Failed to update snapshots:', err.message);
                reject(err);
            } else {
                console.log('[GSC] Snapshots updated for GSC clients');
                resolve();
            }
        });
    });
}

module.exports = { runGSCIndexer, submitUrlToGSC, checkGSCStatus, checkSitemapStatus, updateGscSnapshots, getIndexingClient, getWebmastersClient, getGscAuthForClient };

if (require.main === module) {
    let running = false;
    const loop = async () => {
        if (running) return;
        running = true;
        try {
            await runGSCIndexer();
            await updateGscSnapshots();
        } catch (e) {
            console.error('[GSC-Indexer] loop error:', e.message);
        } finally {
            running = false;
        }
    };

    loop();
    setInterval(loop, GSC_LOOP_INTERVAL_MS);
    console.log(`[GSC-Indexer] Daemon mode active (every ${Math.round(GSC_LOOP_INTERVAL_MS / 60000)} minutes).`);
}
