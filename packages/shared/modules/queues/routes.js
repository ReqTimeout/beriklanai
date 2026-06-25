// filepath: backend/modules/queues/routes.js
// HTTP routes for queues module.
// Phase 1 of master.md rebuild, slice 3.
// Strangler-fig: these 10 routes take over from api-p2-routes.js.
// Diagnostic header: X-Module-Version: queues-1.0.0-phase1

const express = require('express');
const service = require('./service');
const schemas = require('./schemas');

const MODULE_VERSION = 'queues-1.0.0-phase1';

function withModuleVersion(req, res, next) {
    res.setHeader('X-Module-Version', MODULE_VERSION);
    next();
}

function createRouter({ adminAuthMw }) {
    const router = express.Router();
    router.use(withModuleVersion);

    // 1) GET /api/admin/queues  (summary: brain+human+worker+stats)
    router.get(
        '/',
        adminAuthMw,
        schemas.validateQuery(schemas.listQuery),
        async (req, res, next) => {
            try {
                const { client_id, risk_level, limit } = req.validatedQuery;
                const data = await service.getSummary({ client_id, risk_level, limit });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 2) GET /api/admin/queues/brain
    router.get(
        '/brain',
        adminAuthMw,
        schemas.validateQuery(schemas.listQuery),
        async (req, res, next) => {
            try {
                const { client_id, risk_level, limit } = req.validatedQuery;
                const data = await service.getBrain({ client_id, risk_level, limit });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 3) GET /api/admin/queues/human
    router.get(
        '/human',
        adminAuthMw,
        schemas.validateQuery(schemas.listQuery),
        async (req, res, next) => {
            try {
                const { client_id, risk_level, limit } = req.validatedQuery;
                const data = await service.getHuman({ client_id, risk_level, limit });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 4) GET /api/admin/queues/worker
    router.get(
        '/worker',
        adminAuthMw,
        schemas.validateQuery(schemas.listQuery),
        async (req, res, next) => {
            try {
                const { client_id, risk_level, limit } = req.validatedQuery;
                const data = await service.getWorker({ client_id, risk_level, limit });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 5) GET /api/admin/queues/stats
    router.get(
        '/stats',
        adminAuthMw,
        async (_req, res, next) => {
            try {
                const stats = await service.getStats();
                res.json({ stats, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 6) GET /api/admin/queues/stale-triage
    router.get(
        '/stale-triage',
        adminAuthMw,
        async (req, res, next) => {
            try {
                const staleHours = Math.max(24, Number(req.query.staleHours || 72));
                const itemLimit = Math.max(10, Math.min(200, Number(req.query.itemLimit || 100)));
                const clientLimit = Math.max(3, Math.min(30, Number(req.query.clientLimit || 12)));
                const report = await service.getStaleTriage({ staleHours, itemLimit, clientLimit });
                res.json({ report, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 7) POST /api/admin/queues/:id/approve
    router.post(
        '/:id/approve',
        adminAuthMw,
        schemas.validateBody(schemas.approveAction),
        async (req, res, next) => {
            try {
                const itemId = Number(req.params.id);
                if (!itemId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Missing queue item id' } });
                const { ok, data, error } = await service.approveItem(itemId, req.body || {});
                if (!ok) return res.status(404).json({ ok: false, error });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 8) GET /api/admin/queues/:id/execution-status
    router.get(
        '/:id/execution-status',
        adminAuthMw,
        async (req, res, next) => {
            try {
                const itemId = Number(req.params.id);
                if (!itemId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Missing queue item id' } });
                const { ok, data, error } = await service.getExecutionStatus(itemId);
                if (!ok) return res.status(404).json({ ok: false, error });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 9) POST /api/admin/queues/:id/reject
    router.post(
        '/:id/reject',
        adminAuthMw,
        schemas.validateBody(schemas.rejectAction),
        async (req, res, next) => {
            try {
                const itemId = Number(req.params.id);
                if (!itemId) return res.status(400).json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Missing queue item id' } });
                const { ok, data, error } = await service.rejectItem(itemId, req.body || {});
                if (!ok) return res.status(404).json({ ok: false, error });
                res.json({ ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    // 10) POST /api/admin/queues/bulk
    router.post(
        '/bulk',
        adminAuthMw,
        schemas.validateBody(schemas.bulkAction),
        async (req, res, next) => {
            try {
                const { ok, data, error } = await service.bulkAction(req.body || {});
                if (!ok) return res.status(400).json({ ok: false, error });
                res.json({ ok: true, ...data, timestamp: new Date().toISOString() });
            } catch (e) { next(e); }
        }
    );

    return router;
}

module.exports = { createRouter, MODULE_VERSION };
