// filepath: backend/modules/ads/schemas.js
// Input validation for ads module (custom, no joi/zod).
// Phase 1 of master.md rebuild, slice 2.
// Uses the same validation pattern as backend/modules/clients/schemas.js.

function isString(v) { return typeof v === 'string'; }
function isNonEmpty(v) { return v !== undefined && v !== null && v !== ''; }
function isInt(v) { return Number.isInteger(Number(v)); }

function validate(schema, source) {
    const errors = [];
    const value = {};
    for (const [key, rules] of Object.entries(schema)) {
        const raw = source?.[key];
        if (rules.required && !isNonEmpty(raw)) {
            errors.push({ path: key, msg: `${key} wajib diisi` });
            continue;
        }
        if (raw === undefined || raw === null || raw === '') {
            value[key] = raw;
            continue;
        }
        if (rules.type === 'string' && !isString(raw)) {
            errors.push({ path: key, msg: `${key} harus string` });
            continue;
        }
        if (rules.type === 'integer' && !isInt(raw)) {
            errors.push({ path: key, msg: `${key} harus integer` });
            continue;
        }
        if (rules.type === 'array' && !Array.isArray(raw)) {
            errors.push({ path: key, msg: `${key} harus array` });
            continue;
        }
        if (rules.enum && Array.isArray(rules.enum) && !rules.enum.includes(raw)) {
            errors.push({ path: key, msg: `${key} harus salah satu: ${rules.enum.join(', ')}` });
            continue;
        }
        if (rules.maxLength && isString(raw) && raw.length > rules.maxLength) {
            value[key] = raw.slice(0, rules.maxLength);
            continue;
        }
        if (rules.min !== undefined && Number.isFinite(Number(raw)) && Number(raw) < rules.min) {
            errors.push({ path: key, msg: `${key} minimal ${rules.min}` });
            continue;
        }
        if (rules.max !== undefined && Number.isFinite(Number(raw)) && Number(raw) > rules.max) {
            errors.push({ path: key, msg: `${key} maksimal ${rules.max}` });
            continue;
        }
        value[key] = raw;
    }
    return { value, errors };
}

const ALLOWED_PROFILE_FIELDS = [
    'domain', 'produk', 'buyer_persona', 'target_kota', 'harga_min', 'harga_max',
    'protected_keywords', 'competitor_domains', 'use_competitor_kw', 'bahasa_iklan',
    'tujuan_konversi', 'target_cpa', 'daily_budget', 'industri', 'phase',
    'budget_change_policy',
];

// POST /api/admin/ads/generate
const generateCreative = {
    clientId: { type: 'string', required: true, maxLength: 200 },
    product: { type: 'string', maxLength: 500 },
    tone: { type: 'string', maxLength: 100 },
};

// POST /api/admin/ads-profile/:clientRef (UPSERT)
const upsertProfile = {
    domain: { type: 'string', maxLength: 200 },
    produk: { type: 'string', maxLength: 500 },
    buyer_persona: { type: 'string', maxLength: 1000 },
    target_kota: { type: 'string', maxLength: 500 },
    harga_min: { type: 'integer', min: 0 },
    harga_max: { type: 'integer', min: 0 },
    protected_keywords: { type: 'array' },
    competitor_domains: { type: 'array' },
    use_competitor_kw: { type: 'integer', min: 0, max: 1 },
    bahasa_iklan: { type: 'string', maxLength: 50 },
    tujuan_konversi: { type: 'string', maxLength: 100 },
    target_cpa: { type: 'integer', min: 0 },
    daily_budget: { type: 'integer', min: 0 },
    industri: { type: 'string', maxLength: 100 },
    phase: { type: 'string', enum: ['learning', 'optimize', 'scaling', 'maintain'] },
    budget_change_policy: { type: 'string', enum: ['no-change', 'review', 'auto'] },
};

function validateBody(schema) {
    return (req, res, next) => {
        const { errors, value } = validate(schema, req.body || {});
        if (errors.length) {
            return res.status(400).json({
                ok: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: errors },
            });
        }
        req.body = { ...req.body, ...value };
        next();
    };
}

function validateQuery(schema) {
    return (req, res, next) => {
        const { errors, value } = validate(schema, req.query || {});
        if (errors.length) {
            return res.status(400).json({
                ok: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid query', details: errors },
            });
        }
        req.validatedQuery = { ...req.query, ...value };
        next();
    };
}

module.exports = {
    generateCreative,
    upsertProfile,
    ALLOWED_PROFILE_FIELDS,
    validateBody,
    validateQuery,
    // exposed for tests
    _validate: validate,
};
