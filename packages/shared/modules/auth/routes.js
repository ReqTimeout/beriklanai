// filepath: backend/modules/auth/routes.js
// Express routes for auth module (Phase 1 of master.md rebuild, slice 5).
// 3 routes: login + logout + status.
// Mounted at /api/admin/auth (replaces inline routes in chat-server.js).
// All responses get X-Module-Version: auth-1.0.0-phase1 header.
//
// IMPORTANT: rate-limiting is handled by chat-server.js at app.use('/api/admin/auth', authLimiter)
// (mounted BEFORE the route mount), so the new module does NOT add its own limiter.

const express = require('express');
const schemas = require('./schemas');
const sharedAdmin = require('../../shared/auth/admin');
const service = require('./service');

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
                : result.error.code === 'INVALID_CREDENTIALS' ? 401
                : 500;
            return res.status(status).json({ ok: false, error: result.error });
        }
        res.json(result.data);
    };
}

function createRouter() {
    const router = express.Router();
    router.use(setModuleVersionHeader);

    // 1. POST /api/admin/auth/login
    router.post('/login', validateBody(schemas.loginBody), asyncHandler(async (req, res) => {
        const result = await service.login({
            access_key: req.validatedBody.access_key,
            req,
        });
        if (result.ok) {
            // Set HttpOnly cookie as well (for browser-based admin UI).
            res.setHeader('Set-Cookie', sharedAdmin.buildLoginCookie(result.data.token));
        }
        const send = sendResult(res);
        send(result);
    }));

    // 2. POST /api/admin/auth/logout
    router.post('/logout', asyncHandler(async (_req, res) => {
        res.setHeader('Set-Cookie', sharedAdmin.buildLogoutCookie());
        const send = sendResult(res);
        send(await service.logout());
    }));

    // 3. GET /api/admin/auth/status
    router.get('/status', validateQuery(schemas.tokenQuery), asyncHandler(async (req, res) => {
        const send = sendResult(res);
        // Prefer the request's actual headers/cookie; only use query token if provided.
        if (req.validatedQuery.token) {
            send(await service.status({ token: req.validatedQuery.token }));
        } else {
            send(await service.statusFromRequest(req));
        }
    }));

    return router;
}

module.exports = {
    createRouter,
    MODULE_VERSION: schemas.MODULE_VERSION,
};
