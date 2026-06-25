/**
 * KEYWORD & ARTICLE TRACKER
 * Syncs keywords and article status to Google Sheets per client
 *
 * Run via cron or standalone
 */

const { GoogleDriveClient } = require('./middleware/skill-bridge');
const sqlite3 = require('sqlite3').verbose();
const { updateWorkerStatus } = require('./shared/worker-status');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

// Cache for sheet IDs per client
let _clientSheetCache = null;
let _cacheTime = 0;
const CACHE_TTL_MS = 5 * 60 * 1000;

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbGet(sql, params) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

/**
 * Get SEO sheet ID per client
 */
async function getClientSheetIds() {
  const now = Date.now();
  if (_clientSheetCache && (now - _cacheTime) < CACHE_TTL_MS) {
    return _clientSheetCache;
  }

  const rows = await dbAll(`
    SELECT c.client_id, c.nama, s.sheet_id
    FROM clients c
    LEFT JOIN service_sheets s ON c.client_id = s.client_id AND s.service = 'seo'
    WHERE c.status = 'active'
  `);

  _clientSheetCache = rows.filter(r => r.sheet_id);
  _cacheTime = now;
  return _clientSheetCache;
}

/**
 * Get keywords for a client
 */
async function getClientKeywords(clientId) {
  const keywords = await dbAll(`
    SELECT
      k.keyword,
      k.status,
      k.url_publikasi,
      k.published_at,
      k.gsc_position,
      k.gsc_clicks_30d,
      k.gsc_impressions_30d,
      k.created_at,
      k.last_attempt_at
    FROM keywords k
    WHERE k.client_id = ?
    ORDER BY k.created_at DESC
  `, [clientId]);

  return keywords;
}

/**
 * Ensure header row exists
 */
async function ensureHeader(drive, sheetId, sheetName) {
  try {
    // Try to read existing header
    const range = `${sheetName}!A1:J1`;
    const result = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');

    if (result?.values && result.values.length > 0 && result.values[0][0] === 'Keyword') {
      console.log(`[Header] ${sheetName} header exists`);
      return;
    }
  } catch (e) {
    // Sheet or range doesn't exist - that's ok
  }

  // Create sheet if not exists
  try {
    await drive.addSheet(sheetId, sheetName);
    console.log(`[Sheet] Created ${sheetName}`);
  } catch (e) {
    // Sheet might already exist
  }

  // Write header
  const headerRow = ['Keyword', 'Status', 'Article URL', 'Published At', 'GSC Position', 'Clicks (30d)', 'Impressions (30d)', 'Created At', 'Last Attempt', 'Age (Days)'];

  try {
    await drive.appendToSheet(sheetId, `${sheetName}!A1`, [headerRow]);
    console.log(`[Header] Written header to ${sheetName}`);
  } catch (e) {
    // If append fails, might be because sheet was just created - try batch write
    await drive.batchWriteSheetValues(sheetId, [{ range: `${sheetName}!A1:J1`, values: [headerRow] }]);
  }
}

/**
 * Sync keywords to sheet for a client
 */
async function syncKeywordsToSheet(clientId, clientName, sheetId) {
  const keywords = await getClientKeywords(clientId);

  if (keywords.length === 0) {
    console.log(`[KeywordSheet] No keywords for ${clientName}`);
    return { clientName, total: 0, updated: 0 };
  }

  console.log(`[KeywordSheet] Syncing ${keywords.length} keywords for ${clientName}`);

  // Ensure sheet exists with header
  await ensureHeader(drive, sheetId, 'Keywords_Tracker');

  // Prepare rows - Google Sheets expects array of arrays
  const now = Date.now();
  const rows = [];

  for (const kw of keywords) {
    const publishedAt = kw.published_at ? new Date(kw.published_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '';
    const createdAt = kw.created_at ? new Date(kw.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '';
    const lastAttempt = kw.last_attempt_at ? new Date(kw.last_attempt_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '';

    let ageDays = '';
    if (kw.created_at) {
      ageDays = Math.floor((now - new Date(kw.created_at).getTime()) / (1000 * 60 * 60 * 24)).toString();
    }

    rows.push([
      kw.keyword || '',
      kw.status || 'pending',
      kw.url_publikasi || '',
      publishedAt,
      kw.gsc_position ? kw.gsc_position.toString() : '',
      kw.gsc_clicks_30d ? kw.gsc_clicks_30d.toString() : '0',
      kw.gsc_impressions_30d ? kw.gsc_impressions_30d.toString() : '0',
      createdAt,
      lastAttempt,
      ageDays
    ]);
  }

  // Write to sheet using batchWriteSheetValues
  try {
    // Clear existing data first (keep header)
    try {
      await drive.clearSheetRange(sheetId, 'Keywords_Tracker!A2:J10000');
    } catch (e) {
      // Ignore clear errors
    }

    // Write all rows
    if (rows.length > 0) {
      await drive.batchWriteSheetValues(sheetId, [{
        range: `Keywords_Tracker!A2:J${rows.length + 1}`,
        values: rows
      }]);
    }

    console.log(`[KeywordSheet] ✅ ${clientName}: ${rows.length} keywords synced`);
    return { clientName, total: keywords.length, updated: rows.length, status: 'ok' };
  } catch (e) {
    console.error(`[KeywordSheet] ❌ ${clientName} sync failed: ${e.message}`);
    return { clientName, total: keywords.length, updated: 0, status: 'error', error: e.message };
  }
}

/**
 * Get article publications for a client
 */
async function getClientArticles(clientId) {
  const articles = await dbAll(`
    SELECT
      k.keyword,
      k.url_publikasi,
      k.published_at,
      k.gsc_position,
      k.gsc_clicks_30d,
      k.gsc_impressions_30d
    FROM keywords k
    WHERE k.client_id = ? AND k.status = 'published' AND k.url_publikasi IS NOT NULL
    ORDER BY k.published_at DESC
    LIMIT 500
  `, [clientId]);

  return articles;
}

/**
 * Sync articles to sheet for a client
 */
async function syncArticlesToSheet(clientId, clientName, sheetId) {
  const articles = await getClientArticles(clientId);

  if (articles.length === 0) {
    console.log(`[ArticleSheet] No published articles for ${clientName}`);
    return { clientName, total: 0, synced: 0 };
  }

  console.log(`[ArticleSheet] Syncing ${articles.length} articles for ${clientName}`);

  // Ensure sheet exists with header
  await ensureHeader(drive, sheetId, 'Article_Tracker');

  // Prepare rows
  const rows = [];
  for (const art of articles) {
    const publishedAt = art.published_at ? new Date(art.published_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '';

    rows.push([
      art.keyword || '',
      art.url_publikasi || '',
      publishedAt,
      art.gsc_position ? art.gsc_position.toString() : '',
      art.gsc_clicks_30d ? art.gsc_clicks_30d.toString() : '0',
      art.gsc_impressions_30d ? art.gsc_impressions_30d.toString() : '0'
    ]);
  }

  // Write to sheet using batchWriteSheetValues
  try {
    // Clear existing data first (keep header)
    try {
      await drive.clearSheetRange(sheetId, 'Article_Tracker!A2:F1000');
    } catch (e) {
      // Ignore clear errors
    }

    // Write all rows
    if (rows.length > 0) {
      await drive.batchWriteSheetValues(sheetId, [{
        range: `Article_Tracker!A2:F${rows.length + 1}`,
        values: rows
      }]);
    }

    console.log(`[ArticleSheet] ✅ ${clientName}: ${rows.length} articles synced`);
    return { clientName, total: articles.length, synced: rows.length, status: 'ok' };
  } catch (e) {
    console.error(`[ArticleSheet] ❌ ${clientName} sync failed: ${e.message}`);
    return { clientName, total: articles.length, synced: 0, status: 'error', error: e.message };
  }
}

/**
 * Update publication log when article is published
 * Called by seo_writer or multi-platform-publisher after successful publish
 */
async function logPublication(clientId, keyword, articleUrl) {
  const now = new Date().toISOString();

  // Update keywords table
  await new Promise((resolve, reject) => {
    db.run(`
      UPDATE keywords
      SET status = 'published',
          url_publikasi = ?,
          published_at = ?
      WHERE client_id = ? AND keyword = ?
    `, [articleUrl, now, clientId, keyword], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  console.log(`[PublicationLog] ✅ ${keyword} → ${articleUrl}`);
}

/**
 * Full sync - update all client sheets
 */
async function syncAllClients() {
  console.log('\n=== KEYWORD & ARTICLE SYNC ===\n');

  const clients = await getClientSheetIds();
  const results = {
    keywords: [],
    articles: [],
    timestamp: new Date().toISOString()
  };

  for (const client of clients) {
    // Sync keywords
    const kwResult = await syncKeywordsToSheet(client.client_id, client.nama, client.sheet_id);
    results.keywords.push(kwResult);

    // Sync articles
    const artResult = await syncArticlesToSheet(client.client_id, client.nama, client.sheet_id);
    results.articles.push(artResult);

    // Small delay between clients
    await new Promise(r => setTimeout(r, 500));
  }

  // Summary
  const kwTotal = results.keywords.reduce((sum, r) => sum + (r.total || 0), 0);
  const artTotal = results.articles.reduce((sum, r) => sum + (r.total || 0), 0);

  console.log('\n--- SUMMARY ---');
  console.log(`Keywords: ${kwTotal} total across ${clients.length} clients`);
  console.log(`Articles: ${artTotal} published across ${clients.length} clients`);

  return results;
}

/**
 * Quick status to console
 */
async function quickStatus() {
  console.log('\n=== KEYWORD & ARTICLE STATUS ===\n');

  const clients = await getClientSheetIds();

  for (const client of clients) {
    const keywords = await dbAll(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) as published,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending
      FROM keywords WHERE client_id = ?
    `, [client.client_id]);

    const kw = keywords[0] || {};
    console.log(`${client.nama} (${client.client_id})`);
    console.log(`  Keywords: ${kw.total || 0} total, ${kw.published || 0} published, ${kw.pending || 0} pending`);
    console.log(`  Sheet: https://docs.google.com/spreadsheets/d/${client.sheet_id}`);
    console.log('');
  }
}

// Main execution
async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--sync')) {
    await syncAllClients();
  } else if (args.includes('--status')) {
    await quickStatus();
  } else {
    await quickStatus();
    console.log('\nUsage:');
    console.log('  node keyword-sheet-tracker.js        - Show status');
    console.log('  node keyword-sheet-tracker.js --sync - Full sync to Google Sheets');
    console.log('  node keyword-sheet-tracker.js --status - Quick status');
  }
}

// Run if called directly
if (require.main === module) {
  main()
      .then(async () => {
          await updateWorkerStatus('keyword-sheet-tracker', 'success').catch(() => {});
          process.exit(0);
      })
      .catch(async (e) => {
          await updateWorkerStatus('keyword-sheet-tracker', 'error', e.message).catch(() => {});
          console.error(e);
          process.exit(1);
      });
}

module.exports = { syncAllClients, syncKeywordsToSheet, syncArticlesToSheet, logPublication, quickStatus };