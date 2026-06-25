// scripts/unified-worker.js
// Consolidated Worker - Agency OS v2
const cron = require('node-cron');
const { runSEO } = require('./seo_writer');
const { runGSCIndexer } = require('./gsc-submission');
const { processBacklinks } = require('./backlink-processor');
const { runAdsPatrol } = require('./ads-monitor');
const { runMetaPatrol } = require('./meta-ads-monitor');
const { runDailyAnalytics } = require('./analytics-worker');
const { runDailyDigest } = require('./enhanced-alerts');
const { runSeoCompetitorAnalysis } = require('./seo-competitor-analysis');
const { runConversionFunnelAudit } = require('./conversion-funnel-worker');
const { runLandingPageAudit } = require('./landing-page-optimizer');
const { runBudgetPacingCheck } = require('./budget-pacing-tracker');
const { validateAllClients } = require('./data-validator');

// Schedule consolidator - Run workers sequentially to avoid OOM
console.log("[Unified-Worker] Initializing SEQUENTIAL schedules...");

async function sequentialRun(taskFn) {
    try {
        await taskFn();
    } catch (e) {
        console.error(`[Unified-Worker] Sequential task error: ${e.message}`);
    }
}

// SEO writer setiap 90 menit: 00:00, 01:30, 03:00, 04:30, dst.
cron.schedule('0 0,3,6,9,12,15,18,21 * * *', () => sequentialRun(runSEO));
cron.schedule('30 1,4,7,10,13,16,19,22 * * *', () => sequentialRun(runSEO));

// GSC checker setiap 2 jam (cek status index + sitemap)
cron.schedule('0 */2 * * *', () => sequentialRun(runGSCIndexer));

// Backlink queue processor setiap jam agar progres lebih cepat
cron.schedule('0 * * * *', () => sequentialRun(processBacklinks));

// Ads (30m each) - Process one by one if possible
cron.schedule('*/30 * * * *', () => sequentialRun(runAdsPatrol));
cron.schedule('5,35 * * * *', () => sequentialRun(runMetaPatrol));

// Analytics
cron.schedule('0 */6 * * *', () => sequentialRun(runDailyAnalytics));


// Health Digest (TASK 6) — setiap hari 09:00
cron.schedule('0 9 * * *', () => sequentialRun(runDailyDigest));

// SEO Competitor + Conversion Funnel (TASK 8) — setiap hari 07:00
cron.schedule('0 7 * * *', () => sequentialRun(runSeoCompetitorAnalysis));
cron.schedule('0 7 * * *', () => sequentialRun(runConversionFunnelAudit));

// Landing Page Audit (TASK 8) — setiap Senin 10:00
cron.schedule('0 10 * * 1', () => sequentialRun(runLandingPageAudit));

// Budget Pacing (TASK 8) — setiap hari 08:00
cron.schedule('0 8 * * *', () => sequentialRun(runBudgetPacingCheck));

// Data Validator — setiap 6 jam (00:00, 06:00, 12:00, 18:00)
// Cek freshness semua data source, alert jika ada yang stale
cron.schedule('0 */6 * * *', () => sequentialRun(validateAllClients));

console.log("[Unified-Worker] All schedules loaded sequentially.");
