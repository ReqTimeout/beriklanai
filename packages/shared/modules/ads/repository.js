// filepath: backend/modules/ads/repository.js
// DB queries for ads module.
// Phase 1 of master.md rebuild, slice 2.
// Self-contained: no SELECT *, prepared statements, explicit columns, LIMIT on lists.

const { dbGet, dbAll, dbRun } = require('../../shared/db');

const PROFILE_COLUMNS = `
    client_id, domain, produk, buyer_persona, target_kota,
    harga_min, harga_max, protected_keywords, competitor_domains,
    use_competitor_kw, bahasa_iklan, tujuan_konversi, target_cpa,
    daily_budget, industri, phase, created_at, updated_at, budget_change_policy
`;

async function findProfile(clientRef) {
    return dbGet(
        `SELECT ${PROFILE_COLUMNS} FROM client_ads_profile WHERE client_id = ?`,
        [clientRef]
    );
}

async function findAllProfiles({ limit = 50 } = {}) {
    return dbAll(
        `SELECT ${PROFILE_COLUMNS} FROM client_ads_profile ORDER BY updated_at DESC LIMIT ?`,
        [Number(limit) || 50]
    );
}

async function countProfiles() {
    const row = await dbGet(`SELECT COUNT(*) AS n FROM client_ads_profile`);
    return Number(row?.n || 0);
}

async function upsertProfile(clientRef, fields) {
    // Use INSERT OR REPLACE (SQLite upsert)
    const cols = [
        'client_id', 'domain', 'produk', 'buyer_persona', 'target_kota',
        'harga_min', 'harga_max', 'protected_keywords', 'competitor_domains',
        'use_competitor_kw', 'bahasa_iklan', 'tujuan_konversi', 'target_cpa',
        'daily_budget', 'industri', 'phase', 'budget_change_policy',
    ];
    const values = cols.map((c) => {
        if (c === 'client_id') return clientRef;
        return fields[c] !== undefined ? fields[c] : null;
    });
    const placeholders = cols.map(() => '?').join(', ');
    return dbRun(
        `INSERT OR REPLACE INTO client_ads_profile (${cols.join(', ')}, updated_at)
         VALUES (${placeholders}, datetime('now'))`,
        values
    );
}

async function ensureProfileTable(db) {
    // Delegate to the proven helper to ensure the table exists with the right schema.
    // (Passes through; we still expose the function for completeness.)
    const { ensureClientAdsProfileTable } = require('../../../scripts/client-ads-profile');
    return ensureClientAdsProfileTable(db);
}

module.exports = {
    findProfile,
    findAllProfiles,
    countProfiles,
    upsertProfile,
    ensureProfileTable,
    PROFILE_COLUMNS,
};
