#!/usr/bin/env node
/**
 * google-ads-oauth-generate.js
 * Generate Google Ads OAuth URL - untuk dapat refresh token PERMANEN
 * 
 * Langkah:
 * 1. Buka URL yang digenerate
 * 2. Login dengan Google account yang punya MCC
 * 3. Copy code dari redirect URL
 * 4. Paste di terminal
 */

const https = require('https');
const readline = require('readline');
const fs = require('fs');

const CONFIG = {
    clientId: process.env.GOOGLE_CLIENT_ID || 'YOUR_CLIENT_ID',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || 'YOUR_CLIENT_SECRET',
    redirectUri: 'urn:ietf:wg:oauth:2.0:oob', // Better for CLI
};

const SCOPES = [
    'https://www.googleapis.com/auth/adwords',
    'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

function generateAuthUrl() {
    const params = new URLSearchParams({
        client_id: CONFIG.clientId,
        redirect_uri: CONFIG.redirectUri,
        response_type: 'code',
        scope: SCOPES,
        access_type: 'offline',
        prompt: 'consent',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function exchangeCode(code) {
    return new Promise((resolve, reject) => {
        const postData = new URLSearchParams({
            client_id: CONFIG.clientId,
            client_secret: CONFIG.clientSecret,
            redirect_uri: CONFIG.redirectUri,
            code: code,
            grant_type: 'authorization_code',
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

function saveToken(token) {
    const envPath = '/root/.openclaw/workspace/.env';
    let content = fs.readFileSync(envPath, 'utf8');
    
    if (content.includes('GOOGLE_ADS_REFRESH_TOKEN=')) {
        content = content.replace(
            /GOOGLE_ADS_REFRESH_TOKEN=[^\n]*/,
            `GOOGLE_ADS_REFRESH_TOKEN=${token}`
        );
    } else {
        content += `\nGOOGLE_ADS_REFRESH_TOKEN=${token}`;
    }
    
    fs.writeFileSync(envPath, content);
    console.log('\n✅ Token saved to .env');
}

function prompt(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => {
        rl.question(question, answer => { rl.close(); resolve(answer); });
    });
}

async function main() {
    console.log('='.repeat(60));
    console.log('GOOGLE ADS OAUTH - NEW TOKEN GENERATOR');
    console.log('='.repeat(60));
    console.log('\n📋 MCC Account: 8321978664 (Beriklan)');
    console.log('   Clients: Best Property, ForYouTrip, ForYourTrip');
    console.log('');
    
    // Generate URL
    const authUrl = generateAuthUrl();
    
    console.log('📋 STEP 1: Buka URL ini di browser:');
    console.log('');
    console.log(authUrl);
    console.log('');
    
    // Save URL to file
    fs.writeFileSync('/tmp/google_ads_oauth_url.txt', authUrl);
    console.log('💾 URL saved to: /tmp/google_ads_oauth_url.txt');
    console.log('');
    
    console.log('📋 STEP 2: Setelah login dan authorize,');
    console.log('   Kamu akan dapat code seperti:');
    console.log('   XxXxXxXxXxXxXxXxXxXxXxXxXxXxXxXxXxXxXx');
    console.log('');
    
    const code = await prompt('📋 STEP 3: Paste code di atas: ');
    
    if (!code || code.length < 10) {
        console.log('❌ Invalid code');
        return;
    }
    
    console.log('\n🔄 STEP 4: Exchanging code for tokens...');
    
    try {
        const result = await exchangeCode(code.trim());
        
        if (result.error) {
            console.log('❌ Error:', result.error_description || result.error);
            return;
        }
        
        console.log('\n✅ SUCCESS!');
        console.log('   Access token:', result.access_token.substring(0, 20) + '...');
        console.log('   Expires in:', Math.floor(result.expires_in / 3600), 'hours');
        
        if (result.refresh_token) {
            console.log('\n🔐 REFRESH TOKEN (save this!):');
            console.log('   ', result.refresh_token);
            console.log('');
            saveToken(result.refresh_token);
        } else {
            console.log('\n⚠️ No refresh token (check "offline" and "consent")');
        }
        
        console.log('\n' + '='.repeat(60));
        console.log('✅ GOOGLE ADS OAUTH SETUP COMPLETE!');
        console.log('='.repeat(60));
        
    } catch (e) {
        console.log('❌ Exchange failed:', e.message);
    }
}

main();
