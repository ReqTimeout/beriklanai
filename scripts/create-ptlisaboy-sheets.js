#!/usr/bin/env node
/**
 * create-ptlisaboy-sheets.js
 * Create Google Sheets untuk PT Lisaboy Gaya Cantika
 * 
 * Sheets yang diperlukan:
 * - SEO Report (sheet_id: drive_seo_id)
 * - Google Ads Report (sheet_id: drive_ads_id)
 * - Meta Ads Report (drive_meta_id)
 * - Analytics Report (drive_analytics_id)
 */

const https = require('https');
const fs = require('fs');

// ============ CONFIG ============
const DB_PATH = '/root/.openclaw/workspace/agency.db';
const CLIENT_ID = 'client_1776762113649'; // PT Lisaboy

const GOOGLE_CONFIG = {
    clientId: process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET',
};

// Get all tokens
const envContent = fs.readFileSync('/root/.openclaw/workspace/.env', 'utf8');

function getRefreshToken(key) {
    const regex = new RegExp(`${key}=([^\n]+)`);
    const match = envContent.match(regex);
    return match ? match[1].trim() : null;
}

// Use second token (for creating new sheets)
const driveTokens = envContent.match(/GOOGLE_DRIVE_REFRESH_TOKEN=([^\n]+)/g);
console.log('Found', driveTokens ? driveTokens.length : 0, 'Drive tokens');

const GOOGLE_DRIVE_REFRESH_TOKEN = getRefreshToken('GOOGLE_DRIVE_REFRESH_TOKEN');
console.log('Primary token:', GOOGLE_DRIVE_REFRESH_TOKEN?.substring(0, 20) + '...');

const CLIENT_EMAIL = 'nexus-bot@quiet-branch-477913-f4.iam.gserviceaccount.com';

// Folder ID for PT Lisaboy (from existing)
const PT_LISABOY_FOLDER = '1BANNNwn9W_1MTiKUAZ8cRdkaUg0iriOs';

// ============ AUTH ============
async function refreshAccessToken(refreshToken) {
    return new Promise((resolve, reject) => {
        const postData = new URLSearchParams({
            client_id: GOOGLE_CONFIG.clientId,
            client_secret: GOOGLE_CONFIG.clientSecret,
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
        }).toString();

        const options = {
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Content-Length': Buffer.byteLength(postData),
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(e);
                }
            });
        });
        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

// ============ GOOGLE DRIVE API ============
async function callDriveAPI(accessToken, method, path, body = null) {
    return new Promise((resolve, reject) => {
        const postData = body ? JSON.stringify(body) : '';

        const options = {
            hostname: 'www.googleapis.com',
            path: `/drive/v3/${path}`,
            method: method,
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData),
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    resolve({ raw: data.substring(0, 500) });
                }
            });
        });
        req.on('error', e => resolve({ error: e.message }));
        if (postData) req.write(postData);
        req.end();
    });
}

async function createSpreadsheet(accessToken, title, parentId) {
    return new Promise((resolve, reject) => {
        const postData = JSON.stringify({
            name: title,
            mimeType: 'application/vnd.google-apps.spreadsheet',
            parents: [parentId],
        });

        const options = {
            hostname: 'www.googleapis.com',
            path: '/drive/v3/files',
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData),
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(e);
                }
            });
        });
        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

async function addSheetTab(accessToken, spreadsheetId, title) {
    return new Promise((resolve, reject) => {
        // First get the spreadsheet to find the sheet ID
        const getOptions = {
            hostname: 'sheets.googleapis.com',
            path: `/v4/spreadsheets/${spreadsheetId}`,
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
            },
        };

        https.get(getOptions, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', async () => {
                try {
                    const spreadsheet = JSON.parse(data);
                    
                    // Add new sheet via batchUpdate
                    const addData = JSON.stringify({
                        requests: [{
                            addSheet: {
                                properties: {
                                    title: title,
                                    index: 0,
                                }
                            }
                        }]
                    });

                    const addOptions = {
                        hostname: 'sheets.googleapis.com',
                        path: `/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${accessToken}`,
                            'Content-Type': 'application/json',
                            'Content-Length': Buffer.byteLength(addData),
                        },
                    };

                    const req = https.request(addOptions, res2 => {
                        let data2 = '';
                        res2.on('data', chunk => data2 += chunk);
                        res2.on('end', () => {
                            try {
                                resolve(JSON.parse(data2));
                            } catch (e) {
                                resolve({ raw: data2.substring(0, 500) });
                            }
                        });
                    });
                    req.on('error', reject);
                    req.write(addData);
                    req.end();
                } catch (e) {
                    reject(e);
                }
            });
        }).on('error', reject);
    });
}

// ============ MAIN ============
async function main() {
    console.log('=== PT Lisaboy Sheets Creator ===\n');

    // Get access token
    console.log('1. Getting access token...');
    let accessToken;
    
    try {
        // Try first token
        const result1 = await refreshAccessToken(GOOGLE_DRIVE_REFRESH_TOKEN);
        if (result1.access_token) {
            accessToken = result1.access_token;
            console.log('   ✅ Using primary token');
        }
    } catch(e) {
        console.log('   ❌ Primary token failed:', e.message);
    }

    if (!accessToken) {
        console.log('❌ Cannot get access token');
        process.exit(1);
    }

    // List existing files in PT Lisaboy folder
    console.log('\n2. Checking existing files in folder...');
    const existing = await callDriveAPI(accessToken, 'GET', 
        `files?q='${PT_LISABOY_FOLDER}'+in+parents+and+trashed=false&fields=files(id,name,mimeType)`);

    if (existing.files) {
        console.log(`   Found ${existing.files.length} existing files:`);
        existing.files.forEach(f => console.log(`   - ${f.name} (${f.id})`));
    }

    // Create missing sheets
    const sheetsToCreate = [
        { name: 'PT Lisaboy - SEO Report', service: 'seo' },
        { name: 'PT Lisaboy - Google Ads Report', service: 'google_ads' },
        { name: 'PT Lisaboy - Meta Ads Report', service: 'meta_ads' },
    ];

    console.log('\n3. Creating missing sheets...');
    
    const createdSheets = [];
    
    for (const sheet of sheetsToCreate) {
        // Check if already exists
        const exists = existing.files?.find(f => f.name === sheet.name);
        
        if (exists) {
            console.log(`   ✅ ${sheet.name} already exists (${exists.id})`);
            createdSheets.push({ ...sheet, id: exists.id, action: 'existing' });
        } else {
            console.log(`   🔄 Creating ${sheet.name}...`);
            try {
                const result = await createSpreadsheet(accessToken, sheet.name, PT_LISABOY_FOLDER);
                
                if (result.id) {
                    console.log(`   ✅ Created: ${result.id}`);
                    createdSheets.push({ ...sheet, id: result.id, action: 'created' });
                    
                    // Add default tab
                    await addSheetTab(accessToken, result.id, 'Summary');
                } else {
                    console.log(`   ❌ Failed: ${result.error?.message || JSON.stringify(result)}`);
                }
            } catch(e) {
                console.log(`   ❌ Error: ${e.message}`);
            }
        }
    }

    // Update database
    console.log('\n4. Updating database...');
    const sqlite3 = require('sqlite3').verbose();
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    for (const sheet of createdSheets) {
        let column;
        switch(sheet.service) {
            case 'seo': column = 'drive_seo_id'; break;
            case 'google_ads': column = 'drive_ads_id'; break;
            case 'meta_ads': column = 'drive_meta_id'; break;
            case 'analytics': column = 'drive_analytics_id'; break;
        }
        
        if (column) {
            db.run(`UPDATE clients SET ${column} = ? WHERE client_id = ?`, 
                [sheet.id, CLIENT_ID], (err) => {
                if (err) {
                    console.log(`   ❌ DB update failed for ${column}:`, err.message);
                } else {
                    console.log(`   ✅ Updated ${column}: ${sheet.id} (${sheet.action})`);
                }
            });
        }
    }

    // Also insert into service_sheets
    for (const sheet of createdSheets) {
        db.run(`INSERT OR REPLACE INTO service_sheets (client_id, service, sheet_id, folder_id) VALUES (?, ?, ?, ?)`,
            [CLIENT_ID, sheet.service, sheet.id, PT_LISABOY_FOLDER], (err) => {
            if (err) {
                console.log(`   ⚠️ service_sheets insert failed:`, err.message);
            }
        });
    }

    setTimeout(() => {
        db.close();
        console.log('\n✅ Done!');
        console.log('\nCreated sheets:');
        createdSheets.forEach(s => console.log(`  - ${s.name}: ${s.id}`));
    }, 1000);
}

main().catch(console.error);