/**
 * Google Ads Real-time Webhook Handler
 * 
 * Handles incoming webhook notifications from Google Ads API for:
 * - Campaign status changes
 * - Budget alerts
 * - Performance anomalies
 * - Approval notifications
 * 
 * Usage:
 *   POST /api/webhooks/google-ads
 *   Headers: X-Webhook-Secret: <WEBHOOK_SECRET>
 *   Body: { event_type, customer_id, campaign_id, data }
 * 
 * Cron: Real-time trigger via external webhook service (e.g., Google Cloud Functions)
 */

const express = require('express');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WEBHOOK_SECRET = process.env.GOOGLE_ADS_WEBHOOK_SECRET || 'dev-secret-change-me';

const app = express();
app.use(express.json());

// ─── Webhook Signature Verification ─────────────────────────────────────────
function verifyWebhookSignature(payload, signature, secret = WEBHOOK_SECRET) {
    if (!signature) return false;
    const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(JSON.stringify(payload))
        .digest('hex');
    return crypto.timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(expectedSig)
    );
}

// ─── Event Handlers ─────────────────────────────────────────────────────────
const EVENT_HANDLERS = {
    'campaign.status_changed': handleCampaignStatusChange,
    'campaign.budget_exhausted': handleBudgetAlert,
    'campaign.performance_drop': handlePerformanceAlert,
    'adgroup.status_changed': handleAdGroupStatusChange,
    'keyword.performance_alert': handleKeywordAlert,
    'approval.status_changed': handleApprovalStatusChange,
};

async function handleCampaignStatusChange(event) {
    const { customer_id, campaign_id, old_status, new_status, campaign_name } = event.data;
    console.log(`[Webhook] Campaign status changed: ${campaign_name} (${campaign_id}) - ${old_status} → ${new_status}`);
    
    // Log to database
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        db.prepare(`
            INSERT INTO webhook_events (event_type, customer_id, campaign_id, payload, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `).run('campaign.status_changed', customer_id, campaign_id, JSON.stringify(event.data));
        
        // Alert if campaign was paused unexpectedly
        if (new_status === 'PAUSED' && old_status === 'ENABLED') {
            await sendAlert('warning', {
                emoji: '⚠️',
                title: `Campaign Paused: ${campaign_name}`,
                detail: `Campaign ${campaign_id} on customer ${customer_id} was paused unexpectedly`,
                impact: 'Campaign will stop serving ads',
            });
        }
        
        // Alert if campaign was enabled
        if (new_status === 'ENABLED' && old_status === 'PAUSED') {
            await sendAlert('info', {
                emoji: '✅',
                title: `Campaign Enabled: ${campaign_name}`,
                detail: `Campaign ${campaign_id} on customer ${customer_id} is now running`,
                impact: 'Campaign will start serving ads',
            });
        }
    } finally {
        db.close();
    }
    
    return { success: true, action: 'logged' };
}

async function handleBudgetAlert(event) {
    const { customer_id, campaign_id, campaign_name, budget_amount, spent_amount } = event.data;
    console.log(`[Webhook] Budget alert: ${campaign_name} - ${spent_amount}/${budget_amount}`);
    
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        db.prepare(`
            INSERT INTO webhook_events (event_type, customer_id, campaign_id, payload, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `).run('campaign.budget_exhausted', customer_id, campaign_id, JSON.stringify(event.data));
        
        await sendAlert('urgent', {
            emoji: '🚨',
            title: `Budget Alert: ${campaign_name}`,
            detail: `Campaign has spent ${spent_amount} of ${budget_amount}`,
            impact: 'Campaign may stop serving if budget runs out',
        });
    } finally {
        db.close();
    }
    
    return { success: true, action: 'alerted' };
}

async function handlePerformanceAlert(event) {
    const { customer_id, campaign_id, campaign_name, metric, current_value, threshold } = event.data;
    console.log(`[Webhook] Performance alert: ${campaign_name} - ${metric} dropped to ${current_value}`);
    
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        db.prepare(`
            INSERT INTO webhook_events (event_type, customer_id, campaign_id, payload, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `).run('campaign.performance_drop', customer_id, campaign_id, JSON.stringify(event.data));
        
        // Create anomaly log entry
        db.prepare(`
            INSERT INTO anomaly_log (customer_id, campaign_id, anomaly_type, description, metric_value, threshold, created_at)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        `).run(customer_id, campaign_id, 'performance_drop', `${metric} dropped below threshold`, current_value, threshold);
    } finally {
        db.close();
    }
    
    return { success: true, action: 'logged' };
}

async function handleAdGroupStatusChange(event) {
    const { customer_id, campaign_id, ad_group_id, old_status, new_status } = event.data;
    console.log(`[Webhook] AdGroup status changed: ${ad_group_id} - ${old_status} → ${new_status}`);
    
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        db.prepare(`
            INSERT INTO webhook_events (event_type, customer_id, campaign_id, payload, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `).run('adgroup.status_changed', customer_id, campaign_id, JSON.stringify(event.data));
    } finally {
        db.close();
    }
    
    return { success: true, action: 'logged' };
}

async function handleKeywordAlert(event) {
    const { customer_id, campaign_id, ad_group_id, keyword_id, alert_type, details } = event.data;
    console.log(`[Webhook] Keyword alert: ${keyword_id} - ${alert_type}`);
    
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        db.prepare(`
            INSERT INTO webhook_events (event_type, customer_id, campaign_id, payload, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `).run('keyword.performance_alert', customer_id, campaign_id, JSON.stringify(event.data));
    } finally {
        db.close();
    }
    
    return { success: true, action: 'logged' };
}

async function handleApprovalStatusChange(event) {
    const { customer_id, campaign_id, ad_id, old_status, new_status, disapproval_reasons } = event.data;
    console.log(`[Webhook] Ad approval changed: ${ad_id} - ${old_status} → ${new_status}`);
    
    if (new_status === 'DISAPPROVED') {
        await sendAlert('warning', {
            emoji: '❌',
            title: `Ad Disapproved`,
            detail: `Ad ${ad_id} was disapproved. Reasons: ${disapproval_reasons?.join(', ') || 'Unknown'}`,
            impact: 'Ad will not serve until approved',
        });
    }
    
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        db.prepare(`
            INSERT INTO webhook_events (event_type, customer_id, campaign_id, payload, created_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `).run('approval.status_changed', customer_id, campaign_id, JSON.stringify(event.data));
    } finally {
        db.close();
    }
    
    return { success: true, action: 'logged' };
}

// ─── Main Webhook Endpoint ───────────────────────────────────────────────────
app.post('/webhooks/google-ads', async (req, res) => {
    try {
        // Verify signature
        const signature = req.headers['x-webhook-signature'];
        const rawBody = JSON.stringify(req.body);
        
        if (!verifyWebhookSignature(req.body, signature)) {
            console.warn('[Webhook] Invalid signature');
            return res.status(401).json({ error: 'Invalid signature' });
        }
        
        const event = req.body;
        const eventType = event.event_type;
        
        console.log(`[Webhook] Received event: ${eventType}`);
        
        const handler = EVENT_HANDLERS[eventType];
        if (!handler) {
            console.warn(`[Webhook] Unknown event type: ${eventType}`);
            return res.status(400).json({ error: `Unknown event type: ${eventType}` });
        }
        
        const result = await handler(event);
        res.json({ success: true, ...result });
        
    } catch (error) {
        console.error('[Webhook] Error processing webhook:', error);
        res.status(500).json({ error: error.message });
    }
});

// ─── Health Check ────────────────────────────────────────────────────────────
app.get('/webhooks/google-ads/health', (req, res) => {
    res.json({ status: 'ok', service: 'google-ads-webhook' });
});

// ─── Initialize Database ─────────────────────────────────────────────────────
function initWebhookTables() {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS webhook_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            customer_id TEXT,
            campaign_id TEXT,
            payload TEXT,
            processed_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE INDEX IF NOT EXISTS idx_webhook_events_type ON webhook_events(event_type)
    `);
    
    db.run(`
        CREATE INDEX IF NOT EXISTS idx_webhook_events_customer ON webhook_events(customer_id)
    `);
    
    db.close();
    console.log('[Webhook] Database tables initialized');
}

// ─── CLI Mode ─────────────────────────────────────────────────────────────────
if (require.main === module) {
    const port = process.env.WEBHOOK_PORT || 3001;
    initWebhookTables();
    app.listen(port, () => {
        console.log(`[Webhook] Google Ads webhook server listening on port ${port}`);
    });
}

module.exports = { app, verifyWebhookSignature };
