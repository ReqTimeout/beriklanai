// scripts/middleware/drive-manager.js
// Pengelola Otomatis Folder & Sheet per Klien
const { GoogleDriveClient } = require('./skill-bridge');
require('dotenv').config();

const drive = new GoogleDriveClient();
const ROOT_FOLDER = process.env.GOOGLE_DRIVE_FOLDER_ID;

// Rate Limiter: Minimum 2.5 seconds per Google Sheets API request
let lastRequestTime = 0;
const RATE_LIMIT_MS = 2500;

async function throttle() {
    const now = Date.now();
    const timeSinceLast = now - lastRequestTime;
    if (timeSinceLast < RATE_LIMIT_MS) {
        await new Promise(resolve => setTimeout(resolve, RATE_LIMIT_MS - timeSinceLast));
    }
    lastRequestTime = Date.now();
}

/**
 * Pastikan folder klien ada, jika tidak, buat baru.
 * Menghasilkan hirarki: [ROOT] / [Client Name] / [SEO | ADS | REPORTS]
 */
async function syncClientStorage(clientName) {
    console.log(`[DriveManager] Syncing storage for: ${clientName}...`);
    
    try {
        await throttle();
        // 1. Buat/Cek Folder Klien
        const clientFolder = await drive.createFolder(clientName, ROOT_FOLDER);
        const clientFolderId = clientFolder.id;

        // 2. Buat Sub-folder Divisi
        const divisions = ['SEO', 'ADS', 'REPORTS'];
        const folderIds = {};
        
        for (const div of divisions) {
            await throttle();
            const res = await drive.createFolder(div, clientFolderId);
            folderIds[div] = res.id;
        }

        return { success: true, clientFolderId, folderIds };
    } catch (e) {
        console.error(`[DriveManager] Error: ${e.message}`);
        return { success: false, error: e.message };
    }
}

async function uploadArticle(clientName, fileName, content) {
    // Implementasi pencarian folder SEO klien dan upload
}

async function createSheet(name, parentId = ROOT_FOLDER) {
    console.log(`[DriveManager] Creating sheet: ${name}...`);
    try {
        await throttle();
        const res = await drive.createSheet(name, parentId);
        return { success: true, id: res.id };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

async function appendRowsToSheet(sheetId, range, values) {
    await throttle();
    return drive.appendToSheet(sheetId, range, values);
}

// Tambahkan addSheet agar bisa dipanggil langsung
async function addSheet(spreadsheetId, title) {
    await throttle();
    return drive.addSheet(spreadsheetId, title);
}

module.exports = { syncClientStorage, uploadArticle, createSheet, appendRowsToSheet, addSheet };
