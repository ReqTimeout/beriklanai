// filepath: backend/shared/middleware/latency.js
// Phase 2 — Latency + metrics middleware (Phase 1 of master.md rebuild, observability).
// Records response duration into the in-memory metrics store and adds
// the `X-Response-Time` header. Increments counters for status code
// buckets. Pairs with backend/shared/middleware/request-id.js.
//
// We wrap res.writeHead so the X-Response-Time header is added BEFORE
// the response is flushed to the client (res.on('finish') fires too
// late — headers have already been sent by then).

const { metrics } = require('../metrics');
const { logger } = require('../logger');

function latencyMiddleware(req, res, next) {
    const start = process.hrtime.bigint();
    const originalWriteHead = res.writeHead.bind(res);
    let headerSet = false;

    // Wrap res.writeHead so the X-Response-Time header is added BEFORE
    // the response is flushed to the client. Belt-and-suspenders guard:
    // skip setHeader if headers were already flushed (e.g. by res.write()
    // for streaming responses) and rely on the finish handler for metrics.
    res.writeHead = function patchedWriteHead(...args) {
        if (!headerSet && !res.headersSent) {
            const ns = Number(process.hrtime.bigint() - start);
            const duration_ms = Math.round(ns / 1e6);
            try { res.setHeader('X-Response-Time', `${duration_ms}ms`); } catch (_) { /* ignore */ }
            headerSet = true;
        } else if (!headerSet && res.headersSent) {
            headerSet = true; // give up — headers already flushed
        }
        return originalWriteHead(...args);
    };

    res.on('finish', () => {
        // Metrics-only path. NEVER call res.setHeader here — it would throw
        // ERR_HTTP_HEADERS_SENT for streaming responses whose headers
        // flushed before the writeHead wrapper ran.
        const ns = Number(process.hrtime.bigint() - start);
        const duration_ms = Math.round(ns / 1e6);
        const route = req.route?.path
            || (req.baseUrl && req.route?.path ? req.baseUrl + req.route.path : null)
            || req.path
            || 'unknown';
        const labels = { method: req.method, route, status: String(res.statusCode) };
        try {
            metrics.observe('http_request_duration_ms', labels, duration_ms);
            metrics.inc('http_requests_total', labels, 1);
            if (res.statusCode >= 500) {
                metrics.inc('http_errors_total', labels, 1);
            }
            logger.info('http.request.end', {
                method: req.method,
                path: req.path,
                route,
                status: res.statusCode,
                duration_ms,
            });
        } catch (finishErr) {
            // Never let the latency middleware crash the process.
            // Already recorded as fatal_uncaughtException previously.
            console.warn('[latency] finish handler swallowed error:', finishErr.message);
        }
    });
    next();
}

module.exports = { latencyMiddleware };
