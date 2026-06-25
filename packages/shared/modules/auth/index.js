// filepath: backend/modules/auth/index.js
// Auth module entry point.
// Phase 1 of master.md rebuild, slice 5.

const { createRouter, MODULE_VERSION } = require('./routes');

module.exports = {
    createRouter,
    MODULE_VERSION,
};
