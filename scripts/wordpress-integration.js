// scripts/wordpress-integration.js
const fs = require('fs');
const cron = require('node-cron');
const { logToSheet } = require('./log-to-sheet');
const { sendAlert } = require('./middleware/alert');
const { exec } = require('child_process');
require('dotenv').config();

// Mengambil data client dari JSON
function getClients() {
    try {
        return JSON.parse(fs.readFileSync('./config/clients.json', 'utf8'));
    } catch(e) {
        return {};
    }
}

// Simulasi antrian artikel yang perlu di-publish
// Dalam produksi ini dibaca dari file / database
let postQueue = [
    { clientId: "client-001", title: "Optimasi SEO 2026", content: "Isi artikel..." }
];

async function publishPost(clientId, title, content) {
    const clients = getClients();
    const clientData = clients[clientId];
    
    if (!clientData || !clientData.wp_url || !clientData.wp_app_password) {
        console.error(`[${clientId}] Data kredensial WP tidak lengkap.`);
        return false;
    }

    try {
        console.log(`[${clientId}] Menyiapkan publikasi ke WordPress: ${title}...`);
        
        // Eksekusi Python script bawaan dari skill wordpress-api
        const command = `python3 skills/wordpress-api-skill/scripts/create_post.py \
            --url "${clientData.wp_url}" \
            --username "${clientData.wp_username}" \
            --app-password "${clientData.wp_app_password}" \
            --title "${title}" \
            --content "${content}" \
            --status "publish"`;

        return new Promise((resolve) => {
            exec(command, async (error, stdout, stderr) => {
                if (error) {
                    console.error(`[${clientId}] WordPress Error: ${error.message}`);
                    await logToSheet('WordPress', `Gagal: ${title} (${clientId})`, 'Failed', error.message);
                    resolve(false);
                    return;
                }
                console.log(`[${clientId}] Konten berhasil dipublikasikan:`, stdout);
                await logToSheet('WordPress', `Terbit: ${title} (${clientId})`, 'Success', 'OK');
                await sendAlert('INFO', 'WP_PUBLISHED', clientId, `✅ Artikel terbit: "${title}"`);
                resolve(true);
            });
        });
    } catch (error) {
        await logToSheet('WordPress', `Error: ${title} (${clientId})`, 'Failed', error.message);
        console.error(`[${clientId}] Worker Error in publishPost:`, error.message);
        return false;
    }
}

// Job untuk memproses antrian setiap jam di menit ke-30
cron.schedule('30 * * * *', async () => {
    console.log("Memulai cron job: Publikasi WordPress...");
    const currentQueue = [...postQueue];
    postQueue = []; // Kosongkan antrian (artikel akan di-add oleh SEO writer)
    
    for (const post of currentQueue) {
        // Berjalan bergantian tanpa mematikan loop jika salah satu error
        await publishPost(post.clientId, post.title, post.content);
        // Delay 5 detik antar client agar tidak flood jaringan
        await new Promise(r => setTimeout(r, 5000));
    }
    console.log("Siklus cron WordPress selesai.");
});

console.log("Wordpress Integration Worker aktif. Menunggu antrian tugas dari SEO Writer...");

// Keep process alive
setInterval(() => {}, 3600000);

