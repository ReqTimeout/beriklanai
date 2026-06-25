// scripts/log-to-sheet.js
// TASK 3/4/5: Generic utility untuk log data ke Google Sheet tab tertentu.
// Dipakai oleh semua worker — SEO, Ads, Meta, Analytics, Backlink, Health.

const { GoogleDriveClient } = require('./middleware/skill-bridge');
const drive = new GoogleDriveClient();

/**
 * Log satu baris data ke sheet + tab tertentu.
 * Otomatis buat tab jika belum ada.
 * @param {string} sheetId - Google Spreadsheet ID
 * @param {string} tabName - Nama tab (e.g. 'Publication Log', 'Ads_Maret_2026')
 * @param {Array} row - Array nilai untuk satu baris
 * @param {Array} [headers] - Opsional: header row, ditulis hanya jika tab baru dibuat
 */
async function logToSheet(sheetId, tabName, row, headers = null) {
    try {
        await drive.appendToSheet(sheetId, `${tabName}!A1`, row);
    } catch (err) {
        const msg = String(err.message || '');
        // Tab belum ada — buat dulu lalu tulis header + row
        if (msg.includes('Unable to parse range') || msg.includes('not found') || msg.includes('404')) {
            try {
                await drive.addSheet(sheetId, tabName);
                if (headers && headers.length) {
                    await drive.appendToSheet(sheetId, `${tabName}!A1`, headers);
                }
                await drive.appendToSheet(sheetId, `${tabName}!A1`, row);
            } catch (createErr) {
                console.error(`[log-to-sheet] Failed to create tab "${tabName}" in ${sheetId}:`, createErr.message);
                throw createErr;
            }
        } else {
            throw err;
        }
    }
}

/**
 * Log multiple baris sekaligus ke sheet + tab tertentu.
 * @param {string} sheetId
 * @param {string} tabName
 * @param {Array[]} rows - Array of row arrays
 * @param {Array} [headers]
 */
async function logBatchToSheet(sheetId, tabName, rows, headers = null) {
    if (!rows.length) return;
    // Write first row (creates tab + header if needed)
    await logToSheet(sheetId, tabName, rows[0], headers);
    // Write remaining rows
    for (let i = 1; i < rows.length; i++) {
        await drive.appendToSheet(sheetId, `${tabName}!A1`, rows[i]);
    }
}

/**
 * Pastikan tab ada dengan header yang benar.
 * Cek apakah header row sudah ada, jika belum tulis.
 * @param {string} sheetId
 * @param {string} tabName
 * @param {Array} headers
 */
async function ensureSheetTab(sheetId, tabName, headers) {
    try {
        const range = encodeURIComponent(`${tabName}!A1:Z1`);
        const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');
        if (!res.values || !res.values.length) {
            await drive.appendToSheet(sheetId, `${tabName}!A1`, headers);
        }
    } catch {
        try {
            await drive.addSheet(sheetId, tabName);
        } catch (e) {
            if (!String(e.message).includes('already exists')) throw e;
        }
        await drive.appendToSheet(sheetId, `${tabName}!A1`, headers);
    }
}

module.exports = { logToSheet, logBatchToSheet, ensureSheetTab };
