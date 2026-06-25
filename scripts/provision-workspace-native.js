// scripts/provision-workspace-native.js
// Script native (Google APIs Node.js) untuk membuat struktur folder Klien & Sheet
// Menggunakan Google Drive API untuk pembuatan file agar izin folder terjaga
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const fs = require('fs');
const { google } = require('googleapis');
require('dotenv').config();

async function provisionWorkspaceNative(clientName) {
    console.log(`Menyiapkan struktur workspace (Native) untuk: ${clientName}`);
    const parentFolderId = process.env.FOLDER_ID; // Folder utama agensi
    
    // Load auth helper
    const serviceAccount = JSON.parse(fs.readFileSync('./config/service_account.json', 'utf8'));
    const auth = new JWT({
        email: serviceAccount.client_email,
        key: serviceAccount.private_key,
        scopes: ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets']
    });

    const drive = google.drive({ version: 'v3', auth });
    const sheets = google.sheets({ version: 'v4', auth });

    try {
        // 1. Buat Folder Klien
        const folderRes = await drive.files.create({
            requestBody: {
                name: clientName,
                mimeType: 'application/vnd.google-apps.folder',
                parents: [parentFolderId]
            },
            fields: 'id'
        });
        const clientFolderId = folderRes.data.id;
        console.log(`Folder klien dibuat: ${clientFolderId}`);

        // 2. Buat Spreadsheet LANGSUNG di dalam folder klien (via Drive API)
        const sheetRes = await drive.files.create({
            requestBody: {
                name: `Report_${clientName}`,
                mimeType: 'application/vnd.google-apps.spreadsheet',
                parents: [clientFolderId] // <-- Kunci solusi: dibuat langsung di dalam folder
            },
            fields: 'id'
        });
        const sheetId = sheetRes.data.id;
        console.log(`Spreadsheet berhasil dibuat: ${sheetId}`);
        
        // 3. Set Header (Append row via Sheets API)
        const doc = new GoogleSpreadsheet(sheetId, auth);
        await doc.loadInfo();
        const sheet = doc.sheetsByIndex[0];
        await sheet.setHeaderRow(["Tanggal", "Divisi", "Aktivitas", "Status", "Key Metrics"]);
        
        console.log("Workspace berhasil di-provisioning secara native!");
    } catch (e) {
        console.error("Gagal Provisioning:", e.message);
    }
}

// Jalankan tes
provisionWorkspaceNative("Klien_Tes_008").catch(console.error);
