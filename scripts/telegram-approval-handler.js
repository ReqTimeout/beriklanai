// scripts/telegram-approval-handler.js
// Telegram Approval Command Handler
// Usage: Called from telegram-bot.js when message matches approval pattern

'use strict';

const db = require('better-sqlite3')('/root/.openclaw/workspace/agency.db');
const { sendAlertToChat } = require('./middleware/alert');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

const ADMIN_CHAT_ID = getOwnerTelegramChatId();

// Command patterns
const APPROVE_PATTERN = /^approve\s+(.+)/i;
const REJECT_PATTERN = /^reject\s+(.+)/i;
const DELAY_PATTERN = /^delay\s+(\d+)(?:\s+days?:(\d+))?/i;
const SHOW_PATTERN = /^show\s+(\d+)/i;
const LIST_PATTERN = /^list$/i;
const QUEUE_PATTERN = /^queue$/i;
const SUMMARY_PATTERN = /^summary$/i;
const SKIP_PATTERN = /^skip$/i;
const DONE_PATTERN = /^done$/i;

/**
 * Parse approval command and return parsed intent
 */
function parseCommand(message) {
    const text = message.trim();
    
    // Approve commands
    let match = text.match(APPROVE_PATTERN);
    if (match) {
        const items = match[1].trim();
        if (items.toLowerCase() === 'all') {
            return { action: 'approve_all', items: null };
        } else if (items.toLowerCase() === 'high') {
            return { action: 'approve_high', items: null };
        } else if (items.toLowerCase() === 'low') {
            return { action: 'approve_low', items: null };
        } else {
            const nums = items.split(',').map(s => parseInt(s.trim())).filter(n => !isNaN(n));
            return { action: 'approve_items', items: nums };
        }
    }
    
    // Reject commands
    match = text.match(REJECT_PATTERN);
    if (match) {
        const items = match[1].trim();
        const nums = items.split(',').map(s => parseInt(s.trim())).filter(n => !isNaN(n));
        return { action: 'reject_items', items: nums };
    }
    
    // Delay command
    match = text.match(DELAY_PATTERN);
    if (match) {
        return { action: 'delay_item', items: [parseInt(match[1])], days: parseInt(match[2]) || null };
    }
    
    // Show single item
    match = text.match(SHOW_PATTERN);
    if (match) {
        return { action: 'show_item', items: [parseInt(match[1])] };
    }
    
    // List pending
    if (LIST_PATTERN.test(text)) return { action: 'list_pending' };
    
    // Queue summary
    if (QUEUE_PATTERN.test(text)) return { action: 'queue_summary' };
    
    // Summary
    if (SUMMARY_PATTERN.test(text)) return { action: 'queue_summary' };
    
    // Skip
    if (SKIP_PATTERN.test(text)) return { action: 'skip' };
    
    // Done
    if (DONE_PATTERN.test(text)) return { action: 'done' };
    
    return null;
}

/**
 * Get pending items from queue
 */
function getPendingItems(limit = 133) {
    return db.prepare(`
        SELECT 
            q.rowid as id,
            q.client_id,
            c.nama as client_name,
            q.action_area,
            q.priority,
            q.recommendation,
            q.primary_metric,
            q.created_at
        FROM strategy_action_queue q
        LEFT JOIN clients c ON q.client_id = c.client_id
        WHERE q.approval_status = 'pending'
        ORDER BY 
            CASE q.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
            q.created_at ASC
        LIMIT ?
    `).all(limit);
}

/**
 * Get single item by rowid
 */
function getItem(rowid) {
    return db.prepare(`
        SELECT 
            rowid as id,
            q.client_id,
            c.nama as client_name,
            q.action_area,
            q.priority,
            q.recommendation,
            q.primary_metric,
            q.expected_outcome,
            q.status,
            q.created_at,
            q.approval_status,
            q.delegated_worker,
            q.metric_value_before,
            q.metric_value_after
        FROM strategy_action_queue q
        JOIN clients c ON q.client_id = c.client_id
        WHERE q.rowid = ?
    `).get(rowid);
}

/**
 * Approve items
 */
function approveItems(ids) {
    const stmt = db.prepare(`
        UPDATE strategy_action_queue 
        SET approval_status = 'approved',
            approved_at = CURRENT_TIMESTAMP,
            status = 'approved'
        WHERE rowid = ? AND approval_status = 'pending'
    `);
    
    let approved = 0;
    for (const id of ids) {
        const result = stmt.run(id);
        if (result.changes > 0) approved++;
    }
    return approved;
}

/**
 * Approve all pending items (with limit for safety)
 */
function approveAll(maxBatch = 10) {
    const pending = getPendingItems(maxBatch);
    if (pending.length === 0) return { approved: 0, message: 'No pending items' };
    
    const ids = pending.map(p => p.id);
    const approved = approveItems(ids);
    
    return { 
        approved,
        remaining: db.prepare("SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE approval_status='pending'").get().cnt,
        message: `Approved ${approved} items. ${remaining} remaining.`
    };
}

/**
 * Approve high priority items
 */
function approveHigh() {
    const pending = getPendingItems(100).filter(p => p.priority === 'high' || p.priority === 'critical');
    if (pending.length === 0) return { approved: 0, message: 'No high priority items' };
    
    const ids = pending.map(p => p.id);
    const approved = approveItems(ids);
    
    return { approved, message: `Approved ${approved} high priority items.` };
}

/**
 * Reject items
 */
function rejectItems(ids, reason = 'rejected_by_bos') {
    const stmt = db.prepare(`
        UPDATE strategy_action_queue 
        SET approval_status = 'rejected',
            approval_note = ?
        WHERE rowid = ? AND approval_status = 'pending'
    `);
    
    let rejected = 0;
    for (const id of ids) {
        const result = stmt.run(reason, id);
        if (result.changes > 0) rejected++;
    }
    return rejected;
}

/**
 * Delay item
 */
function delayItem(id, days = 3) {
    const delayDate = new Date();
    delayDate.setDate(delayDate.getDate() + (days || 3));
    
    const stmt = db.prepare(`
        UPDATE strategy_action_queue 
        SET approval_status = 'delayed',
            approval_note = 'Delayed ' + ? + ' days by Bos',
            updated_at = CURRENT_TIMESTAMP
        WHERE rowid = ?
    `);
    
    return stmt.run(days, id);
}

/**
 * Format item for display
 */
function formatItem(item, index) {
    const age = Math.round((Date.now() - new Date(item.created_at).getTime()) / (1000 * 60 * 60));
    return `• [${item.id}] ${item.client_name}: ${item.recommendation.substring(0, 80)}... (${item.priority}, ${age}h)`;
}

/**
 * Format item detail
 */
function formatItemDetail(item) {
    const age = Math.round((Date.now() - new Date(item.created_at).getTime()) / (1000 * 60 * 60));
    return `
📋 Item #${item.id}

Client: ${item.client_name}
Priority: ${item.priority.toUpperCase()}
Created: ${age}h ago
Status: ${item.status}
Worker: ${item.delegated_worker || 'none'}

📝 Action Area: ${item.action_area}

💡 Recommendation:
${item.recommendation}

📊 Primary Metric: ${item.primary_metric || 'N/A'}
Expected Outcome: ${item.expected_outcome || 'N/A'}

Before: ${item.metric_value_before || 'N/A'}
After: ${item.metric_value_after || 'N/A'}
`;
}

/**
 * Build queue notification message
 */
function buildQueueNotification() {
    const pending = getPendingItems(12);
    if (pending.length === 0) {
        return { text: '✅ Queue empty! No pending items.', stats: { high: 0, medium: 0, low: 0, total: 0 } };
    }
    
    const high = pending.filter(p => p.priority === 'high' || p.priority === 'critical');
    const medium = pending.filter(p => p.priority === 'medium');
    const low = pending.filter(p => p.priority === 'low');
    
    let text = `📋 APPROVAL QUEUE - ${pending.length} items pending\n\n`;
    
    if (high.length > 0) {
        text += `🔴 HIGH PRIORITY (${high.length}):\n`;
        high.slice(0, 5).forEach((p, i) => {
            text += `${formatItem(p, i + 1)}\n`;
        });
        if (high.length > 5) text += `... and ${high.length - 5} more\n`;
        text += '\n';
    }
    
    if (medium.length > 0) {
        text += `🟡 MEDIUM PRIORITY (${medium.length}):\n`;
        medium.slice(0, 3).forEach((p, i) => {
            text += `${formatItem(p, high.length + i + 1)}\n`;
        });
        if (medium.length > 3) text += `... and ${medium.length - 3} more\n`;
        text += '\n';
    }
    
    if (low.length > 0) {
        text += `🟢 LOW PRIORITY (${low.length}):\n`;
        low.slice(0, 2).forEach((p, i) => {
            text += `${formatItem(p, high.length + medium.length + i + 1)}\n`;
        });
        text += '\n';
    }
    
    text += `⚡ Quick Actions:\n`;
    text += `→ approve N         (approve item #N)\n`;
    text += `→ approve high      (approve all high priority)\n`;
    text += `→ approve all       (approve ALL - use with caution!)\n`;
    text += `→ show N           (view detail item #N)\n`;
    text += `→ reject N          (reject item #N)\n`;
    text += `→ delay N days:3   (delay item #N for 3 days)\n`;
    text += `→ list              (show all pending)\n`;
    text += `→ summary           (show queue stats)\n\n`;
    text += `Reply with command to approve/reject/delay`;
    
    return { 
        text, 
        stats: { high: high.length, medium: medium.length, low: low.length, total: pending.length } 
    };
}

/**
 * Main handler - parse message and execute
 */
async function handleApprovalMessage(message, chatId) {
    // Only respond to admin
    if (!ADMIN_CHAT_ID || chatId !== ADMIN_CHAT_ID) {
        return null; // Ignore non-admin messages
    }
    
    const parsed = parseCommand(message);
    if (!parsed) {
        return null; // Not an approval command
    }
    
    console.log(`[ApprovalHandler] Action: ${parsed.action}, Items: ${JSON.stringify(parsed.items)}`);
    
    let responseText = '';
    
    switch (parsed.action) {
        case 'approve_items': {
            const approved = approveItems(parsed.items);
            responseText = `✅ Approved ${approved} item(s): ${parsed.items.join(', #')}`;
            break;
        }
        
        case 'approve_all': {
            // Safety check - confirm
            if (!message.toLowerCase().includes('confirm')) {
                const result = approveAll(10); // Limit to 10 for safety
                responseText = `⚠️ Batch approved ${result.approved} items.\n${result.message}`;
                responseText += `\n\nTo approve ALL (133 items), reply: "approve all confirm"`;
            } else {
                const result = approveAll(133);
                responseText = `✅ Batch approved ${result.approved} items.\n${result.message}`;
            }
            break;
        }
        
        case 'approve_high': {
            const result = approveHigh();
            responseText = result.message;
            break;
        }
        
        case 'approve_low': {
            const pending = getPendingItems(100).filter(p => p.priority === 'low' || p.priority === 'medium');
            if (pending.length === 0) {
                responseText = 'No low/medium priority items to approve.';
            } else {
                const ids = pending.map(p => p.id);
                const approved = approveItems(ids);
                responseText = `✅ Approved ${approved} low/medium priority items.`;
            }
            break;
        }
        
        case 'reject_items': {
            const rejected = rejectItems(parsed.items);
            responseText = `❌ Rejected ${rejected} item(s): ${parsed.items.join(', #')}`;
            break;
        }
        
        case 'delay_item': {
            const id = parsed.items[0];
            const days = parsed.days || 3;
            delayItem(id, days);
            responseText = `⏸️ Item #${id} delayed for ${days} days.`;
            break;
        }
        
        case 'show_item': {
            const item = getItem(parsed.items[0]);
            if (!item) {
                responseText = `❌ Item #${parsed.items[0]} not found.`;
            } else {
                responseText = formatItemDetail(item);
            }
            break;
        }
        
        case 'list_pending': {
            const pending = getPendingItems(10);
            if (pending.length === 0) {
                responseText = '✅ Queue empty!';
            } else {
                responseText = `📋 PENDING ITEMS (${pending.length} shown):\n\n`;
                pending.forEach((p, i) => {
                    responseText += formatItem(p, i + 1) + '\n';
                });
            }
            break;
        }
        
        case 'queue_summary': {
            const { text, stats } = buildQueueNotification();
            responseText = text;
            break;
        }
        
        case 'skip':
        case 'done': {
            responseText = '✅ OK, skipped.';
            break;
        }
        
        default:
            return null;
    }
    
    return responseText;
}

/**
 * Send queue notification to admin
 */
async function sendQueueNotification() {
    const { text, stats } = buildQueueNotification();
    
    if (!ADMIN_CHAT_ID || stats.total === 0) {
        return; // No pending items, no notification needed
    }
    
    await sendAlertToChat(ADMIN_CHAT_ID, text);
}

module.exports = {
    handleApprovalMessage,
    sendQueueNotification,
    parseCommand,
    getPendingItems,
    getItem,
    approveItems,
    approveAll,
    approveHigh,
    rejectItems,
    delayItem,
    buildQueueNotification,
    ADMIN_CHAT_ID
};
