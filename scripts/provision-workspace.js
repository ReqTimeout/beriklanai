// scripts/provision-workspace.js
// Script untuk membuat Spreadsheet menggunakan Porteden CLI
const { execSync } = require('child_process');
require('dotenv').config();

function provisionWorkspace(clientName) {
    console.log(`Menyiapkan workspace untuk klien: ${clientName}`);
    
    // Path ke binari porteden yang sudah diverifikasi
    const portedenPath = '/root/go/bin/porteden';
    const folderId = process.env.FOLDER_ID; // ID folder dari .env
    
    // 1. Buat Spreadsheet langsung di dalam folder (menggunakan prefix google:)
    console.log(`Membuat Spreadsheet via Porteden...`);
    const cmd = `${portedenPath} sheets create --name "Report_${clientName}" --folder google:${folderId} -jc`;
    
    try {
        const result = execSync(cmd).toString();
        console.log("Output Porteden:", result);
        
        // Porteden mengembalikan JSON (karena flag -jc)
        const sheetInfo = JSON.parse(result);
        const sheetId = sheetInfo.id; 
        
        console.log(`Spreadsheet berhasil dibuat. ID: ${sheetId}`);
        return sheetId;
    } catch (error) {
        console.error("Gagal Provisioning:", error.message);
        throw error;
    }
}

// Jalankan tes
provisionWorkspace("Klien_Tes_006").catch(e => console.error(e.message));
