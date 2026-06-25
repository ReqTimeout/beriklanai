#!/usr/bin/env node
'use strict';

const {
    openDb,
    dbRun,
    closeDb,
    parseArgs,
    todayYmd,
    getGoogleAdsClients,
    getCampaignSeeds,
    collectCampaignSnapshots,
    latestSnapshotMetrics,
    resolveTargetCpa,
    toNumber,
} = require('./c7-weekly-optimizer-common');

async function ensureAudienceTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS audience_setup (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT,
            analysis_date DATE,
            list_name TEXT,
            list_id TEXT,
            audience_size INTEGER,
            avg_cpa REAL,
            status TEXT,
            performance TEXT,
            action TEXT,
            reason TEXT,
            action_status TEXT DEFAULT 'pending',
            confidence REAL,
            applied_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_audience_setup_client_date
         ON audience_setup(client_id, created_at DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_audience_setup_status
         ON audience_setup(action_status, created_at DESC)`
    );
}

function classifyAudience(metrics, targetCpa) {
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));
    const conversions = Math.max(0, toNumber(metrics.conversions, 0));
    const cpa = Math.max(0, toNumber(metrics.cpa, 0));

    let performance = 'testing';
    if (conversions <= 0 && clicks >= 20) performance = 'poor';
    else if (conversions >= 3 && (targetCpa <= 0 || (cpa > 0 && cpa <= targetCpa * 1.2))) performance = 'good';
    else if (clicks >= 10) performance = 'average';

    let action = 'COLLECT_MORE_DATA';
    let priority = 'low';
    let expectedImpact = 'Data audience belum cukup untuk scale signifikan.';
    let confidence = 0.35;

    if (performance === 'good') {
        action = 'CREATE_LOOKALIKE';
        priority = 'high';
        expectedImpact = 'Perluas jangkauan audience serupa dari konverter terbaik.';
        confidence = 0.78;
    } else if (performance === 'average') {
        action = 'CREATE_REMARKETING';
        priority = 'medium';
        expectedImpact = 'Meningkatkan retargeting users yang sudah engage.';
        confidence = 0.62;
    } else if (performance === 'poor') {
        action = 'REFINE_AUDIENCE';
        priority = 'high';
        expectedImpact = 'Kurangi traffic tidak relevan dan turunkan CPA.';
        confidence = 0.71;
    }

    const audienceSize = Math.max(100, Math.round(clicks * 30));
    const status = performance === 'testing' ? 'testing' : 'active';

    return {
        listName: performance === 'good' ? 'Top Converters Seed' : 'Website Visitors 30 Days',
        audienceSize,
        avgCpa: cpa > 0 ? Number(cpa.toFixed(2)) : null,
        status,
        performance,
        action,
        confidence: Number(confidence.toFixed(2)),
        reason: `Audience signal ${performance}; priority=${priority}; expected_impact=${expectedImpact}`,
    };
}

async function runAudienceSetup(options = {}) {
    const db = openDb();
    const lookbackDays = options.lookbackDays;
    const dryRun = Boolean(options.dryRun);
    const analysisDate = todayYmd();

    try {
        await ensureAudienceTable(db);

        const clients = await getGoogleAdsClients(db, options.clientId || null);
        const summary = {
            dryRun,
            lookbackDays,
            clientsProcessed: 0,
            rowsWritten: 0,
            generatedAt: new Date().toISOString(),
            details: [],
        };

        for (const client of clients) {
            const campaignSeeds = await getCampaignSeeds(db, client.client_id, lookbackDays);
            if (campaignSeeds.length === 0) {
                summary.details.push({
                    clientId: client.client_id,
                    campaigns: 0,
                    rowsWritten: 0,
                    skipped: true,
                    reason: 'no_campaign_seed',
                });
                continue;
            }

            let rowsWrittenForClient = 0;

            for (const seed of campaignSeeds) {
                const snapshots = await collectCampaignSnapshots(db, client.client_id, seed, lookbackDays);
                const metrics = latestSnapshotMetrics(snapshots);
                const targetCpa = resolveTargetCpa(seed, client, metrics);

                const audienceRec = classifyAudience(metrics, targetCpa);

                if (!dryRun) {
                    await dbRun(
                        db,
                        `DELETE FROM audience_setup
                         WHERE client_id = ? AND campaign_id = ? AND analysis_date = ?`,
                        [client.client_id, seed.campaignId || seed.key, analysisDate]
                    );

                    await dbRun(
                        db,
                        `INSERT INTO audience_setup (
                            client_id,
                            campaign_id,
                            analysis_date,
                            list_name,
                            list_id,
                            audience_size,
                            avg_cpa,
                            status,
                            performance,
                            action,
                            reason,
                            action_status,
                            confidence,
                            updated_at
                        )
                        VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, CURRENT_TIMESTAMP)`,
                        [
                            client.client_id,
                            seed.campaignId || seed.key,
                            analysisDate,
                            audienceRec.listName,
                            audienceRec.audienceSize,
                            audienceRec.avgCpa,
                            audienceRec.status,
                            audienceRec.performance,
                            audienceRec.action,
                            audienceRec.reason,
                            audienceRec.confidence,
                        ]
                    );
                    rowsWrittenForClient += 1;
                }
            }

            summary.clientsProcessed += 1;
            summary.rowsWritten += rowsWrittenForClient;
            summary.details.push({
                clientId: client.client_id,
                campaigns: campaignSeeds.length,
                rowsWritten: rowsWrittenForClient,
                skipped: false,
            });
        }

        return summary;
    } finally {
        await closeDb(db);
    }
}

async function main() {
    const options = parseArgs(process.argv, { lookbackDays: 7 });
    const result = await runAudienceSetup(options);
    console.log(JSON.stringify({ ok: true, mode: 'audience-setup', result }, null, 2));
}

module.exports = {
    runAudienceSetup,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[audience-setup] fatal:', err.message);
        process.exit(1);
    });
}
