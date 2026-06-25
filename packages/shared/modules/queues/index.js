// filepath: backend/modules/queues/index.js
// Public surface for queues module.
// Phase 1 of master.md rebuild, slice 3.

const { createRouter, MODULE_VERSION } = require('./routes');
const repository = require('./repository');
const service = require('./service');
const schemas = require('./schemas');

module.exports = {
    createRouter,
    MODULE_VERSION,
    repository,
    service,
    schemas,
};
