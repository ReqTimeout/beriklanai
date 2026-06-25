#!/usr/bin/env node
'use strict';

/**
 * wa-gateway-health-check.js
 * 
 * Checks WhatsApp gateway connectivity via `wacli doctor --json`
 * Alert owner immediately if connected=false or not authenticated
 * 
 * Run: node scripts/wa-gateway-health-check.js
 * Or via executor: node scripts/executor.js wa-gateway-health
 */

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

const LOG_DIR = '/root/.openclaw/workspace/logs';
const LOG_FILE = LOG_DIR + '/wa-gateway-health.log';
const ALERT_COOLDOWN_FILE = LOG_DIR + '/wa-alert-cooldown.json';
const OWNER_CHAT_ID = getOwnerTelegramChatId();
const ALERT_COOLDOWN_MINUTES = 60;

// ────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────

function log(msg) {
    const ts = new Date().toISOString();
    const line = `[${ts}] ${msg}`;
    console.log(line);
    try {
        fs.mkdirSync(LOG_DIR, { recursive: true });
        fs.appendFileSync(LOG_FILE, line + '\n');
    } catch (e) { /* ignore */ }
}

function loadCooldown() {
    try {
        return JSON.parse(fs.readFileSync(ALERT_COOLDOWN_FILE, 'utf8'));
    } catch { return {}; }
}

function saveCooldown(data) {
    try {
        fs.writeFileSync(ALERT_COOLDOWN_FILE, JSON.stringify(data, null, 2));
    } catch { /* ignore */ }
}

function canAlert(key) {
    const now = Date.now();
    const cd = loadCooldown();
    const last = cd[key] || 0;
    if (now - last < ALERT_COOLDOWN_MINUTES * 60 * 1000) {
        log(`[COOLDOWN] ${key} — skip alert (last ${Math.round((now-last)/60000)} min ago)`);
        return false;
    }
    cd[key] = now;
    saveCooldown(cd);
    return true;
}

function sendTelegramAlert(message) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || !OWNER_CHAT_ID) {
        log('[ERROR] TELEGRAM_BOT_TOKEN or owner chat id not set');
        return false;
    }
    try {
        const escapedMsg = message
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/`/g, '\\`')
            .replace(/\n/g, '\\n');
        const url = 'https://api.telegram.org/bot' + token + '/sendMessage';
        const payload = JSON.stringify({
            chat_id: OWNER_CHAT_ID,
            text: '⚠️ WA GATEWAY DOWN\n\n' + message + '\n\nAction: Jalankan `wacli auth` untuk scan QR baru',
            parse_mode: 'Markdown'
        });
        const cmd = 'curl -s -X POST "' + url + '" -H "Content-Type: application/json" -d "' + payload.replace(/"/g, '\\"') + '"';
        execSync(cmd, { timeout: 15000 });
        log('[ALERT] Telegram alert sent');
        return true;
    } catch (e) {
        log('[ERROR] Telegram alert failed: ' + e.message);
        return false;
    }
}

// ────────────────────────────────────────────────────────────
// Core check
// ────────────────────────────────────────────────────────────

function checkWAStatus() {
    try {
        const raw = execSync('/root/go/bin/wacli doctor --json', { timeout: 20000, encoding: 'utf8' });
        const result = JSON.parse(raw);
        return {
            storeDir: result.data?.store_dir,
            lockHeld: result.data?.lock_held,
            authenticated: result.data?.authenticated ?? false,
            connected: result.data?.connected ?? false,
            ftsEnabled: result.data?.fts_enabled ?? false,
            raw: raw.trim()
        };
    } catch (e) {
        log('[ERROR] wacli doctor failed: ' + e.message);
        return null;
    }
}

// ────────────────────────────────────────────────────────────
// Main logic
// ────────────────────────────────────────────────────────────

function run() {
    log('=== WA Gateway Health Check START ===');
    
    const status = checkWAStatus();
    
    if (!status) {
        log('[FATAL] Cannot run wacli doctor — check if wacli exists');
        process.exit(1);
    }

    log('authenticated=' + status.authenticated + ' | connected=' + status.connected + ' | lock_held=' + status.lockHeld);

    if (!status.connected || !status.authenticated) {
        const reason = !status.authenticated ? 'NOT_AUTHENTICATED' : 'NOT_CONNECTED';
        log('[ALERT] WA Gateway issue: ' + reason);
        
        if (canAlert('wa-gateway-down')) {
            const msg = 'Reason: ' + reason + '\nStore: ' + status.storeDir + '\nTimestamp: ' + new Date().toISOString();
            sendTelegramAlert(msg);
            log('[ALERT] Owner notified via Telegram');
        } else {
            log('[ALERT] Cooldown active — no Telegram sent');
        }
    } else {
        log('[OK] WA Gateway healthy — connected=true');
    }

    log('=== WA Gateway Health Check END ===');
}

// ────────────────────────────────────────────────────────────
// Run
// ────────────────────────────────────────────────────────────

run();

// ────────────────────────────────────────────────────────────
// Exports for executor.js
// ────────────────────────────────────────────────────────────

module.exports = { checkWAStatus };