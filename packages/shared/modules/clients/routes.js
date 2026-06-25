// filepath: backend/modules/clients/routes.js
// HTTP handlers for clients module (10 core endpoints for Phase 1 MVP).
// Phase 1 of master.md rebuild.
// Old response format kept (clients, pagination) for dual-run compatibility.
//
// Auth pattern: factory function so chat-server.js can pass requireAdminAuth
// from its local scope. Falls back to env-var check for standalone use.

const express = require('express');
const service = require('./service');
const { listQuery, clientOnboard, clientUpdate, validateBody, validateQuery } = require('./schemas');

function defaultAdminAuthMw(req, res, next) {
    // Standalone fallback: use env var or shared secret.
    const expected = process.env.ADMIN_ACCESS_KEY;
    if (expected && req.get('X-Admin-Token') === expected) return next();
    // Try to use shared auth module
    try {
        const authCheck = require('../../shared/auth');
        if (typeof authCheck.verifyAdminToken === 'function') {
            const token = (authCheck.readCookie
                ? authCheck.readCookie(req, 'admin_token')
                : null) || String(req.get('X-Admin-Token') || '').trim();
            if (authCheck.verifyAdminToken(token)) return next();
        }
    } catch (_) {
        // not available - fall through
    }
    return res.status(401).json({ error: 'Admin authentication required.' });
}

function defaultClientAuthMw(req, res, next) {
    try {
        const authCheck = require('../../shared/auth');
        return authCheck.requireClientAuth(req, res, next);
    } catch (e) {
        return res.status(500).json({ error: 'client auth unavailable: ' + e.message });
    }
}

function asyncHandler(fn) {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch((err) => {
            const status = err.status || 500;
            res.status(status).json({ error: err.message });
        });
    };
}

function createRouter(opts = {}) {
    const adminAuth = opts.adminAuthMw || defaultAdminAuthMw;
    const router = express.Router();

    // Diagnostic header so we can verify the new module is the responder
    // (X-Module-Version helps confirm Phase 1 migration is live).
    router.use((_req, res, next) => {
        res.setHeader('X-Module-Version', 'clients-1.0.0-phase1');
        next();
    });

    // ─── 1. GET /api/admin/clients (list) ───────────────────────────
    router.get('/',
        adminAuth,
        validateQuery(listQuery),
        asyncHandler(async (req, res) => {
            const { q, page, pageSize } = req.validatedQuery || req.query;
            const out = await service.listClients({ q, page, pageSize });
            res.json(out);
        })
    );

    // ─── 3. POST /api/admin/clients/onboard (create) ──────────────
    //    NOTE: declared BEFORE /:id routes so Express doesn't match 'onboard' as :id.
    router.post('/onboard',
        adminAuth,
        validateBody(clientOnboard),
        asyncHandler(async (req, res) => {
            const out = await service.onboardClient(req.body);
            res.json(out);
        })
    );

    // ─── 8. GET /api/admin/clients/clients-completeness (all clients) ───
    //    NOTE: declared BEFORE /:id routes so Express doesn't match
    //    'clients-completeness' as :id.
    router.get('/clients-completeness',
        adminAuth,
        asyncHandler(async (_req, res) => {
            const results = await service.listCompletenessAll();
            res.json({ success: true, count: results.length, data: results });
        })
    );

    // ─── 2. GET /api/admin/clients/:id (detail) ───────────────────
    router.get('/:id',
        adminAuth,
        asyncHandler(async (req, res) => {
            const out = await service.getClientDetail(req.params.id);
            res.json(out);
        })
    );

    // ─── 4. PUT /api/admin/clients/:id (update) ───────────────────
    router.put('/:id',
        adminAuth,
        validateBody(clientUpdate),
        asyncHandler(async (req, res) => {
            const out = await service.updateClient(req.params.id, req.body);
            res.json(out);
        })
    );

    // ─── 5. DELETE /api/admin/clients/:id (soft delete) ───────────
    router.delete('/:id',
        adminAuth,
        asyncHandler(async (req, res) => {
            const out = await service.deleteClient(req.params.id);
            res.json(out);
        })
    );

    // ─── 6. GET /api/admin/clients/:id/dashboard (basic) ──────────
    router.get('/:id/dashboard',
        adminAuth,
        asyncHandler(async (req, res) => {
            const client = await service.getClientDetail(req.params.id);
            res.json({
                client_id: client.client_id,
                nama: client.nama,
                domain: client.domain,
                status: client.status,
                layanan: client.layanan,
                created_at: client.created_at,
            });
        })
    );

    // ─── 7. GET /api/admin/clients/:id/completeness ───────────────
    router.get('/:id/completeness',
        adminAuth,
        asyncHandler(async (req, res) => {
            const out = await service.getClientCompleteness(req.params.id);
            res.json({ success: true, clientId: req.params.id, ...out });
        })
    );

    return router;
}

// Client-side routes live at /api/client/dashboard — separate mount.
function createClientRouter(opts = {}) {
    const clientAuth = opts.clientAuthMw || defaultClientAuthMw;
    const router = express.Router();

    // ─── 9. GET /api/client/dashboard ─────────────────────────────
    router.get('/dashboard',
        clientAuth,
        asyncHandler(async (req, res) => {
            const clientId = req.clientAuth?.clientId || req.clientAuth?.client_id;
            if (!clientId) {
                return res.status(401).json({ error: 'No clientId in token' });
            }
            const client = await service.getClientDetail(clientId);
            res.json({
                client_id: client.client_id,
                nama: client.nama,
                domain: client.domain,
                status: client.status,
                layanan: client.layanan,
            });
        })
    );

    return router;
}

module.exports = {
    createRouter,
    createClientRouter,
};
