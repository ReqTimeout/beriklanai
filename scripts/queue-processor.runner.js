// scripts/queue-processor.runner.js
// Phase 2 slice 5 — migrated queue-processor cron job using shared/cron.
//
// Cron: */15 * * * * node /root/.openclaw/workspace/scripts/queue-processor.runner.js
//
// This is a thin shell around the existing processQueues() function — same business
// logic, but with structured logging, events, and notify-on-fail envelope.

'use strict';

const { create } = require('../backend/shared/cron');
const { processQueues } = require('./queue-system');

module.exports = create({
    name: 'queue-processor',
    description: 'Process strategy_action_queue (delegated workers, approvals, executions)',
    run: async (ctx) => {
        ctx.logger.info('queue-processor.delegating', { source: 'queue-processor.runner' });
        const result = await processQueues();
        ctx.logger.info('queue-processor.done', { result });
        return result;
    },
});

if (require.main === module) {
    module.exports.cliMain();
}
