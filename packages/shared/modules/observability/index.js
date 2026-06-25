// filepath: backend/modules/observability/index.js
// Phase 2 — Observability module entry point.
// Phase 1 of master.md rebuild, observability.

const { createRouter, MODULE_VERSION } = require('./routes');

module.exports = {
    createRouter,
    MODULE_VERSION,
};
