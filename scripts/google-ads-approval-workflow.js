#!/usr/bin/env node
/**
 * google-ads-approval-workflow.js
 * 
 * Semi-Auto Google Ads Optimization dengan Telegram Approval
 * 
 * Flow:
 * 1. Winning Engine generates recommendations
 * 2. System creates approval request
 * 3. Telegram alert sent to Bos
 * 4. Bos replies "YA" or "OK" to approve
 * 5. System executes the change via Python API
 * 
 * Usage:
 *   node google-ads-approval-workflow.js --generate    # Generate new recommendations
 *   node google-ads-approval-workflow.js --pending      # Show pending approvals
 *   node google-ads-approval-workflow.js --approve <id> # Approve specific request
 *   node google-ads-approval-workflow.js --execute     # Execute approved changes
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const https = require('https');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_OWNER_ID;
const WORKSPACE = '/root/.openclaw/workspace';

// Domain mapping (VERIFIED)
const DOMAIN_MAPPING = {
    'bestproperty.biz': { customer_id: '8321978664', target_market: 'Malaysia' },
    'foryourtrip.id': { customer_id: '8321978664', target_market: 'Indonesia-domestic' },
    'foryoutour.co.id': { customer_id: '8321978664', target_market: 'Inbound-Tourism' },
    'lisaboygayacantika.com': { customer_id: '3759100368', target_market: 'Fashion-Indonesia' },
};

function getDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

// Telegram sending
function sendTelegramMessage(text, parseMode) {
    return new Promise(function(resolve, reject) {
        if (!BOT_TOKEN || !CHAT_ID) {
            console.log('Telegram not configured, skipping');
            resolve(null);
            return;
        }

        const body = JSON.stringify({
            chat_id: CHAT_ID,
            text: text,
            parse_mode: parseMode || 'Markdown'
        });

        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: '/bot' + BOT_TOKEN + '/sendMessage',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length
            }
        };

        const req = https.request(options, function(res) {
            let data = '';
            res.on('data', function(chunk) { data += chunk; });
            res.on('end', function() {
                try {
                    const response = JSON.parse(data);
                    if (response.ok) resolve(response);
                    else reject(new Error(response.description || 'Telegram API error'));
                } catch (e) { reject(e); }
            });
        });

        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

// Convert recommendation to Google Ads API command
function recommendationToCommand(rec, clientConfig) {
    const customerId = clientConfig?.customer_id || '8321978664';
    const action = rec.action || '';
    
    if (action === 'BID_MODIFIER:-30%') {
        return {
            type: 'device_bid',
            command: 'set-device-bid-modifier',
            args: [customerId, '${campaign_id}', 'MOBILE', '-30'],
            description: 'Kurangi mobile bid 30%'
        };
    }
    
    if (action === 'BID_MODIFIER:+20%') {
        return {
            type: 'device_bid',
            command: 'set-device-bid-modifier',
            args: [customerId, '${campaign_id}', 'MOBILE', '+20'],
            description: 'Naikkan mobile bid 20%'
        };
    }
    
    if (action === 'BID_MODIFIER:+30%') {
        return {
            type: 'device_bid',
            command: 'set-device-bid-modifier',
            args: [customerId, '${campaign_id}', 'DESKTOP', '+30'],
            description: 'Naikkan desktop bid 30%'
        };
    }
    
    if (action === 'BID_MODIFIER:-20%') {
        return {
            type: 'device_bid',
            command: 'set-device-bid-modifier',
            args: [customerId, '${campaign_id}', 'MOBILE', '-20'],
            description: 'Kurangi mobile bid 20%'
        };
    }
    
    if (action.startsWith('EXCLUDE_LOCATION:')) {
        const location = action.split(':')[1];
        return {
            type: 'location_exclusion',
            command: 'add-location-exclusion',
            args: [customerId, '${campaign_id}', location],
            description: 'Exclude ' + location + ' dari targeting'
        };
    }
    
    if (action.startsWith('BOOST_HOURS:')) {
        const hours = action.split(':')[1] || '';
        return {
            type: 'dayparting',
            command: 'set-dayparting',
            args: [customerId, '${campaign_id}', hours, '+20'],
            description: 'Boost hours ' + hours
        };
    }
    
    if (action.startsWith('REDUCE_HOURS:')) {
        const parts = action.split(':');
        const range = parts[1];
        const pct = parts[2] || '50';
        return {
            type: 'dayparting',
            command: 'set-dayparting',
            args: [customerId, '${campaign_id}', range, '-' + pct],
            description: 'Reduce hours ' + range
        };
    }
    
    if (action.startsWith('TARGET_CPA:')) {
        return {
            type: 'bidding_strategy',
            command: 'set-target-cpa',
            args: [customerId, '${campaign_id}', action.split(':')[1]],
            description: 'Set Target CPA ' + action.split(':')[1]
        };
    }
    
    if (action === 'MAXIMIZE_CONVERSIONS') {
        return {
            type: 'bidding_strategy',
            command: 'set-maximize-conversions',
            args: [customerId, '${campaign_id}'],
            description: 'Set Maximize Conversions bidding'
        };
    }
    
    if (action === 'ENHANCED_CPC:+20%') {
        return {
            type: 'bidding_strategy',
            command: 'set-ecpc-bid',
            args: [customerId, '${campaign_id}', '+20'],
            description: 'Enhanced CPC +20%'
        };
    }
    
    return {
        type: 'unknown',
        command: null,
        args: [],
        description: action
    };
}

// Execute Python mutation script
async function executeMutation(command, args) {
    const scriptPath = path.join(WORKSPACE, 'skills', 'openclaw-google-ads', 'scripts', 'mutate_google_ads.py');
    
    console.log('Executing: python3 ' + scriptPath + ' ' + command + ' ' + args.join(' '));
    
    try {
        const output = execSync('python3 "' + scriptPath + '" ' + command + ' ' + args.join(' ') + ' --confirm', {
            maxBuffer: 10 * 1024 * 1024,
            timeout: 60000
        });
        return { success: true, output: output.toString() };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Create approval request
async function createApprovalRequest(clientId, clientName, domain, recommendation, clientConfig) {
    const db = getDb();
    const now = new Date().toISOString();
    
    const command = recommendationToCommand(recommendation, clientConfig);
    
    const request = {
        id: 'req_' + Date.now(),
        client_id: clientId,
        client_name: clientName,
        domain: domain,
        type: recommendation.type || command.type,
        action: recommendation.action,
        reason: recommendation.reason,
        priority: recommendation.priority || 'medium',
        expected_impact: recommendation.expected_impact || '',
        command: command.command,
        command_args: JSON.stringify(command.args),
        status: 'pending',
        created_at: now,
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    };
    
    return new Promise(function(resolve, reject) {
        db.run(`
            INSERT INTO ads_approval_requests 
            (id, client_id, client_name, domain, type, action, reason, priority, 
             expected_impact, command, command_args, status, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            request.id, request.client_id, request.client_name, request.domain,
            request.type, request.action, request.reason, request.priority,
            request.expected_impact, request.command, request.command_args,
            request.status, request.created_at, request.expires_at
        ], function(err) {
            if (err) reject(err);
            else resolve(request);
        });
    });
}

// Format Telegram message for approval
function formatApprovalMessage(request) {
    const emoji = {
        'critical': '🔴',
        'high': '🟡',
        'medium': '🟢'
    };
    
    const typeEmoji = {
        'BID_MODIFIER': '📱',
        'location': '📍',
        'dayparting': '⏰',
        'bidding_strategy': '💰',
        'keywords': '🔑',
        'negative_keywords': '🚫'
    };
    
    const priorityEmoji = emoji[request.priority] || '🟢';
    const typeEmo = typeEmoji[request.type] || '📌';
    
    let msg = priorityEmoji + ' *PERMINTAAN OPTIMASI GOOGLE ADS*\n\n';
    msg += '📊 *' + request.client_name + '* (' + request.domain + ')\n';
    msg += '🆔 Request ID: `' + request.id + '`\n\n';
    msg += typeEmo + ' *Aksi:* ' + request.action + '\n';
    msg += '📝 *Alasan:* ' + request.reason + '\n';
    if (request.expected_impact) {
        msg += '🎯 *Dampak:* ' + request.expected_impact + '\n';
    }
    msg += '\n_Reply dengan *YA* atau *OK* untuk approve_';
    
    return msg;
}

// Generate and send approval alerts
async function generateAndAlert() {
    console.log('\n🏆 GENERATING APPROVAL REQUESTS...\n');
    
    const { runWinningEngine } = require('./google-ads-winning-engine');
    const results = await runWinningEngine(null, false);
    
    const db = getDb();
    const created = [];
    
    for (const clientRec of results.recommendations) {
        const clientConfig = DOMAIN_MAPPING[clientRec.domain] || {};
        
        for (const rec of clientRec.recommendations) {
            // Skip low priority for now
            if (rec.priority === 'low') continue;
            
            try {
                const request = await createApprovalRequest(
                    clientRec.client_id,
                    clientRec.client_name,
                    clientRec.domain,
                    rec,
                    clientConfig
                );
                
                created.push(request);
                
                console.log('   ✅ Created: ' + request.id + ' - ' + request.action + ' (' + request.priority + ')');
            } catch (err) {
                console.error('   ❌ Error creating request: ' + err.message);
            }
        }
    }
    
    // Send Telegram alerts for high priority
    const highPriority = created.filter(function(r) { return r.priority === 'critical' || r.priority === 'high'; });
    
    if (highPriority.length > 0) {
        console.log('\n📱 Sending ' + highPriority.length + ' Telegram alerts...');
        
        for (const request of highPriority) {
            const message = formatApprovalMessage(request);
            try {
                await sendTelegramMessage(message);
                console.log('   ✅ Sent alert for ' + request.id);
            } catch (err) {
                console.error('   ❌ Telegram error: ' + err.message);
            }
        }
    }
    
    return {
        total_created: created.length,
        high_priority: highPriority.length,
        requests: created
    };
}

// Show pending approvals
async function showPending() {
    const db = getDb();
    
    return new Promise(function(resolve, reject) {
        db.all(`
            SELECT * FROM ads_approval_requests 
            WHERE status = 'pending' 
            AND datetime(expires_at) > datetime('now')
            ORDER BY priority DESC, created_at DESC
        `, function(err, rows) {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

// Approve request
async function approveRequest(requestId) {
    const db = getDb();
    
    return new Promise(function(resolve, reject) {
        db.run(`
            UPDATE ads_approval_requests 
            SET status = 'approved', approved_at = ?
            WHERE id = ?
        `, [new Date().toISOString(), requestId], function(err) {
            if (err) reject(err);
            else resolve(this.changes > 0);
        });
    });
}

// Execute approved changes
async function executeApproved() {
    const db = getDb();
    
    const approved = await new Promise(function(resolve, reject) {
        db.all(`
            SELECT * FROM ads_approval_requests 
            WHERE status = 'approved' 
            AND datetime(executed_at) IS NULL
            ORDER BY created_at ASC
        `, function(err, rows) {
            if (err) reject(err);
            else resolve(rows);
        });
    });
    
    const results = [];
    
    for (const request of approved) {
        console.log('\n📋 Executing: ' + request.action);
        console.log('   Client: ' + request.client_name);
        console.log('   Reason: ' + request.reason);
        
        // Parse command args
        let args = JSON.parse(request.command_args || '[]');
        
        // Replace ${campaign_id} with actual campaign ID from DB
        const campaigns = await new Promise(function(resolve, reject) {
            db.all(`
                SELECT campaign_id FROM campaign_dna 
                WHERE client_id = ? 
                ORDER BY conversions_total DESC 
                LIMIT 1
            `, [request.client_id], function(err, rows) {
                if (err) reject(err);
                else resolve(rows);
            });
        });
        
        if (campaigns.length > 0) {
            args = args.map(function(arg) { 
                return arg.replace('${campaign_id}', campaigns[0].campaign_id);
            });
        }
        
        if (request.command) {
            const result = await executeMutation(request.command, args);
            
            if (result.success) {
                db.run(`
                    UPDATE ads_approval_requests 
                    SET status = 'executed', executed_at = ?, execution_result = ?
                    WHERE id = ?
                `, [new Date().toISOString(), result.output, request.id]);
                
                results.push({ id: request.id, success: true, output: result.output });
                console.log('   ✅ Executed successfully');
            } else {
                db.run(`
                    UPDATE ads_approval_requests 
                    SET status = 'failed', executed_at = ?, execution_result = ?
                    WHERE id = ?
                `, [new Date().toISOString(), result.error, request.id]);
                
                results.push({ id: request.id, success: false, error: result.error });
                console.log('   ❌ Failed: ' + result.error);
            }
        }
    }
    
    return results;
}

// CLI
async function main() {
    const args = process.argv.slice(2);
    const command = args[0];
    
    // Create approval table if not exists
    const db = getDb();
    db.run(`
        CREATE TABLE IF NOT EXISTS ads_approval_requests (
            id TEXT PRIMARY KEY,
            client_id TEXT,
            client_name TEXT,
            domain TEXT,
            type TEXT,
            action TEXT,
            reason TEXT,
            priority TEXT,
            expected_impact TEXT,
            command TEXT,
            command_args TEXT,
            status TEXT DEFAULT 'pending',
            created_at TEXT,
            expires_at TEXT,
            approved_at TEXT,
            approved_by TEXT,
            executed_at TEXT,
            execution_result TEXT,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )
    `);
    
    switch (command) {
        case '--generate':
            const genResult = await generateAndAlert();
            console.log('\n' + JSON.stringify({ ok: true, result: genResult }, null, 2));
            break;
            
        case '--pending':
            const pending = await showPending();
            console.log('\n📋 PENDING APPROVALS: ' + pending.length);
            for (const p of pending) {
                const emoji = p.priority === 'critical' ? '🔴' : p.priority === 'high' ? '🟡' : '🟢';
                console.log(emoji + ' ' + p.id + ' - ' + p.action + ' (' + p.client_name + ')');
            }
            break;
            
        case '--approve':
            const reqId = args[1];
            if (!reqId) {
                console.error('Usage: --approve <request_id>');
                process.exit(1);
            }
            const approved = await approveRequest(reqId);
            console.log(approved ? '✅ Approved: ' + reqId : '❌ Request not found: ' + reqId);
            break;
            
        case '--execute':
            const execResult = await executeApproved();
            console.log('\n' + JSON.stringify({ ok: true, executed: execResult }, null, 2));
            break;
            
        default:
            console.log(`
Google Ads Approval Workflow
============================

Usage: node google-ads-approval-workflow.js <command>

Commands:
  --generate    Generate recommendations and send Telegram alerts
  --pending     Show pending approval requests
  --approve ID  Approve specific request (after Bos confirms via Telegram)
  --execute     Execute approved changes

Flow:
  1. Run: node google-ads-approval-workflow.js --generate
  2. Telegram alert sent to Bos
  3. Bos confirms in Telegram or run: --approve <id>
  4. Run: node google-ads-approval-workflow.js --execute
            `);
    }
    
    db.close();
}

if (require.main === module) {
    main().catch(function(err) {
        console.error('Fatal error:', err);
        process.exit(1);
    });
}

module.exports = { 
    generateAndAlert, 
    showPending, 
    approveRequest, 
    executeApproved,
    createApprovalRequest,
    sendTelegramMessage
};
