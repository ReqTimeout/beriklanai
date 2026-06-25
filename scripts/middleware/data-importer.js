/**
 * Data Importer for Manual Historical Data Upload
 * Supports: CSV, JSON — any language (EN/ID), any column order, tab-separated.
 * Normalizes to DAILY_SOP_HEADERS (same as ads-monitor worker) → stores in DB → pushes to Sheet.
 * Workers continue hourly logging on the same tab + format seamlessly.
 */

const sqlite3 = require('sqlite3').verbose();
const { google } = require('googleapis');
const Papa = require('papaparse');
const XLSX = require('xlsx');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

// ─── Exact SOP headers used by ads-monitor worker ─────────────────────────────
const DAILY_SOP_HEADERS = [
    'Tanggal',
    'Tayangan',
    'Klik',
    'Konversi',
    'Keyword Konversi',
    'Ad Spend (Rp)',
    'Waste (Zero Conv)',
    'CPA (Rp)',
    'Status Kesehatan',
    'Analisis Manager',
    'TOTAL IMPR',
    'TOTAL CLICKS',
    'TOTAL CONV',
    'TOTAL SPEND',
    'OVERALL CPA',
    'TOTAL WASTE',
];
const SOP_COLUMNS = DAILY_SOP_HEADERS;

function normalizeKey(val) {
    return String(val || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

// ─── Flexible Column Alias Map (all lowercase) ───────────────────────────────
const COLUMN_ALIASES = {
    'Tanggal':            ['tanggal', 'hari', 'date', 'day', 'periode', 'period', 'tgl', 'segment date', 'tanggal hari'],
    'Tayangan':           ['tayangan', 'tay', 'tay.', 'impressions', 'impr', 'impr.', 'views', 'impresi'],
    'Klik':               ['klik', 'clicks', 'click', 'interaksi', 'interaction', 'interactions'],
    'Konversi':           ['konversi', 'conversions', 'conv', 'conv.', 'semua konv.', 'semua konversi', 'all conv.', 'all conversions', 'hasil', 'results'],
    'Keyword Konversi':   ['keyword konversi', 'keyword conversions', 'converting keyword', 'kata kunci konversi', 'search term konversi'],
    'Ad Spend (Rp)':      ['ad spend (rp)', 'ad spend', 'biaya', 'cost', 'spend', 'amount spent', 'belanja', 'biaya total', 'total biaya'],
    'Waste (Zero Conv)':  ['waste (zero conv)', 'waste', 'zero conv waste', 'pemborosan'],
    'CPA (Rp)':           ['cpa (rp)', 'cpa', 'biaya/konv.', 'biaya / konv.', 'cost/conv.', 'cost / conv.', 'biaya per konversi', 'cost per conversion', 'cost/conversion', 'rata-rata bpk', 'avg cpc'],
    'Status Kesehatan':   ['status kesehatan', 'status', 'health', 'health status', 'kesehatan'],
    'Analisis Manager':   ['analisis manager', 'analisis', 'manager analysis', 'analysis', 'catatan manager', 'notes'],
    'TOTAL IMPR':         ['total impr', 'total impressions', 'total tayangan'],
    'TOTAL CLICKS':       ['total clicks', 'total klik'],
    'TOTAL CONV':         ['total conv', 'total konversi', 'total conversions'],
    'TOTAL SPEND':        ['total spend', 'total biaya', 'total cost'],
    'OVERALL CPA':        ['overall cpa', 'avg cpa', 'rata-rata cpa'],
    'TOTAL WASTE':        ['total waste', 'total pemborosan'],
};

// ─── Number parser (ID/EN locale formats) ─────────────────────────────────────
function parseNum(val) {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return val;
    let s = String(val).replace(/[Rp$€£\s]/gi, '').trim();
    if (!s) return 0;
    s = s.replace(/%/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
    else if (/^\d+,\d+$/.test(s)) s = s.replace(',', '.');
    return parseFloat(s) || 0;
}

function fmtCurrency(val) { return 'Rp ' + Math.round(Number(val) || 0).toLocaleString('id-ID'); }
function fmtConv(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n)) return '0';
    if (Number.isInteger(n)) return String(n);
    return n.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

// ─── CSV Parser ───────────────────────────────────────────────────────────────
function parseCSV(csvText) {
    return new Promise((resolve, reject) => {
        let cleaned = csvText;
        if (cleaned.charCodeAt(0) === 0xFEFF) cleaned = cleaned.slice(1);

        const firstLine = cleaned.split(/\r?\n/)[0] || '';
        const counts = {
            tab: (firstLine.match(/\t/g) || []).length,
            semicolon: (firstLine.match(/;/g) || []).length,
            comma: (firstLine.match(/,/g) || []).length,
        };
        let detectedDelimiter = ',';
        if (counts.tab > counts.semicolon && counts.tab > counts.comma) detectedDelimiter = '\t';
        else if (counts.semicolon > counts.comma) detectedDelimiter = ';';

        const lines = cleaned.split(/\r?\n/);

        const knownHeaders = /\b(date|hari|tanggal|campaign|kampanye|impressions|tayangan|tay\.?|clicks|klik|interaksi|conversions|konversi|cost|biaya|ctr|rkt|spend|ad spend|waste)\b/i;
        let headerIdx = 0;
        for (let i = 0; i < Math.min(lines.length, 10); i++) {
            const sep = detectedDelimiter;
            if (lines[i].split(sep).length >= 3 && knownHeaders.test(lines[i])) { headerIdx = i; break; }
        }
        if (headerIdx > 0) cleaned = lines.slice(headerIdx).join('\n');

        const dataLines = cleaned.split(/\r?\n/);
        cleaned = dataLines.filter((line, idx) => {
            if (idx === 0) return true;
            const t = line.trim().toLowerCase();
            return t && !t.startsWith('total') && !t.startsWith('rata-rata');
        }).join('\n');

        Papa.parse(cleaned, {
            header: true,
            dynamicTyping: false,
            skipEmptyLines: true,
            delimiter: detectedDelimiter,
            transformHeader: (h) => normalizeKey(h),
            complete: (results) => {
                const fatal = (results.errors || []).filter(e => e.type !== 'FieldMismatch');
                if (fatal.length > 0 && (!results.data || results.data.length === 0)) {
                    reject(new Error('CSV parsing error: ' + fatal[0].message));
                } else {
                    resolve((results.data || []).filter(row =>
                        Object.values(row).some(v => v !== null && v !== undefined && String(v).trim() !== '')
                    ));
                }
            },
            error: (err) => reject(err)
        });
    });
}

function parseJSON(jsonText) {
    try {
        const data = JSON.parse(jsonText);
        if (!Array.isArray(data)) throw new Error('JSON must be an array of records');
        return data;
    } catch (err) { throw new Error('JSON parsing error: ' + err.message); }
}

// ─── Excel .xlsx parser (uses SheetJS) ───────────────────────────────────────
function parseXLSX(buffer) {
    if (!buffer || !(buffer instanceof Buffer)) {
        throw new Error('XLSX parser requires a binary Buffer');
    }
    var workbook;
    try {
        workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false });
    } catch (err) {
        throw new Error('XLSX parsing error: ' + err.message);
    }
    if (!workbook || !workbook.SheetNames || workbook.SheetNames.length === 0) {
        throw new Error('XLSX file has no sheets');
    }
    var sheetName = workbook.SheetNames[0];
    var sheet = workbook.Sheets[sheetName];
    if (!sheet) throw new Error('XLSX sheet "' + sheetName + '" is empty');

    // sheet_to_json with defval preserves all keys even when sparse.
    // raw:false gives formatted strings (matches CSV behavior).
    var rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error('XLSX sheet has no data rows');
    }
    // Normalize keys to lowercase (matches CSV Papa.parse transformHeader behavior)
    // so resolveField() can match via COLUMN_ALIASES.
    var normalized = rows.map(function(row) {
        var out = {};
        var keys = Object.keys(row);
        for (var i = 0; i < keys.length; i++) {
            out[normalizeKey(keys[i])] = row[keys[i]];
        }
        return out;
    });
    console.log('[Data-Importer] XLSX parsed: sheet="' + sheetName + '" rows=' + normalized.length);
    return normalized;
}

// ─── Field resolver ───────────────────────────────────────────────────────────
function resolveField(row, aliases) {
    for (const a of aliases) {
        var direct = row[a];
        if (direct !== undefined && direct !== null && String(direct).trim() !== '') return direct;

        var key = normalizeKey(a);
        if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') return row[key];
    }
    return undefined;
}

// ─── Health badge (same as ads-monitor) ───────────────────────────────────────
function getHealthBadge(conv, spend, impr, clicks) {
    if (conv > 0) return '\u2705 GOOD';
    if (spend > 0 || impr > 0 || clicks > 0) return '\ud83d\udea8 BAD';
    return '\ud83d\udea8 BAD';
}

function getManagerAnalysis(conv, spend, clicks, impr, cpa, kw) {
    if (conv > 0 && cpa > 0 && cpa <= 150000) return 'Ada konversi. Pertahankan campaign efisien dan tambah budget bertahap.';
    if (conv > 0 && cpa > 150000) return 'Ada konversi tapi CPA tinggi. Audit keyword, audience, dan landing page.';
    if (spend > 0 && conv <= 0) return kw ? 'Spend jalan tanpa hasil. Review keyword konversi dan kampanye penyumbang spend.' : 'Spend jalan tanpa konversi. Audit search term, audience, dan landing page.';
    if (clicks === 0 && impr > 0) return 'Impresi ada tapi klik nol. Perbaiki ad copy, asset, dan relevansi keyword.';
    if (impr === 0) return 'Tidak ada traffic. Cek budget, bid, dan setup campaign.';
    return '-';
}

// ─── Normalize one row to exact DAILY_SOP_HEADERS ─────────────────────────────
function normalizeToSOP(row, source) {
    if (source === undefined) source = 'manual_import';
    var dateRaw = resolveField(row, COLUMN_ALIASES['Tanggal']) || '';
    var impressions = Math.round(parseNum(resolveField(row, COLUMN_ALIASES['Tayangan'])));
    var clicks = Math.round(parseNum(resolveField(row, COLUMN_ALIASES['Klik'])));
    var conversions = parseNum(resolveField(row, COLUMN_ALIASES['Konversi']));
    var spend = parseNum(resolveField(row, COLUMN_ALIASES['Ad Spend (Rp)']));
    var wasteRaw = resolveField(row, COLUMN_ALIASES['Waste (Zero Conv)']);
    var waste = wasteRaw !== undefined ? parseNum(wasteRaw) : (conversions === 0 && spend > 0 ? spend : 0);
    var cpaRaw = resolveField(row, COLUMN_ALIASES['CPA (Rp)']);
    var cpa = cpaRaw !== undefined ? parseNum(cpaRaw) : (conversions > 0 ? Math.round(spend / conversions) : 0);
    var kwConv = resolveField(row, COLUMN_ALIASES['Keyword Konversi']) || '-';
    var healthRaw = resolveField(row, COLUMN_ALIASES['Status Kesehatan']);
    var health = healthRaw || getHealthBadge(conversions, spend, impressions, clicks);
    var analysisRaw = resolveField(row, COLUMN_ALIASES['Analisis Manager']);
    var analysis = analysisRaw || getManagerAnalysis(conversions, spend, clicks, impressions, cpa, kwConv !== '-' ? kwConv : null);
    var totalImpr = Math.round(parseNum(resolveField(row, COLUMN_ALIASES['TOTAL IMPR'])));
    var totalClicks = Math.round(parseNum(resolveField(row, COLUMN_ALIASES['TOTAL CLICKS'])));
    var totalConv = parseNum(resolveField(row, COLUMN_ALIASES['TOTAL CONV']));
    var totalSpend = parseNum(resolveField(row, COLUMN_ALIASES['TOTAL SPEND']));
    var overallCpa = parseNum(resolveField(row, COLUMN_ALIASES['OVERALL CPA']));
    var totalWaste = parseNum(resolveField(row, COLUMN_ALIASES['TOTAL WASTE']));
    var campaign = resolveField(row, ['kampanye', 'campaign', 'nama kampanye', 'campaign name']) || '';
    var ctrField = resolveField(row, ['rkt', 'ctr', 'rasio klik-tayang', 'click-through rate']);
    var date = normalizeDateString(dateRaw);

    return {
        db: {
            date: date, impressions: impressions, clicks: clicks, conversions: conversions,
            spend: spend, waste: waste, cpa: cpa, keywordConv: kwConv, health: health,
            analysis: analysis, totalImpr: totalImpr, totalClicks: totalClicks,
            totalConv: totalConv, totalSpend: totalSpend, overallCpa: overallCpa,
            totalWaste: totalWaste, campaign: campaign,
            ctr: ctrField !== undefined ? parseNum(ctrField) : (impressions > 0 ? ((clicks / impressions) * 100) : 0),
            source: source,
        },
        sheetRow: [
            date, impressions, clicks, fmtConv(conversions), String(kwConv || '-'),
            fmtCurrency(spend), fmtCurrency(waste), fmtCurrency(cpa),
            String(health), String(analysis || '-'),
            totalImpr || impressions, totalClicks || clicks,
            fmtConv(totalConv || conversions),
            fmtCurrency(totalSpend || spend),
            fmtCurrency(overallCpa || cpa),
            fmtCurrency(totalWaste || waste),
        ],
    };
}

// ─── Date normalizer (ID/EN, multiple formats) ───────────────────────────────
function normalizeDateString(raw) {
    var s = String(raw || '').trim();
    if (!s) return new Date().toISOString().split('T')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    var MONTHS = {
        januari:'01',februari:'02',maret:'03',april:'04',mei:'05',juni:'06',
        juli:'07',agustus:'08',september:'09',oktober:'10',november:'11',desember:'12',
        january:'01',february:'02',march:'03',may:'05',june:'06',
        july:'07',august:'08',october:'10',december:'12',
        jan:'01',feb:'02',mar:'03',apr:'04',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'
    };
    m = s.match(/(\d{1,2})\s+(\w+)\s+(\d{4})/);
    if (m && MONTHS[m[2].toLowerCase()]) return m[3] + '-' + MONTHS[m[2].toLowerCase()] + '-' + m[1].padStart(2, '0');
    m = s.match(/(\w+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (m && MONTHS[m[1].toLowerCase()]) return m[3] + '-' + MONTHS[m[1].toLowerCase()] + '-' + m[2].padStart(2, '0');
    var parsed = new Date(s);
    if (!isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
    return s;
}

// ─── Ingest data to DB + Sheet ────────────────────────────────────────────────
async function ingestData(clientId, importedRows, sheetId, tabName, auth) {
    var normalized = [];
    var errorCount = 0;
    for (var i = 0; i < importedRows.length; i++) {
        try { normalized.push(normalizeToSOP(importedRows[i], 'manual_import')); }
        catch (err) { console.error('[Data-Importer] Normalize error:', err.message); errorCount++; }
    }

    normalized = aggregateByDate(normalized);

    calculateRunningTotals(normalized);

    var db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    var insertCount = 0;
    for (var j = 0; j < normalized.length; j++) {
        var item = normalized[j];
        await new Promise(function(resolve) {
            db.run(
                'INSERT OR REPLACE INTO ads_daily_learning (client_id, date_ymd, source, payload_json) VALUES (?, ?, ?, ?)',
                [clientId, item.db.date, 'manual_import', JSON.stringify(item.db)],
                function(err) { if (err) console.error('[Data-Importer] DB:', err); else insertCount++; resolve(); }
            );
        });
    }
    db.close();

    if (sheetId && auth) {
        try { await pushToSheet(sheetId, tabName, normalized, auth); }
        catch (err) { console.error('[Data-Importer] Sheet push error:', err.message); }
    }

    return { normalized: normalized.length, inserted: insertCount, errors: errorCount,
        message: '\u2705 Imported ' + normalized.length + ' rows, ' + errorCount + ' errors' };
}

// ─── Running month-to-date totals (same as ads-monitor accumulation) ──────────
function calculateRunningTotals(items) {
    items.sort(function(a, b) { return a.db.date.localeCompare(b.db.date); });
    var months = {};
    for (var i = 0; i < items.length; i++) {
        var mk = items[i].db.date.slice(0, 7);
        if (!months[mk]) months[mk] = [];
        months[mk].push(items[i]);
    }
    var keys = Object.keys(months);
    for (var k = 0; k < keys.length; k++) {
        var mi = months[keys[k]];
        var rI = 0, rCl = 0, rCo = 0, rS = 0, rW = 0;
        for (var j = 0; j < mi.length; j++) {
            var item = mi[j];
            rI += item.db.impressions; rCl += item.db.clicks; rCo += item.db.conversions;
            rS += item.db.spend; rW += item.db.waste;
            if (!item.db.totalImpr) {
                item.db.totalImpr = rI; item.db.totalClicks = rCl; item.db.totalConv = rCo;
                item.db.totalSpend = rS; item.db.overallCpa = rCo > 0 ? Math.round(rS / rCo) : 0;
                item.db.totalWaste = rW;
                item.sheetRow[10] = rI; item.sheetRow[11] = rCl;
                item.sheetRow[12] = fmtConv(rCo); item.sheetRow[13] = fmtCurrency(rS);
                item.sheetRow[14] = fmtCurrency(rCo > 0 ? Math.round(rS / rCo) : 0);
                item.sheetRow[15] = fmtCurrency(rW);
            }
        }
    }
}

function aggregateByDate(items) {
    var grouped = {};
    for (var i = 0; i < items.length; i++) {
        var item = items[i];
        var date = item && item.db && item.db.date;
        if (!date) continue;

        if (!grouped[date]) {
            grouped[date] = {
                date: date,
                impressions: 0,
                clicks: 0,
                conversions: 0,
                spend: 0,
                waste: 0,
                keywordConv: '-',
                campaign: '-',
                source: item.db.source || 'manual_import',
            };
        }

        grouped[date].impressions += Number(item.db.impressions || 0);
        grouped[date].clicks += Number(item.db.clicks || 0);
        grouped[date].conversions += Number(item.db.conversions || 0);
        grouped[date].spend += Number(item.db.spend || 0);
        grouped[date].waste += Number(item.db.waste || 0);

        if ((!grouped[date].keywordConv || grouped[date].keywordConv === '-') && item.db.keywordConv && item.db.keywordConv !== '-') {
            grouped[date].keywordConv = item.db.keywordConv;
        }
        if ((!grouped[date].campaign || grouped[date].campaign === '-') && item.db.campaign && item.db.campaign !== '-') {
            grouped[date].campaign = item.db.campaign;
        }
    }

    var dates = Object.keys(grouped).sort();
    var out = [];
    for (var j = 0; j < dates.length; j++) {
        var g = grouped[dates[j]];
        var cpa = g.conversions > 0 ? Math.round(g.spend / g.conversions) : 0;
        var health = getHealthBadge(g.conversions, g.spend, g.impressions, g.clicks);
        var analysis = getManagerAnalysis(g.conversions, g.spend, g.clicks, g.impressions, cpa, g.keywordConv !== '-' ? g.keywordConv : null);
        var ctr = g.impressions > 0 ? ((g.clicks / g.impressions) * 100) : 0;

        out.push({
            db: {
                date: g.date,
                impressions: Math.round(g.impressions),
                clicks: Math.round(g.clicks),
                conversions: g.conversions,
                spend: g.spend,
                waste: g.waste,
                cpa: cpa,
                keywordConv: g.keywordConv || '-',
                health: health,
                analysis: analysis,
                totalImpr: 0,
                totalClicks: 0,
                totalConv: 0,
                totalSpend: 0,
                overallCpa: 0,
                totalWaste: 0,
                campaign: g.campaign || '-',
                ctr: ctr,
                source: g.source,
            },
            sheetRow: [
                g.date,
                Math.round(g.impressions),
                Math.round(g.clicks),
                fmtConv(g.conversions),
                String(g.keywordConv || '-'),
                fmtCurrency(g.spend),
                fmtCurrency(g.waste),
                fmtCurrency(cpa),
                String(health),
                String(analysis || '-'),
                Math.round(g.impressions),
                Math.round(g.clicks),
                fmtConv(g.conversions),
                fmtCurrency(g.spend),
                fmtCurrency(cpa),
                fmtCurrency(g.waste),
            ],
        });
    }

    return out;
}

// ─── Push to Sheet (upsert by date, exact worker format) ─────────────────────
async function pushToSheet(sheetId, tabName, items, auth) {
    var sheets = google.sheets({ version: 'v4', auth: auth });

    var tabId = await getTabId(sheets, sheetId, tabName);
    if (tabId === null) {
        await sheets.spreadsheets.batchUpdate({
            spreadsheetId: sheetId,
            resource: { requests: [{ addSheet: { properties: { title: tabName } } }] },
        });
    }

    var existingData = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId, range: "'" + tabName + "'!A:A",
    }).catch(function() { return { data: { values: [] } }; });

    var existingRows = existingData.data.values || [];
    var hasHeaders = existingRows.length > 0 && String(existingRows[0] && existingRows[0][0] || '').toLowerCase().includes('tanggal');
    var dateRowMap = {};
    for (var i = 1; i < existingRows.length; i++) {
        var d = normalizeSheetDate(String(existingRows[i] && existingRows[i][0] || ''));
        if (d) dateRowMap[d] = i + 1;
    }
    var colEnd = String.fromCharCode(64 + DAILY_SOP_HEADERS.length);

    if (!hasHeaders) {
        await sheets.spreadsheets.values.update({
            spreadsheetId: sheetId, range: "'" + tabName + "'!A1:" + colEnd + "1",
            valueInputOption: 'USER_ENTERED', resource: { values: [DAILY_SOP_HEADERS] },
        });
    }

    var updates = [], appends = [];
    for (var j = 0; j < items.length; j++) {
        var item = items[j];
        var rn = dateRowMap[item.db.date];
        if (rn && rn !== 'pending') {
            updates.push({ range: "'" + tabName + "'!A" + rn + ":" + colEnd + rn, values: [item.sheetRow] });
        } else {
            appends.push(item.sheetRow);
            dateRowMap[item.db.date] = 'pending';
        }
    }

    if (updates.length > 0) {
        await sheets.spreadsheets.values.batchUpdate({
            spreadsheetId: sheetId,
            resource: { valueInputOption: 'USER_ENTERED', data: updates },
        });
    }
    if (appends.length > 0) {
        await sheets.spreadsheets.values.append({
            spreadsheetId: sheetId, range: "'" + tabName + "'!A1",
            valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS',
            resource: { values: appends },
        });
    }

    console.log('[Data-Importer] Sheet "' + tabName + '": ' + updates.length + ' updated, ' + appends.length + ' appended');
}

function normalizeSheetDate(val) {
    var s = String(val || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    return normalizeDateString(s);
}

async function getTabId(sheets, sheetId, tabName) {
    var res = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
    var sheet = res.data.sheets.find(function(s) { return s.properties.title === tabName; });
    return sheet ? sheet.properties.sheetId : null;
}

module.exports = {
    parseCSV: parseCSV, parseJSON: parseJSON, parseXLSX: parseXLSX, normalizeToSOP: normalizeToSOP,
    ingestData: ingestData, pushToSheet: pushToSheet,
    SOP_COLUMNS: SOP_COLUMNS, DAILY_SOP_HEADERS: DAILY_SOP_HEADERS,
    parseNum: parseNum, normalizeDateString: normalizeDateString,
};
