// filepath: backend/modules/auth/schemas.js
// Validation schemas for auth module (Phase 1 of master.md rebuild, slice 5).
// Stateless: no DB queries, only validates login body.

const MODULE_VERSION = 'auth-1.0.0-phase1';

function isString(v) { return typeof v === 'string'; }
function isNonEmpty(v) { return isString(v) && v.trim().length > 0; }
function isOptional(v) { return v === undefined || v === null || v === ''; }

function loginBody(b) {
    const errs = [];
    if (!isNonEmpty(b.access_key)) {
        errs.push({ path: 'access_key', msg: 'access_key wajib diisi' });
    }
    if (b.access_key !== undefined && !isString(b.access_key)) {
        errs.push({ path: 'access_key', msg: 'access_key must be string' });
    }
    if (b.access_key && b.access_key.length > 512) {
        errs.push({ path: 'access_key', msg: 'access_key too long (max 512 chars)' });
    }
    return {
        ok: errs.length === 0,
        value: {
            access_key: isNonEmpty(b.access_key) ? String(b.access_key).trim() : '',
        },
        errors: errs,
    };
}

function tokenQuery(q) {
    // For /api/admin/auth/status, no params required.
    // But allow optional token for cross-origin testing.
    const errs = [];
    let token = '';
    if (!isOptional(q.token)) {
        if (!isString(q.token)) {
            errs.push({ path: 'token', msg: 'token must be string' });
        } else if (q.token.length > 1024) {
            errs.push({ path: 'token', msg: 'token too long' });
        } else {
            token = String(q.token).trim();
        }
    }
    return { ok: errs.length === 0, value: { token }, errors: errs };
}

module.exports = {
    MODULE_VERSION,
    loginBody,
    tokenQuery,
};
