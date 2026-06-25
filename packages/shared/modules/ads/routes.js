// filepath: backend/modules/ads/routes.js
// HTTP routes for ads module.
// Phase 1 of master.md rebuild, slice 2.
// Strangler-fig: these routes take over from the old chat-server.js endpoints.
// Diagnostic header: X-Module-Version: ads-1.0.0-phase1

const express = require('express');
const service = require('./service');
const schemas = require('./schemas');

const MODULE_VERSION = 'ads-1.0.0-phase1';

function withModuleVersion(req, res, next) {
    res.setHeader('X-Module-Version', MODULE_VERSION);
    next();
}

// Router for /api/admin/ads  (creative generator)
function createAdsRouter({ adminAuthMw }) {
    const router = express.Router();
    router.use(withModuleVersion);

    // POST /api/admin/ads/generate
    router.post(
        '/generate',
        adminAuthMw,
        schemas.validateBody(schemas.generateCreative),
        async (req, res, next) => {
            try {
                const { ok, data, error } = await service.generateCreative(req.body);
                if (!ok) return res.status(400).json({ ok: false, error });
                res.json({ ok: true, data });
            } catch (e) {
                next(e);
            }
        }
    );

    return router;
}

// Router for /api/admin/ads-profile  (profile CRUD)
function createProfileRouter({ adminAuthMw }) {
    const router = express.Router();
    router.use(withModuleVersion);

    // GET /api/admin/ads-profile/list
    router.get(
        '/list',
        adminAuthMw,
        async (req, res, next) => {
            try {
                const limit = Number(req.query.limit) || 50;
                const { ok, data, error } = await service.listProfiles({ limit });
                if (!ok) return res.status(400).json({ ok: false, error });
                res.json({ ok: true, data });
            } catch (e) {
                next(e);
            }
        }
    );

    // GET /api/admin/ads-profile/:clientRef
    router.get(
        '/:clientRef',
        adminAuthMw,
        async (req, res, next) => {
            try {
                const { ok, data, error } = await service.getProfile(req.params.clientRef);
                if (!ok) return res.status(404).json({ ok: false, error });
                res.json({ ok: true, data });
            } catch (e) {
                next(e);
            }
        }
    );

    // POST /api/admin/ads-profile/:clientRef  (UPSERT)
    router.post(
        '/:clientRef',
        adminAuthMw,
        schemas.validateBody(schemas.upsertProfile),
        async (req, res, next) => {
            try {
                const { ok, data, error } = await service.upsertProfile(
                    req.params.clientRef,
                    req.body
                );
                if (!ok) return res.status(400).json({ ok: false, error });
                res.json({ ok: true, data });
            } catch (e) {
                next(e);
            }
        }
    );

    return router;
}

module.exports = {
    createAdsRouter,
    createProfileRouter,
    MODULE_VERSION,
};
