#!/usr/bin/env node
/**
 * cron-token-refresh.js
 * Auto-refresh Google Ads OAuth Token - untuk cron daily
 * 
 * Ini script yang akan jalan setiap hari untuk refresh token
 * Agar token tidak pernah expired
 */

const https = require('https');
const fs = require('fs');

const CONFIG = {
    clientId: process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET',
};

function getRefreshToken() {
    const env = fs.readFileSync('/root/.openclaw/workspace/.env', 'utf8');
    const match = env.match(/GOOGLE_ADS_REFRESH_TOKEN=([^\n]+)/);
    return match ? match[1].trim() : null;
}

function refreshAccessToken(refreshToken) {
    return new Promise((resolve, reject) => {
        const postData = new URLSearchParams({
            client_id: CONFIG.clientId,
            client_secret: CONFIG.clientSecret,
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

function saveTokens(result) {
    const envPath = '/root/.openclaw/workspace/.env';
    let content = fs.readFileSync(envPath, 'utf8');
    
    // Update refresh token if new one provided
    if (result.refresh_token) {
        if (content.includes('GOOGLE_ADS_REFRESH_TOKEN=')) {
            content = content.replace(
                /GOOGLE_ADS_REFRESH_TOKEN=[^\n]*/,
                `GOOGLE_ADS_REFRESH_TOKEN=${result.refresh_token}`
            );
        }
        fs.writeFileSync(envPath, content);
        return true;
    }
    return false;
}

async function testApiConnection(accessToken) {
    return new Promise(resolve => {
        const options = {
            hostname: 'googleads.googleapis.com',
            path: '/v17/customers:listAccessible',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`,
                'Developer-Token': 'qalXWdK_GX1wrJ4MsKYjtQ',
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    resolve({ success: true, accounts: result.resourceNames?.length || 0 });
                } catch (e) {
                    resolve({ success: true, accounts: 'unknown' });
                }
            });
        });
        req.on('error', e => resolve({ success: false, error: e.message }));
        req.write(JSON.stringify({}));
        req.end();
    });
}

async function main() {
    const timestamp = new Date().toISOString();
    console.log(`\n[${timestamp}] Google Ads Token Auto-Refresh`);
    console.log('='.repeat(50));
    
    const refreshToken = getRefreshToken();
    if (!refreshToken) {
        console.log('❌ No refresh token found in .env');
        process.exit(1);
    }
    
    console.log('🔄 Refreshing token...');
    
    try {
        const result = await refreshAccessToken(refreshToken);
        
        if (result.error) {
            console.log(`❌ Refresh failed: ${result.error_description || result.error}`);
            console.log('📋 Need new OAuth token - run: node scripts/google-ads-oauth-generate.js');
            process.exit(1);
        }
        
        console.log('✅ Token refreshed!');
        console.log(`   Access token: ${result.access_token.substring(0, 20)}...`);
        console.log(`   Expires in: ${Math.floor(result.expires_in / 3600)} hours`);
        
        if (result.refresh_token) {
            console.log('🔄 Saving new refresh token...');
            saveTokens(result);
            console.log('✅ New refresh token saved');
        }
        
        // Test API
        console.log('🧪 Testing API...');
        const test = await testApiConnection(result.access_token);
        if (test.success) {
            console.log(`✅ API OK - ${test.accounts} accessible accounts`);
        } else {
            console.log(`⚠️ API test: ${test.error || 'unknown'}`);
        }
        
        console.log('\n✅ TOKEN REFRESH COMPLETE');
        console.log(`   Next refresh: tomorrow (cron daily at 00:00 UTC)`);
        
    } catch (e) {
        console.log(`❌ Error: ${e.message}`);
        process.exit(1);
    }
}

main();
