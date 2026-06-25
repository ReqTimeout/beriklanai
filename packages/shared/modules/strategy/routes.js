// filepath: backend/modules/strategy/routes.js
// Express routes for strategy + playbook module (Phase 1 of master.md rebuild, slice 4).
// 3 routers exported (one per mount prefix) so each prefix is clean:
//   - createStrategyRouter       → /api/admin/strategy
//   - createStrategyActionsRouter→ /api/admin/strategy-actions
//   - createPlaybooksRouter      → /api/admin/playbooks
// All responses get X-Module-Version: strategy-1.0.0-phase1 header.

const express = require('express');
const schemas = require('./schemas');
const service = require('./service');

// ─── shared middleware helpers ───────────────────────────────────────
function validateBody(schema) {
    return (req, res, next) => {
        const { ok, value, errors } = schema(req.body || {});
        if (!ok) {
            return res.status(400).json({
                ok: false,
                error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: errors },
            });
        }
        req.validatedBody = value;
        next();
    };
}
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
function sendResult(res) {
    return (result) => {
        if (!result.ok) {
            const status = result.error.code === 'NOT_FOUND' ? 404
                : result.error.code === 'VALIDATION_ERROR' ? 400
                : 500;
            return res.status(status).json({ ok: false, error: result.error });
        }
        res.json(result.data);
    };
}

// ─── strategy + strategy sub-actions router (mounted at /api/admin/strategy) ──
function createStrategyRouter({ adminAuthMw }) {
    const router = express.Router();
    router.use(setModuleVersionHeader);
    router.use(adminAuthMw);

    // 10 strategy endpoints (paths are RELATIVE to /api/admin/strategy)
    router.get('/history', validateQuery(schemas.listHistoryQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.getHistory(req.validatedQuery));
    }));

    router.get('/timeline', validateQuery(schemas.listTimelineQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.getTimeline(req.validatedQuery));
    }));

    router.get('/compare', validateQuery(schemas.compareQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.getCompare(req.validatedQuery));
    }));

    router.get('/evolve', validateQuery(schemas.evolveQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.getEvolve(req.validatedQuery));
    }));

    router.get('/proof', validateQuery(schemas.proofQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.getProof(req.validatedQuery));
    }));

    router.post('/advance', validateBody(schemas.advanceBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.advancePhase(req.validatedBody));
    }));

    router.post('/execute', validateBody(schemas.executeBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.executeItems(req.validatedBody));
    }));

    router.post('/parse', validateBody(schemas.parseBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.parseRecommendation(req.validatedBody));
    }));

    // /api/admin/strategy/playbook-to-queue
    router.post('/playbook-to-queue', validateBody(schemas.playbookToQueueBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.playbookToQueue(req.validatedBody));
    }));

    return router;
}

// ─── separate router for /api/admin/strategy-actions (legacy alias) ──
function createStrategyActionsRouter({ adminAuthMw }) {
    const router = express.Router();
    router.use(setModuleVersionHeader);
    router.use(adminAuthMw);
    router.get('/', validateQuery(schemas.actionsListQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.getStrategyActions(req.validatedQuery));
    }));
    return router;
}

// ─── playbooks router (mounted at /api/admin/playbooks) ──────────────
function createPlaybooksRouter({ adminAuthMw }) {
    const router = express.Router();
    router.use(setModuleVersionHeader);
    router.use(adminAuthMw);

    // List
    router.get('/', asyncHandler(async (_req, res) => {
        const send = sendResult(res);
        send(await service.listPlaybooksService());
    }));

    // Static action paths MUST come before '/:niche'
    router.get('/generate', (_req, res) => res.status(405).json({
        ok: false,
        error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST /api/admin/playbooks/generate' },
    }));
    router.post('/generate', validateBody(schemas.playbookGenerateBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.schedulePlaybookService(req.validatedBody));
    }));
    router.post('/apply', validateBody(schemas.playbookApplyBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        send(await service.applyPlaybookService(req.validatedBody));
    }));

    // Parametric routes
    router.get('/:niche', asyncHandler(async (req, res) => {
        const send = sendResult(res);
        const niche = schemas.sanitizeNiche(req.params.niche);
        if (!niche) {
            return res.status(400).json({ ok: false, error: { code: 'INVALID_NICHE', message: 'Invalid niche' } });
        }
        send(await service.getPlaybookByNicheService(niche));
    }));

    router.put('/:niche', validateBody(schemas.playbookUpsertBody), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        const niche = schemas.sanitizeNiche(req.params.niche);
        if (!niche) {
            return res.status(400).json({ ok: false, error: { code: 'INVALID_NICHE', message: 'Invalid niche' } });
        }
        send(await service.upsertPlaybookService(niche, req.validatedBody));
    }));

    router.delete('/:niche', asyncHandler(async (req, res) => {
        const send = sendResult(res);
        const niche = schemas.sanitizeNiche(req.params.niche);
        if (!niche) {
            return res.status(400).json({ ok: false, error: { code: 'INVALID_NICHE', message: 'Invalid niche' } });
        }
        send(await service.deletePlaybookService(niche));
    }));

    return router;
}

module.exports = {
    createStrategyRouter,
    createStrategyActionsRouter,
    createPlaybooksRouter,
    MODULE_VERSION: schemas.MODULE_VERSION,
};
