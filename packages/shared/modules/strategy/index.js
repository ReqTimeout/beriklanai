// filepath: backend/modules/strategy/index.js
// Public entrypoint for strategy module.
// Phase 1 of master.md rebuild, slice 4.
const {
    createStrategyRouter,
    createStrategyActionsRouter,
    createPlaybooksRouter,
    MODULE_VERSION,
} = require('./routes');

module.exports = {
    createStrategyRouter,
    createStrategyActionsRouter,
    createPlaybooksRouter,
    MODULE_VERSION,
    name: 'strategy',
};
