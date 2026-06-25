#!/usr/bin/env node
/**
 * google-ads-token-refresh.js
 * Refresh Google Ads OAuth Token - PERMANENT SOLUTION
 * 
 * Masukan refresh token lama, dapat token baru yang juga permanent
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const CONFIG = {
    clientId: process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET',
    refreshToken: '', // dari .env
};

function refreshToken(refreshToken) {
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
                    const result = JSON.parse(data);
                    if (result.error) {
                        reject(new Error(result.error_description || result.error));
                    } else {
                        resolve(result);
                    }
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

function saveRefreshToken(newRefreshToken) {
    const envPath = '/root/.openclaw/workspace/.env';
    let content = fs.readFileSync(envPath, 'utf8');
    
    // Replace refresh token
    if (content.includes('GOOGLE_ADS_REFRESH_TOKEN=')) {
        content = content.replace(
            /GOOGLE_ADS_REFRESH_TOKEN=[^\n]*/,
            `GOOGLE_ADS_REFRESH_TOKEN=${newRefreshToken}`
        );
    }
    
    fs.writeFileSync(envPath, content);
    console.log('✅ Refresh token saved to .env');
}

async function testWithGoogleAds(accessToken) {
    // Test dengan get customer
    return new Promise((resolve, reject) => {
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
                    resolve(result);
                } catch (e) {
                    resolve({ raw: data.substring(0, 500) });
                }
            });
        });
        req.on('error', e => resolve({ error: e.message }));
        req.write(JSON.stringify({}));
        req.end();
    });
}

async function main() {
    console.log('='.repeat(60));
    console.log('GOOGLE ADS TOKEN REFRESH');
    console.log('='.repeat(60));
    
    // Get refresh token from .env
    const envPath = '/root/.openclaw/workspace/.env';
    const envContent = fs.readFileSync(envPath, 'utf8');
    const match = envContent.match(/GOOGLE_ADS_REFRESH_TOKEN=([^\n]+)/);
    
    if (!match) {
        console.log('❌ No refresh token found in .env');
        console.log('Need to generate new one via OAuth flow');
        return;
    }
    
    const currentToken = match[1];
    console.log('\n📋 Current refresh token:', currentToken.substring(0, 30) + '...');
    
    console.log('\n🔄 Refreshing token...');
    
    try {
        const result = await refreshToken(currentToken);
        
        console.log('✅ Token refreshed!');
        console.log('   Access token:', result.access_token.substring(0, 30) + '...');
        console.log('   Expires in:', Math.floor(result.expires_in / 3600), 'hours');
        
        if (result.refresh_token) {
            console.log('\n🔄 New refresh token received!');
            console.log('   This is a NEW permanent refresh token');
            console.log('   Saving...');
            saveRefreshToken(result.refresh_token);
        } else {
            console.log('\n✅ Same refresh token (still valid)');
        }
        
        // Test connection
        console.log('\n🧪 Testing API connection...');
        const testResult = await testWithGoogleAds(result.access_token);
        console.log('   API Response:', JSON.stringify(testResult).substring(0, 200));
        
        console.log('\n' + '='.repeat(60));
        console.log('✅ TOKEN REFRESH SUCCESS!');
        console.log('='.repeat(60));
        
    } catch (e) {
        console.log('\n❌ Refresh failed:', e.message);
        console.log('\n💡 SOLUSI: Generate new OAuth token');
        console.log('   1. Buka: https://accounts.google.com/o/oauth2/v2/auth');
        console.log('   2.with params:');
        console.log('      - client_id:', CONFIG.clientId);
        console.log('      - scope: https://www.googleapis.com/auth/adwords');
        console.log('      - access_type: offline');
        console.log('      - prompt: consent');
    }
}

main();
