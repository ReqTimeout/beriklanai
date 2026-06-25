// scripts/middleware/notify-wrapper.js
// Wraps any script with job lifecycle notifications
// Usage: node scripts/middleware/notify-wrapper.js <division> <script-path> [args...]

const { jobStarted, jobCompleted, jobFailed } = require('./notify');

const [, , division, scriptPath, ...args] = process.argv;

if (!division || !scriptPath) {
    console.error('Usage: node notify-wrapper.js <DIVISION> <script-path> [args...]');
    process.exit(1);
}

const startTime = Date.now();

(async () => {
    try {
        console.log(`[notify-wrapper] Starting ${division} -> ${scriptPath}`);
        await jobStarted(division.toUpperCase(), 'System', scriptPath);

        // Require and run the target script
        const scriptModule = require(scriptPath);
        const mainFn = typeof scriptModule === 'function' ? scriptModule : scriptModule.default;

        if (typeof mainFn !== 'function') {
            // If no default export, try named exports
            const exported = scriptModule[scriptPath.split('/').pop().replace('.js', '')];
            if (typeof exported === 'function') {
                await exported(...args);
            } else {
                console.log(`[notify-wrapper] No runnable function found in ${scriptPath}`);
            }
        } else {
            await mainFn(...args);
        }

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        await jobCompleted(division.toUpperCase(), 'System', `Completed ${scriptPath} in ${duration}s`);
        process.exit(0);
    } catch (err) {
        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        console.error(`[notify-wrapper] Error in ${scriptPath}:`, err.message);
        await jobFailed(division.toUpperCase(), 'System', err.message, scriptPath);
        await jobCompleted(division.toUpperCase(), 'System', `Failed ${scriptPath} after ${duration}s`);
        process.exit(1);
    }
})();
