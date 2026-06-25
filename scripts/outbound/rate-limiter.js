// scripts/outbound/rate-limiter.js
// Phase 1: Rate limiter middleware for OUTBOUND pipeline
//
// Limits:
//   Maps:    1 batch/day per client
//   Website: 1 req/10sec per domain
//   Social:   1 req/15sec
//   Email:    10/hr per campaign
//   Block detection (429, 403) → exponential backoff
//
// Usage:
//   const { checkRateLimit, recordRequest, isBlocked } = require('./rate-limiter');
//   await checkRateLimit('maps', clientId, 'business_name');
//   await recordRequest('website', domain);
//   if (await isBlocked(domain)) { backoff... }
//
// All functions are no-ops if DRY_RUN is set.

'use strict';

const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const DRY_RUN = process.argv.includes('--dry-run');

// ─── Rate limit constants ──────────────────────────────────────────────────────
const LIMITS = {
    maps:    { batch_per_day: 1 },
    website: { req_per_sec: 10 },
    social:  { req_per_sec: 15 },
    email:   { req_per_hour: 10 },
};

// ─── DB helpers ─────────────────────────────────────────────────────────────────
function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

// ─── In-memory cache for website/secondary-domain limits (cleared each run) ───
// Maps: domain → { lastReqAt: timestamp }
const websiteLastReq = new Map();

// ─── Core check functions ──────────────────────────────────────────────────────

/**
 * Check if a maps batch was already run today for this client.
 * Returns { allowed: boolean, used: number, cap: number, reason?: string }
 */
function checkMapsDaily(clientId) {
    if (DRY_RUN) return { allowed: true, used: 0, cap: LIMITS.maps.batch_per_day };

    const db = getDb();
    try {
        const today = new Date().toISOString().slice(0, 10);
        const row = db.prepare(`
            SELECT COUNT(*) AS cnt FROM prospect_enrichment_log
            WHERE client_id=? AND enrichment_type='maps_batch'
              AND DATE(created_at)=?
        `).get(clientId, today);

        const used = row ? row.cnt : 0;
        const cap = LIMITS.maps.batch_per_day;
        return {
            allowed: used < cap,
            used,
            cap,
            reason: used >= cap ? `Maps batch limit reached (${used}/${cap} today)` : null,
        };
    } finally {
        db.close();
    }
}

/**
 * Check if we can hit a domain (website scraping).
 * Enforced in-memory per domain (10s window).
 * Returns { allowed: boolean, wait_seconds?: number }
 */
function checkWebsite(domain) {
    if (DRY_RUN) return { allowed: true };

    const key = normalizeDomain(domain);
    const now = Date.now();
    const windowMs = LIMITS.website.req_per_sec * 1000;

    const entry = websiteLastReq.get(key);
    if (entry && (now - entry) < windowMs) {
        const waitMs = windowMs - (now - entry);
        return { allowed: false, wait_seconds: Math.ceil(waitMs / 1000) };
    }

    websiteLastReq.set(key, now);
    return { allowed: true };
}

/**
 * Check social scraping rate (1 req / 15 sec per platform handle).
 * In-memory only for the lifetime of the process.
 * Returns { allowed: boolean, wait_seconds?: number }
 */
function checkSocial(handle) {
    if (DRY_RUN) return { allowed: true };

    const key = `social:${normalizeDomain(handle)}`;
    const now = Date.now();
    const windowMs = LIMITS.social.req_per_sec * 1000;

    const entry = websiteLastReq.get(key);
    if (entry && (now - entry) < windowMs) {
        const waitMs = windowMs - (now - entry);
        return { allowed: false, wait_seconds: Math.ceil(waitMs / 1000) };
    }

    websiteLastReq.set(key, now);
    return { allowed: true };
}

/**
 * Check email hourly limit for a campaign.
 * Returns { allowed: boolean, used: number, cap: number }
 */
function checkEmailHourly(clientId, campaignId) {
    if (DRY_RUN) return { allowed: true, used: 0, cap: LIMITS.email.req_per_hour };

    const db = getDb();
    try {
        const hourAgo = new Date(Date.now() - 3600_000).toISOString();
        const row = db.prepare(`
            SELECT COUNT(*) AS cnt FROM sent_emails
            WHERE client_id=?
              AND campaign_id=?
              AND sent_at >= ?
        `).get(clientId, campaignId, hourAgo);

        const used = row ? row.cnt : 0;
        const cap = LIMITS.email.req_per_hour;
        return {
            allowed: used < cap,
            used,
            cap,
        };
    } finally {
        db.close();
    }
}

/**
 * Block-list a domain/handle after receiving HTTP 429 or 403.
 * Records in a `rate_blocklist` table for persistence.
 */
function blockDomain(domain, reason, retryAfterSec = 300) {
    if (DRY_RUN) {
        console.log(`[rate-limiter] [DRY-RUN] would block domain=${domain} reason=${reason}`);
        return;
    }

    const db = getDb();
    try {
        const expiresAt = new Date(Date.now() + retryAfterSec * 1000).toISOString();
        db.prepare(`
            INSERT OR REPLACE INTO rate_blocklist (domain, reason, blocked_at, expires_at, is_active)
            VALUES (?, ?, datetime('now'), ?, 1)
        `).run(normalizeDomain(domain), reason, expiresAt);
        console.log(`[rate-limiter] BLOCKED domain=${domain} reason=${reason} retry_after=${retryAfterSec}s`);
    } finally {
        db.close();
    }
}

/**
 * Check if a domain/handle is currently blocked.
 * Returns { blocked: boolean, reason?: string }
 */
function isBlocked(domain) {
    const db = getDb();
    try {
        const row = db.prepare(`
            SELECT reason, expires_at FROM rate_blocklist
            WHERE domain=? AND is_active=1 AND expires_at > datetime('now')
        `).get(normalizeDomain(domain));

        if (row) {
            return { blocked: true, reason: row.reason, expires_at: row.expires_at };
        }
        return { blocked: false };
    } finally {
        db.close();
    }
}

/**
 * Exponential backoff: returns delay in ms.
 * baseMs * (2 ^ attempt), max 5 minutes.
 */
function backoffDelay(attempt, baseMs = 30_000) {
    const maxDelay = 5 * 60_000;
    const delay = Math.min(baseMs * Math.pow(2, attempt), maxDelay);
    return delay;
}

/**
 * Handle HTTP error codes (429, 403, 500, 503).
 * If 429/403: block the domain and return backoff delay.
 * If 500/503: return exponential backoff without blocking.
 * Returns { action: 'block'|'backoff'|'ok', delay_ms: number }
 */
async function handleHttpError(domain, statusCode, attempt = 0) {
    if (statusCode === 429 || statusCode === 403) {
        blockDomain(domain, `http_${statusCode}`, 300);
        return { action: 'block', delay_ms: backoffDelay(attempt) };
    }
    if (statusCode >= 500) {
        return { action: 'backoff', delay_ms: backoffDelay(attempt) };
    }
    return { action: 'ok', delay_ms: 0 };
}

/**
 * Unified check for any channel.
 * channel: 'maps' | 'website' | 'social' | 'email'
 * context: { clientId, campaignId? }
 */
function check(channel, context = {}) {
    if (channel === 'maps') return checkMapsDaily(context.clientId);
    if (channel === 'website') return checkWebsite(context.domain);
    if (channel === 'social') return checkSocial(context.handle);
    if (channel === 'email') return checkEmailHourly(context.clientId, context.campaignId);
    return { allowed: true };
}

/**
 * Record that a request was made (for persistence tracking).
 * type: 'maps_batch' | 'website' | 'social'
 */
function recordRequest(type, context = {}) {
    if (DRY_RUN) return;
    const db = getDb();
    try {
        if (type === 'maps_batch') {
            db.prepare(`
                INSERT INTO prospect_enrichment_log (id, prospect_id, client_id, enrichment_type, enriched_field, enriched_value, source_url)
                VALUES (?, ?, ?, 'maps_batch', 'batch_date', ?, NULL)
            `).run(
                require('uuid').v4(),
                context.prospectId || 'batch:' + Date.now(),
                context.clientId,
                new Date().toISOString().slice(0, 10)
            );
        }
    } finally {
        db.close();
    }
}

// Ensure rate_blocklist table exists
function ensureBlocklistTable() {
    const db = getDb();
    try {
        db.exec(`
            CREATE TABLE IF NOT EXISTS rate_blocklist (
                id          TEXT PRIMARY KEY,
                domain      TEXT NOT NULL,
                reason      TEXT,
                blocked_at  TEXT DEFAULT (datetime('now')),
                expires_at  TEXT,
                is_active   INTEGER DEFAULT 1
            )
        `);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_blocklist_domain ON rate_blocklist(domain, is_active, expires_at)`);
    } finally {
        db.close();
    }
}

// ─── Init blocklist table on load ─────────────────────────────────────────────
ensureBlocklistTable();

// ─── CLI test ─────────────────────────────────────────────────────────────────
if (require.main === module) {
    const clientId = process.argv[2] || 'client_1774674254550';
    console.log(`[rate-limiter] Testing rate limits for ${clientId}`);

    console.log('\n--- Maps Daily ---');
    console.log(checkMapsDaily(clientId));

    console.log('\n--- Website (example.com) ---');
    console.log(checkWebsite('https://example.com/about'));
    console.log(checkWebsite('https://example.com/contact')); // should be blocked

    console.log('\n--- Social ---');
    console.log(checkSocial('@foryourtrip'));

    console.log('\n--- Email Hourly ---');
    console.log(checkEmailHourly(clientId, 'camp_test'));

    console.log('\n--- Backoff ---');
    console.log('attempt=0:', backoffDelay(0), 'ms');
    console.log('attempt=3:', backoffDelay(3), 'ms');
    console.log('attempt=10:', backoffDelay(10), 'ms');
}

function normalizeDomain(raw) {
    if (!raw) return '';
    return String(raw)
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./, '')
        .trim();
}

module.exports = {
    checkMapsDaily,
    checkWebsite,
    checkSocial,
    checkEmailHourly,
    blockDomain,
    isBlocked,
    backoffDelay,
    handleHttpError,
    check,
    recordRequest,
    normalizeDomain,
};
