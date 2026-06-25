// scripts/rank-tracker.js
// GSC Rank Tracking for Published Articles
// Fetches ranking data (position, clicks, impressions) for published articles from GSC

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { google } = require('googleapis');
const path = require('path');
const https = require('https');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 30000);

const CRON_NAME = 'rank-tracker';

// Alert dispatcher
const { sendAlert } = require('./middleware/alert');
const { jobStarted, jobCompleted } = require('./middleware/notify');

// Auth via Service Account
const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(__dirname, '..', 'config', 'service_account.json'),
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly']
});

const webmasters = google.webmasters({ version: 'v3', auth });

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function envInt(name, fallback) {
    const val = process.env[name];
    if (!val) return fallback;
    const n = parseInt(val, 10);
    return isNaN(n) ? fallback : n;
}

// ─── Tables ────────────────────────────────────────────────────────────────────

async function ensureRankTrackingTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS rank_tracking (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            url TEXT NOT NULL,
            query TEXT NOT NULL,
            device TEXT DEFAULT 'ALL',
            rank INTEGER DEFAULT 0,
            clicks INTEGER DEFAULT 0,
            impressions INTEGER DEFAULT 0,
            ctr REAL DEFAULT 0,
            collected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(client_id, url, query, device, collected_at)
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_rank_tracking_client_url
        ON rank_tracking(client_id, url)
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_rank_tracking_collected
        ON rank_tracking(collected_at DESC)
    `);
}

// ─── GSC Query ───────────────────────────────────────────────────────────────

async function queryGSCForUrl(siteUrl, url, daysBack = 30) {
    const endDate = new Date().toISOString().split('T')[0];
    const startDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    let response;
    try {
        response = await webmasters.searchanalytics.query({
            siteUrl,
            requestBody: {
                startDate,
                endDate,
                dimensions: ['page', 'query', 'device'],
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
    } catch (e) {
        // Retry with domain-level property
        if (siteUrl.startsWith('sc-domain:') === false) {
            const domain = siteUrl.replace(/^https?:\/\//, '');
            console.warn(`[${CRON_NAME}] GSC query failed, retrying with sc-domain for ${domain}`);
            try {
                response = await webmasters.searchanalytics.query({
                    siteUrl: `sc-domain:${domain}`,
                    requestBody: {
                        startDate,
                        endDate,
                        dimensions: ['page', 'query', 'device'],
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
            } catch (e2) {
                console.error(`[${CRON_NAME}] GSC retry failed for ${url}: ${e2.message}`);
                return [];
            }
        } else {
            console.error(`[${CRON_NAME}] GSC query failed for ${url}: ${e.message}`);
            return [];
        }
    }

    return response.data.rows || [];
}

// ─── Get GSC Site URL ────────────────────────────────────────────────────────

async function getGscSiteUrl(clientId, domain) {
    const client = await dbGet(
        `SELECT gsc_site_url FROM clients WHERE client_id = ?`,
        [clientId]
    );

    if (client?.gsc_site_url) return client.gsc_site_url;

    // Fallback to sc-domain format for domain-level properties
    return `sc-domain:${domain}`;
}

// ─── Get articles that need rank tracking ────────────────────────────────────

async function getArticlesNeedingTracking(clientId, limit = 50) {
    return dbAll(`
        SELECT k.id, k.client_id, k.keyword, k.url_publikasi,
               k.published_at, k.gsc_position, k.last_gsc_check, c.domain, c.gsc_site_url
        FROM keywords k
        JOIN clients c ON k.client_id = c.client_id
        WHERE k.client_id = ?
          AND k.status IN ('published', 'indexed')
          AND k.url_publikasi IS NOT NULL
          AND (
              k.last_gsc_check IS NULL
              OR datetime(k.last_gsc_check) < datetime('now', '-7 days')
          )
        ORDER BY k.last_gsc_check ASC NULLS FIRST, k.published_at DESC
        LIMIT ?
    `, [clientId, limit]);
}

// ─── Update keyword rank data ─────────────────────────────────────────────────

async function updateKeywordRank(keywordId, rowid, rankData) {
    const { position, clicks, impressions } = rankData;

    await dbRun(`
        UPDATE keywords
        SET gsc_position = ?,
            gsc_clicks_30d = ?,
            gsc_impressions_30d = ?,
            last_gsc_check = datetime('now')
        WHERE id = ? OR rowid = ?
    `, [position || null, clicks || 0, impressions || 0, keywordId, rowid]);
}

// ─── Log rank tracking ────────────────────────────────────────────────────────

async function logRankTracking(clientId, url, query, device, rankData) {
    const { clicks = 0, impressions = 0, ctr = 0 } = rankData;

    await dbRun(`
        INSERT OR IGNORE INTO rank_tracking
        (client_id, url, query, device, rank, clicks, impressions, ctr, collected_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `, [clientId, url, query, device || 'ALL', rankData.rank || 0, clicks, impressions, ctr]);
}

// ─── Process single client ───────────────────────────────────────────────────

async function processClient(clientId, domain, clientName) {
    const articles = await getArticlesNeedingTracking(clientId, 30);

    if (articles.length === 0) {
        console.log(`[${CRON_NAME}] No articles needing tracking for ${domain}`);
        return { clientId, domain, clientName, checked: 0, tracked: 0 };
    }

    console.log(`[${CRON_NAME}] Checking ${articles.length} articles for ${domain}`);

    const gscSiteUrl = await getGscSiteUrl(clientId, domain);
    let tracked = 0;

    for (const article of articles) {
        const url = article.url_publikasi;
        if (!url) continue;

        try {
            const rows = await queryGSCForUrl(gscSiteUrl, url, 30);

            let bestRank = 0;
            let totalClicks = 0;
            let totalImpressions = 0;

            for (const row of rows) {
                const rank = row.keys?.[2] === 'mobile' ? 0 : (row.position || 0);
                const clicks = row.clicks || 0;
                const impressions = row.impressions || 0;
                const query = row.keys?.[1] || '';
                const device = row.keys?.[2] || 'ALL';

                if (rank > 0) {
                    totalClicks += clicks;
                    totalImpressions += impressions;
                    if (bestRank === 0 || rank < bestRank) bestRank = rank;

                    await logRankTracking(clientId, url, query, device, {
                        rank,
                        clicks,
                        impressions,
                        ctr: impressions > 0 ? (clicks / impressions) * 100 : 0
                    });
                }
            }

            if (bestRank > 0 || totalClicks > 0 || totalImpressions > 0) {
                // Check if this is FIRST TIME article appears in GSC (was not indexed before)
                const wasIndexedBefore = article.gsc_position && article.gsc_position > 0;
                if (bestRank > 0 && !wasIndexedBefore) {
                    // Article just got indexed! Send immediate notification
                    const displayName = clientName || domain;
                    await sendAlert(
                        'SUCCESS',
                        'GSC_URL_INDEXED',
                        displayName,
                        `✅ URL Muncul di Google — ${displayName}`,
                        `Artikel "${article.keyword}" sekarang muncul di Google!\n\n` +
                        `🌐 URL: ${url}\n` +
                        `📊 Posisi: #${bestRank}\n` +
                        `👁️ Impressions (30h): ${totalImpressions}\n` +
                        `🖱️ Clicks (30h): ${totalClicks}`,
                        'Pantau performa artikel ini dan genangkan backlink untuk naikkan ranking.',
                        clientId
                    ).catch(e => console.warn('GSC_INDEXED alert failed:', e.message));
                }

                await updateKeywordRank(article.id, article.rowid, {
                    position: bestRank || null,
                    clicks: totalClicks,
                    impressions: totalImpressions
                });
                tracked++;
                console.log(`[${CRON_NAME}] ${domain}: tracked "${article.keyword}" | rank=${bestRank || 'N/A'}, clicks=${totalClicks}, impressions=${totalImpressions}`);
            } else {
                // No GSC data - mark as checked
                await dbRun(`
                    UPDATE keywords SET last_gsc_check = datetime('now')
                    WHERE id = ? OR rowid = ?
                `, [article.id, article.rowid]);
            }
        } catch (e) {
            console.error(`[${CRON_NAME}] Error tracking ${url}:`, e.message);
        }
    }

    return { clientId, domain, checked: articles.length, tracked };
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function runRankTracker(options = {}) {
    await jobStarted('SEO', 'System');
    await ensureRankTrackingTable();

    const limitClients = options.clientId ? 'AND c.client_id = ?' : '';
    const params = options.clientId ? [options.clientId] : [];

    const clients = await dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.gsc_site_url
        FROM clients c
        JOIN service_sheets s ON c.client_id = s.client_id
        WHERE c.status = 'active'
          AND s.service = 'seo'
          ${limitClients}
    `, params);

    if (clients.length === 0) {
        console.log(`[${CRON_NAME}] No active SEO clients found.`);
        return { ok: true, clients: 0, checked: 0, tracked: 0 };
    }

    console.log(`[${CRON_NAME}] Starting rank tracking for ${clients.length} clients...`);

    let totalChecked = 0;
    let totalTracked = 0;

    for (const client of clients) {
        try {
            const result = await processClient(client.client_id, client.domain, client.nama);
            totalChecked += result.checked;
            totalTracked += result.tracked;
        } catch (e) {
            console.error(`[${CRON_NAME}] Client ${client.nama} error:`, e.message);
        }
    }

    console.log(`[${CRON_NAME}] Complete: checked=${totalChecked}, tracked=${totalTracked}`);

    await jobCompleted('SEO', 'System', `Tracked ${totalTracked} keywords for ${clients.length} clients`);
    return { ok: true, clients: clients.length, checked: totalChecked, tracked: totalTracked };
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
    const args = process.argv.slice(2);

    if (args.includes('--help') || args.includes('-h')) {
        console.log(`
Usage: node rank-tracker.js [options]

Options:
  --client-id <id>   Track for specific client only
  --help              Show this help
        `);
        return;
    }

    const clientIdIdx = args.indexOf('--client-id');
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : null;

    const result = await runRankTracker({ clientId });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[${CRON_NAME}] Fatal:`, err.message);
        process.exit(1);
    });
}

module.exports = { runRankTracker };
