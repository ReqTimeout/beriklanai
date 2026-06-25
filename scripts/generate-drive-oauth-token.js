#!/usr/bin/env node
/**
 * Generate OAuth Token with Drive Scope
 * 
 * Run: node generate-drive-oauth-token.js
 * 
 * This script generates a new refresh token with Drive scope by:
 * 1. Opening OAuth consent URL in browser
 * 2. Getting the authorization code
 * 3. Exchanging it for tokens
 * 
 * OAuth Client: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET from .env
 */

require('dotenv').config();
const http = require('http');
const url = require('url');
const https = require('https');
const { execSync } = require('child_process');

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_ADS_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || process.env.GOOGLE_ADS_CLIENT_SECRET;
const REDIRECT_URI = 'http://localhost:18790/oauth/callback';

const SCOPES = [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/analytics.readonly',
    'openid',
    'email',
    'profile'
].join(' ');

function buildAuthUrl() {
    const params = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        response_type: 'code',
        scope: SCOPES,
        access_type: 'offline',
        prompt: 'consent'
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function exchangeCode(code) {
    return new Promise((resolve, reject) => {
        const body = new URLSearchParams({
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            code,
            grant_type: 'authorization_code',
            redirect_uri: REDIRECT_URI
        }).toString();

        const req = https.request({
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Content-Length': Buffer.byteLength(body)
            }
        }, res => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try { resolve(JSON.parse(data)); }
                catch(e) { reject(new Error('Failed to parse token response')); }
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

function startCallbackServer() {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const query = new URL(req.url, `http://localhost:${server.address().port}`).searchParams;
            const code = query.get('code');
            const error = query.get('error');

            if (error) {
                res.writeHead(400, { 'Content-Type': 'text/html' });
                res.end('<h1>Error</h1><p>Authorization failed. Close this window and run the script again.</p>');
                server.close();
                reject(new Error('User denied access'));
                return;
            }

            if (code) {
                res.writeHead(200, { 'Content-Type': 'text/html' });
                res.end('<h1>Success!</h1><p>Authorization complete. Close this window and check the terminal.</p>');
                server.close();
                resolve(code);
            } else {
                res.writeHead(400);
                res.end('Missing authorization code');
            }
        });

        server.listen(18790, () => {
            resolve(server);
        });
    });
}

async function main() {
    if (!CLIENT_ID || !CLIENT_SECRET) {
        console.error('❌ Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env');
        console.error('   Please set these values in /root/.openclaw/workspace/.env');
        process.exit(1);
    }

    console.log('=== Generate OAuth Token with Drive Scope ===\n');
    console.log('OAuth Client:', CLIENT_ID);
    console.log('Redirect URI:', REDIRECT_URI);
    console.log('\nScopes requested:');
    SCOPES.split(' ').forEach(s => console.log('  -', s));
    console.log('\n');

    const authUrl = buildAuthUrl();
    console.log('1. Opening browser for OAuth consent...\n');
    console.log('   If browser does not open, go to this URL manually:');
    console.log('   ' + authUrl + '\n');

    try {
        // Try to open URL with xdg-open (Linux) or start (Windows)
        execSync(process.platform === 'win32' ? `start "" "${authUrl}"` : `xdg-open "${authUrl}"`, { stdio: 'ignore' });
    } catch(e) {
        console.log('   (Could not auto-open browser - please open URL manually)');
    }

    console.log('2. After authorization, this server will receive the code...');
    console.log('   Waiting for OAuth callback...\n');

    try {
        const server = await startCallbackServer();
        const code = await new Promise((resolve, reject) => {
            server.on('close', () => reject(new Error('Server closed without code')));
        });

        console.log('3. Received authorization code, exchanging for tokens...\n');
        const tokens = await exchangeCode(code);

        if (tokens.error) {
            console.error('❌ Token exchange error:', tokens.error, tokens.error_description);
            process.exit(1);
        }

        console.log('✅ Token exchange successful!\n');
        console.log('========================================');
        console.log('Add this to your .env file:\n');
        console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
        console.log('========================================\n');
        console.log('Or run this to update .env automatically:');
        console.log('  sed -i \'s|GOOGLE_REFRESH_TOKEN=.*|GOOGLE_REFRESH_TOKEN=' + tokens.refresh_token + '|\' /root/.openclaw/workspace/.env\n');

        // Offer to update .env automatically
        const fs = require('fs');
        const envPath = require('path').resolve(__dirname, '..', '.env');
        try {
            let envContent = fs.readFileSync(envPath, 'utf8');
            envContent = envContent.replace(/GOOGLE_REFRESH_TOKEN=.*/g, `GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
            fs.writeFileSync(envPath, envContent);
            console.log('✅ .env updated automatically!');
        } catch(e) {
            console.log('⚠️ Could not auto-update .env - please update manually');
        }

    } catch(e) {
        console.error('❌ Error:', e.message);
        process.exit(1);
    }
}

main();
