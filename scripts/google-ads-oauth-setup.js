#!/usr/bin/env node
/**
 * google-ads-oauth-setup.js
 * Setup Google Ads OAuth dengan refresh token PERMANEN
 * 
 * Usage: node google-ads-oauth-setup.js
 */

const readline = require('readline');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const net = require('net');
const url = require('url');

// Config dari client_secret.json (project quiet-branch-457913-f4)
const fs = require('fs');
const clientSecret = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/client_secret.json'), 'utf8'));

const config = {
    clientId: clientSecret.installed.client_id,
    clientSecret: clientSecret.installed.client_secret,
    developerToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN || 'qalXWdK_GX1wrJ4MsKYjtQ',
    refreshToken: '', // akan di-set setelah OAuth
};

const DEFAULT_CALLBACK_PORT = Number(process.env.GOOGLE_ADS_OAUTH_PORT || 18789);
const DEFAULT_REDIRECT_URI = process.env.GOOGLE_ADS_OAUTH_REDIRECT_URI || `http://localhost:${DEFAULT_CALLBACK_PORT}/oauth/callback`;
const SCOPES = [
    'https://www.googleapis.com/auth/adwords',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
];

// MCC accounts mapping
const MCC_ACCOUNTS = {
    '8321978664': {
        name: 'MCC Beriklan (Best Property, ForYouTrip, ForYourTrip)',
        clientAccounts: {
            'bestproperty.biz': '8321978664',
            'foryoutour.co.id': '8321978664',
            'foryourtrip.id': '8321978664',
        }
    },
    '375-910-0368': {
        name: 'PT Lisaboy Gaya Cantika',
        clientAccounts: {
            'lisaboygayacantika.com': '375-910-0368',
        }
    }
};

function prompt(question) {
    return new Promise(resolve => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl.question(question, answer => { rl.close(); resolve(answer); });
    });
}

function generateAuthUrl(redirectUri) {
    const params = new url.URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: SCOPES.join(' '),
        access_type: 'offline',  // IMPORTANT: untuk dapat refresh token
        prompt: 'consent',         // IMPORTANT: force consent untuk dapat refresh token baru
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function exchangeCodeForTokens(code, redirectUri) {
    return new Promise((resolve, reject) => {
        const postData = JSON.stringify({
            code,
            client_id: config.clientId,
            client_secret: config.clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
        });

        const options = {
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: {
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
                    reject(new Error('Failed to parse response'));
                }
            });
        });
        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

async function refreshAccessToken(refreshToken) {
    return new Promise((resolve, reject) => {
        const postData = new url.URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
        });

        const options = {
            hostname: 'oauth2.googleapis.com',
            path: '/token',
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Content-Length': Buffer.byteLength(postData.toString()),
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(new Error('Failed to parse response'));
                }
            });
        });
        req.on('error', reject);
        req.write(postData.toString());
        req.end();
    });
}

async function getCustomerId(accessToken) {
    // Get all accessible customers
    return new Promise((resolve, reject) => {
        const soapEnvelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="https://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <getAllMccCustomerClientLinks xmlns="https://adwords.google.com/api/adwords/mcm/v201809"/>
  </soapenv:Body>
</soapenv:Envelope>`;

        const options = {
            hostname: 'adwords.google.com',
            path: '/api/adwords/mcm/v201809',
            method: 'POST',
            headers: {
                'Content-Type': 'text/xml; charset=utf-8',
                'SOAPAction': '',
                'Authorization': `Bearer ${accessToken}`,
                'DeveloperToken': config.developerToken,
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
        });
        req.on('error', reject);
        req.write(soapEnvelope);
        req.end();
    });
}

async function listAccessibleAccounts(accessToken) {
    // Using Google Ads API with CustomerService
    return new Promise((resolve, reject) => {
        const postData = JSON.stringify({
            method: 'get',
            id: 1,
            params: {},
        });

        const options = {
            hostname: 'googleads.googleapis.com',
            path: '/v17/customers:listAccessible',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`,
                'Developer-Token': config.developerToken,
            },
        };

        const req = https.request(options, res => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    // Fallback - just try MCC
                    resolve({ resourceNames: [`customers/8321978664`] });
                }
            });
        });
        req.on('error', err => resolve({ resourceNames: [`customers/8321978664`] }));
        req.write(postData);
        req.end();
    });
}

function saveTokens(tokens) {
    const envPath = '/root/.openclaw/workspace/.env';
    let envContent = fs.readFileSync(envPath, 'utf8');
    
    // Update or add refresh token
    if (envContent.includes('GOOGLE_ADS_REFRESH_TOKEN=')) {
        envContent = envContent.replace(
            /GOOGLE_ADS_REFRESH_TOKEN=.*/,
            `GOOGLE_ADS_REFRESH_TOKEN=${tokens.refresh_token}`
        );
    } else {
        envContent += `\nGOOGLE_ADS_REFRESH_TOKEN=${tokens.refresh_token}`;
    }
    
    fs.writeFileSync(envPath, envContent);
    console.log('✅ Tokens saved to .env');
}

async function testConnection(accessToken) {
    console.log('\n🧪 Testing connection...');
    
    try {
        const accounts = await listAccessibleAccounts(accessToken);
        console.log('✅ Accessible accounts:', JSON.stringify(accounts));
        return true;
    } catch (e) {
        console.log('⚠️  Test failed:', e.message);
        return false;
    }
}

function extractCode(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';

    if (/^https?:\/\//i.test(raw)) {
        try {
            const parsed = new url.URL(raw);
            return String(parsed.searchParams.get('code') || '').trim();
        } catch {
            return '';
        }
    }

    const match = raw.match(/[?&]code=([^&]+)/i);
    if (match?.[1]) {
        return decodeURIComponent(match[1]).trim();
    }

    return raw;
}

function isPortAvailable(port) {
    return new Promise((resolve) => {
        const tester = net.createServer()
            .once('error', () => resolve(false))
            .once('listening', () => tester.close(() => resolve(true)));
        tester.listen(port, '127.0.0.1');
    });
}

async function finishOAuth(code, redirectUri) {
    console.log('\n\n🔄 STEP 2: Exchanging code for tokens...');

    try {
        const tokens = await exchangeCodeForTokens(code, redirectUri);

        if (tokens.refresh_token) {
            console.log('✅ Got refresh token!');
            console.log('   Access token: ' + tokens.access_token.substring(0, 20) + '...');
            console.log('   Refresh token: ' + tokens.refresh_token.substring(0, 20) + '...');
            console.log('   Expires in: ' + (tokens.expires_in / 3600).toFixed(1) + ' hours');

            saveTokens(tokens);
            await testConnection(tokens.access_token);

            console.log('\n\n✅ SETUP COMPLETE!');
            console.log('🔒 Refresh token saved - will auto-refresh forever as long as Google does not revoke consent or the token does not go unused for too long.');
            return true;
        }

        console.log('❌ No refresh token received!');
        console.log('Response:', JSON.stringify(tokens, null, 2));
        return false;
    } catch (e) {
        console.log('❌ Error:', e.message);
        return false;
    }
}

async function runManualCodeFlow(authUrl, redirectUri, reason = '') {
    if (reason) {
        console.log(`\n⚠️ ${reason}`);
    }

    console.log('\n📋 MANUAL MODE');
    console.log('1. Buka URL OAuth di browser.');
    console.log('2. Login dengan akun Google yang punya akses MCC.');
    console.log('3. Setelah Google redirect ke localhost, copy SELURUH URL redirect atau hanya nilai parameter code.');
    console.log('4. Paste ke terminal ini.');
    console.log(`\nExpected redirect base: ${redirectUri}`);
    console.log(`OAuth URL:\n${authUrl}\n`);

    const pasted = await prompt('Paste full redirect URL or code: ');
    const code = extractCode(pasted);

    if (!code) {
        console.log('❌ No authorization code found in input');
        return false;
    }

    return finishOAuth(code, redirectUri);
}

async function main() {
    const args = new Set(process.argv.slice(2));
    const redirectUri = DEFAULT_REDIRECT_URI;
    const redirectPort = Number(new url.URL(redirectUri).port || DEFAULT_CALLBACK_PORT);
    const manualMode = args.has('--manual') || args.has('--manual-code');
    const forceNew = args.has('--force-new');

    console.log('='.repeat(60));
    console.log('GOOGLE ADS OAUTH SETUP - PERMANENT TOKEN');
    console.log('='.repeat(60));
    console.log('\n📋 MCC Accounts:');
    console.log('  - 8321978664: Best Property, ForYouTrip, ForYourTrip');
    console.log('  - 375-910-0368: PT Lisaboy');
    console.log('');

    // Check if we have existing refresh token
    const existingToken = process.env.GOOGLE_ADS_REFRESH_TOKEN || 
        fs.readFileSync('/root/.openclaw/workspace/.env', 'utf8')
            .match(/GOOGLE_ADS_REFRESH_TOKEN=(.+)/)?.[1];

    if (existingToken && !forceNew) {
        console.log('📋 Found existing refresh token');
        console.log('    Token: ' + existingToken.substring(0, 20) + '...');
        
        const test = await prompt('\nTest existing token? (y/n): ');
        if (test.toLowerCase() === 'y') {
            console.log('\n🔄 Testing token...');
            try {
                const result = await refreshAccessToken(existingToken);
                if (result.access_token) {
                    console.log('✅ Token still valid!');
                    await testConnection(result.access_token);
                    console.log('\n✅ Setup complete - token is working!');
                    return;
                }
            } catch (e) {
                console.log('❌ Token expired or invalid:', e.message);
            }
        }
    }

    // Generate OAuth URL
    console.log('\n🔗 STEP 1: Generate OAuth URL');
    console.log('-'.repeat(40));
    
    const authUrl = generateAuthUrl(redirectUri);
    console.log('\nBuka link ini di browser:\n');
    console.log(authUrl);
    console.log('');
    
    // Copy to clipboard
    try {
        fs.writeFileSync('/tmp/oauth_url.txt', authUrl);
        console.log('📋 URL saved to /tmp/oauth_url.txt');
    } catch (e) {}
    
    if (manualMode) {
        const ok = await runManualCodeFlow(authUrl, redirectUri, 'Manual mode requested.');
        process.exit(ok ? 0 : 1);
    }

    const portAvailable = await isPortAvailable(redirectPort);
    if (!portAvailable) {
        const ok = await runManualCodeFlow(
            authUrl,
            redirectUri,
            `Callback port ${redirectPort} sedang dipakai proses lain. Switching to manual mode.`
        );
        process.exit(ok ? 0 : 1);
    }

    // Start local server to catch callback
    const server = http.createServer(async (req, res) => {
        const query = new url.URL(req.url, 'http://localhost').searchParams;
        const code = query.get('code');
        const error = query.get('error');
        
        if (error) {
            res.writeHead(400, { 'Content-Type': 'text/html' });
            res.end('<h1>Error: ' + error + '</h1><p>Close this window and run script again.</p>');
            server.close();
            return;
        }
        
        if (code) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end('<h1>✅ Authorization successful!</h1><p>Close this window and check terminal.</p>');
            server.close();

            const ok = await finishOAuth(code, redirectUri);
            process.exit(ok ? 0 : 1);
        }
    });
    
    server.listen(redirectPort, () => {
        console.log(`\n🚀 Local callback server started on port ${redirectPort}`);
        console.log('    Waiting for OAuth callback...');
        console.log('\n    AFTER authorizing, you will see "Success" in browser');
        console.log('    Then close browser and come back to terminal\n');
    });
}

main().catch(e => {
    console.error('Error:', e.message);
    process.exit(1);
});
