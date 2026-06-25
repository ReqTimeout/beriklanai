// scripts/client-onboarding-verify.js
// ─────────────────────────────────────────────────────────────────────────────
// Verify new client onboarding completeness
// Run after onboarding to check all systems are ready
//
// Usage: node scripts/client-onboarding-verify.js <client_id> [--fix]
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { GoogleAdsApi } = require('./middleware/skill-bridge');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const adsApi = new GoogleAdsApi();

const DRY_RUN = !process.argv.includes('--fix');
const clientIdArg = process.argv.find((a) => !a.startsWith('--') && !a.startsWith('/'));
const allMode = process.argv.includes('--all');

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function closeDb() {
    return new Promise((resolve) => db.close(() => resolve()));
}

function toJakartaYmd(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

// ─── Verify Google Ads account access ───────────────────────────────────────
async function verifyGoogleAds(clientId, customerId) {
    const result = { ok: false, message: '', customerId };

    if (!customerId) {
        result.message = 'No customer_id configured';
        return result;
    }

    try {
        const campaigns = await adsApi.query(customerId, `
            SELECT campaign.id, campaign.name, campaign.status
            WHERE campaign.status != 'REMOVED'
            LIMIT 5
        `, { loginCustomerId: customerId });

        result.ok = true;
        result.message = `✅ ${campaigns.length} campaigns found`;
        result.campaigns = campaigns.length;
    } catch (err) {
        result.message = `❌ API error: ${err.message}`;
    }

    return result;
}

// ─── Verify Google Sheets logging ───────────────────────────────────────────
async function verifySheets(clientId) {
    const result = { ok: false, message: '' };

    const sheet = await dbGet(`
        SELECT sheet_id, service as sheet_name FROM service_sheets
        WHERE client_id = ? AND service = 'google_ads'
    `, [clientId]);

    if (!sheet) {
        result.message = '❌ No ads_log sheet configured';
        return result;
    }

    result.ok = true;
    result.message = `✅ Sheet configured: ${sheet.sheet_name}`;
    result.sheetId = sheet.sheet_id;

    return result;
}

const fs = require('fs');
const path = require('path');

// ─── Verify business context (from memory file) ─────────────────────────────
async function verifyBusinessContext(clientId, clientDomain) {
    const result = { ok: false, message: '', hasProducts: false, hasNegatives: false };

    const memoryPath = path.join(WORKSPACE, 'memory', 'clients', clientDomain, 'business_context.md');
    const legacyPath = path.join(WORKSPACE, 'memory', 'clients', clientId, 'business_context.md');

    let contextFile = null;
    if (fs.existsSync(memoryPath)) {
        contextFile = memoryPath;
    } else if (fs.existsSync(legacyPath)) {
        contextFile = legacyPath;
    }

    if (!contextFile) {
        result.message = '❌ Business context file not found - run scrape';
        return result;
    }

    const content = fs.readFileSync(contextFile, 'utf8');

    // Check for products section
    if (/products|services|what we sell/i.test(content)) {
        result.hasProducts = true;
    }

    // Check for negatives section
    if (/negative|avoid|exclude/i.test(content)) {
        result.hasNegatives = true;
    }

    if (result.hasProducts && result.hasNegatives) {
        result.ok = true;
        result.message = '✅ Business context complete';
    } else if (result.hasProducts) {
        result.ok = true;
        result.message = '⚠️ Products set but no negatives defined';
    } else {
        result.message = '⚠️ Business context may be incomplete';
    }

    return result;
}

// ─── Verify conversion tracking (GA4 + GTM) ───────────────────────────────────
async function verifyConversionTracking(clientId) {
    const result = { ok: false, message: '', events: [], issues: [] };

    const client = await dbGet(`
        SELECT c.domain, c.ga4_property_id, c.gtm_id
        FROM clients c
        WHERE c.client_id = ?
    `, [clientId]);

    if (!client) {
        result.message = '❌ Client not found';
        return result;
    }

    if (client.ga4_property_id) {
        result.events.push('GA4 configured');
    } else {
        result.issues.push('No GA4 measurement ID');
    }

    if (client.gtm_id) {
        result.events.push('GTM configured');
    } else {
        result.issues.push('No GTM container ID');
    }

    // Check if we have conversion data in last 7 days
    const hasConversions = await dbGet(`
        SELECT COUNT(*) as cnt
        FROM ads_snapshots
        WHERE client_id = ?
          AND conversions > 0
          AND DATE(timestamp) >= DATE('now', '-7 days')
    `, [clientId]);

    if (hasConversions && hasConversions.cnt > 0) {
        result.events.push('Has conversion data');
        result.ok = true;
    } else {
        result.issues.push('No conversions in last 7 days - tracking may be broken');
    }

    result.message = result.issues.length === 0
        ? `✅ Tracking complete: ${result.events.join(', ')}`
        : `⚠️ Issues: ${result.issues.join(', ')}`;

    return result;
}

// ─── Verify Telegram alert channel ─────────────────────────────────────────
async function verifyTelegramAlert(clientId) {
    const result = { ok: false, message: '' };

    const alert = await dbGet(`
        SELECT email_reporting, telegram_chat_id FROM clients
        WHERE client_id = ?
    `, [clientId]);

    if (!alert || !alert.email_reporting) {
        result.message = '⚠️ No alert email configured';
        return result;
    }

    result.ok = true;
    result.message = `✅ Alert channel configured: ${alert.email_reporting}`;
    result.chatId = alert.chat_id;

    return result;
}

// ─── Check data freshness ───────────────────────────────────────────────────
async function verifyDataFreshness(clientId) {
    const result = { ok: false, message: '', lastAdSnapshot: null, lastGscData: null };

    const lastAd = await dbGet(`
        SELECT MAX(DATE(timestamp)) as last_date
        FROM ads_snapshots
        WHERE client_id = ?
    `, [clientId]);

    if (lastAd && lastAd.last_date) {
        result.lastAdSnapshot = lastAd.last_date;
        const daysAgo = Math.round((Date.now() - new Date(lastAd.last_date)) / 86400000);
        if (daysAgo <= 1) {
            result.ok = true;
            result.message = `✅ Ad data fresh: ${lastAd.last_date} (${daysAgo}d ago)`;
        } else if (daysAgo <= 3) {
            result.ok = true;
            result.message = `⚠️ Ad data stale: ${lastAd.last_date} (${daysAgo}d ago)`;
        } else {
            result.message = `❌ Ad data very stale: ${lastAd.last_date} (${daysAgo}d ago)`;
        }
    } else {
        result.message = '❌ No ad snapshot data';
    }

    return result;
}

// ─── Main verification ───────────────────────────────────────────────────────
async function verifyClient(clientId) {
    console.log(`[ClientVerify] Verifying client: ${clientId}`);

    const client = await dbGet(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id,
               c.status, c.layanan, c.created_at as onboarded_at
        FROM clients c
        WHERE c.client_id = ?
    `, [clientId]);

    if (!client) {
        return { ok: false, message: `Client ${clientId} not found` };
    }

    console.log(`[ClientVerify] Client: ${client.nama} (${client.domain})`);

    const checks = {
        client: {
            ok: true,
            message: `✅ ${client.nama} | Status: ${client.status} | Onboarded: ${client.onboarded_at || 'unknown'}`,
            nama: client.nama,
            domain: client.domain,
            layanan: client.layanan
        },
        googleAds: await verifyGoogleAds(clientId, client.google_ads_customer_id),
        sheets: await verifySheets(clientId),
        businessContext: await verifyBusinessContext(clientId, client.domain),
        conversionTracking: await verifyConversionTracking(clientId),
        telegramAlert: await verifyTelegramAlert(clientId),
        dataFreshness: await verifyDataFreshness(clientId)
    };

    // Overall status
    const criticalChecks = ['client', 'googleAds', 'businessContext'];
    const allCriticalOk = criticalChecks.every((k) => checks[k].ok);
    const allChecks = Object.values(checks).every((c) => c.ok);

    const verdict = allCriticalOk ? 'PASS' : allChecks ? 'WARNING' : 'FAIL';

    const result = {
        clientId,
        clientName: client.nama,
        verdict,
        allChecksOk: allChecks,
        checks,
        verifiedAt: new Date().toISOString()
    };

    // Format message for Telegram
    const lines = [];
    lines.push(`📋 *ONBOARDING VERIFICATION*`);
    lines.push(`Client: ${client.nama}`);
    lines.push(`Domain: ${client.domain}`);
    lines.push(`Status: ${verdict}`);
    lines.push('');
    lines.push('🔍 *Check Results:*');

    for (const [name, check] of Object.entries(checks)) {
        lines.push(`${check.message}`);
    }

    lines.push('');
    if (verdict === 'PASS') {
        lines.push('✅ *Client siap untuk diaktifkan*');
    } else if (verdict === 'WARNING') {
        lines.push('⚠️ *Client perlu perbaikan minor*');
    } else {
        lines.push('❌ *Client belum siap - fix issues dulu*');
    }

    const message = lines.join('\n');

    // Send to Telegram if not dry run
    if (!DRY_RUN) {
        try {
            await sendAlert(
                verdict === 'PASS' ? 'SUCCESS' : verdict === 'WARNING' ? 'WARNING' : 'CRITICAL',
                'CLIENT_ONBOARD_VERIFY',
                client.nama,
                message,
                `Onboarding verification for ${client.nama}`,
                verdict === 'PASS' ? 'Ready to activate' : 'Needs attention',
                null, null
            );
            console.log(`[ClientVerify] Alert sent for ${client.nama}`);
        } catch (err) {
            console.error(`[ClientVerify] Failed to send alert: ${err.message}`);
        }
    }

    console.log(`[ClientVerify] Verdict: ${verdict}`);
    console.log(`[ClientVerify] Message:\n${message}`);

    return result;
}

// ─── Verify all active clients ──────────────────────────────────────────────
async function verifyAllClients() {
    const clients = await dbAll(`
        SELECT client_id FROM clients WHERE status = 'active'
    `);

    console.log(`[ClientVerify] Verifying ${clients.length} active clients...`);

    const results = [];
    for (const { client_id } of clients) {
        try {
            const result = await verifyClient(client_id);
            results.push(result);
        } catch (err) {
            console.error(`[ClientVerify] Error verifying ${client_id}: ${err.message}`);
            results.push({ clientId: client_id, ok: false, message: err.message });
        }
    }

    return results;
}

async function main() {
    const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
    const clientId = args[0] || null;
    const allFlag = process.argv.includes('--all');

    if (!clientId && !allFlag) {
        console.log('Usage: node scripts/client-onboarding-verify.js <client_id> [--fix]');
        console.log('Usage: node scripts/client-onboarding-verify.js --all [--fix]');
        process.exit(1);
    }

    if (allFlag || !clientId) {
        return verifyAllClients();
    }

    return verifyClient(clientId);
}

module.exports = { verifyClient, verifyAllClients };

if (require.main === module) {
    main()
        .then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(0); })
        .catch((e) => { console.error(e.message); process.exit(1); })
        .finally(() => closeDb());
}
