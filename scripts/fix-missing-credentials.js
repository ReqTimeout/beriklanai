#!/usr/bin/env node
/**
 * fix-missing-credentials.js
 * Fix: platform_credentials (WordPress) dan service_sheets untuk client yang belum ada
 * 
 * Usage: node fix-missing-credentials.js [--dry-run]
 */

const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const dryRun = process.argv.includes('--dry-run');

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) { err ? reject(err) : resolve(this); });
    });
}

async function main() {
    console.log('='.repeat(60));
    console.log('[FIX-MISSING] Starting credential & sheets fix...');
    console.log(`Mode: ${dryRun ? 'DRY-RUN' : 'LIVE'}`);
    console.log('='.repeat(60));

    // 1. Check platform_credentials yang kosong
    console.log('\n📋 STEP 1: Check platform_credentials (WordPress)');
    console.log('-'.repeat(40));
    
    const clients = await dbGet(`
        SELECT client_id, nama, domain, platform_type, platform_credentials
        FROM clients WHERE status='active' ORDER BY nama
    `, [], true).catch(() => null);
    
    // Get all clients
    const allClients = await new Promise((res, rej) => {
        db.all(`SELECT client_id, nama, domain, platform_type, platform_credentials FROM clients WHERE status='active' ORDER BY nama`, [], (e, r) => e ? rej(e) : res(r));
    });

    for (const c of allClients) {
        const hasCreds = c.platform_credentials && 
                        c.platform_credentials !== '' && 
                        c.platform_credentials !== '{}' &&
                        c.platform_credentials.length > 10;
        
        console.log(`\n${hasCreds ? '✅' : '❌'} ${c.nama}`);
        console.log(`   Domain: ${c.domain}`);
        console.log(`   platform_credentials: ${hasCreds ? 'OK' : 'MISSING!'}`);
        
        if (!hasCreds) {
            console.log(`   ⚠️  NEEDS: WordPress login credentials`);
            console.log(`   Action: Bos perlu kasih WordPress admin login`);
        }
    }

    // 2. Check service_sheets yang kosong
    console.log('\n\n📋 STEP 2: Check service_sheets (Google Sheets)');
    console.log('-'.repeat(40));

    for (const c of allClients) {
        const sheets = await new Promise((res, rej) => {
            db.all(`SELECT service, folder_id, sheet_id FROM service_sheets WHERE client_id = ?`, [c.client_id], (e, r) => e ? rej(e) : res(r));
        });

        const missingSheets = sheets.filter(s => !s.sheet_id || s.sheet_id === '');
        
        console.log(`\n${missingSheets.length === 0 ? '✅' : '⚠️'} ${c.nama}`);
        console.log(`   Services configured: ${sheets.length}`);
        
        if (missingSheets.length > 0) {
            console.log(`   Missing sheets (${missingSheets.length}):`);
            for (const s of missingSheets) {
                console.log(`   ❌ ${s.service}`);
            }
        }
    }

    // 3. Summary
    console.log('\n\n📋 STEP 3: ACTION REQUIRED');
    console.log('-'.repeat(40));

    const needsWpCreds = allClients.filter(c => 
        !c.platform_credentials || 
        c.platform_credentials === '' || 
        c.platform_credentials === '{}' ||
        c.platform_credentials.length < 10
    );

    if (needsWpCreds.length > 0) {
        console.log('\n🔴 WORDPRESS CREDENTIALS MISSING:');
        for (const c of needsWpCreds) {
            console.log(`   - ${c.nama} (${c.domain})`);
        }
        console.log('\n📝 Please provide WordPress admin login:');
        console.log('   1. WordPress admin URL (https://domain.com/wp-admin)');
        console.log('   2. Username');
        console.log('   3. App Password (WordPress > Profile > App Passwords)');
    }

    // Check GOOGLE_DRIVE_FOLDER_ID
    const rootFolder = process.env.GOOGLE_DRIVE_FOLDER_ID;
    console.log('\n\n📋 STEP 4: GOOGLE DRIVE ROOT FOLDER');
    console.log('-'.repeat(40));
    
    if (!rootFolder) {
        console.log('❌ GOOGLE_DRIVE_FOLDER_ID not set in .env');
        console.log('   Service account cannot create folders/sheets');
        console.log('   Action: Set GOOGLE_DRIVE_FOLDER_ID in /root/.openclaw/workspace/.env');
    } else {
        console.log(`✅ GOOGLE_DRIVE_FOLDER_ID: ${rootFolder}`);
    }

    console.log('\n\n' + '='.repeat(60));
    console.log('[FIX-MISSING] Audit complete');
    console.log('='.repeat(60));

    db.close();
}

// Add array helper for Promise.all
Array.prototype.all = function(fn) { return Promise.all(this.map(fn)); };

main().catch(e => {
    console.error('[FIX-MISSING] Error:', e.message);
    process.exit(1);
});
