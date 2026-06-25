// scripts/worker-main.js
// Independent Workers for Agency OS v2 (Non-blocking)
const cron = require('node-cron');
const { sendAlert } = require('./middleware/alert');
const { runAdsPatrol } = require('./ads-monitor');
const { runSEO } = require('./seo_writer');
const { runGSC } = require('./gsc-submission');
const { processBacklinks } = require('./backlink-processor');
const { runDailyAnalytics } = require('./analytics-worker');
const { runMetaPatrol } = require('./meta-ads-monitor');
const { syncAllMetricsToSheets } = require('./metric-logger');
const { runSkillHealthCheck } = require('./skill-health-check');
const { runDeepInsightWorker } = require('./generate-deep-insights');
const { runOwnerBrief, runClientWABrief, runOwnerWABrief } = require('./owner-brief');
const { trackExecutionMetrics } = require('./metric-monitor');
require('./data-analysis-cron'); // aktifkan jadwal analisis harian/mingguan/bulanan

async function runTask(name, fn) {
    console.log(`[Worker] Starting: ${name}`);
    try {
        await fn();
        await sendAlert('INFO', 'WORKER_SUCCESS', 'Main-Worker', `✅ Task ${name} selesai.`);
    } catch (e) {
        console.error(`[Worker] Task ${name} failed:`, e.message);
        await sendAlert('URGENT', 'WORKER_FAILED', 'Main-Worker', `🔴 Task ${name} gagal: ${e.message}`);
    }
}

// Independent Schedules (Non-blocking)
cron.schedule('*/30 * * * *', () => runTask('Ads-Patrol', runAdsPatrol));
cron.schedule('5,35 * * * *', () => runTask('Meta-Patrol', runMetaPatrol));
cron.schedule('0 */2 * * *', () => runTask('SEO-Writer', runSEO));
cron.schedule('0 */2 * * *', () => runTask('GSC-Indexer', runGSC));
cron.schedule('0 */6 * * *', () => runTask('Backlink-Proc', processBacklinks));
cron.schedule('0 */6 * * *', () => runTask('Analytics-Worker', runDailyAnalytics));

// Sync metrik ke Google Sheet setiap 30 menit
cron.schedule('15,45 * * * *', () => runTask('Metric-Sheet-Sync', syncAllMetricsToSheets));

// Health check skill setiap pagi jam 07:00
cron.schedule('5 7 * * *', () => runTask('Skill-Health-Check', runSkillHealthCheck));
cron.schedule('30 6 * * *', () => runTask('Deep-AI-Analyst', runDeepInsightWorker));

// WA Brief ke klien (pagi 07:00 + sore 17:00 WIB — server harus di TZ Asia/Jakarta atau gunakan cron UTC+7)
cron.schedule('0 7 * * *', () => runTask('Morning-WA-Brief', () => runClientWABrief('morning')));
cron.schedule('0 17 * * *', () => runTask('Evening-WA-Brief', () => runClientWABrief('evening')));

// Owner Telegram brief (pagi 07:10 + sore 17:10)
cron.schedule('10 7 * * *', () => runTask('Morning-Owner-Brief', () => runOwnerBrief('morning')));
cron.schedule('10 17 * * *', () => runTask('Evening-Owner-Brief', () => runOwnerBrief('evening')));

// Owner WhatsApp brief — Marketing language, compact (pagi 06:30 + sore 17:30)
cron.schedule('30 6 * * *', () => runTask('Morning-Owner-WA', () => runOwnerWABrief('morning')));
cron.schedule('30 17 * * *', () => runTask('Evening-Owner-WA', () => runOwnerWABrief('evening')));

// ═══════════════════════════════════════════════════════
// Metric Monitoring — Track post-execution improvements (NEW)
// ═══════════════════════════════════════════════════════
cron.schedule('0 */6 * * *', () => runTask('Metric-Monitor', trackExecutionMetrics));

console.log("[Worker-Main] Initialized (Independent Workers + Metric Logger + Analysis Cron + WA Briefs).");
