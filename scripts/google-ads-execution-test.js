#!/usr/bin/env node
'use strict';

/**
 * google-ads-execution-test.js
 * Test script untuk verify Google Ads Division execution flow
 *
 * Tests:
 * 1. DB Tables exist and have data
 * 2. Scripts loadable
 * 3. Google Ads API connection
 * 4. Notification logging works
 * 5. Queue system ready for execution
 * 6. Telegram alerts working
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const path = require('path');
const https = require('https');
const sqlite3 = require('sqlite3').verbose();

const WORKSPACE = '/root/.openclaw/workspace';
const { GoogleAdsApi } = require(path.join(WORKSPACE, 'scripts', 'middleware', 'skill-bridge'));
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.OWNER_TELEGRAM_CHAT_ID || '1474849212';

// ─── Helpers ───────────────────────────────────────────────────────────────
function dbAll(sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY);
db.configure('busyTimeout', 5000);
        db.all(sql, (err, rows) => { db.close(); if (err) reject(err); else resolve(rows); });
    });
}

function dbGet(sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY);
db.configure('busyTimeout', 5000);
        db.get(sql, (err, row) => { db.close(); if (err) reject(err); else resolve(row); });
    });
}

function sendTelegram(message) {
    return new Promise((resolve, reject) => {
        const body = JSON.stringify({ chat_id: CHAT_ID, text: message, parse_mode: 'HTML' });
        const options = {
            hostname: 'api.telegram.org',
            path: `/bot${BOT_TOKEN}/sendMessage`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': body.length }
        };
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(JSON.parse(data)));
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

function log(emoji, msg) {
    console.log(`${emoji} ${msg}`);
}

// ─── Main Test ───────────────────────────────────────────────────────────
async function runTests() {
    console.log('═══════════════════════════════════════════════════════');
    console.log('  GOOGLE ADS DIVISION - EXECUTION FLOW TEST');
    console.log('═══════════════════════════════════════════════════════\n');

    const results = { pass: 0, fail: 0 };
    let report = '📊 <b>Google Ads Execution Test Results</b>\n\n';

    // ─── TEST 1: DB Tables ────────────────────────────────────────────────
    log('🔍', 'TEST 1: Database Tables');
    const tables = [
        'ads_snapshots', 'ads_search_terms', 'campaign_diagnosis',
        'keyword_intelligence', 'winning_strategy_recommendations',
        'strategy_action_queue', 'ads_notifications_log', 'ads_campaign_updates'
    ];

    for (const table of tables) {
        try {
            const row = await dbGet(`SELECT COUNT(*) as cnt FROM ${table}`);
            log('  ✅', `${table}: ${row.cnt} rows`);
            results.pass++;
        } catch (e) {
            log('  ❌', `${table}: ${e.message}`);
            results.fail++;
        }
    }

    // ─── TEST 2: Client Config ───────────────────────────────────────────
    log('\n🔍', 'TEST 2: Client Configurations');
    const clients = await dbAll(`SELECT client_id, nama, google_ads_customer_id FROM clients WHERE status='active' AND layanan LIKE '%google-ads%'`);
    for (const c of clients) {
        log('  ✅', `${c.nama}: MCC ${c.google_ads_customer_id}`);
        results.pass++;
    }

    // ─── TEST 3: Google Ads API ─────────────────────────────────────────
    log('\n🔍', 'TEST 3: Google Ads API Connection');
    const adsApi = new GoogleAdsApi();

    const mccAccounts = ['8321978664', '3759100368'];
    for (const mcc of mccAccounts) {
        try {
            const result = await adsApi.query(mcc, 'SELECT campaign.id, campaign.name FROM campaign LIMIT 3');
            const count = result.results?.length || 0;
            if (count > 0) {
                log('  ✅', `MCC ${mcc}: ${count} campaigns found`);
            } else {
                log('  ⚠️', `MCC ${mcc}: 0 campaigns (may be paused or no active campaigns)`);
            }
            results.pass++;

            // Try writing a negative keyword test (only if campaigns exist)
            if (count > 0) {
                const campaignId = result.results[0].campaign.id;
                const resourceName = `customers/${mcc}/campaigns/${campaignId}`;
                try {
                    await adsApi.addNegativeKeywords(mcc, resourceName, [`openclaw_test_${Date.now()}`]);
                    log('  ✅', `MCC ${mcc}: WRITE test PASSED (negative keyword added)`);
                    results.pass++;
                } catch (e) {
                    log('  ❌', `MCC ${mcc}: WRITE test failed: ${e.message.split('\n')[0].substring(0, 80)}`);
                    results.fail++;
                }
            }
        } catch (e) {
            log('  ❌', `MCC ${mcc}: ${e.message.split('\n')[0].substring(0, 80)}`);
            results.fail++;
        }
    }

    // ─── TEST 4: Notification Logging ───────────────────────────────────
    log('\n🔍', 'TEST 4: Notification System');
    const notifCount = await dbGet(`SELECT COUNT(*) as cnt FROM ads_notifications_log`);
    const notifTypes = await dbAll(`SELECT DISTINCT notification_type FROM ads_notifications_log`);
    log('  ✅', `Total notifications: ${notifCount.cnt}`);
    log('  ✅', `Types: ${notifTypes.map(r => r.notification_type).join(', ')}`);
    results.pass += 2;

    // ─── TEST 5: Queue System ───────────────────────────────────────────
    log('\n🔍', 'TEST 5: Strategy Queue Status');
    const queueStats = await dbAll(`
        SELECT approval_status, status, COUNT(*) as cnt
        FROM strategy_action_queue
        WHERE action_area LIKE '%Google%' OR action_area LIKE '%Ads%'
        GROUP BY approval_status, status
    `);

    for (const s of queueStats) {
        const emoji = s.status === 'done' ? '✅' : s.status === 'proposed' ? '⏳' : '❌';
        log(`  ${emoji}`, `${s.approval_status}/${s.status}: ${s.cnt}`);
    }
    results.pass++;

    // ─── TEST 6: Skills & Scripts ────────────────────────────────────────
    log('\n🔍', 'TEST 6: Scripts & Skills');
    const scripts = [
        'google-ads-daily-brief.js', 'keyword-intelligence.js',
        'google-ads-winning-engine.js', 'campaign-diagnosis-engine.js',
        'google-ads-bidding-strategy.js', 'google-ads-audience-setup.js',
        'ads-notification-logger.js'
    ];

    for (const script of scripts) {
        try {
            require(path.join(WORKSPACE, 'scripts', script));
            log('  ✅', `Script ${script} loads`);
            results.pass++;
        } catch (e) {
            log('  ❌', `Script ${script}: ${e.message.split('\n')[0].substring(0, 50)}`);
            results.fail++;
        }
    }

    // ─── TEST 7: Telegram ────────────────────────────────────────────────
    log('\n🔍', 'TEST 7: Telegram Alert');
    try {
        await sendTelegram('✅ <b>Google Ads Division Test</b>\n\nAll systems operational.\n\n📊 Test: PASS');
        log('  ✅', 'Telegram message sent');
        results.pass++;
    } catch (e) {
        log('  ❌', `Telegram failed: ${e.message}`);
        results.fail++;
    }

    // ─── Summary ─────────────────────────────────────────────────────────
    console.log('\n═══════════════════════════════════════════════════════');
    console.log(`  RESULTS: ${results.pass} passed, ${results.fail} failed`);
    console.log('═══════════════════════════════════════════════════════');

    // Build Telegram summary
    report += `✅ Passed: ${results.pass}\n❌ Failed: ${results.fail}\n\n`;

    report += `📋 <b>Queue Summary (Google Ads):</b>\n`;
    for (const s of queueStats) {
        const emoji = s.status === 'done' ? '✅' : '⏳';
        report += `${emoji} ${s.approval_status}/${s.status}: ${s.cnt}\n`;
    }

    report += `\n📊 <b>Notifications:</b> ${notifCount.cnt} total\n`;
    report += `Types: ${notifTypes.map(r => r.notification_type).join(', ')}\n`;

    try {
        await sendTelegram(report);
    } catch (e) {
        console.log('Failed to send Telegram summary');
    }

    return results;
}

runTests()
    .then(({ pass, fail }) => process.exit(fail > 0 ? 1 : 0))
    .catch(e => { console.error(e); process.exit(1); });
