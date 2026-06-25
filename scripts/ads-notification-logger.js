#!/usr/bin/env node
'use strict';

/**
 * ads-notification-logger.js
 * Utility to log Google Ads division notifications to DB for AI learning
 * All notifications are saved with full context for future pattern learning
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

let db = null;

function getDb() {
    if (!db) {
        db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    }
    return db;
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

// Notification types for Google Ads division
const NOTIF_TYPES = {
    // Performance alerts
    CAMPAIGN_DEAD: 'campaign_dead',
    BUDGET_EXHAUSTED: 'budget_exhausted',
    CPA_SPIKE: 'cpa_spike',
    CTR_DROP: 'ctr_drop',
    NO_IMPRESSIONS: 'no_impressions',
    CONVERSION_SPIKE: 'conversion_spike',

    // Daily reports
    DAILY_BRIEF: 'daily_brief',
    WEEKLY_REPORT: 'weekly_report',
    MONTHLY_REPORT: 'monthly_report',

    // Strategy
    STRATEGY_PROPOSED: 'strategy_proposed',
    STRATEGY_APPROVED: 'strategy_approved',
    STRATEGY_REJECTED: 'strategy_rejected',
    STRATEGY_EXECUTED: 'strategy_executed',

    // Keyword intelligence
    KEYWORD_DISCOVERED: 'keyword_discovered',
    ZERO_CPC_KEYWORD: 'zero_cpc_keyword',
    LONGTAIL_OPPORTUNITY: 'longtail_opportunity',
    COMPETITOR_KEYWORD: 'competitor_keyword',

    // Health checks
    HEALTH_CHECK: 'health_check',
    TRACKING_BROKEN: 'tracking_broken',
    DATA_STALE: 'data_stale',
    API_ERROR: 'api_error',

    // Campaign changes
    CAMPAIGN_CREATED: 'campaign_created',
    CAMPAIGN_PAUSED: 'campaign_paused',
    CAMPAIGN_RESUMED: 'campaign_resumed',
    BUDGET_CHANGED: 'budget_changed',
    BID_CHANGED: 'bid_changed',
    KEYWORD_ADDED: 'keyword_added',
    NEGATIVE_KEYWORD_ADDED: 'negative_keyword_added',

    // Approval queue
    APPROVAL_ESCALATED: 'approval_escalated',
    QUEUE_REMINDER: 'queue_reminder',

    // Generic
    INFO: 'info',
    WARNING: 'warning',
    ERROR: 'error',
    SUCCESS: 'success'
};

const LEVELS = {
    CRITICAL: 'CRITICAL',
    HIGH: 'HIGH',
    MEDIUM: 'MEDIUM',
    LOW: 'LOW',
    INFO: 'INFO'
};

/**
 * Log a notification to DB
 * @param {Object} params
 * @param {string} params.clientId - Client ID
 * @param {string} params.clientName - Client name
 * @param {string} params.notificationType - Type from NOTIF_TYPES
 * @param {string} params.level - Level from LEVELS
 * @param {string} params.title - Short title
 * @param {string} params.message - Full message
 * @param {Object} [params.data] - Additional data as JSON
 * @param {string} [params.campaignId] - Campaign ID if applicable
 * @param {string} [params.campaignName] - Campaign name if applicable
 * @param {number} [params.metricBefore] - Metric before change
 * @param {number} [params.metricAfter] - Metric after change
 * @param {number} [params.metricDelta] - Delta (after - before)
 * @param {string} [params.sourceScript] - Source script name
 * @param {string} [params.telegramMsgId] - Telegram message ID
 */
async function logNotification({
    clientId,
    clientName = null,
    notificationType,
    level = LEVELS.INFO,
    title = '',
    message,
    data = null,
    campaignId = null,
    campaignName = null,
    metricBefore = null,
    metricAfter = null,
    metricDelta = null,
    sourceScript = null,
    telegramMsgId = null
}) {
    if (!clientId || !notificationType || !message) {
        throw new Error('clientId, notificationType, and message are required');
    }

    const dataJson = data ? JSON.stringify(data) : null;
    const source = sourceScript || 'ads-notification-logger';

    const sql = `
        INSERT INTO ads_notifications_log (
            client_id, client_name, notification_type, level, title, message,
            data_json, campaign_id, campaign_name,
            metric_before, metric_after, metric_delta,
            source_script, sent_via, telegram_msg_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'telegram', ?)
    `;

    try {
        await dbRun(sql, [
            clientId,
            clientName,
            notificationType,
            level,
            title,
            message,
            dataJson,
            campaignId,
            campaignName,
            metricBefore,
            metricAfter,
            metricDelta,
            source,
            telegramMsgId
        ]);

        const lastId = await new Promise((resolve, reject) => {
            getDb().get('SELECT last_insert_rowid() as id', [], (err, row) => {
                if (err) return reject(err);
                resolve(row.id);
            });
        });

        console.log(`[AdsNotificationLogger] Logged: ${notificationType} for ${clientId} (ID: ${lastId})`);
        return lastId;
    } catch (err) {
        console.error(`[AdsNotificationLogger] Failed to log notification: ${err.message}`);
        throw err;
    }
}

/**
 * Log campaign update (change detection)
 */
async function logCampaignUpdate({
    clientId,
    campaignId,
    campaignName,
    updateType,
    fieldChanged = null,
    oldValue = null,
    newValue = null,
    sourceScript = null,
    rawData = null
}) {
    if (!clientId || !campaignId || !updateType) {
        throw new Error('clientId, campaignId, and updateType are required');
    }

    const sql = `
        INSERT INTO ads_campaign_updates (
            client_id, campaign_id, campaign_name, update_type,
            field_changed, old_value, new_value, source_script, raw_data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    try {
        const result = await dbRun(sql, [
            clientId,
            campaignId,
            campaignName,
            updateType,
            fieldChanged,
            oldValue,
            newValue,
            sourceScript || 'ads-notification-logger',
            rawData ? JSON.stringify(rawData) : null
        ]);

        console.log(`[AdsNotificationLogger] Campaign update: ${updateType} for ${campaignId}`);
        return result;
    } catch (err) {
        console.error(`[AdsNotificationLogger] Failed to log campaign update: ${err.message}`);
        throw err;
    }
}

/**
 * Get notifications for a client (for AI learning)
 */
async function getClientNotifications(clientId, options = {}) {
    const {
        limit = 100,
        offset = 0,
        type = null,
        level = null,
        since = null
    } = options;

    let sql = 'SELECT * FROM ads_notifications_log WHERE client_id = ?';
    const params = [clientId];

    if (type) {
        sql += ' AND notification_type = ?';
        params.push(type);
    }

    if (level) {
        sql += ' AND level = ?';
        params.push(level);
    }

    if (since) {
        sql += ' AND created_at >= ?';
        params.push(since);
    }

    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return dbAll(sql, params);
}

/**
 * Get recent notifications by type across all clients (for pattern learning)
 */
async function getRecentByType(notificationType, options = {}) {
    const { limit = 50, hoursBack = 24 } = options;

    const since = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();

    const sql = `
        SELECT * FROM ads_notifications_log
        WHERE notification_type = ? AND created_at >= ?
        ORDER BY created_at DESC LIMIT ?
    `;

    return dbAll(sql, [notificationType, since, limit]);
}

/**
 * Get campaign change history (for learning what works)
 */
async function getCampaignUpdateHistory(clientId, campaignId, options = {}) {
    const { limit = 50, since = null } = options;

    let sql = 'SELECT * FROM ads_campaign_updates WHERE client_id = ? AND campaign_id = ?';
    const params = [clientId, campaignId];

    if (since) {
        sql += ' AND detected_at >= ?';
        params.push(since);
    }

    sql += ' ORDER BY detected_at DESC LIMIT ?';
    params.push(limit);

    return dbAll(sql, params);
}

/**
 * Get notification stats for AI learning
 */
async function getNotificationStats(clientId, options = {}) {
    const { days = 7 } = options;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const sql = `
        SELECT
            notification_type,
            level,
            COUNT(*) as count,
            MIN(created_at) as first_seen,
            MAX(created_at) as last_seen
        FROM ads_notifications_log
        WHERE client_id = ? AND created_at >= ?
        GROUP BY notification_type, level
        ORDER BY count DESC
    `;

    return dbAll(sql, [clientId, since]);
}

module.exports = {
    NOTIF_TYPES,
    LEVELS,
    logNotification,
    logCampaignUpdate,
    getClientNotifications,
    getRecentByType,
    getCampaignUpdateHistory,
    getNotificationStats
};

// CLI test
if (require.main === module) {
    (async () => {
        const args = process.argv.slice(2);
        const subcommand = args[0];

        try {
            if (subcommand === 'test') {
                // Test logging
                const testClientId = 'client_1774638038094'; // Best Property
                const id = await logNotification({
                    clientId: testClientId,
                    clientName: 'Best Property Listing',
                    notificationType: NOTIF_TYPES.INFO,
                    level: LEVELS.INFO,
                    title: 'Test Notification',
                    message: 'This is a test notification from ads-notification-logger.js',
                    sourceScript: 'ads-notification-logger.test'
                });
                console.log(`✅ Test notification logged with ID: ${id}`);

            } else if (subcommand === 'stats') {
                const clientId = args[1];
                if (!clientId) {
                    console.log('Usage: node ads-notification-logger.js stats <client_id>');
                    process.exit(1);
                }
                const stats = await getNotificationStats(clientId, { days: 7 });
                console.log('Notification Stats:');
                console.log(JSON.stringify(stats, null, 2));

            } else if (subcommand === 'recent') {
                const type = args[1] || NOTIF_TYPES.DAILY_BRIEF;
                const recent = await getRecentByType(type, { limit: 10, hoursBack: 24 });
                console.log(`Recent ${type} notifications:`);
                console.log(JSON.stringify(recent, null, 2));

            } else {
                console.log('Usage: node ads-notification-logger.js [test|stats <client_id>|recent <type>]');
                console.log('Types:', Object.values(NOTIF_TYPES).join(', '));
            }
        } catch (err) {
            console.error('Error:', err.message);
            process.exit(1);
        } finally {
            if (db) db.close();
        }
    })();
}
