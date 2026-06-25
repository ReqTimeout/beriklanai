#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const { runStrategistBatch, runStrategyActionQueue } = require('./pipeline-strategist');
const { sendAlert } = require('./middleware/alert');

async function runStrategistDaily(options = {}) {
    const reportType = options.reportType || 'daily';
    const runActions = Boolean(options.runActions);

    const startedAt = Date.now();
    const batch = await runStrategistBatch(reportType);

    let actionQueue = null;
    if (runActions) {
        actionQueue = await runStrategyActionQueue();
    }

    const durationMs = Date.now() - startedAt;

    const payload = {
        ok: true,
        reportType,
        batch,
        actionQueue,
        durationMs,
        timestamp: new Date().toISOString(),
    };

    if (Number(batch.failed || 0) > 0) {
        await sendAlert(
            'WARNING',
            'STRATEGIST_DAILY_PARTIAL_FAILURE',
            'System',
            `Strategist daily selesai dengan ${batch.failed} kegagalan client.`,
            JSON.stringify({ reportType, batch }).slice(0, 700),
            'Periksa log strategist dan data freshness gate untuk client gagal.'
        ).catch(() => null);
    }

    return payload;
}

async function main() {
    const args = process.argv.slice(2);
    const runActions = args.includes('--run-actions');
    const reportTypeIdx = args.indexOf('--report-type');
    const reportType = reportTypeIdx >= 0 ? (args[reportTypeIdx + 1] || 'daily') : 'daily';

    const result = await runStrategistDaily({ reportType, runActions });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[strategist-daily] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    runStrategistDaily,
};
