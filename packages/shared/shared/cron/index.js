// backend/shared/cron/index.js
// Phase 2 — Barrel for shared/cron.

'use strict';

const { create, MODULE_VERSION } = require('./runner');

module.exports = { create, MODULE_VERSION };
