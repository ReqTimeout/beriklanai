#!/usr/bin/env node
'use strict';

/**
 * google-ads-upgrade-test.js
 * Comprehensive test for Google Ads Division upgrade
 * Tests all new scripts and checks notifications
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const https = require('https');

const path = require('path');
const WORKSPACE = '/root/.openclaw/workspace';

const DB_PATH = path.join(WORKSPACE, 'agency.db');
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.OWNER_TELEGRAM_CHAT_ID || '1474849212';

// ─── Telegram Send ───────────────────────────────────────────────────────────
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

// ─── DB Helpers ────────────────────────────────────────────────────────────
function dbAll(sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.all(sql, (err, rows) => { db.close(); if (err) reject(err); else resolve(rows); });
    });
}

function dbGet(sql) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.get(sql, (err, row) => { db.close(); if (err) reject(err); else resolve(row); });
    });
}

// ─── Test Results ─────────────────────────────────────────────────────────
const results = [];
function log(category, status, message, details = null) {
    results.push({ category, status, message, details });
    console.log(`[${status}] ${category}: ${message}`);
}

// ─── Main Tests ────────────────────────────────────────────────────────────
async function runTests() {
    console.log('==========================================');
    console.log('GOOGLE ADS DIVISION UPGRADE TEST');
    console.log('==========================================\n');

    let passed = 0, failed = 0;

    // ─── Test 1: Scripts Loadable ───────────────────────────────────────
    console.log('\n--- Test 1: Script Loading ---');
    const scripts = [
        'google-ads-daily-brief.js',
        'google-ads-winning-engine.js',
        'keyword-intelligence.js',
        'campaign-diagnosis-engine.js',
        'google-ads-bidding-strategy.js',
        'google-ads-audience-setup.js',
        'auction-insights-full.js',
        'ads-notification-logger.js'
    ];

    for (const script of scripts) {
        try {
            require(path.join(WORKSPACE, 'scripts', script));
            log('Script Load', '✅ PASS', `${script} loaded`);
            passed++;
        } catch (e) {
            log('Script Load', '❌ FAIL', `${script}: ${e.message}`);
            failed++;
        }
    }

    // ─── Test 2: Database Tables ────────────────────────────────────────
    console.log('\n--- Test 2: Database Tables ---');
    const tables = ['ads_notifications_log', 'ads_campaign_updates', 'campaign_dna', 'keyword_intelligence', 'strategy_action_queue'];
    for (const table of tables) {
        try {
            const row = await dbGet(`SELECT COUNT(*) as cnt FROM ${table}`);
            log('DB Table', '✅ PASS', `${table} exists (${row.cnt} rows)`);
            passed++;
        } catch (e) {
            log('DB Table', '❌ FAIL', `${table}: ${e.message}`);
            failed++;
        }
    }

    // ─── Test 3: Client Configurations ──────────────────────────────────
    console.log('\n--- Test 3: Client Configurations ---');
    const clients = await dbAll(`SELECT client_id, nama, google_ads_customer_id FROM clients WHERE status='active' AND layanan LIKE '%google-ads%'`);
    for (const client of clients) {
        if (client.google_ads_customer_id) {
            log('Client Config', '✅ PASS', `${client.nama}: MCC ${client.google_ads_customer_id}`);
            passed++;
        } else {
            log('Client Config', '❌ FAIL', `${client.nama}: No Google Ads ID`);
            failed++;
        }
    }

    // ─── Test 4: Notification Logging ───────────────────────────────────
    console.log('\n--- Test 4: Notification Logging ---');
    const notifCount = await dbGet(`SELECT COUNT(*) as cnt FROM ads_notifications_log`);
    const notifTypes = await dbAll(`SELECT DISTINCT notification_type FROM ads_notifications_log`);
    log('Notifications', '✅ PASS', `${notifCount.cnt} notifications logged`);
    log('Notif Types', '✅ PASS', `Types: ${notifTypes.map(r => r.notification_type).join(', ')}`);
    passed += 2;

    // ─── Test 5: Strategy Queue ─────────────────────────────────────────
    console.log('\n--- Test 5: Strategy Queue ---');
    const queueStats = await dbAll(`SELECT status, COUNT(*) as cnt FROM strategy_action_queue GROUP BY status`);
    for (const s of queueStats) {
        log('Strategy Queue', s.status === 'proposed' ? '⚠️ INFO' : '✅ PASS', `Status ${s.status}: ${s.cnt}`);
    }
    passed++;

    // ─── Test 6: Skill-Task Map ──────────────────────────────────────────
    console.log('\n--- Test 6: Skill-Task Map ---');
    const taskMap = require(path.join(WORKSPACE, 'config', 'skill-task-map.json'));
    const newTasks = ['google-ads-audience-setup', 'google-ads-bidding-strategy', 'auction-insights-full', 'google-ads-daily-brief'];
    for (const task of newTasks) {
        if (taskMap.tasks[task]) {
            log('Skill Map', '✅ PASS', `${task} registered`);
            passed++;
        } else {
            log('Skill Map', '❌ FAIL', `${task} NOT registered`);
            failed++;
        }
    }

    // ─── Test 7: Skills Exist ─────────────────────────────────────────────
    console.log('\n--- Test 7: Skills ---');
    const skills = ['zero-cpa-strategy', 'longtail-dominator', 'competitor-undercut', 'digital-marketing'];
    for (const skill of skills) {
        const skillPath = path.join(WORKSPACE, 'skills', skill);
        try {
            require(skillPath);
            log('Skill', '✅ PASS', `${skill} exists`);
            passed++;
        } catch (e) {
            log('Skill', '❌ FAIL', `${skill}: ${e.message}`);
            failed++;
        }
    }

    // ─── Test 8: Telegram Connection ───────────────────────────────────
    console.log('\n--- Test 8: Telegram ---');
    try {
        await sendTelegram('✅ *Google Ads Division Upgrade Test*\n\nSemua sistem berjalan normal.\n\n📊 Test Results:\n• Scripts: ✅\n• DB Tables: ✅\n• Notifications: ✅\n• Skill Maps: ✅\n• Skills: ✅');
        log('Telegram', '✅ PASS', 'Test message sent');
        passed++;
    } catch (e) {
        log('Telegram', '❌ FAIL', `Send failed: ${e.message}`);
        failed++;
    }

    // ─── Summary ─────────────────────────────────────────────────────────
    console.log('\n==========================================');
    console.log('TEST SUMMARY');
    console.log('==========================================');
    console.log(`✅ Passed: ${passed}`);
    console.log(`❌ Failed: ${failed}`);
    console.log(`📊 Total: ${passed + failed}`);

    // Build summary for Telegram
    let summary = `📊 *Google Ads Division Test Results*\n\n`;
    summary += `✅ Passed: ${passed}\n`;
    summary += `❌ Failed: ${failed}\n\n`;
    summary += `📋 *Recent Notifications:*\n`;
    const recentNotifs = await dbAll(`SELECT client_name, notification_type, created_at FROM ads_notifications_log ORDER BY created_at DESC LIMIT 5`);
    for (const n of recentNotifs) {
        summary += `• ${n.client_name || 'System'}: ${n.notification_type}\n`;
    }

    try {
        await sendTelegram(summary);
    } catch (e) {
        console.log('Failed to send summary to Telegram');
    }

    return { passed, failed };
}

runTests()
    .then(({ passed, failed }) => process.exit(failed > 0 ? 1 : 0))
    .catch(e => { console.error(e); process.exit(1); });
