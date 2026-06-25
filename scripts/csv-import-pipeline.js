#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const XLSX = require('xlsx');
const { google } = require('googleapis');

const {
    parseCSV,
    parseJSON,
    ingestData,
} = require('./middleware/data-importer');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

const IMPORT_SPECS = {
    ads: {
        required: {
            date: ['date', 'tanggal', 'hari', 'periode'],
            campaign: ['campaign', 'kampanye', 'campaign name', 'campaign_name'],
            impressions: ['impressions', 'tayangan', 'impr'],
            clicks: ['clicks', 'klik'],
            cost: ['cost', 'spend', 'biaya', 'amount spent', 'ad spend'],
            conversions: ['conversions', 'konversi', 'conv'],
        },
    },
    ga4: {
        required: {
            date: ['date', 'tanggal', 'hari', 'audit_date'],
            sessions: ['sessions', 'session'],
            users: ['users', 'user', 'pengguna'],
            bounce_rate: ['bounce rate', 'bounce_rate', 'bouncerate'],
            conversions: ['conversions', 'konversi', 'conversion'],
        },
    },
    gsc: {
        required: {
            date: ['date', 'tanggal', 'hari'],
            query: ['query', 'keyword', 'kata kunci'],
            clicks: ['clicks', 'klik'],
            impressions: ['impressions', 'tayangan', 'impr'],
            ctr: ['ctr', 'click through rate', 'rkt'],
            position: ['position', 'avg position', 'posisi'],
        },
    },
};

function normalizeKey(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

function keyMatchesAlias(headerNorm, aliasNorm) {
    if (!headerNorm || !aliasNorm) return false;
    if (headerNorm === aliasNorm) return true;
    if (headerNorm.startsWith(`${aliasNorm} `) || headerNorm.endsWith(` ${aliasNorm}`)) return true;
    if (aliasNorm.length >= 4 && headerNorm.includes(aliasNorm)) return true;
    return false;
}

function parseNum(value) {
    if (value === undefined || value === null || value === '') return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    let s = String(value || '').trim();
    if (!s) return 0;
    s = s.replace(/[Rp$€£\s]/gi, '').replace(/%/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
        s = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
        s = s.replace(/,/g, '');
    } else if (/^\d+,\d+$/.test(s)) {
        s = s.replace(',', '.');
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
}

function parseDateToIso(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value.toISOString().slice(0, 10);
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
        if (value > 20000 && value < 90000) {
            // Excel serial date (days since 1899-12-30)
            const jsTime = Date.UTC(1899, 11, 30) + (Math.floor(value) * 86400000);
            const parsed = new Date(jsTime);
            if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
        }
    }

    const raw = String(value || '').trim();
    if (!raw) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

    let m = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;

    m = raw.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;

    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
}

function findValueByAliases(row, aliases = []) {
    for (const alias of aliases) {
        const direct = row?.[alias];
        if (direct !== undefined && direct !== null && String(direct).trim() !== '') return direct;
    }

    const entries = Object.entries(row || {});
    for (const alias of aliases) {
        const normAlias = normalizeKey(alias);
        const hit = entries.find(([k]) => keyMatchesAlias(normalizeKey(k), normAlias));
        if (hit && hit[1] !== undefined && hit[1] !== null && String(hit[1]).trim() !== '') {
            return hit[1];
        }
    }

    return undefined;
}

function resolveHeaderSet(rows) {
    const set = new Set();
    const sample = rows.slice(0, 5);
    for (const row of sample) {
        Object.keys(row || {}).forEach((key) => set.add(normalizeKey(key)));
    }
    return set;
}

function normalizeDivisionHint(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw || raw === 'auto') return null;
    if (['ga4', 'analytics', 'analytic'].includes(raw)) return 'ga4';
    if (['gsc', 'seo', 'search-console', 'search console'].includes(raw)) return 'gsc';
    if (['ads', 'google-ads', 'google_ads', 'meta-ads', 'meta_ads'].includes(raw)) return 'ads';
    return null;
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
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

async function ensureUploadsTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS client_data_uploads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            division TEXT NOT NULL,
            file_name TEXT,
            file_type TEXT,
            drive_file_id TEXT,
            rows_imported INTEGER DEFAULT 0,
            status TEXT DEFAULT 'pending',
            error_log TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            completed_at DATETIME
        )
    `);
}

async function ensureImportRawTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS client_data_upload_rows (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            upload_id INTEGER NOT NULL,
            client_id TEXT NOT NULL,
            division TEXT,
            source_type TEXT,
            row_index INTEGER,
            raw_json TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_upload_rows_upload_id
        ON client_data_upload_rows(upload_id, row_index)
    `);
}

function normalizeRows(rows) {
    return (rows || []).filter((row) => row && typeof row === 'object');
}

async function parseXlsx(filePath) {
    const workbook = XLSX.readFile(filePath, { cellDates: false });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    return normalizeRows(rows);
}

function buildSheetAuth() {
    const saPath = path.resolve(WORKSPACE, 'config', 'service_account.json');
    if (!fs.existsSync(saPath)) return null;

    return new google.auth.GoogleAuth({
        keyFile: saPath,
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
}

function rowsFromSheetValues(values = []) {
    if (!Array.isArray(values) || values.length <= 1) return [];
    const headers = values[0].map((h, idx) => String(h || `col_${idx + 1}`).trim());
    const rows = [];
    for (let i = 1; i < values.length; i += 1) {
        const source = values[i] || [];
        const row = {};
        headers.forEach((header, idx) => {
            row[header] = source[idx] !== undefined ? source[idx] : '';
        });
        rows.push(row);
    }
    return normalizeRows(rows);
}

async function loadRowsFromGoogleSheet(options = {}) {
    const sheetId = String(options.sheetId || '').trim();
    if (!sheetId) {
        throw new Error('sheetId is required for sourceType google-sheet');
    }

    const auth = buildSheetAuth();
    if (!auth) {
        throw new Error('service_account.json not found for google-sheet source');
    }

    const sheets = google.sheets({ version: 'v4', auth });
    const tabName = options.tabName || 'Sheet1';
    const range = options.range || `${tabName}!A:ZZ`;
    const res = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range,
    });
    const values = res?.data?.values || [];
    return rowsFromSheetValues(values);
}

async function loadRowsFromSource({ sourceType, filePath, rawData }) {
    if (sourceType === 'csv') {
        if (rawData) return normalizeRows(await parseCSV(rawData));
        const content = fs.readFileSync(filePath, 'utf8');
        return normalizeRows(await parseCSV(content));
    }

    if (sourceType === 'json') {
        if (rawData) return normalizeRows(parseJSON(rawData));
        const content = fs.readFileSync(filePath, 'utf8');
        return normalizeRows(parseJSON(content));
    }

    if (sourceType === 'xlsx') {
        return normalizeRows(await parseXlsx(filePath));
    }

    if (sourceType === 'google-sheet') {
        return loadRowsFromGoogleSheet({
            sheetId: rawData?.sheetId || filePath,
            tabName: rawData?.tabName,
            range: rawData?.range,
        });
    }

    throw new Error(`unsupported sourceType: ${sourceType}`);
}

function detectSourceType(filePath, sourceType) {
    if (sourceType) return sourceType;
    const ext = String(path.extname(filePath || '')).toLowerCase();
    if (ext === '.csv' || ext === '.tsv') return 'csv';
    if (ext === '.json') return 'json';
    if (ext === '.xlsx' || ext === '.xls') return 'xlsx';
    return 'csv';
}

function inferSemanticSource(rows, divisionHint = null) {
    const hinted = normalizeDivisionHint(divisionHint);
    if (hinted) return hinted;

    const headers = [...resolveHeaderSet(rows)];
    const score = { ads: 0, ga4: 0, gsc: 0 };

    Object.entries(IMPORT_SPECS).forEach(([source, spec]) => {
        Object.values(spec.required).forEach((aliases) => {
            const found = aliases.some((alias) => {
                const normAlias = normalizeKey(alias);
                return headers.some((header) => keyMatchesAlias(header, normAlias));
            });
            if (found) score[source] += 1;
        });
    });

    const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
    if (!ranked.length || ranked[0][1] <= 0) return 'ads';
    return ranked[0][0];
}

function validateRowsForSource(rows, semanticSource) {
    const spec = IMPORT_SPECS[semanticSource];
    if (!spec) return { ok: true, missingColumns: [], invalidDateRows: 0 };

    const headers = [...resolveHeaderSet(rows)];
    const missingColumns = [];
    Object.entries(spec.required).forEach(([name, aliases]) => {
        const found = aliases.some((alias) => {
            const normAlias = normalizeKey(alias);
            return headers.some((header) => keyMatchesAlias(header, normAlias));
        });
        if (!found) missingColumns.push(name);
    });

    let invalidDateRows = 0;
    let validDateRows = 0;
    const dateAliases = spec.required.date || ['date'];
    rows.slice(0, 50).forEach((row) => {
        const dateValue = findValueByAliases(row, dateAliases);
        if (!parseDateToIso(dateValue)) invalidDateRows += 1;
        else validDateRows += 1;
    });

    return {
        ok: missingColumns.length === 0 && validDateRows > 0,
        missingColumns,
        invalidDateRows,
        validDateRows,
    };
}

async function insertRawRows(uploadId, clientId, division, sourceType, rows) {
    let inserted = 0;
    for (let i = 0; i < rows.length; i += 1) {
        await dbRun(
            `INSERT INTO client_data_upload_rows
             (upload_id, client_id, division, source_type, row_index, raw_json)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uploadId, clientId, division, sourceType, i + 1, JSON.stringify(rows[i])]
        );
        inserted += 1;
    }
    return inserted;
}

async function writeStructuredAds(clientId, rows) {
    const req = IMPORT_SPECS.ads.required;
    let inserted = 0;

    for (const row of rows) {
        const dateIso = parseDateToIso(findValueByAliases(row, req.date));
        if (!dateIso) continue;
        const campaignName = String(findValueByAliases(row, req.campaign) || 'Imported Campaign').trim();
        const impressions = Math.round(parseNum(findValueByAliases(row, req.impressions)));
        const clicks = Math.round(parseNum(findValueByAliases(row, req.clicks)));
        const spend = parseNum(findValueByAliases(row, req.cost));
        const conversions = parseNum(findValueByAliases(row, req.conversions));
        const cpa = conversions > 0 ? spend / conversions : 0;

        await dbRun(
            `INSERT INTO ads_snapshots
             (client_id, platform, campaign_id, campaign_name, impressions, clicks, spend, conversions, cpa, timestamp)
             VALUES (?, 'google_ads', ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                clientId,
                `${campaignName.slice(0, 40)}_${dateIso}`,
                campaignName,
                impressions,
                clicks,
                spend,
                conversions,
                cpa,
                `${dateIso} 00:00:00`,
            ]
        );
        inserted += 1;
    }

    return inserted;
}

async function writeStructuredGa4(clientId, rows) {
    const req = IMPORT_SPECS.ga4.required;
    let inserted = 0;

    for (const row of rows) {
        const dateIso = parseDateToIso(findValueByAliases(row, req.date));
        if (!dateIso) continue;

        const users = Math.round(parseNum(findValueByAliases(row, req.users)));
        const sessions = Math.round(parseNum(findValueByAliases(row, req.sessions)));
        const conversions = parseNum(findValueByAliases(row, req.conversions));
        let bounceRate = parseNum(findValueByAliases(row, req.bounce_rate));
        if (bounceRate > 1) bounceRate = bounceRate / 100;

        await dbRun(
            `INSERT INTO daily_funnel_audit
             (client_id, audit_date, users, sessions, conversions, bounce_rate, created_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(client_id, audit_date) DO UPDATE SET
                users = excluded.users,
                sessions = excluded.sessions,
                conversions = excluded.conversions,
                bounce_rate = excluded.bounce_rate,
                created_at = datetime('now')`,
            [clientId, dateIso, users, sessions, conversions, bounceRate]
        );
        inserted += 1;
    }

    return inserted;
}

async function writeStructuredGsc(clientId, rows) {
    const req = IMPORT_SPECS.gsc.required;
    const client = await dbGet(`SELECT domain FROM clients WHERE client_id = ? LIMIT 1`, [clientId]);
    const domain = String(client?.domain || '').trim();
    let inserted = 0;

    for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        const keyword = String(findValueByAliases(row, req.query) || '').trim();
        const dateIso = parseDateToIso(findValueByAliases(row, req.date));
        if (!keyword || !dateIso) continue;

        const clicks = Math.round(parseNum(findValueByAliases(row, req.clicks)));
        const impressions = Math.round(parseNum(findValueByAliases(row, req.impressions)));
        const position = parseNum(findValueByAliases(row, req.position));
        const verdict = impressions > 0 ? 'imported-indexed' : 'imported';

        await dbRun(
            `INSERT INTO keywords
             (id, client_id, domain, keyword, related_keywords, status, url_publikasi,
              published_at, gsc_submitted, gsc_verdict, gsc_position, gsc_clicks_30d,
              gsc_impressions_30d, last_gsc_check, created_at)
             VALUES (?, ?, ?, ?, ?, 'imported', ?, ?, 1, ?, ?, ?, ?, ?, datetime('now'))`,
            [
                `import_${clientId}_${Date.now()}_${i + 1}`,
                clientId,
                domain,
                keyword,
                '[]',
                '',
                `${dateIso} 00:00:00`,
                verdict,
                position,
                clicks,
                impressions,
                `${dateIso} 00:00:00`,
            ]
        );
        inserted += 1;
    }

    return inserted;
}

async function writeStructuredRows(clientId, semanticSource, rows) {
    if (semanticSource === 'ads') return writeStructuredAds(clientId, rows);
    if (semanticSource === 'ga4') return writeStructuredGa4(clientId, rows);
    if (semanticSource === 'gsc') return writeStructuredGsc(clientId, rows);
    return 0;
}

async function ingestClientData(options = {}) {
    const clientId = String(options.clientId || '').trim();
    const divisionHint = String(options.division || 'auto').trim();
    const filePath = options.filePath ? path.resolve(options.filePath) : null;
    const rawData = options.rawData || null;
    const sourceType = detectSourceType(filePath, options.sourceType);
    const hasGoogleSheetInput = sourceType === 'google-sheet'
        && String(options.sheetId || filePath || '').trim() !== '';

    if (!clientId) throw new Error('clientId is required');
    if (!filePath && !rawData && !hasGoogleSheetInput) {
        throw new Error('filePath/rawData required (or sheetId for google-sheet source)');
    }

    await ensureUploadsTable();
    await ensureImportRawTable();

    const fileName = filePath ? path.basename(filePath) : `inline_${Date.now()}.${sourceType}`;

    const upload = await dbRun(
        `INSERT INTO client_data_uploads (client_id, division, file_name, file_type, status)
         VALUES (?, ?, ?, ?, 'processing')`,
        [clientId, divisionHint || 'auto', fileName, sourceType]
    );

    try {
        const rows = await loadRowsFromSource({
            sourceType,
            filePath,
            rawData: sourceType === 'google-sheet'
                ? {
                    sheetId: options.sheetId || filePath,
                    tabName: options.tabName,
                    range: options.range,
                }
                : rawData,
        });
        if (rows.length === 0) {
            throw new Error('no rows parsed from source');
        }

        const semanticSource = inferSemanticSource(rows, divisionHint);
        const validation = validateRowsForSource(rows, semanticSource);
        if (!validation.ok) {
            const parts = [];
            if (validation.missingColumns.length > 0) {
                parts.push(`missing required columns: ${validation.missingColumns.join(', ')}`);
            }
            if (validation.invalidDateRows > 0) {
                parts.push(`invalid date rows sampled: ${validation.invalidDateRows}`);
            }
            throw new Error(parts.join(' | '));
        }

        await dbRun(
            `UPDATE client_data_uploads
             SET division = ?
             WHERE id = ?`,
            [semanticSource, upload.lastID]
        );

        const rawInserted = await insertRawRows(upload.lastID, clientId, semanticSource, sourceType, rows);
        const structuredInserted = await writeStructuredRows(clientId, semanticSource, rows);

        const client = await dbGet(`SELECT sheet_id FROM clients WHERE client_id = ?`, [clientId]);
        const sheetId = options.sheetId || client?.sheet_id || null;
        const tabName = options.tabName || 'Ads_Manual_Import';
        const auth = sheetId ? buildSheetAuth() : null;

        let result = null;
        if (semanticSource === 'ads') {
            result = await ingestData(clientId, rows, sheetId, tabName, auth);
        }

        await dbRun(
            `UPDATE client_data_uploads
             SET status = 'done', rows_imported = ?, completed_at = datetime('now'), error_log = NULL
             WHERE id = ?`,
            [Number(structuredInserted || rows.length || 0), upload.lastID]
        );

        return {
            ok: true,
            upload_id: upload.lastID,
            client_id: clientId,
            division: semanticSource,
            source_type: sourceType,
            rows: rows.length,
            raw_rows: rawInserted,
            structured_rows: structuredInserted,
            validation,
            result,
        };
    } catch (err) {
        await dbRun(
            `UPDATE client_data_uploads
             SET status = 'failed', error_log = ?, completed_at = datetime('now')
             WHERE id = ?`,
            [String(err.message || err), upload.lastID]
        );

        throw err;
    }
}

async function main() {
    const args = process.argv.slice(2);
    const getArg = (name, fallback = null) => {
        const idx = args.indexOf(name);
        return idx >= 0 ? args[idx + 1] : fallback;
    };

    const clientId = getArg('--client-id');
    const division = getArg('--division', 'google-ads');
    const filePath = getArg('--file');
    const sourceType = getArg('--source-type');
    const sheetId = getArg('--sheet-id');
    const tabName = getArg('--tab-name');
    const range = getArg('--range');

    const result = await ingestClientData({
        clientId,
        division,
        filePath,
        sourceType,
        sheetId,
        tabName,
        range,
    });

    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[csv-import-pipeline] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    ingestClientData,
};
