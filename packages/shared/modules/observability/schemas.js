// filepath: backend/modules/observability/schemas.js
// Phase 2 — Validation schemas for the observability module.
// No body validators needed (GET-only), but the format query is validated
// for /api/admin/metrics so unknown formats are rejected up front.

const MODULE_VERSION = 'observability-1.0.0-phase2';

function isString(v) { return typeof v === 'string'; }

function metricsQuery(q) {
    const errs = [];
    const allowed = new Set(['prom', 'json']);
    let format = 'prom';
    if (q.format !== undefined) {
        if (!isString(q.format) || !allowed.has(q.format)) {
            errs.push({ path: 'format', msg: 'format must be one of: prom, json' });
        } else {
            format = q.format;
        }
    }
    return { ok: errs.length === 0, value: { format }, errors: errs };
}

function systemHealthQuery(q) {
    // /api/admin/system-health takes an optional `verbose=true` query.
    const errs = [];
    let verbose = false;
    if (q.verbose !== undefined) {
        if (q.verbose === 'true' || q.verbose === '1') verbose = true;
        else if (q.verbose === 'false' || q.verbose === '0' || q.verbose === '') verbose = false;
        else errs.push({ path: 'verbose', msg: 'verbose must be "true" or "false"' });
    }
    return { ok: errs.length === 0, value: { verbose }, errors: errs };
}

module.exports = {
    MODULE_VERSION,
    metricsQuery,
    systemHealthQuery,
};
