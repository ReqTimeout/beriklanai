// filepath: backend/modules/ads/index.js
// Public surface for ads module.
// Phase 1 of master.md rebuild, slice 2.

const { createAdsRouter, createProfileRouter, MODULE_VERSION } = require('./routes');
const repository = require('./repository');
const service = require('./service');
const schemas = require('./schemas');

module.exports = {
    createAdsRouter,
    createProfileRouter,
    MODULE_VERSION,
    repository,
    service,
    schemas,
};
