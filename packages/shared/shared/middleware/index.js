// filepath: backend/shared/middleware/index.js
// Barrel re-export of all shared middleware.

const { requestIdMiddleware, HEADER: REQUEST_ID_HEADER } = require('./request-id');
const { latencyMiddleware } = require('./latency');

module.exports = {
    requestIdMiddleware,
    latencyMiddleware,
    REQUEST_ID_HEADER,
};
