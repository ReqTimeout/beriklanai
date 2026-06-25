// filepath: backend/modules/observability/routes.js
// Phase 2 — Express routes for the observability module.
// 2 routes: system-health + metrics (Prometheus exposition).
// Mounted at /api/admin. Both are protected by requireAdminAuth in chat-server.js
// at mount time (adminAuthMw is injected).
//
// Phase 1 of master.md rebuild, observability.

const express = require('express');
const schemas = require('./schemas');
const service = require('./service');

function validateQuery(schema) {
    return (req, res, next) => {
        const { ok, value, errors } = schema(req.query || {});
        if (!ok) {
            return res.status(400).json({
                ok: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid query', details: errors },
            });
        }
        req.validatedQuery = value;
        next();
    };
}

function setModuleVersionHeader(_req, res, next) {
    res.setHeader('X-Module-Version', schemas.MODULE_VERSION);
    next();
}

function asyncHandler(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function setValidationError(res, errors) {
    return res.status(400).json({
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: 'Invalid query', details: errors },
    });
}

/**
 * Create the observability router.
 * @param {Object} opts
 * @param {Function} opts.adminAuthMw - requireAdminAuth middleware (injected from chat-server.js)
 */
function createRouter({ adminAuthMw } = {}) {
    const router = express.Router();
    router.use(setModuleVersionHeader);
    if (adminAuthMw) router.use(adminAuthMw);

    // 1. GET /api/admin/system-health
    router.get('/system-health', validateQuery(schemas.systemHealthQuery), asyncHandler(async (req, res) => {
        const data = await service.getSystemHealth({ verbose: req.validatedQuery.verbose });
        res.json({ ok: true, data });
    }));

    // 2. GET /api/admin/metrics  (Prometheus text by default, ?format=json for JSON)
    router.get('/metrics', validateQuery(schemas.metricsQuery), asyncHandler(async (req, res) => {
        const format = req.validatedQuery.format;
        if (format === 'json') {
            return res.json({ ok: true, data: service.getJsonMetrics() });
        }
        const text = service.getPrometheusMetrics();
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.send(text);
    }));

    return router;
}

module.exports = { createRouter, MODULE_VERSION: schemas.MODULE_VERSION };
