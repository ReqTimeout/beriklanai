#!/usr/bin/env node
/**
 * setup-client-sheets.js
 * Setup Google Sheets untuk client yang belum punya
 * 
 * Usage: node setup-client-sheets.js [--dry-run]
 */

const { google } = require('googleapis');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const dryRun = process.argv.includes('--dry-run');

// Service Account credentials
const creds = JSON.parse(fs.readFileSync('/root/.openclaw/credentials/strategist-ads-17512c744109.json'));
const auth = new google.auth.GoogleAuth({
    credentials: creds,
    scopes: [
        'https://www.googleapis.com/auth/drive',
        'https://www.googleapis.com/auth/spreadsheets'
    ]
});

const drive = google.drive({ version: 'v3', auth });
const sheets = google.sheets({ version: 'v4', auth });

// NEXUS Root Folder
const NEXUS_FOLDER = '1DZ_vmBoepbCvv38S9LGuQOEGfDn80Rxv';

// Rate limiter
let lastRequest = Date.now();
const RATE_LIMIT = 1000;

async function throttle() {
    const now = Date.now();
    if (now - lastRequest < RATE_LIMIT) {
        await new Promise(r => setTimeout(r, RATE_LIMIT - (now - lastRequest)));
    }
    lastRequest = Date.now();
}

async function createFolder(name, parentId) {
    await throttle();
    try {
        const res = await drive.files.create({
            resource: {
                name: name,
                mimeType: 'application/vnd.google-apps.folder',
                parents: [parentId]
            },
            fields: 'id, name'
        });
        console.log(`  ✅ Created folder: ${name} (${res.data.id})`);
        return res.data;
    } catch (e) {
        if (e.message.includes('File already exists')) {
            // Find existing
            const existing = await drive.files.list({
                q: `name='${name}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder'`,
                fields: 'files(id,name)'
            });
            if (existing.data.files.length > 0) {
                console.log(`  ℹ️  Folder exists: ${name} (${existing.data.files[0].id})`);
                return existing.data.files[0];
            }
        }
        console.log(`  ❌ Error creating folder: ${e.message}`);
        return null;
    }
}

async function createSpreadsheet(name, parentId) {
    await throttle();
    try {
        const res = await drive.files.create({
            resource: {
                name: name,
                mimeType: 'application/vnd.google-apps.spreadsheet',
                parents: [parentId]
            },
            fields: 'id, name, webViewLink'
        });
        console.log(`  ✅ Created spreadsheet: ${name} (${res.data.id})`);
        return res.data;
    } catch (e) {
        console.log(`  ❌ Error creating spreadsheet: ${e.message}`);
        return null;
    }
}

async function setupClientSheets(clientId, clientName) {
    console.log(`\n📁 Setting up sheets for: ${clientName}`);
    
    // Create client folder
    const clientFolder = await createFolder(clientName, NEXUS_FOLDER);
    if (!clientFolder) return { success: false };
    
    const results = {
        client_id: clientId,
        client_name: clientName,
        client_folder_id: clientFolder.id,
        sheets: []
    };
    
    // Services that need sheets
    const services = [
        { name: 'google-ads', title: 'Google Ads Report' },
        { name: 'seo', title: 'SEO Report' },
        { name: 'analytics', title: 'Analytics Report' },
        { name: 'backlink', title: 'Backlink Report' },
        { name: 'gsc', title: 'GSC Report' },
        { name: 'meta-ads', title: 'Meta Ads Report' }
    ];
    
    for (const svc of services) {
        const sheet = await createSpreadsheet(`${clientName} - ${svc.title}`, clientFolder.id);
        if (sheet) {
            results.sheets.push({
                service: svc.name,
                sheet_id: sheet.id,
                sheet_url: sheet.webViewLink
            });
        }
    }
    
    return { success: true, ...results };
}

async function main() {
    console.log('='.repeat(60));
    console.log('[SETUP-SHEETS] Google Sheets Setup for Clients');
    console.log(`Mode: ${dryRun ? 'DRY-RUN' : 'LIVE'}`);
    console.log(`Root Folder: ${NEXUS_FOLDER}`);
    console.log('='.repeat(60));
    
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    // Get clients that need sheets
    const clients = await new Promise((res, rej) => {
        db.all(`
            SELECT c.client_id, c.nama, c.domain,
                   s.service, s.sheet_id
            FROM clients c
            LEFT JOIN service_sheets s ON s.client_id = c.client_id
            WHERE c.status = 'active'
            ORDER BY c.nama, s.service
        `, [], (e, r) => e ? rej(e) : res(r));
    });
    
    // Group by client
    const clientMap = new Map();
    for (const row of clients) {
        if (!clientMap.has(row.client_id)) {
            clientMap.set(row.client_id, {
                client_id: row.client_id,
                nama: row.nama,
                domain: row.domain,
                missingSheets: []
            });
        }
        if (!row.sheet_id) {
            clientMap.get(row.client_id).missingSheets.push(row.service);
        }
    }
    
    const setupResults = [];
    
    for (const [clientId, client] of clientMap) {
        if (client.missingSheets.length === 0) {
            console.log(`\n✅ ${client.nama} - All sheets configured`);
            continue;
        }
        
        console.log(`\n⚠️ ${client.nama} - Missing sheets: ${client.missingSheets.join(', ')}`);
        
        if (dryRun) {
            console.log(`  [DRY-RUN] Would create folder and sheets`);
            continue;
        }
        
        const result = await setupClientSheets(clientId, client.nama);
        
        if (result.success) {
            // Update service_sheets table
            for (const sheet of result.sheets) {
                await new Promise((res, rej) => {
                    db.run(`
                        UPDATE service_sheets 
                        SET folder_id = ?, sheet_id = ?
                        WHERE client_id = ? AND service = ?
                    `, [result.client_folder_id, sheet.sheet_id, clientId, sheet.service], 
                    function(e) { e ? rej(e) : res(this); });
                });
            }
            setupResults.push(result);
        }
    }
    
    // Print summary
    console.log('\n\n' + '='.repeat(60));
    console.log('[SETUP-SHEETS] Summary');
    console.log('='.repeat(60));
    
    if (setupResults.length === 0) {
        console.log('\n✅ No new sheets created (all configured or dry-run)');
    } else {
        for (const r of setupResults) {
            console.log(`\n📁 ${r.client_name}`);
            console.log(`   Folder: ${r.client_folder_id}`);
            for (const s of r.sheets) {
                console.log(`   - ${s.service}: ${s.sheet_id}`);
            }
        }
    }
    
    // Export service_sheets for update
    console.log('\n\n📋 Current service_sheets status:');
    const allSheets = await new Promise((res, rej) => {
        db.all(`SELECT s.client_id, c.nama, s.service, s.sheet_id, s.folder_id
                FROM service_sheets s JOIN clients c ON c.client_id = s.client_id
                ORDER BY c.nama, s.service`, [], (e, r) => e ? rej(e) : res(r));
    });
    
    let currentClient = '';
    for (const s of allSheets) {
        if (s.nama !== currentClient) {
            console.log(`\n${s.nama}:`);
            currentClient = s.nama;
        }
        const status = s.sheet_id ? '✅' : '❌';
        console.log(`  ${status} ${s.service}: ${s.sheet_id || 'MISSING'}`);
    }
    
    db.close();
    
    console.log('\n\n✅ Setup complete!');
    console.log('\n📝 NEXT STEPS:');
    console.log('1. Share the spreadsheets with users who need access');
    console.log('2. Update ads-monitor.js to write to these sheets');
    console.log('3. Test sheet writing with: node scripts/executor.js ads --live');
}

main().catch(e => {
    console.error('[SETUP-SHEETS] Error:', e.message);
    console.error(e.stack);
    process.exit(1);
});
