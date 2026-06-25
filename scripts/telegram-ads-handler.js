#!/usr/bin/env node
/**
 * telegram-ads-handler.js
 * 
 * Handle Telegram bot commands for Google Ads approval workflow
 * Listens for Bos's replies and triggers approval/execution
 * 
 * Usage: Run as PM2 process or integrate with existing chat-server
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const https = require('https');
const { execSync } = require('child_process');

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_OWNER_ID;
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;

let lastUpdateId = 0;

function sendTelegramMessage(chatId, text, parseMode = 'Markdown') {
    return new Promise((resolve, reject) => {
        const body = JSON.stringify({
            chat_id: chatId,
            text: text,
            parse_mode: parseMode
        });

        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: `/bot${BOT_TOKEN}/sendMessage`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length
            }
        };

        const req = https.request(options, (res) => {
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
        req.write(body);
        req.end();
    });
}

function getUpdates() {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: `/bot${BOT_TOKEN}/getUpdates?offset=${lastUpdateId + 1}&timeout=10`,
            method: 'GET'
        };

        const req = https.request(options, (res) => {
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
        req.end();
    });
}

async function handleApprovalCommand(text, chatId) {
    const { approveRequest, executeApproved, showPending } = require('./google-ads-approval-workflow');
    
    const upperText = text.toUpperCase().trim();
    
    // Check for approval commands
    if (upperText === 'YA' || upperText === 'OK' || upperText === 'APPROVE' || upperText === 'YES') {
        // Get first pending request
        const pending = await showPending();
        
        if (pending.length === 0) {
            await sendTelegramMessage(chatId, '❌ Tidak ada request pending untuk di-approve.');
            return;
        }
        
        // Approve all pending (or first one)
        const toApprove = pending[0]; // First one
        const approved = await approveRequest(toApprove.id);
        
        if (approved) {
            await sendTelegramMessage(chatId, 
                `✅ *APPROVED*\n\n` +
                `📋 Request: ${toApprove.action}\n` +
                `📊 Client: ${toApprove.client_name}\n` +
                `📝 Reason: ${toApprove.reason}\n\n` +
                `_Sedang dieksekusi..._`
            );
            
            // Execute immediately
            try {
                const { execSync } = require('child_process');
                const result = execSync(
                    `cd /root/.openclaw/workspace && node scripts/google-ads-approval-workflow.js --execute 2>&1`,
                    { maxBuffer: 10 * 1024 * 1024, timeout: 120000 }
                );
                
                await sendTelegramMessage(chatId, 
                    `✅ *EKSEKUSI BERHASIL*\n\n` +
                    `📋 ${toApprove.action}\n` +
                    `✅ Status: Completed`
                );
            } catch (e) {
                await sendTelegramMessage(chatId, 
                    `⚠️ *EKSEKUSI DENGAN ERROR*\n\n` +
                    `${e.message}`
                );
            }
        }
        return;
    }
    
    // List pending
    if (upperText === 'LIST' || upperText === 'DAFTAR') {
        const pending = await showPending();
        
        if (pending.length === 0) {
            await sendTelegramMessage(chatId, '✅ Tidak ada request pending.');
            return;
        }
        
        let msg = `📋 *PENDING APPROVALS* (${pending.length})\n\n`;
        
        for (const p of pending) {
            const emoji = p.priority === 'critical' ? '🔴' : p.priority === 'high' ? '🟡' : '🟢';
            msg += `${emoji} *${p.client_name}*\n`;
            msg += `   📌 ${p.action}\n`;
            msg += `   💡 ${p.reason}\n`;
            msg += `   🆔 \`${p.id}\`\n\n`;
        }
        
        msg += `\n_Reply *YA* untuk approve request pertama_`;
        
        await sendTelegramMessage(chatId, msg);
        return;
    }
    
    // Generate new recommendations
    if (upperText === 'OPTIMASI' || upperText === 'OPT' || upperText === 'OPTIMIZE') {
        await sendTelegramMessage(chatId, '🔄 _Generating optimization recommendations..._');
        
        try {
            const { execSync } = require('child_process');
            const result = execSync(
                `cd /root/.openclaw/workspace && node scripts/google-ads-approval-workflow.js --generate 2>&1`,
                { maxBuffer: 10 * 1024 * 1024, timeout: 120000 }
            );
            
            const parsed = JSON.parse(result.toString());
            
            await sendTelegramMessage(chatId, 
                `✅ *OPTIMIZATION REPORT*\n\n` +
                `📊 Generated: ${parsed.result.total_created} recommendations\n` +
                `🔴 High Priority: ${parsed.result.high_priority}\n\n` +
                `_Silakan reply *YA* untuk approve_`
            );
        } catch (e) {
            await sendTelegramMessage(chatId, `❌ Error generating recommendations: ${e.message}`);
        }
        return;
    }
    
    // Status
    if (upperText === 'STATUS' || upperText === 'ADS') {
        try {
            const { execSync } = require('child_process');
            const result = execSync(
                `cd /root/.openclaw/workspace && node scripts/google-ads-winning-engine.js --dry-run 2>&1 | tail -50`,
                { maxBuffer: 10 * 1024 * 1024, timeout: 60000 }
            );
            
            await sendTelegramMessage(chatId, `📊 *GOOGLE ADS STATUS*\n\n\`\`\`${result.toString().slice(-1500)}\`\`\``);
        } catch (e) {
            await sendTelegramMessage(chatId, `Error: ${e.message}`);
        }
        return;
    }
    
    // Help
    await sendTelegramMessage(chatId, 
        `📚 *GOOGLE ADS COMMANDS*\n\n` +
        `*YA / OK* - Approve & execute first request\n` +
        `*LIST* - Show pending requests\n` +
        `*OPT* - Generate new recommendations\n` +
        `*STATUS* - Show campaign status\n` +
        `*HELP* - Show this help`
    );
}

async function pollTelegram() {
    console.log('📱 Telegram Ads Handler started (polling mode)...');
    
    while (true) {
        try {
            const updates = await getUpdates();
            
            if (updates.ok && updates.result) {
                for (const update of updates.result) {
                    lastUpdateId = update.update_id;
                    
                    // Only process from authorized chat
                    const chatId = update.message?.chat?.id?.toString();
                    const text = update.message?.text || '';
                    
                    if (chatId === CHAT_ID && text) {
                        console.log(`📩 Received from ${chatId}: ${text}`);
                        await handleApprovalCommand(text, chatId);
                    }
                }
            }
        } catch (e) {
            console.error('Polling error:', e.message);
        }
        
        // Wait before next poll
        await new Promise(r => setTimeout(r, 1000));
    }
}

// Start polling
pollTelegram().catch(console.error);
