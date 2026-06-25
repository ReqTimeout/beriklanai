// filepath: backend/modules/clients/service.js
// Business logic for clients module.
// Phase 1 of master.md rebuild.
// Keeps OLD response format (clients: [...], pagination: {...}) for dual-run safety.

const crypto = require('crypto');
const path = require('path');
const repo = require('./repository');

// ─── Helpers ──────────────────────────────────────────────────────────────

function normalizeDomain(d) {
    if (!d) return null;
    const s = String(d).trim().toLowerCase();
    const cleaned = s.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleaned)) return null;
    return cleaned;
}

function sanitizeNama(s) {
    if (!s) return '';
    return String(s).slice(0, 100).replace(/[<>"']/g, '');
}

function generateClientId() {
    return `client_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function generateAccessKey() {
    return `ak_${crypto.randomBytes(16).toString('hex')}`;
}

function toLayananString(layanan) {
    if (Array.isArray(layanan)) return layanan.join(',');
    return String(layanan || 'seo,analytics');
}

// ─── List ────────────────────────────────────────────────────────────────

async function listClients({ q, page, pageSize }) {
    const { clients, total, page: p, pageSize: ps } = await repo.findAll({ q, page, pageSize });
    return {
        clients,
        pagination: {
            page: p,
            pageSize: ps,
            total,
            totalPages: Math.max(1, Math.ceil(total / ps)),
        },
    };
}

// ─── Detail ─────────────────────────────────────────────────────────────

async function getClientDetail(clientId) {
    const client = await repo.findById(clientId);
    if (!client) {
        const e = new Error(`Client ${clientId} not found`);
        e.code = 'CLIENT_NOT_FOUND';
        e.status = 404;
        throw e;
    }
    return client;
}

// ─── Create (onboard) ───────────────────────────────────────────────────

async function onboardClient(payload) {
    const { nama, domain, layanan, email_reporting, telegram_chat_id, whatsapp_number } = payload;
    if (!nama || !domain) {
        const e = new Error('nama dan domain wajib diisi.');
        e.code = 'VALIDATION_ERROR';
        e.status = 400;
        throw e;
    }
    const normalizedDomain = normalizeDomain(domain);
    if (!normalizedDomain) {
        const e = new Error('Domain tidak valid.');
        e.code = 'VALIDATION_ERROR';
        e.status = 400;
        throw e;
    }
    const safeNama = sanitizeNama(nama);
    const serviceStr = toLayananString(layanan);
    const whatsapp = String(telegram_chat_id || whatsapp_number || '').trim();

    // Try to delegate to the proven onboardClient helper if it exists.
    let result;
    try {
        const onboardingPath = path.resolve(
            __dirname, '..', '..', '..', 'scripts', 'client-onboarding'
        );
        const { onboardClient } = require(onboardingPath);
        result = await onboardClient(safeNama, normalizedDomain, serviceStr,
            String(email_reporting || ''), whatsapp);
    } catch (requireErr) {
        // Fallback: do minimal insert if helper unavailable.
        result = { clientId: generateClientId(), accessKey: generateAccessKey() };
        await repo.insert({
            client_id: result.clientId,
            nama: safeNama,
            domain: normalizedDomain,
            status: 'active',
            layanan: serviceStr,
            email_reporting: String(email_reporting || ''),
            telegram_chat_id: whatsapp,
            access_key: result.accessKey,
        });
    }
    if (result?.error && !result.clientId) {
        const e = new Error(result.error);
        e.status = 500;
        throw e;
    }
    return {
        success: true,
        clientId: result.clientId,
        message: 'Client berhasil di-onboard. Lengkapi kredensial di menu Akun & Kredensial.',
    };
}

// ─── Update ─────────────────────────────────────────────────────────────

async function updateClient(clientId, fields) {
    const existing = await repo.findById(clientId);
    if (!existing) {
        const e = new Error(`Client ${clientId} not found`);
        e.code = 'CLIENT_NOT_FOUND';
        e.status = 404;
        throw e;
    }
    if (fields.domain) {
        const nd = normalizeDomain(fields.domain);
        if (!nd) {
            const e = new Error('Domain tidak valid.');
            e.code = 'VALIDATION_ERROR';
            e.status = 400;
            throw e;
        }
        fields.domain = nd;
    }
    if (fields.layanan) {
        fields.layanan = toLayananString(fields.layanan);
    }
    if (fields.nama) {
        fields.nama = sanitizeNama(fields.nama);
    }
    const r = await repo.update(clientId, fields);
    return { success: true, clientId, changes: r.changes };
}

// ─── Soft Delete ───────────────────────────────────────────────────────

async function deleteClient(clientId) {
    const existing = await repo.findById(clientId);
    if (!existing) {
        const e = new Error(`Client ${clientId} not found`);
        e.code = 'CLIENT_NOT_FOUND';
        e.status = 404;
        throw e;
    }
    await repo.softDelete(clientId);
    return { success: true, clientId, message: 'Client soft-deleted' };
}

// ─── Completeness (all clients) ────────────────────────────────────────

// Self-contained completeness check (no external dep).
// Returns: { total, present, missing, percent, items: [{field,present}] }
function computeCompleteness(client) {
    const fields = [
        ['nama', !!client.nama],
        ['domain', !!client.domain],
        ['layanan', !!client.layanan],
        ['sheet_id', !!client.sheet_id],
        ['drive_folder_id', !!client.drive_folder_id],
        ['ga4_property_id', !!client.ga4_property_id],
        ['gsc_site_url', !!client.gsc_site_url],
        ['google_ads_customer_id', !!client.google_ads_customer_id],
        ['meta_ad_account_id', !!client.meta_ad_account_id],
        ['email_reporting', !!client.email_reporting],
        ['telegram_chat_id', !!client.telegram_chat_id],
        ['access_key', !!client.access_key],
    ];
    const present = fields.filter(([, ok]) => ok).length;
    return {
        total: fields.length,
        present,
        missing: fields.length - present,
        percent: Math.round((present / fields.length) * 100),
        items: fields.map(([field, ok]) => ({ field, present: ok })),
    };
}

async function getClientCompleteness(clientId) {
    const client = await repo.findById(clientId);
    if (!client) {
        const e = new Error(`Client ${clientId} not found`);
        e.code = 'CLIENT_NOT_FOUND';
        e.status = 404;
        throw e;
    }
    return computeCompleteness(client);
}

async function listCompletenessAll() {
    const ids = await repo.listActiveIds();
    const out = [];
    for (const cid of ids) {
        try {
            const client = await repo.findById(cid);
            if (!client) {
                out.push({ client_id: cid, completeness: { percent: 0, missing: 0, present: 0, total: 0, items: [] } });
                continue;
            }
            out.push({ client_id: cid, nama: client.nama, completeness: computeCompleteness(client) });
        } catch (e) {
            out.push({ client_id: cid, completeness: 'error', error: e.message });
        }
    }
    return out;
}

module.exports = {
    listClients,
    getClientDetail,
    onboardClient,
    updateClient,
    deleteClient,
    getClientCompleteness,
    listCompletenessAll,
    // exported for tests
    _internal: { normalizeDomain, sanitizeNama, generateClientId, generateAccessKey, computeCompleteness },
};
