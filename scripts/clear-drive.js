const { google } = require('googleapis');
require('dotenv').config();

const auth = new google.auth.GoogleAuth({
    keyFile: '/root/.openclaw/workspace/config/service_account.json',
    scopes: ['https://www.googleapis.com/auth/drive'],
});

const drive = google.drive({ version: 'v3', auth });

async function clearDrive() {
    console.log("Mengosongkan trash drive...");
    try {
        await drive.files.emptyTrash();
        console.log("Trash berhasil dikosongkan.");
        
        const res = await drive.about.get({ fields: 'storageQuota' });
        console.log("Storage Quota:", res.data.storageQuota);
    } catch (err) {
        console.error("Gagal mengosongkan trash:", err.message);
    }
}
clearDrive();
