// filepath: backend/modules/clients/schemas.js
// Input validation for clients module (Phase 1 MVP).
// Self-contained, no external libs. Mirrors scripts/middleware/validate-server.js
// for parity. Joi would be nicer but is not installed.

function isString(v) { return typeof v === 'string'; }
function isNonEmpty(v) { return v !== undefined && v !== null && v !== ''; }
function isEmail(v) { return !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v)); }
function isUrl(v) { return !v || /^https?:\/\/.+/.test(String(v)); }

function validate(schema, source) {
    const errors = [];
    const value = {};
    for (const [key, rules] of Object.entries(schema)) {
        const raw = source?.[key];
        // required
        if (rules.required && !isNonEmpty(raw)) {
            errors.push({ path: key, msg: `${key} wajib diisi` });
            continue;
        }
        if (raw === undefined || raw === null || raw === '') {
            value[key] = raw;
            continue;
        }
        // type
        if (rules.type === 'string' && !isString(raw)) {
            errors.push({ path: key, msg: `${key} harus string` });
            continue;
        }
        if (rules.type === 'email' && !isEmail(raw)) {
            errors.push({ path: key, msg: `${key} tidak valid` });
            continue;
        }
        if (rules.type === 'url' && !isUrl(raw)) {
            errors.push({ path: key, msg: `${key} tidak valid` });
            continue;
        }
        if (rules.type === 'array' && !Array.isArray(raw)) {
            errors.push({ path: key, msg: `${key} harus array` });
            continue;
        }
        // length
        if (rules.maxLength && isString(raw) && raw.length > rules.maxLength) {
            value[key] = raw.slice(0, rules.maxLength);
            continue;
        }
        value[key] = raw;
    }
    return { value, errors };
}

const clientOnboard = {
    nama: { type: 'string', required: true, maxLength: 100 },
    domain: { type: 'string', required: true, maxLength: 255 },
    layanan: { type: 'array' },
    email_reporting: { type: 'email' },
    ga4_property_id: { type: 'string' },
    gsc_site_url: { type: 'url' },
    google_ads_customer_id: { type: 'string' },
    meta_ad_account_id: { type: 'string' },
    telegram_chat_id: { type: 'string' },
    whatsapp_number: { type: 'string' },
};

const clientUpdate = {
    nama: { type: 'string', maxLength: 100 },
    domain: { type: 'string', maxLength: 255 },
    status: { type: 'string' },
    layanan: { type: 'array' },
    email_reporting: { type: 'email' },
    ga4_property_id: { type: 'string' },
    gsc_site_url: { type: 'url' },
    google_ads_customer_id: { type: 'string' },
    meta_ad_account_id: { type: 'string' },
    telegram_chat_id: { type: 'string' },
};

const listQuery = {
    q: { type: 'string' },
    page: { type: 'string' },
    pageSize: { type: 'string' },
};

function validateBody(schema) {
    return (req, res, next) => {
        const { errors, value } = validate(schema, req.body || {});
        if (errors.length) {
            return res.status(400).json({
                ok: false,
                error: {
                    code: 'VALIDATION_ERROR',
                    message: 'Invalid input',
                    details: errors,
                },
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
    clientOnboard,
    clientUpdate,
    listQuery,
    validateBody,
    validateQuery,
    // exposed for tests
    _validate: validate,
};
