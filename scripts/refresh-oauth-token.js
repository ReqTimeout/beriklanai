/**
 * refresh-oauth-token.js
 * 
 * Generates a new OAuth refresh token for Google Drive access.
 * This script will:
 * 1. Generate an authorization URL
 * 2. User visits URL and authorizes
 * 3. User provides the authorization code
 * 4. Script exchanges it for refresh token
 * 5. Saves new token to .env
 * 
 * Usage: node scripts/refresh-oauth-token.js
 */

'use strict';
require('dotenv').config();
const https = require('https');
const fs = require('fs');
const readline = require('readline');

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REDIRECT_URI = 'http://localhost:3000/oauth/callback';

// If you need a NEW client ID/secret, create via:
// https://console.cloud.google.com/apis/credentials

async function main() {
    console.log('\n🔑 GOOGLE OAUTH TOKEN REFRESH');
    console.log('================================\n');
    
    if (!CLIENT_ID || !CLIENT_SECRET) {
        console.log('❌ Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env');
        console.log('\nGet credentials from: https://console.cloud.google.com/apis/credentials');
        console.log('1. Create OAuth 2.0 Client ID (Desktop app or Web application)');
        console.log('2. Add redirect URI: http://localhost:3000/oauth/callback');
        console.log('3. Update .env with new client ID and secret\n');
        process.exit(1);
    }
    
    // Generate auth URL
    const scope = encodeURIComponent('https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets');
    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
        `client_id=${CLIENT_ID}` +
        `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
        `&response_type=code` +
        `&scope=${scope}` +
        `&access_type=offline` +
        `&prompt=consent`;
    
    console.log('📋 Step 1: Open this URL in your browser:\n');
    console.log(authUrl);
    console.log('\n');
    
    // Ask for auth code
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });
    
    const authCode = await new Promise((resolve) => {
        rl.question('📝 Paste the authorization code here: ', resolve);
    });
    rl.close();
    
    if (!authCode || authCode.trim().length === 0) {
        console.log('❌ No authorization code provided');
        process.exit(1);
    }
    
    console.log('\n🔄 Exchanging code for tokens...\n');
    
    // Exchange code for tokens
    const tokenData = await exchangeCodeForTokens(authCode.trim());
    
    if (tokenData.refresh_token) {
        console.log('✅ SUCCESS! Got new refresh token\n');
        
        // Save to .env
        updateEnvFile(tokenData.refresh_token);
        
        console.log('📁 Token saved to .env');
        console.log('🔑 Refresh token: ' + tokenData.refresh_token.slice(0, 20) + '...\n');
        
        // Test the new token
        console.log('🧪 Testing new token...');
        const testResult = await testRefreshToken(tokenData.refresh_token);
        
        if (testResult.success) {
            console.log('✅ Token works! Drive upload should now work.\n');
        } else {
            console.log('❌ Token test failed: ' + testResult.error + '\n');
        }
        
    } else {
        console.log('❌ Failed to get refresh token');
        console.log('Response:', JSON.stringify(tokenData, null, 2));
    }
}

function exchangeCodeForTokens(code) {
    return new Promise((resolve, reject) => {
        const postData = JSON.stringify({
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            code: code,
            grant_type: 'authorization_code',
            redirect_uri: REDIRECT_URI,
        });
        
        const options = {
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData),
            }
        };
        
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    resolve(result);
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

function updateEnvFile(newRefreshToken) {
    const envPath = '/root/.openclaw/workspace/.env';
    let content = fs.readFileSync(envPath, 'utf8');
    
    // Update or add GOOGLE_REFRESH_TOKEN
    if (content.includes('GOOGLE_REFRESH_TOKEN=')) {
        content = content.replace(/GOOGLE_REFRESH_TOKEN=.*/, `GOOGLE_REFRESH_TOKEN=${newRefreshToken}`);
    } else {
        content += `\nGOOGLE_REFRESH_TOKEN=${newRefreshToken}`;
    }
    
    fs.writeFileSync(envPath, content);
    console.log('📝 Updated .env with new GOOGLE_REFRESH_TOKEN');
}

async function testRefreshToken(refreshToken) {
    return new Promise((resolve) => {
        const postData = JSON.stringify({
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
        });
        
        const options = {
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData),
            }
        };
        
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    if (result.access_token) {
                        resolve({ success: true, access_token: result.access_token });
                    } else {
                        resolve({ success: false, error: result.error_description || result.error });
                    }
                } catch (e) {
                    resolve({ success: false, error: e.message });
                }
            });
        });
        
        req.on('error', (e) => resolve({ success: false, error: e.message }));
        req.write(postData);
        req.end();
    });
}

main().catch(console.error);