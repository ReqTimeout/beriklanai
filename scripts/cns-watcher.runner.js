// scripts/cns-watcher.runner.js
// Phase 2 slice 5 — migrated cns-watcher cron job using shared/cron.
//
// This file is a parallel entry point to `executor.js cns-watcher`.
// It demonstrates the standard runner pattern. The existing `executor.js`
// dispatch is unchanged for safety; cron entries can be migrated one at a time.
//
// Cron: */10 * * * * node /root/.openclaw/workspace/scripts/cns-watcher.runner.js
//
// What it does differently from the executor version:
//   - Uses the structured logger from backend/shared/logger
//   - Emits worker:started / worker:completed / worker:failed events
//   - On failure, sends a notify alert (when notify is injected)
//   - Records start/end to worker_status with timing

'use strict';

const { create } = require('../backend/shared/cron');
const { runCNSWatcher } = require('./cns-watcher');

module.exports = create({
    name: 'cns-watcher',
    description: 'CNS Watcher + credential check + worker health',
    run: async (ctx) => {
        ctx.logger.info('cns-watcher.delegating', { source: 'cns-watcher.runner' });
        return await runCNSWatcher();
    },
});

if (require.main === module) {
    module.exports.cliMain();
}
