const { runAdsPatrol } = require('./ads-monitor');

// Legacy shim: keep compatibility while forcing latest patrol implementation.
async function runAdsPatrolPatch() {
    return runAdsPatrol();
}

module.exports = { runAdsPatrol: runAdsPatrolPatch };

if (require.main === module) {
    runAdsPatrolPatch().catch((err) => {
        console.error('[ads-monitor-patrol-patch] failed:', err.message);
        process.exit(1);
    });
}
