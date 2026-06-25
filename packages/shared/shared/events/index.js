// backend/shared/events/index.js
// Phase 2 — Barrel for shared/events.

'use strict';

const { makeBus } = require('./bus');
const { EVENTS } = require('./names');

const MODULE_VERSION = 'events-1.0.0-phase2';

module.exports = {
    makeBus,
    EVENTS,
    MODULE_VERSION,
};
