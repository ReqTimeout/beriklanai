// filepath: backend/modules/queues/schemas.js
// Input validation for queues module (custom, no joi/zod).
// Phase 1 of master.md rebuild, slice 3.
// Same inline-validation pattern as clients + ads modules.

function isString(v) { return typeof v === 'string'; }
function isNonEmpty(v) { return v !== undefined && v !== null && v !== ''; }
function isInt(v) { return Number.isInteger(Number(v)); }
function isArr(v) { return Array.isArray(v); }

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
        if (rules.type === 'array' && !isArr(raw)) {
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

const ALLOWED_SOURCES = ['strategy_action', 'report_approval', 'negative_keyword', 'system_event'];

// POST /api/admin/queues/:id/approve
const approveAction = {
    action: { type: 'string', enum: ['approve', 'reject'] },
    note: { type: 'string', maxLength: 2000 },
    source_type: { type: 'string', enum: ALLOWED_SOURCES },
};

// POST /api/admin/queues/:id/reject
const rejectAction = {
    note: { type: 'string', maxLength: 2000 },
    source_type: { type: 'string', enum: ALLOWED_SOURCES },
};

// POST /api/admin/queues/bulk
// Accepts either { items: [{id, source_type}], action, note } OR { ids: [1,2,3], action, reason }.
const bulkAction = {
    items: { type: 'array' },
    ids: { type: 'array' },
    action: { type: 'string', required: true, enum: ['approve', 'reject'] },
    note: { type: 'string', maxLength: 2000 },
    reason: { type: 'string', maxLength: 2000 },
};

// GET ?limit
const listQuery = {
    client_id: { type: 'string', maxLength: 200 },
    risk_level: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
    limit: { type: 'integer', min: 1, max: 500 },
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
    approveAction,
    rejectAction,
    bulkAction,
    listQuery,
    ALLOWED_SOURCES,
    validateBody,
    validateQuery,
    _validate: validate,
};
