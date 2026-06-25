// filepath: backend/modules/ads/service.js
// Business logic for ads module.
// Phase 1 of master.md rebuild, slice 2.
// Wraps the proven scripts/ helpers to keep the modular layer thin.

const adsCreativeGen = require('../../../scripts/ads-creative-generator');
const clientAdsProfile = require('../../../scripts/client-ads-profile');
const repository = require('./repository');
const schemas = require('./schemas');
const { dbGet } = require('../../shared/db');

async function getProfile(clientRef) {
    const row = await repository.findProfile(clientRef);
    if (!row) {
        return { ok: false, error: { code: 'NOT_FOUND', message: `Profile not found for ${clientRef}` } };
    }
    return { ok: true, data: row };
}

async function listProfiles({ limit } = {}) {
    const [rows, total] = await Promise.all([
        repository.findAllProfiles({ limit }),
        repository.countProfiles(),
    ]);
    return { ok: true, data: { items: rows, total } };
}

async function upsertProfile(clientRef, payload) {
    // Filter to allowed fields only (defense-in-depth)
    const fields = {};
    for (const k of schemas.ALLOWED_PROFILE_FIELDS) {
        if (payload[k] !== undefined) fields[k] = payload[k];
    }
    await repository.upsertProfile(clientRef, fields);
    const row = await repository.findProfile(clientRef);
    return { ok: true, data: row };
}

async function generateCreative(payload) {
    const { clientId, product, tone } = payload;
    // The generator expects a full client object (client_id, nama, google_ads_customer_id).
    // The legacy route passed a malformed object — fix it by looking up the real client.
    const client = await dbGet(
        `SELECT client_id, nama, google_ads_customer_id, meta_ad_account_id
         FROM clients WHERE client_id = ? LIMIT 1`,
        [clientId]
    );
    if (!client) {
        return { ok: false, error: { code: 'NOT_FOUND', message: `Client ${clientId} not found` } };
    }
    const result = await adsCreativeGen.generateForClient(client, { product, tone });
    return { ok: true, data: result };
}

module.exports = {
    getProfile,
    listProfiles,
    upsertProfile,
    generateCreative,
};
