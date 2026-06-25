// filepath: backend/modules/clients/index.js
// Module exports for clients.
// Phase 1 of master.md rebuild.

const { createRouter, createClientRouter } = require('./routes');
const repository = require('./repository');
const service = require('./service');
const schemas = require('./schemas');

module.exports = {
    name: 'clients',
    version: '1.0.0',
    phase: 'phase-1-mvp',
    // Factory functions: chat-server.js passes its local requireAdminAuth here.
    createRouter,
    createClientRouter,
    // Lower-level layers (for tests + future internal use)
    repository,
    service,
    schemas,
};
