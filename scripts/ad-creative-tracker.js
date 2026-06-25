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
    toNumber,
    safeDivide,
    resolveTargetCpa,
    normalizeText,
} = require('./c7-weekly-optimizer-common');

async function ensureCreativeTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS ad_creative_tracking (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            ad_id TEXT,
            ad_type TEXT,
            analysis_date DATE,
            headlines_json TEXT,
            descriptions_json TEXT,
            impressions INTEGER,
            clicks INTEGER,
            ctr REAL,
            conversions REAL,
            cpa REAL,
            avg_position REAL,
            performance_bucket TEXT,
            rank INTEGER,
            recommendation TEXT,
            recommendation_json TEXT,
            status TEXT DEFAULT 'pending',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_ad_creative_tracking_campaign_date
         ON ad_creative_tracking(client_id, campaign_id, created_at DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_ad_creative_tracking_performance
         ON ad_creative_tracking(performance_bucket, created_at DESC)`
    );
}

function buildCreativeGroups(rows = []) {
    const groups = new Map();

    for (const row of rows) {
        const headline = normalizeText(row.headline_1, 220) || 'Untitled Headline';
        const description = normalizeText(row.description_1, 300) || '';
        const adGroup = normalizeText(row.ad_group_name, 160) || '';
        const key = `${headline}||${description}||${adGroup}`;

        if (!groups.has(key)) {
            groups.set(key, {
                key,
                headline,
                description,
                adGroup,
                impressions: 0,
                clicks: 0,
                spend: 0,
                conversions: 0,
            });
        }

        const agg = groups.get(key);
        agg.impressions = Math.max(agg.impressions, Math.max(0, toNumber(row.impressions, 0)));
        agg.clicks = Math.max(agg.clicks, Math.max(0, toNumber(row.clicks, 0)));
        agg.spend = Math.max(agg.spend, Math.max(0, toNumber(row.spend, 0)));
        agg.conversions = Math.max(agg.conversions, Math.max(0, toNumber(row.conversions, 0)));
    }

    return [...groups.values()];
}

function classifyCreative(creative, targetCpa) {
    const impressions = Math.max(0, toNumber(creative.impressions, 0));
    const clicks = Math.max(0, toNumber(creative.clicks, 0));
    const spend = Math.max(0, toNumber(creative.spend, 0));
    const conversions = Math.max(0, toNumber(creative.conversions, 0));

    const ctr = safeDivide(clicks, impressions);
    const cpa = conversions > 0 ? safeDivide(spend, conversions) : 0;

    let performanceBucket = 'average';
    if (clicks <= 0 && impressions <= 0) {
        performanceBucket = 'no_data';
    } else if (conversions >= 2 && ((targetCpa > 0 && cpa > 0 && cpa <= targetCpa * 1.2) || ctr >= 0.03)) {
        performanceBucket = 'winning';
    } else if (clicks >= 5 && conversions <= 0) {
        performanceBucket = 'losing';
    }

    let recommendation = 'MAINTAIN';
    let priority = 'low';
    let expectedImpact = 'Stabilkan performa creative saat ini.';

    if (performanceBucket === 'winning') {
        recommendation = 'KEEP_AS_IS';
        priority = 'low';
        expectedImpact = 'Pertahankan creative terbaik untuk menjaga konversi stabil.';
    } else if (performanceBucket === 'losing') {
        recommendation = 'PAUSE_OR_REPLACE';
        priority = 'high';
        expectedImpact = 'Kurangi spend pada creative lemah dan alihkan ke variasi baru.';
    } else if (performanceBucket === 'average') {
        recommendation = 'TEST_VARIATION';
        priority = 'medium';
        expectedImpact = 'Uji variasi CTA/headline untuk meningkatkan CTR dan CVR.';
    } else if (performanceBucket === 'no_data') {
        recommendation = 'NO_OP';
        priority = 'low';
        expectedImpact = 'Kumpulkan impresi/klik sebelum keputusan creative.';
    }

    const confidence = Number(Math.max(0.25, Math.min(0.95, 0.35 + (clicks / 20) * 0.25 + (impressions / 5000) * 0.2)).toFixed(2));

    return {
        headline: creative.headline,
        description: creative.description,
        adGroup: creative.adGroup,
        impressions,
        clicks,
        spend,
        conversions,
        ctr: Number(ctr.toFixed(4)),
        cpa: cpa > 0 ? Number(cpa.toFixed(2)) : null,
        performanceBucket,
        recommendation,
        recommendationMeta: {
            priority,
            confidence,
            expected_impact: expectedImpact,
            reason: `Creative performance=${performanceBucket}, CTR ${(ctr * 100).toFixed(2)}%, CPA ${cpa > 0 ? Math.round(cpa) : 'n/a'}`,
            approval_needed: performanceBucket === 'winning' ? false : true,
        },
    };
}

function rankCreatives(rows = []) {
    const ranked = [...rows].sort((a, b) => {
        if (b.conversions !== a.conversions) return b.conversions - a.conversions;
        const aCpa = a.cpa === null ? Number.POSITIVE_INFINITY : a.cpa;
        const bCpa = b.cpa === null ? Number.POSITIVE_INFINITY : b.cpa;
        if (aCpa !== bCpa) return aCpa - bCpa;
        return b.ctr - a.ctr;
    });

    return ranked.map((row, index) => ({ ...row, rank: index + 1 }));
}

function buildFallbackCreative(metrics) {
    return [{
        key: 'fallback',
        headline: 'No Creative Data',
        description: '',
        adGroup: '',
        impressions: metrics.impressions,
        clicks: metrics.clicks,
        spend: metrics.spend,
        conversions: metrics.conversions,
    }];
}

async function runAdCreativeTracker(options = {}) {
    const db = openDb();
    const lookbackDays = options.lookbackDays;
    const dryRun = Boolean(options.dryRun);
    const analysisDate = todayYmd();

    try {
        await ensureCreativeTable(db);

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

                let groups = buildCreativeGroups(snapshots);
                if (groups.length === 0) {
                    groups = buildFallbackCreative(metrics);
                }

                const classified = rankCreatives(groups.map((group) => classifyCreative(group, targetCpa)));

                if (!dryRun) {
                    await dbRun(
                        db,
                        `DELETE FROM ad_creative_tracking
                         WHERE client_id = ? AND campaign_id = ? AND analysis_date = ?`,
                        [client.client_id, seed.campaignId || seed.key, analysisDate]
                    );

                    for (const row of classified) {
                        const adId = `creative_${row.rank}_${Buffer.from(`${row.headline}|${row.description}`).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 14)}`;
                        await dbRun(
                            db,
                            `INSERT INTO ad_creative_tracking (
                                client_id,
                                campaign_id,
                                ad_id,
                                ad_type,
                                analysis_date,
                                headlines_json,
                                descriptions_json,
                                impressions,
                                clicks,
                                ctr,
                                conversions,
                                cpa,
                                avg_position,
                                performance_bucket,
                                rank,
                                recommendation,
                                recommendation_json,
                                status,
                                updated_at
                            )
                            VALUES (?, ?, ?, 'responsive_search_ad', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)`,
                            [
                                client.client_id,
                                seed.campaignId || seed.key,
                                adId,
                                analysisDate,
                                JSON.stringify([row.headline]),
                                JSON.stringify(row.description ? [row.description] : []),
                                row.impressions,
                                row.clicks,
                                row.ctr,
                                Number(row.conversions.toFixed(4)),
                                row.cpa,
                                row.performanceBucket,
                                row.rank,
                                row.recommendation,
                                JSON.stringify(row.recommendationMeta),
                            ]
                        );
                        rowsWrittenForClient += 1;
                    }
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
    const result = await runAdCreativeTracker(options);
    console.log(JSON.stringify({ ok: true, mode: 'ad-creative-tracker', result }, null, 2));
}

module.exports = {
    runAdCreativeTracker,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[ad-creative-tracker] fatal:', err.message);
        process.exit(1);
    });
}
