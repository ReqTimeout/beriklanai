'use strict';

const { runOnboardingWebContextWorker } = require('./onboarding-web-context-worker');

function normalizeGateReason(result) {
    if (!result) return 'mandatory_scrape_failed';
    if (result.error) return String(result.error);
    if (result.skipped) return 'mandatory_scrape_skipped';
    if (Number(result.pagesSaved || 0) <= 0) return 'mandatory_scrape_zero_pages_saved';
    return '';
}

async function runOnboardWebsiteScraper(clientId, domain, options = {}) {
    const workerResult = await runOnboardingWebContextWorker(clientId, domain, {
        runType: options.runType || 'onboarding',
        maxPages: Number(options.maxPages || 8),
        minIntervalHours: Number(options.minIntervalHours || 0),
        maxInternalLinksPerPage: Number(options.maxInternalLinksPerPage || 12),
    });

    const mandatoryPass = Boolean(workerResult?.success) && Number(workerResult?.pagesSaved || 0) > 0;
    const gateReason = mandatoryPass ? null : normalizeGateReason(workerResult);

    return {
        ...workerResult,
        mandatoryPass,
        gateReason,
        worker: 'onboard-website-scraper',
    };
}

module.exports = {
    runOnboardWebsiteScraper,
};

if (require.main === module) {
    const clientId = process.argv[2];
    const domain = process.argv[3];

    if (!clientId || !domain) {
        console.log('Usage: node scripts/onboard-website-scraper.js <clientId> <domain>');
        process.exit(1);
    }

    runOnboardWebsiteScraper(clientId, domain, { runType: 'manual', maxPages: 8 })
        .then((result) => {
            console.log(JSON.stringify(result, null, 2));
            process.exit(result.mandatoryPass ? 0 : 2);
        })
        .catch((error) => {
            console.error(String(error?.message || error || 'unknown error'));
            process.exit(1);
        });
}
