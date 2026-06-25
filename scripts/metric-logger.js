// scripts/metric-logger.js
// Universal Metric Logger — membaca data dari DB dan menulis ke Google Sheet
// sesuai kolom yang dipilih admin, dengan format Rupiah untuk currency.
// Dipanggil oleh setiap worker setelah fetch data selesai.
//
// Usage:
//   const { logMetricsToSheet } = require('./metric-logger');
//   await logMetricsToSheet(clientId, 'google-ads', rows);
//   await logMetricsToSheet(clientId, 'ga4', rows);
//   await logMetricsToSheet(clientId, 'meta-ads', rows);
//   await logMetricsToSheet(clientId, 'seo', rows);        // publication log
//   await logMetricsToSheet(clientId, 'backlink', rows);
//   await logMetricsToSheet(clientId, 'gsc', rows);

const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');

const WORKSPACE = '/root/.openclaw/workspace';
const db = new sqlite3.Database(`${WORKSPACE}/agency.db`);
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

const CATALOG_PATH = path.join(WORKSPACE, 'config', 'sheet-column-catalog.json');
const SOURCE_ALIASES = {
    ads: 'google-ads',
    analytics: 'ga4',
    meta: 'meta-ads',
    sitemap: 'seo',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)))
    );
}
function dbAll(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])))
    );
}
function dbRun(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.run(sql, params, function cb(err) { err ? reject(err) : resolve(this); })
    );
}

/**
 * Format nilai sesuai tipe kolom untuk tampilan sheet.
 * Currency disimpan sebagai number agar bisa diformat via Google Sheets Number Format.
 */
function formatValue(value, type) {
    if (value === null || value === undefined) return '';
    switch (type) {
        case 'currency_idr': {
            const n = parseFloat(value) || 0;
            return Math.round(n); // integer Rupiah, format di Sheet pakai IDR
        }
        case 'percent': {
            const n = parseFloat(value) || 0;
            // Jika sudah dalam %  (e.g. 2.5), kembalikan apa adanya
            return Number(n.toFixed(2));
        }
        case 'number': {
            const n = parseFloat(value);
            return isNaN(n) ? 0 : Number(n.toFixed(2));
        }
        case 'duration': {
            // seconds → mm:ss string
            const s = Math.round(parseFloat(value) || 0);
            const m = Math.floor(s / 60);
            return `${m}m ${s % 60}s`;
        }
        case 'date':
        case 'text':
        default:
            return String(value || '');
    }
}

/**
 * Dapatkan konfigurasi kolom yang dipilih admin untuk client + source.
 * Fallback ke default_selected dari catalog jika belum dikonfigurasi.
 */
async function getSelectedColumns(clientId, source) {
    const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    const sourceDef = catalog[source];
    if (!sourceDef) throw new Error(`Source '${source}' tidak ada di catalog`);

    const config = await dbGet(
        'SELECT selected_columns FROM sheet_column_config WHERE client_id = ? AND source = ?',
        [clientId, source]
    );
    const selectedKeys = config
        ? JSON.parse(config.selected_columns)
        : (sourceDef.default_selected || sourceDef.columns.map(c => c.key));

    const requiredKeys = sourceDef.columns.filter((col) => col.required).map((col) => col.key);
    const merged = [...requiredKeys, ...selectedKeys.filter((key) => !requiredKeys.includes(key))];

    // Filter hanya kolom yang ada di catalog + dalam selectedKeys
    const colMap = Object.fromEntries(sourceDef.columns.map(c => [c.key, c]));
    return merged.filter(k => colMap[k]).map(k => colMap[k]);
}

/**
 * Dapatkan sheet_id untuk client + service dari service_sheets table.
 * Fallback ke clients.sheet_id jika service_sheets kosong.
 */
async function getSheetId(clientId, source) {
    // Map catalog source → service_sheets.service
    const serviceMap = {
        'google-ads': 'google-ads',
        'meta-ads': 'meta-ads',
        'ga4': 'analytics',
        'gsc': 'gsc',
        'seo': 'seo',
        'backlink': 'backlink',
    };
    const service = serviceMap[source] || source;
    const row = await dbGet(
        'SELECT sheet_id FROM service_sheets WHERE client_id = ? AND service = ?',
        [clientId, service]
    );
    if (row?.sheet_id) return row.sheet_id;

    // Fallback ke clients.sheet_id
    const client = await dbGet('SELECT sheet_id FROM clients WHERE client_id = ?', [clientId]);
    return client?.sheet_id || null;
}

function colToLetter(col) {
    let n = Number(col);
    let s = '';
    while (n > 0) {
        const m = (n - 1) % 26;
        s = String.fromCharCode(65 + m) + s;
        n = Math.floor((n - m) / 26);
    }
    return s || 'A';
}

function normalizeCellKey(value) {
    return String(value === null || value === undefined ? '' : value).trim().toLowerCase();
}

function resolveSourceAlias(source) {
    const key = String(source || '').trim().toLowerCase();
    return SOURCE_ALIASES[key] || key;
}

/**
 * Sources yang menggunakan monthly tab rotation.
 * SEO & backlink tetap pakai static tab (publication/submission log).
 */
const MONTHLY_TAB_SOURCES = new Set(['google-ads', 'meta-ads', 'ga4', 'gsc']);

/**
 * Generate tab name with month suffix for monthly rotation.
 * e.g. "GA4" → "GA4_June_2025", "Google Ads" → "Google Ads_June_2025"
 */
function getMonthlyTabName(baseTabName, source) {
    if (!MONTHLY_TAB_SOURCES.has(source)) return baseTabName;
    const now = new Date();
    const month = now.toLocaleString('en-US', { month: 'long' });
    const year = now.getFullYear();
    return `${baseTabName}_${month}_${year}`;
}

function buildRowKey(source, rowObj) {
    const key = String(source || '').toLowerCase();
    if (key === 'google-ads' || key === 'meta-ads') {
        return [rowObj.date, rowObj.campaign_id || rowObj.campaign_name || ''].map(normalizeCellKey).join('::');
    }
    if (key === 'ga4') {
        return normalizeCellKey(rowObj.date);
    }
    if (key === 'gsc') {
        return [rowObj.date, rowObj.page || '', rowObj.query || ''].map(normalizeCellKey).join('::');
    }
    if (key === 'seo') {
        return [rowObj.published_at || rowObj.date || '', rowObj.article_url || rowObj.url_publikasi || '', rowObj.keyword || ''].map(normalizeCellKey).join('::');
    }
    if (key === 'backlink') {
        return [rowObj.submitted_at || rowObj.date || '', rowObj.url_publikasi || '', rowObj.source_name || '', rowObj.keyword || ''].map(normalizeCellKey).join('::');
    }
    return JSON.stringify(rowObj);
}

function rowEquals(left = [], right = []) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
        if (normalizeCellKey(left[i]) !== normalizeCellKey(right[i])) return false;
    }
    return true;
}

async function formatHeaderRow(sheetId, tabName, colCount) {
    try {
        const info = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}`, 'GET');
        const target = (info.sheets || []).find((entry) => String(entry.properties?.title || '') === tabName);
        const sheetNumericId = target?.properties?.sheetId;
        if (sheetNumericId === undefined || sheetNumericId === null) return;

        await drive.call('google-sheets', `v4/spreadsheets/${sheetId}:batchUpdate`, 'POST', {
            requests: [
                {
                    repeatCell: {
                        range: {
                            sheetId: sheetNumericId,
                            startRowIndex: 0,
                            endRowIndex: 1,
                            startColumnIndex: 0,
                            endColumnIndex: colCount,
                        },
                        cell: {
                            userEnteredFormat: {
                                backgroundColor: { red: 0.08, green: 0.18, blue: 0.32 },
                                textFormat: {
                                    bold: true,
                                    foregroundColor: { red: 1, green: 1, blue: 1 },
                                },
                                horizontalAlignment: 'CENTER',
                            },
                        },
                        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment)',
                    },
                },
                {
                    updateSheetProperties: {
                        properties: {
                            sheetId: sheetNumericId,
                            gridProperties: {
                                frozenRowCount: 1,
                            },
                        },
                        fields: 'gridProperties.frozenRowCount',
                    },
                },
                {
                    autoResizeDimensions: {
                        dimensions: {
                            sheetId: sheetNumericId,
                            dimension: 'COLUMNS',
                            startIndex: 0,
                            endIndex: colCount,
                        },
                    },
                },
            ],
        });
    } catch (error) {
        console.warn(`[metric-logger] Header formatting warning (${tabName}): ${error.message}`);
    }
}

async function ensureTabAndHeader(sheetId, tabName, headers, options = {}) {
    const forceHeaderFormat = Boolean(options.forceHeaderFormat);
    const safeTab = tabName.includes(' ') ? `'${tabName}'` : tabName;
    const endCol = colToLetter(headers.length);
    const headerRange = `${safeTab}!A1:${endCol}1`;
    let existingHeader = [];

    try {
        const rangeParam = encodeURIComponent(headerRange);
        const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${rangeParam}`, 'GET');
        existingHeader = Array.isArray(res?.values?.[0]) ? res.values[0] : [];
    } catch {
        existingHeader = [];
    }

    if (!existingHeader.length) {
        try {
            await drive.addSheet(sheetId, tabName);
        } catch (error) {
            const msg = String(error.message || '').toLowerCase();
            if (!msg.includes('already exists') && !msg.includes('sudah ada')) throw error;
        }
    }

    const headerChanged = !rowEquals(existingHeader.slice(0, headers.length), headers);
    if (headerChanged) {
        await drive.updateSheetRange(sheetId, headerRange, [headers]);
    }

    if (forceHeaderFormat || headerChanged) {
        await formatHeaderRow(sheetId, tabName, headers.length);
    }
    return { safeTab, endCol };
}

/**
 * Tulis log metrik ke Google Sheet, tab sesuai sumber, kolom sesuai pilihan admin.
 * @param {string} clientId
 * @param {string} source - 'google-ads' | 'meta-ads' | 'ga4' | 'gsc' | 'seo' | 'backlink'
 * @param {Object[]} dataRows - array objek dengan field sesuai source_field di catalog
 * @param {Object} [opts]
 * @param {boolean} [opts.skipDuplicate] - skip baris dengan tanggal yang sudah ada hari ini
 */
async function logMetricsToSheet(clientId, source, dataRows, opts = {}) {
    if (!dataRows || dataRows.length === 0) return;

    const normalizedSource = resolveSourceAlias(source);

    const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    const sourceDef = catalog[normalizedSource];
    if (!sourceDef) {
        console.warn(`[metric-logger] Source '${normalizedSource}' tidak ada di catalog`);
        return;
    }

    const sheetId = await getSheetId(clientId, normalizedSource);
    if (!sheetId) {
        console.warn(`[metric-logger] Sheet ID tidak ditemukan untuk ${clientId} / ${normalizedSource}`);
        await sendAlert('WARNING', 'SHEET_NOT_FOUND', clientId, `Sheet untuk ${normalizedSource} belum dikonfigurasi. Harap hubungkan Google Sheet di Admin.`);
        return;
    }

    const selectedCols = await getSelectedColumns(clientId, normalizedSource);
    const headers = selectedCols.map(c => c.label);
    const baseTabName = sourceDef.tab_name || normalizedSource;
    const tabName = getMonthlyTabName(baseTabName, normalizedSource);
    const { safeTab, endCol } = await ensureTabAndHeader(sheetId, tabName, headers, {
        forceHeaderFormat: Boolean(opts.cleanHeaders),
    });

    const existingDataRange = encodeURIComponent(`${safeTab}!A2:${endCol}`);
    const existingRes = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${existingDataRange}`, 'GET').catch(() => null);
    const existingRows = Array.isArray(existingRes?.values) ? existingRes.values : [];

    const rowIndexByKey = new Map();
    const rowValueByKey = new Map();
    const duplicateRowIndexes = [];
    const baseRowNumber = 2;

    for (let i = 0; i < existingRows.length; i += 1) {
        const row = existingRows[i] || [];
        const rowObj = {};
        for (let c = 0; c < selectedCols.length; c += 1) {
            rowObj[selectedCols[c].source_field] = row[c] || '';
        }
        const key = buildRowKey(normalizedSource, rowObj);
        if (!key) continue;
        const rowNumber = baseRowNumber + i;
        if (rowIndexByKey.has(key)) {
            duplicateRowIndexes.push(rowNumber);
            continue;
        }
        rowIndexByKey.set(key, rowNumber);
        rowValueByKey.set(key, row);
    }

    let written = 0;
    let updated = 0;
    let appended = 0;
    for (const dataRow of dataRows) {
        const row = selectedCols.map((col) => formatValue(dataRow[col.source_field], col.type));
        const key = buildRowKey(normalizedSource, dataRow);

        if (key && rowIndexByKey.has(key)) {
            const rowNumber = rowIndexByKey.get(key);
            const existing = rowValueByKey.get(key) || [];
            if (!rowEquals(existing.slice(0, row.length), row)) {
                const updateRange = `${safeTab}!A${rowNumber}:${endCol}${rowNumber}`;
                await drive.updateSheetRange(sheetId, updateRange, [row]);
                updated += 1;
                written += 1;
            }
            continue;
        }

        await drive.appendToSheet(sheetId, `${safeTab}!A1`, row);
        appended += 1;
        written += 1;
    }

    for (const rowNumber of duplicateRowIndexes) {
        const clearRange = encodeURIComponent(`${safeTab}!A${rowNumber}:${endCol}${rowNumber}`);
        await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${clearRange}:clear`, 'POST', {});
    }

    // Audit log ke DB
    await dbRun(
        `INSERT INTO sheet_write_audit (client_id, service, sheet_id, status, note, created_at)
         VALUES (?, ?, ?, 'success', ?, CURRENT_TIMESTAMP)`,
        [clientId, normalizedSource, sheetId, `${written}/${dataRows.length} baris diproses ke tab "${tabName}" (update:${updated}, append:${appended}, dedupe:${duplicateRowIndexes.length})`]
    );

    // Sync ke RAG / memory client
    await syncToRag(clientId, normalizedSource, dataRows, selectedCols);

    console.log(`[metric-logger] ✅ ${clientId} / ${normalizedSource}: processed=${written}, updated=${updated}, appended=${appended}, dedupe=${duplicateRowIndexes.length} → Sheet ${sheetId} tab "${tabName}"`);
}

/**
 * Sync ringkasan metrik ke file RAG client agar AI bisa mengakses data terkini.
 */
async function syncToRag(clientId, source, dataRows, selectedCols) {
    try {
        const client = await dbGet('SELECT nama, rag_path FROM clients WHERE client_id = ?', [clientId]);
        if (!client?.rag_path) return;

        const ragDir = path.join(WORKSPACE, client.rag_path);
        if (!fs.existsSync(ragDir)) fs.mkdirSync(ragDir, { recursive: true });

        const ragFile = path.join(ragDir, `${source}-latest.json`);
        const payload = {
            client_id: clientId,
            client_name: client.nama,
            source,
            updated_at: new Date().toISOString(),
            columns: selectedCols.map(c => c.label),
            row_count: dataRows.length,
            latest_rows: dataRows.slice(-30), // simpan 30 baris terbaru untuk RAG
        };
        fs.writeFileSync(ragFile, JSON.stringify(payload, null, 2));
    } catch (ragErr) {
        console.warn(`[metric-logger] RAG sync gagal untuk ${clientId}/${source}:`, ragErr.message);
    }
}

/**
 * Baca data publikasi dari DB dan log ke sheet SEO.
 * Dipanggil oleh worker-seo.js setelah publish artikel.
 */
async function logPublicationsToSheet(clientId, options = {}) {
    const latestOnly = Boolean(options.latestOnly);
    const today = new Date().toISOString().split('T')[0];
    const targetDateRow = latestOnly
        ? await dbGet(
            `SELECT DATE(MAX(datetime(published_at))) AS target_date
             FROM article_publications
             WHERE client_id = ?`,
            [clientId]
        )
        : { target_date: today };
    const targetDate = targetDateRow?.target_date;
    if (!targetDate) return;

    const rows = await dbAll(
        `SELECT ap.published_at, k.keyword, ap.title, ap.slug, ap.article_url,
                ap.platform, ap.rank_math_score, ap.status,
                k.gsc_position, k.gsc_clicks_30d, k.gsc_impressions_30d
         FROM article_publications ap
         LEFT JOIN keywords k ON k.id = ap.keyword_id AND k.client_id = ap.client_id
         WHERE ap.client_id = ? AND DATE(ap.published_at) = ?`,
        [clientId, targetDate]
    );
    if (!rows.length) return;

    // Map DB fields → source_field names from catalog
    const mapped = rows.map(r => ({
        published_at: r.published_at ? new Date(r.published_at).toLocaleString('id-ID') : today,
        keyword: r.keyword || '',
        title: r.title || '',
        slug: r.slug || '',
        article_url: r.article_url || '',
        platform: r.platform || 'wordpress',
        rank_math_score: r.rank_math_score || 0,
        status: r.status || 'published',
        gsc_position: r.gsc_position || '',
        gsc_clicks_30d: r.gsc_clicks_30d || 0,
        gsc_impressions_30d: r.gsc_impressions_30d || 0,
    }));

    await logMetricsToSheet(clientId, 'seo', mapped, options);
}

/**
 * Baca data backlink dari DB dan log ke sheet backlink.
 */
async function logBacklinksToSheet(clientId, options = {}) {
    const latestOnly = Boolean(options.latestOnly);
    const today = new Date().toISOString().split('T')[0];
    const targetDateRow = latestOnly
        ? await dbGet(
            `SELECT DATE(MAX(datetime(submitted_at))) AS target_date
             FROM backlink_submissions
             WHERE client_id = ?`,
            [clientId]
        )
        : { target_date: today };
    const targetDate = targetDateRow?.target_date;
    if (!targetDate) return;

    const rows = await dbAll(
        `SELECT submitted_at, keyword, url_publikasi, source_name, source_url,
                submission_status, verification_status, niche
         FROM backlink_submissions
         WHERE client_id = ? AND DATE(submitted_at) = ?`,
        [clientId, targetDate]
    );
    if (!rows.length) return;

    const mapped = rows.map(r => ({
        submitted_at: r.submitted_at ? new Date(r.submitted_at).toLocaleString('id-ID') : today,
        keyword: r.keyword || '',
        url_publikasi: r.url_publikasi || '',
        source_name: r.source_name || '',
        source_url: r.source_url || '',
        submission_status: r.submission_status || '',
        verification_status: r.verification_status || '',
        niche: r.niche || '',
    }));

    await logMetricsToSheet(clientId, 'backlink', mapped, options);
}

/**
 * Baca data ads dari ads_snapshots dan log ke sheet sesuai platform.
 */
async function logAdsSnapshotsToSheet(clientId, platform = 'google-ads', options = {}) {
    const latestOnly = Boolean(options.latestOnly);
    const today = new Date().toISOString().split('T')[0];
    const dbPlatforms = platform === 'meta-ads'
        ? ['meta', 'meta-ads', 'meta_ads', 'facebook_ads']
        : ['google-ads', 'google_ads', 'ads'];

    const targetDateRow = latestOnly
        ? await dbGet(
            `SELECT DATE(MAX(datetime(timestamp))) AS target_date
             FROM ads_snapshots
             WHERE client_id = ? AND platform IN (${dbPlatforms.map(() => '?').join(',')})`,
            [clientId, ...dbPlatforms]
        )
        : { target_date: today };
    const targetDate = targetDateRow?.target_date;
    if (!targetDate) return;

    const rows = await dbAll(
        `SELECT campaign_id, campaign_name, campaign_status, impressions, clicks, spend, conversions, cpa,
                reach, frequency, cpm, timestamp
         FROM ads_snapshots
                 WHERE client_id = ?
                     AND platform IN (${dbPlatforms.map(() => '?').join(',')})
                     AND DATE(timestamp) = ?`,
                [clientId, ...dbPlatforms, targetDate]
    );
    if (!rows.length) return;

    const source = platform; // 'google-ads' or 'meta-ads'
    const mapped = rows.map(r => ({
        date: targetDate,
        campaign_id: r.campaign_id || '',
        campaign_name: r.campaign_name || '',
        status: r.campaign_status || 'UNKNOWN',
        budget: 0,
        impressions: r.impressions || 0,
        clicks: r.clicks || 0,
        ctr: r.impressions > 0 ? ((r.clicks / r.impressions) * 100).toFixed(2) : 0,
        avg_cpc: r.clicks > 0 ? Math.round(r.spend / r.clicks) : 0,
        cost: r.spend || 0,
        spend: r.spend || 0,
        conversions: r.conversions || 0,
        cpa: r.cpa || 0,
        conv_value: 0,
        roas: r.conversions > 0 ? (r.spend / r.conversions).toFixed(2) : 0,
        reach: r.reach || 0,
        frequency: r.frequency || 0,
        cpm: r.cpm || 0,
        cpc: r.clicks > 0 ? Math.round(r.spend / r.clicks) : 0,
        health: '',
        snapshot_time: r.timestamp ? new Date(r.timestamp).toLocaleString('id-ID') : '',
        negative_count: 0,
        top_keywords: '',
        search_impression_share: 0,
        quality_score: 0,
        ad_set: '',
        budget_micros: 0,
    }));

    await logMetricsToSheet(clientId, source, mapped, options);
}

/**
 * Log data analytics (daily_funnel_audit) ke sheet GA4.
 */
async function logAnalyticsToSheet(clientId, options = {}) {
    const latestOnly = Boolean(options.latestOnly);
    const today = new Date().toISOString().split('T')[0];
    const targetDateRow = latestOnly
        ? await dbGet(
            `SELECT MAX(audit_date) AS target_date
             FROM daily_funnel_audit
             WHERE client_id = ?`,
            [clientId]
        )
        : { target_date: today };
    const targetDate = targetDateRow?.target_date;
    if (!targetDate) return;

    const rows = await dbAll(
        `SELECT audit_date, sessions, users, conversions, avg_duration_seconds,
                bounce_rate, organic_users, paid_users, social_users, direct_users, other_users
         FROM daily_funnel_audit
         WHERE client_id = ? AND audit_date = ?`,
        [clientId, targetDate]
    );
    if (!rows.length) return;

    const mapped = rows.map(r => ({
        date: r.audit_date,
        sessions: r.sessions || 0,
        users: r.users || 0,
        new_users: 0,
        bounce_rate: r.bounce_rate || 0,
        avg_duration_seconds: r.avg_duration_seconds || 0,
        conversions: r.conversions || 0,
        conv_rate: r.sessions > 0 ? ((r.conversions / r.sessions) * 100).toFixed(2) : 0,
        organic_users: r.organic_users || 0,
        paid_users: r.paid_users || 0,
        social_users: r.social_users || 0,
        direct_users: r.direct_users || 0,
        page_views: 0,
        top_pages: '',
        top_channel: '',
        goal_value: 0,
        device_mobile_pct: 0,
        country_top: 'Indonesia',
    }));

    await logMetricsToSheet(clientId, 'ga4', mapped, options);
}

async function logGscToSheet(clientId, options = {}) {
    const latestOnly = Boolean(options.latestOnly);
    const today = new Date().toISOString().split('T')[0];
    const targetDateRow = latestOnly
        ? await dbGet(
            `SELECT DATE(MAX(datetime(last_gsc_check))) AS target_date
             FROM keywords
             WHERE client_id = ? AND last_gsc_check IS NOT NULL`,
            [clientId]
        )
        : { target_date: today };
    const targetDate = targetDateRow?.target_date;
    if (!targetDate) return;

    const rows = await dbAll(
        `SELECT last_gsc_check, url_publikasi, keyword,
                gsc_clicks_30d, gsc_impressions_30d, gsc_position, gsc_verdict
         FROM keywords
         WHERE client_id = ?
           AND last_gsc_check IS NOT NULL
           AND DATE(last_gsc_check) = ?`,
        [clientId, targetDate]
    );
    if (!rows.length) return;

    const mapped = rows.map((r) => {
        const clicks = Number(r.gsc_clicks_30d || 0);
        const impressions = Number(r.gsc_impressions_30d || 0);
        return {
            date: targetDate,
            page: r.url_publikasi || '',
            query: r.keyword || '',
            clicks,
            impressions,
            ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
            position: Number(r.gsc_position || 0),
            index_status: r.gsc_verdict || '',
        };
    });

    await logMetricsToSheet(clientId, 'gsc', mapped, options);
}

async function pullLatestClientMetrics(clientRef, sources = []) {
    const row = await dbGet(
        `SELECT client_id, domain, nama
         FROM clients
         WHERE client_id = ? OR domain = ? OR LOWER(nama) = LOWER(?)
         LIMIT 1`,
        [clientRef, clientRef, clientRef]
    );
    if (!row) {
        throw new Error(`Client tidak ditemukan: ${clientRef}`);
    }

    const sourceList = (Array.isArray(sources) && sources.length)
        ? sources.map((s) => resolveSourceAlias(s))
        : ['google-ads', 'meta-ads', 'ga4', 'seo', 'gsc', 'backlink'];

    const unique = [...new Set(sourceList)];
    const result = [];

    for (const source of unique) {
        try {
            if (source === 'google-ads' || source === 'meta-ads') {
                await logAdsSnapshotsToSheet(row.client_id, source, { latestOnly: true, cleanHeaders: true });
            } else if (source === 'ga4') {
                await logAnalyticsToSheet(row.client_id, { latestOnly: true, cleanHeaders: true });
            } else if (source === 'seo') {
                await logPublicationsToSheet(row.client_id, { latestOnly: true, cleanHeaders: true });
            } else if (source === 'gsc') {
                await logGscToSheet(row.client_id, { latestOnly: true, cleanHeaders: true });
            } else if (source === 'backlink') {
                await logBacklinksToSheet(row.client_id, { latestOnly: true, cleanHeaders: true });
            } else {
                result.push({ source, status: 'skipped', note: 'source tidak didukung' });
                continue;
            }
            result.push({ source, status: 'success' });
        } catch (error) {
            result.push({ source, status: 'failed', error: error.message });
        }
    }

    return {
        clientId: row.client_id,
        domain: row.domain,
        nama: row.nama,
        result,
    };
}

/**
 * Fungsi master — log semua metrik semua client ke sheet masing-masing.
 * Dipanggil dari cron atau setelah setiap worker selesai.
 */
async function syncAllMetricsToSheets() {
    const clients = await dbAll("SELECT client_id FROM clients WHERE status = 'active' OR status IS NULL");
    for (const { client_id } of clients) {
        try {
            await logAdsSnapshotsToSheet(client_id, 'google-ads');
            await logAdsSnapshotsToSheet(client_id, 'meta-ads');
            await logAnalyticsToSheet(client_id);
            await logPublicationsToSheet(client_id);
            await logBacklinksToSheet(client_id);
        } catch (e) {
            console.error(`[metric-logger] Error sync client ${client_id}:`, e.message);
        }
    }
    console.log('[metric-logger] ✅ Sync metrik semua client selesai.');
}

module.exports = {
    logMetricsToSheet,
    logPublicationsToSheet,
    logBacklinksToSheet,
    logAdsSnapshotsToSheet,
    logAnalyticsToSheet,
    logGscToSheet,
    pullLatestClientMetrics,
    syncAllMetricsToSheets,
};

// Jika dijalankan langsung: node scripts/metric-logger.js
if (require.main === module) {
    syncAllMetricsToSheets()
        .then(() => process.exit(0))
        .catch(e => { console.error(e); process.exit(1); });
}
