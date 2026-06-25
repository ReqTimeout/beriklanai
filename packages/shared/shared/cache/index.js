// backend/shared/cache/index.js
// Phase 2 — Barrel for shared/cache.

'use strict';

const { makeLru } = require('./lru');

const MODULE_VERSION = 'cache-1.0.0-phase2';

module.exports = {
    makeLru,
    MODULE_VERSION,
};
