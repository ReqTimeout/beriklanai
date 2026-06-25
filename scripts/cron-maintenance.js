#!/usr/bin/env node
/**
 * cron-maintenance.js
 * Unified cron scheduler untuk OpenClaw Agency OS
 * 
 * Tasks:
 * 1. Auto-refresh Google Ads token (daily)
 * 2. Auto-map new campaigns from MCC (hourly)
 * 3. Check/update PT Lisaboy sheets (daily)
 */

const https = require('https');
const fs = require('fs');
const { execSync } = require('child_process');
const { jobStarted, jobCompleted } = require('./middleware/notify');

// ============ CONFIG ============
const CONFIG = {
    logPath: '/root/.openclaw/workspace/logs/cron-maintenance.log',
    dbPath: '/root/.openclaw/workspace/agency.db',
    envPath: '/root/.openclaw/workspace/.env',
    googleAds: {
        clientId: process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID',
        clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET',
        developerToken: 'qalXWdK_GX1wrJ4MsKYjtQ',
    }
};

// ============ LOGGING ============
function log(msg, level = 'INFO') {
    const ts = new Date().toISOString();
    const line = `[${ts}] [${level}] ${msg}`;
    console.log(line);
    
    // Write to log file
    try {
        fs.appendFileSync(CONFIG.logPath, line + '\n');
    } catch(e) {}
}

// ============ TOKEN REFRESH ============
async function refreshGoogleAdsToken() {
    log('=== Google Ads Token Refresh ===');
    
    // Get refresh token from .env
    const envContent = fs.readFileSync(CONFIG.envPath, 'utf8');
    const match = envContent.match(/GOOGLE_ADS_REFRESH_TOKEN=([^\n]+)/);
    const refreshToken = match ? match[1].trim() : null;
    
    if (!refreshToken) {
        log('No refresh token found!', 'ERROR');
        return { ok: false, reason: 'No refresh token found' };
    }
    
    return new Promise((resolve) => {
        const postData = new URLSearchParams({
            client_id: CONFIG.googleAds.clientId,
            client_secret: CONFIG.googleAds.clientSecret,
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
                    const result = JSON.parse(data);
                    if (result.error) {
                        log(`Token refresh failed: ${result.error_description}`, 'ERROR');
                        resolve({ ok: false, reason: result.error_description || result.error || 'Token refresh failed' });
                    } else {
                        log(`Token refreshed: ${result.access_token.substring(0, 20)}...`);
                        
                        // Save new refresh token if provided
                        if (result.refresh_token) {
                            let env = fs.readFileSync(CONFIG.envPath, 'utf8');
                            env = env.replace(/GOOGLE_ADS_REFRESH_TOKEN=[^\n]*/, 
                                `GOOGLE_ADS_REFRESH_TOKEN=${result.refresh_token}`);
                            fs.writeFileSync(CONFIG.envPath, env);
                            log('New refresh token saved');
                        }
                        resolve({ ok: true });
                    }
                } catch (e) {
                    log(`Parse error: ${e.message}`, 'ERROR');
                    resolve({ ok: false, reason: `Parse error: ${e.message}` });
                }
            });
        });
        req.on('error', e => {
            log(`Request error: ${e.message}`, 'ERROR');
            resolve({ ok: false, reason: `Request error: ${e.message}` });
        });
        req.write(postData);
        req.end();
    });
}

// ============ CAMPAIGN AUTO-MAPPING ============
async function autoMapCampaigns() {
    log('=== Campaign Auto-Mapping ===');
    
    try {
        // Load dependencies
        process.chdir('/root/.openclaw/workspace');
        require('dotenv').config({ override: true });
        
        const { GoogleAdsApi } = require('./middleware/skill-bridge');
        const fs = require('fs');
        const path = require('path');
        const dbPath = '/root/.openclaw/workspace/agency.db';
        
        const adsApi = new GoogleAdsApi();
        
        // Load domain mapping
        const mappingPath = '/root/.openclaw/workspace/config/domain-mapping.json';
        const mapping = JSON.parse(fs.readFileSync(mappingPath, 'utf8'));
        
        // Get MCC customer ID
        const mccId = mapping.ads_shared_account?.customer_id || '8321978664';
        const loginId = mapping.ads_shared_account?.login_customer_id || '9678844213';
        
        log(`Fetching campaigns from MCC: ${mccId}`);
        
        // Query campaigns
        const query = `
            SELECT campaign.id, campaign.name, campaign.status
            FROM campaign
            WHERE campaign.status != 'REMOVED'
        `;
        
        const result = await adsApi.query(mccId, query, { loginCustomerId: loginId });
        const campaigns = result.results || [];
        
        log(`Found ${campaigns.length} campaigns`);
        
        // Get patterns
        const patterns = {};
        for (const [domain, data] of Object.entries(mapping.domains || {})) {
            if (data.services?.includes('google-ads') && data.ads) {
                patterns[data.client_id] = {
                    nama: data.nama,
                    prefixes: data.ads.campaign_prefixes || []
                };
            }
        }
        
        // Map and save
        let mapped = 0;
        const Database = require('better-sqlite3');
        const db = new Database(dbPath);
        
        for (const row of campaigns) {
            const name = row.campaign.name;
            const id = row.campaign.id;
            
            // Match
            let matched = false;
            for (const [clientId, config] of Object.entries(patterns)) {
                for (const prefix of config.prefixes) {
                    if (name.toLowerCase().includes(prefix.toLowerCase())) {
                        db.prepare(`
                            INSERT OR REPLACE INTO campaign_domain_mapping 
                            (client_id, campaign_id, campaign_name, customer_id, last_updated)
                            VALUES (?, ?, ?, ?, datetime('now'))
                        `).run(clientId, id, name, mccId);
                        log(`Mapped: ${name} → ${config.nama}`);
                        mapped++;
                        matched = true;
                        break;
                    }
                }
                if (matched) break;
            }
        }
        
        db.close();
        log(`Auto-mapping complete: ${mapped} campaigns mapped`);
        return { ok: true };
        
    } catch (e) {
        log(`Auto-map error: ${e.message}`, 'ERROR');
        return { ok: false, reason: `Auto-map error: ${e.message}` };
    }
}

// ============ PT LISABOY SHEETS ============
async function checkPTLisaboySheets() {
    log('=== PT Lisaboy Sheets Check ===');
    
    try {
        const Database = require('better-sqlite3');
        const db = new Database(CONFIG.dbPath);
        
        // Check client
        const client = db.prepare(`
            SELECT client_id, nama, domain, sheet_id, drive_ads_id, drive_seo_id, drive_meta_id
            FROM clients WHERE nama LIKE '%Lisaboy%'
        `).get();
        
        if (!client) {
            log('PT Lisaboy client not found in database', 'WARN');
            db.close();
            return { ok: false, reason: 'PT Lisaboy client not found in database' };
        }
        
        log(`Client: ${client.nama} (${client.domain})`);
        
        // Check service_sheets
        const sheets = db.prepare(`
            SELECT service, sheet_id, folder_id FROM service_sheets WHERE client_id = ?
        `).all(client.client_id);
        
        if (sheets.length === 0) {
            log('PT Lisaboy: No service sheets configured!', 'WARN');
            log('Need to create Google Sheets for PT Lisaboy', 'WARN');
        } else {
            log(`PT Lisaboy: ${sheets.length} sheet(s) found:`);
            sheets.forEach(s => log(`  - ${s.service}: ${s.sheet_id}`));
        }
        
        // Check if sheets actually exist (verify via API)
        log('\nVerifying sheets exist in Google Drive...');
        
        const envContent = fs.readFileSync(CONFIG.envPath, 'utf8');
        const tokens = envContent.match(/GOOGLE_DRIVE_REFRESH_TOKEN=([^\n]+)/g);
        if (tokens && tokens.length > 0) {
            const token = tokens[tokens.length - 1].split('=')[1].trim();
            
            // Get access token
            const accessToken = await getDriveAccessToken(token);
            if (accessToken) {
                for (const sheet of sheets) {
                    if (sheet.sheet_id) {
                        const exists = await checkSheetExists(accessToken, sheet.sheet_id);
                        log(`  ${sheet.service}: ${exists ? '✅ OK' : '❌ MISSING'}`);
                    }
                }
            }
        }
        
        db.close();
        return { ok: true };
    } catch(e) {
        log(`PT Lisaboy check error: ${e.message}`, 'ERROR');
        return { ok: false, reason: `PT Lisaboy check error: ${e.message}` };
    }
}

async function getDriveAccessToken(refreshToken) {
    return new Promise((resolve) => {
        const postData = new URLSearchParams({
            client_id: process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID',
            client_secret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET',
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
        }).toString();
        
        const req = https.request({
            hostname: 'oauth2.googleapis.com', path: '/token', method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(postData) }
        }, res => { let d=''; res.on('data', c=>d+=c); res.on('end', () => resolve(JSON.parse(d).access_token)); });
        req.write(postData); req.end();
    });
}

async function checkSheetExists(accessToken, sheetId) {
    return new Promise((resolve) => {
        const req = https.request({
            hostname: 'www.googleapis.com',
            path: `/drive/v3/files/${sheetId}?fields=id,name,mimeType`,
            method: 'GET',
            headers: { 'Authorization': 'Bearer ' + accessToken }
        }, res => {
            let d=''; res.on('data', c=>d+=c); 
            res.on('end', () => {
                try {
                    const data = JSON.parse(d);
                    resolve(!data.error && data.mimeType === 'application/vnd.google-apps.spreadsheet');
                } catch(e) { resolve(false); }
            });
        });
        req.on('error', () => resolve(false));
        req.end();
    });
}

// ============ MAIN ============
async function main() {
    const args = process.argv.slice(2);
    const task = args[0] || 'all';
    const failures = [];
    
    await jobStarted('SYSTEM', 'System');
    log(`Starting cron maintenance task: ${task}`);
    log('='.repeat(50));
    
    switch(task) {
        case 'token-refresh': {
            const result = await refreshGoogleAdsToken();
            if (!result?.ok) failures.push(`token-refresh: ${result?.reason || 'failed'}`);
            break;
        }
            
        case 'auto-map': {
            const result = await autoMapCampaigns();
            if (!result?.ok) failures.push(`auto-map: ${result?.reason || 'failed'}`);
            break;
        }
            
        case 'ptlisaboy-sheets': {
            const result = await checkPTLisaboySheets();
            if (!result?.ok) failures.push(`ptlisaboy-sheets: ${result?.reason || 'failed'}`);
            break;
        }
            
        case 'all':
        default: {
            const tokenResult = await refreshGoogleAdsToken();
            if (!tokenResult?.ok) failures.push(`token-refresh: ${tokenResult?.reason || 'failed'}`);
            log('');
            const autoMapResult = await autoMapCampaigns();
            if (!autoMapResult?.ok) failures.push(`auto-map: ${autoMapResult?.reason || 'failed'}`);
            log('');
            const ptlisaboyResult = await checkPTLisaboySheets();
            if (!ptlisaboyResult?.ok) failures.push(`ptlisaboy-sheets: ${ptlisaboyResult?.reason || 'failed'}`);
            break;
        }
    }

    if (failures.length) {
        const summary = failures.join('; ');
        log(`Cron maintenance failed: ${summary}`, 'ERROR');
        await jobCompleted('SYSTEM', 'System', `Failed: ${summary}`);
        process.exitCode = 1;
        return;
    }
    
    log('Cron maintenance complete');
    await jobCompleted('SYSTEM', 'System', `Task: ${task}`);
}

main().catch(console.error);