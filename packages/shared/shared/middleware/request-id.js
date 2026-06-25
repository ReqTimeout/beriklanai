// filepath: backend/shared/middleware/request-id.js
// Phase 2 — Global request-id middleware (Phase 1 of master.md rebuild, observability).
// Reads `X-Request-Id` from the incoming request, or generates a fresh UUID v4.
// Sets `req.id` and the response header `X-Request-Id`.
// Also wraps the response cycle in an AsyncLocalStorage context so the
// structured logger picks up the request_id automatically.

const { randomUUID } = require('node:crypto');
const { als, logger } = require('../logger');

const HEADER = 'X-Request-Id';

function requestIdMiddleware(req, res, next) {
    const incoming = String(req.get(HEADER) || '').trim();
    const id = incoming && incoming.length <= 128 ? incoming : randomUUID();
    req.id = id;
    res.setHeader(HEADER, id);
    // Run the rest of the request inside an ALS context.
    als.run({ request_id: id }, () => {
        logger.debug('http.request.start', {
            method: req.method,
            path: req.path,
            ip: req.ip || req.socket?.remoteAddress,
        });
        next();
    });
}

module.exports = { requestIdMiddleware, HEADER };
