// scripts/agency-commander.js
const path = require('path');
const dotenv = require('dotenv');
const { startupReview } = require('./self-evolving/startup-review');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config({ path: '/root/.env' });

process.once('SIGINT', () => { process.exit(0); });
process.once('SIGTERM', () => { process.exit(0); });

function parseBoolEnv(value, fallback = true) {
    if (value === undefined || value === null || String(value).trim() === '') return fallback;
    const norm = String(value).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(norm)) return true;
    if (['0', 'false', 'no', 'off'].includes(norm)) return false;
    return fallback;
}

// ─── Heartbeat ────────────────────────────────────────────────────────────────
async function heartbeat() {
    console.log("Agency Commander Heartbeat: System logic is operational.");
}

async function runStartupReviewOnBoot() {
    if (!parseBoolEnv(process.env.OPENCLAW_STARTUP_REVIEW_ON_BOOT, true)) {
        console.log('[agency-os] Startup review on boot disabled by env.');
        return;
    }

    try {
        console.log('[agency-os] Running startup-review on boot...');
        await startupReview();
        console.log('[agency-os] Startup-review completed.');
    } catch (error) {
        console.warn(`[agency-os] Startup-review failed: ${error.message}`);
    }
}

async function bootstrap() {
    await runStartupReviewOnBoot();

    await heartbeat();
    setInterval(async () => {
        await heartbeat();
    }, 5 * 60 * 1000); // Tiap 5 menit

    console.log('Agency Commander initialized (Heartbeat + Startup Review).');
}

bootstrap().catch((error) => {
    console.error('[agency-os] Fatal bootstrap error:', error.message);
    process.exit(1);
});
