// scripts/negative-keyword-queue-clearer.js
// ─────────────────────────────────────────────────────────────────────────────
// Clear stale negative keyword decisions from queue
// Removes duplicates and old resolved items
//
// Usage: node scripts/negative-keyword-queue-clearer.js [--dry-run]
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

const DRY_RUN = process.argv.includes('--dry-run');

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function closeDb() {
    return new Promise((resolve) => db.close(() => resolve()));
}

// ─── Remove exact duplicate decisions (same client + search_term) ───────────
async function clearExactDuplicates() {
    // Keep the oldest record per client+search_term, delete others
    const result = await dbRun(`
        DELETE FROM negative_keyword_decision_log
        WHERE id NOT IN (
            SELECT MIN(id)
            FROM negative_keyword_decision_log
            GROUP BY client_id, search_term
        )
    `);
    return result.changes;
}

// ─── Clear resolved items older than 30 days ─────────────────────────────────
async function clearOldResolved() {
    const result = await dbRun(`
        DELETE FROM negative_keyword_decision_log
        WHERE decision IN ('added', 'rejected', 'not_needed')
          AND DATE(created_at) < DATE('now', '-30 days')
    `);
    return result.changes;
}

// ─── Clear items with no clicks for 14 days (stale) ───────────────────────────
async function clearStaleNoClicks() {
    const result = await dbRun(`
        DELETE FROM negative_keyword_decision_log
        WHERE clicks = 0
          AND DATE(created_at) < DATE('now', '-14 days')
          AND decision = 'pending'
    `);
    return result.changes;
}

// ─── Mark very old pending items as stale ───────────────────────────────────
async function markStalePending() {
    const result = await dbRun(`
        UPDATE negative_keyword_decision_log
        SET decision = 'stale',
            note = COALESCE(note, '') || ' | Auto-marked stale after 60 days'
        WHERE decision = 'pending'
          AND DATE(created_at) < DATE('now', '-60 days')
    `);
    return result.changes;
}

// ─── Get summary stats ────────────────────────────────────────────────────────
async function getStats() {
    const total = await dbGet(`SELECT COUNT(*) AS cnt FROM negative_keyword_decision_log`);
    const pending = await dbGet(`SELECT COUNT(*) AS cnt FROM negative_keyword_decision_log WHERE decision = 'pending'`);
    const stale = await dbGet(`SELECT COUNT(*) AS cnt FROM negative_keyword_decision_log WHERE decision = 'stale'`);
    const byClient = await dbAll(`
        SELECT c.nama, COUNT(*) as cnt
        FROM negative_keyword_decision_log q
        JOIN clients c ON q.client_id = c.client_id
        GROUP BY c.client_id, c.nama
        ORDER BY cnt DESC
    `);
    return {
        total: total?.cnt || 0,
        pending: pending?.cnt || 0,
        stale: stale?.cnt || 0,
        byClient
    };
}

async function runClearer() {
    console.log('[NegativeKwClearer] Starting...');

    if (DRY_RUN) {
        console.log('[NegativeKwClearer] DRY RUN - no changes will be made');
    }

    const beforeStats = await getStats();
    console.log(`Before: ${beforeStats.total} total, ${beforeStats.pending} pending, ${beforeStats.stale} stale`);

    let cleared = 0;

    // 1. Clear exact duplicates
    const dups = await clearExactDuplicates();
    if (dups > 0) {
        console.log(`[NegativeKwClearer] Cleared ${dups} exact duplicates`);
        cleared += dups;
    }

    // 2. Clear old resolved items
    const old = await clearOldResolved();
    if (old > 0) {
        console.log(`[NegativeKwClearer] Cleared ${old} old resolved items`);
        cleared += old;
    }

    // 3. Clear stale no-clicks pending items
    const noClicks = await clearStaleNoClicks();
    if (noClicks > 0) {
        console.log(`[NegativeKwClearer] Cleared ${noClicks} stale no-clicks pending items`);
        cleared += noClicks;
    }

    // 4. Mark very old pending as stale
    const marked = await markStalePending();
    if (marked > 0) {
        console.log(`[NegativeKwClearer] Marked ${marked} very old pending items as stale`);
    }

    const afterStats = await getStats();
    console.log(`After: ${afterStats.total} total, ${afterStats.pending} pending, ${afterStats.stale} stale`);
    console.log(`[NegativeKwClearer] Total cleared: ${cleared} items`);

    if (!DRY_RUN && cleared > 0) {
        await sendAlert('INFO', 'NEGATIVE_KW_CLEARED', 'System',
            `Negative keyword queue cleared: ${cleared} items removed\nBefore: ${beforeStats.pending} pending → After: ${afterStats.pending} pending`,
            'Maintenance: stale items removed from queue',
            afterStats.pending > 0 ? `${afterStats.pending} pending still need review` : 'Queue is clean',
            null, null);
    }

    return {
        before: beforeStats,
        after: afterStats,
        cleared,
        marked
    };
}

module.exports = { runClearer };

if (require.main === module) {
    runClearer()
        .then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(0); })
        .catch((e) => { console.error(e.message); process.exit(1); })
        .finally(() => closeDb());
}
