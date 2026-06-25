// scripts/outbound/_base.js
// Shared utilities for all outbound worker scripts.
// Every worker uses getDB(), getSettings(), checkRateLimit(), logRun(), and enforceGuardrails().

'use strict';

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const TOGGLES_PATH = path.join(WORKSPACE, 'config/skill-toggles.json');

// ─── DB helpers ──────────────────────────────────────────────────────────────

function getDB() {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    db.run("PRAGMA busy_timeout = 5000");
    return db;
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (err, row) => err ? reject(err) : resolve(row)));
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows)));
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function (err) {
        if (err) return reject(err);
        resolve(this);
    }));
}

// ─── Feature flag + guardrails ───────────────────────────────────────────────

async function enforceGuardrails(db, clientId, workerName) {
    // Gate 1: Global feature flag
    let toggles = {};
    try { toggles = JSON.parse(fs.readFileSync(TOGGLES_PATH, 'utf8')); } catch {}
    if (!toggles['outbound-division']) {
        throw Object.assign(new Error(`[${workerName}] BLOCKED: outbound-division feature flag is disabled`), { code: 'FLAG_DISABLED' });
    }

    if (!clientId) throw Object.assign(new Error(`[${workerName}] clientId required`), { code: 'NO_CLIENT' });

    // Gate 2: Client must be active
    const client = await dbGet(db, `SELECT status FROM clients WHERE client_id = ?`, [clientId]);
    if (!client) throw Object.assign(new Error(`[${workerName}] client '${clientId}' not found`), { code: 'CLIENT_NOT_FOUND' });
    if (client.status !== 'active') throw Object.assign(new Error(`[${workerName}] client '${clientId}' status='${client.status}', must be active`), { code: 'CLIENT_INACTIVE' });

    // Gate 3: outbound_enabled per client
    const settings = await dbGet(db, `SELECT outbound_enabled FROM outbound_settings WHERE client_id = ?`, [clientId]);
    if (!settings || !settings.outbound_enabled) {
        throw Object.assign(new Error(`[${workerName}] outbound_enabled=0 for client '${clientId}'`), { code: 'OUTBOUND_DISABLED' });
    }
}

// ─── Settings loader ──────────────────────────────────────────────────────────

async function getSettings(db, clientId) {
    const row = await dbGet(db, `SELECT * FROM outbound_settings WHERE client_id = ?`, [clientId]);
    return row || {};
}

// ─── Rate limit check ─────────────────────────────────────────────────────────
// Returns { allowed: bool, used: number, cap: number }

async function checkRateLimit(db, clientId, channel, cap) {
    let table, column;
    const today = new Date().toISOString().slice(0, 10);

    if (channel === 'email') {
        table = 'sent_emails'; column = 'sent_at';
    } else if (channel === 'dm') {
        table = 'dm_sent_log'; column = 'sent_at';
    } else if (channel === 'form') {
        table = 'contact_form_submissions'; column = 'submitted_at';
    } else {
        return { allowed: true, used: 0, cap };
    }

    const row = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM ${table} WHERE client_id=? AND DATE(${column})=?`,
        [clientId, today]
    );
    const used = row ? row.cnt : 0;
    return { allowed: used < cap, used, cap };
}

// ─── Worker run log ───────────────────────────────────────────────────────────

async function logRun(db, workerName, clientId, status, reason = null, metrics = {}) {
    const campaignId = await resolveCampaignIdForLog(db, clientId, metrics);
    if (!campaignId) {
        console.warn(`[outbound-log] skipped worker_run event: no campaign_id (client=${clientId || '-'}, worker=${workerName}, status=${status})`);
        return;
    }

    try {
        await dbRun(db,
            `INSERT INTO outbound_campaign_events (campaign_id, event_type, worker_name, status, payload_json)
             VALUES (?, 'worker_run', ?, ?, ?)`,
            [
                campaignId,
                workerName,
                status,
                JSON.stringify({ clientId, reason, ...metrics, ts: new Date().toISOString() })
            ]
        );
    } catch (err) {
        // non-fatal — worker run must not crash because of log failure
        console.warn(`[outbound-log] failed to persist worker_run event: ${err.message}`);
    }
}

async function resolveCampaignIdForLog(db, clientId, metrics = {}) {
    if (metrics && metrics.campaign_id) return metrics.campaign_id;
    if (!clientId) return null;

    try {
        const row = await dbGet(db,
            `SELECT id
             FROM outbound_campaigns
             WHERE client_id = ?
             ORDER BY
                CASE status
                    WHEN 'active' THEN 0
                    WHEN 'paused' THEN 1
                    WHEN 'draft' THEN 2
                    ELSE 3
                END,
                datetime(updated_at) DESC
             LIMIT 1`,
            [clientId]
        );
        return row ? row.id : null;
    } catch {
        return null;
    }
}

// ─── Campaign helpers ───────────────────────────────────────────────────────

async function getActiveApprovedCampaign(db, clientId) {
    if (!clientId) return null;

    return dbGet(db,
        `SELECT id, client_id, campaign_name, channels_json, worker_mode, approval_status, status, updated_at
         FROM outbound_campaigns
         WHERE client_id = ?
           AND status = 'active'
           AND approval_status = 'approved'
         ORDER BY datetime(updated_at) DESC
         LIMIT 1`,
        [clientId]
    );
}

function normalizeChannel(channel) {
    const value = String(channel || '').trim().toLowerCase();
    if (value === 'contact-form' || value === 'form') return 'contact_form';
    return value;
}

function parseCampaignChannels(channelsJson) {
    if (!channelsJson) return [];

    try {
        const parsed = JSON.parse(channelsJson);
        if (!Array.isArray(parsed)) return [];
        return parsed.map((c) => normalizeChannel(c)).filter(Boolean);
    } catch {
        return [];
    }
}

function campaignAllowsChannel(campaign, channel) {
    if (!campaign) return false;

    const normalized = normalizeChannel(channel);
    const channels = parseCampaignChannels(campaign.channels_json);
    if (channels.length === 0) return true;
    return channels.includes(normalized);
}

function normalizeDNCChannel(channel) {
    const normalized = normalizeChannel(channel);
    if (normalized === 'form') return 'contact_form';
    if (normalized === 'dm') return 'whatsapp';
    return normalized;
}

function normalizeContactKey(contactKey) {
    return String(contactKey || '').trim().toLowerCase();
}

async function queueCampaignTarget(db, {
    campaignId,
    targetType,
    targetRefId,
    platform,
    priority = 50,
    notes = null,
}) {
    if (!campaignId || !targetType || !targetRefId || !platform) return 0;

    const normalizedPlatform = normalizeChannel(platform);
    const res = await dbRun(db,
        `INSERT INTO outbound_campaign_targets
         (campaign_id, target_type, target_ref_id, platform, priority, state, notes)
         VALUES (?, ?, ?, ?, ?, 'not_contacted', ?)
         ON CONFLICT(campaign_id, target_type, target_ref_id, platform) DO NOTHING`,
        [campaignId, targetType, targetRefId, normalizedPlatform, priority, notes]
    );

    return res && typeof res.changes === 'number' ? res.changes : 0;
}

// ─── Dry-run helper ───────────────────────────────────────────────────────────

function isDryRun(argv) {
    return (argv || process.argv).includes('--dry-run');
}

function readCliOption(argv, optionName) {
    const args = Array.isArray(argv) ? argv : [];
    const prefix = `--${optionName}=`;
    const direct = args.find((arg) => String(arg || '').startsWith(prefix));
    if (direct) return String(direct).slice(prefix.length).trim();

    const optionFlag = `--${optionName}`;
    const optionIndex = args.findIndex((arg) => String(arg || '').trim() === optionFlag);
    if (optionIndex >= 0 && optionIndex + 1 < args.length) {
        return String(args[optionIndex + 1] || '').trim();
    }

    return '';
}

function collectCliPositionals(argv) {
    const args = Array.isArray(argv) ? argv : [];
    const positionals = [];

    for (let index = 0; index < args.length; index += 1) {
        const current = String(args[index] || '').trim();
        if (!current) continue;

        if (current.startsWith('--')) {
            if (!current.includes('=') && index + 1 < args.length) {
                const next = String(args[index + 1] || '').trim();
                if (next && !next.startsWith('--')) index += 1;
            }
            continue;
        }

        positionals.push(current);
    }

    return positionals;
}

function resolveOutboundClientId({ argv = process.argv.slice(2), positionalIndex = null, workerName = 'outbound-worker', allowMissing = false } = {}) {
    const cliValue = readCliOption(argv, 'client-id');
    if (cliValue) return cliValue;

    const envValue = String(process.env.OUTBOUND_CLIENT_ID || '').trim();
    if (envValue) return envValue;

    if (Number.isInteger(positionalIndex) && positionalIndex >= 0) {
        const positionals = collectCliPositionals(argv);
        const positionalValue = String(positionals[positionalIndex] || '').trim();
        if (positionalValue) return positionalValue;
    }

    if (allowMissing) return null;

    throw Object.assign(
        new Error(`[${workerName}] Missing client id. Use --client-id=<client_id> or set OUTBOUND_CLIENT_ID.`),
        { code: 'NO_CLIENT' }
    );
}

// ─── Competitor exclusion check ───────────────────────────────────────────────

async function isCompetitorLead(db, clientId, candidateValue) {
    // Check if candidateValue matches any active exclusion rule for this client
    const row = await dbGet(db,
        `SELECT id FROM outbound_exclusion_rules
         WHERE client_id=? AND is_active=1 AND LOWER(?)=LOWER(rule_value)`,
        [clientId, candidateValue]
    );
    return !!row;
}

// ─── DNC check ───────────────────────────────────────────────────────────────

async function isDNC(db, clientId, contactKey, channel) {
    const normalizedContactKey = normalizeContactKey(contactKey);
    const normalizedChannel = normalizeDNCChannel(channel);
    if (!normalizedContactKey) return false;

    const row = await dbGet(db,
        `SELECT id FROM outbound_do_not_contact
         WHERE client_id=?
           AND LOWER(contact_key)=LOWER(?)
           AND (channel=? OR channel='all')
           AND is_active=1`,
        [clientId, normalizedContactKey, normalizedChannel]
    );
    return !!row;
}

async function markCampaignTargetBlocked(db, targetId, reason = 'dnc') {
    if (!targetId) return 0;

    const note = `[auto_block:${reason}]`;
    const res = await dbRun(db,
        `UPDATE outbound_campaign_targets
         SET state='blocked',
             notes = TRIM(COALESCE(notes, '') || ' ' || ?),
             updated_at=CURRENT_TIMESTAMP
         WHERE id=?
           AND state <> 'blocked'`,
        [note, targetId]
    );

    return res && typeof res.changes === 'number' ? res.changes : 0;
}

// ─── Fit score compute (deterministic) ────────────────────────────────────────
// niche_match 35%, geo_match 20%, buying_signal 25%, engagement_quality 10%, contactability 10%

function computeFitScore({ nicheMatch = 0, geoMatch = 0, buyingSignal = 0, engagementQuality = 0, contactability = 0 } = {}) {
    return Math.round(
        nicheMatch * 35 +
        geoMatch * 20 +
        buyingSignal * 25 +
        engagementQuality * 10 +
        contactability * 10
    );
}

function classifyScore(score) {
    if (score >= 80) return 'hot';
    if (score >= 60) return 'warm';
    return 'cold';
}

module.exports = {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun,
    isCompetitorLead, isDNC, computeFitScore, classifyScore,
    getActiveApprovedCampaign, parseCampaignChannels, campaignAllowsChannel, queueCampaignTarget,
    normalizeDNCChannel, normalizeContactKey, markCampaignTargetBlocked,
    readCliOption, resolveOutboundClientId,
};
