#!/usr/bin/env node
'use strict';

const { updateWorkerStatus } = require('./shared/worker-status');
const {
    openDb,
    dbRun,
    dbAll,
    closeDb,
    parseArgs,
    todayYmd,
    dateDaysAgoYmd,
    getGoogleAdsClients,
    getCampaignSeeds,
    toNumber,
    safeDivide,
    resolveTargetCpa,
} = require('./c7-weekly-optimizer-common');

async function ensureLocationTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS location_optimization (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            location_id TEXT,
            location_name TEXT,
            analysis_date DATE NOT NULL,
            impressions INTEGER,
            clicks INTEGER,
            spend REAL,
            conversions REAL,
            cpa REAL,
            avg_position REAL,
            ctr REAL,
            status TEXT,
            vs_national_avg_pct REAL,
            confidence REAL,
            recommended_action TEXT,
            reason TEXT,
            action_status TEXT DEFAULT 'pending',
            applied_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_location_optimization_campaign_date
         ON location_optimization(client_id, campaign_id, analysis_date DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_location_optimization_status
         ON location_optimization(action_status, created_at DESC)`
    );
}

function pickLocationName(row) {
    const city = String(row.city || '').trim();
    if (city) return city;
    const region = String(row.region || '').trim();
    if (region) return region;
    const country = String(row.country || '').trim();
    if (country) return country;
    return 'Unknown';
}

function classifyLocation(row, nationalCpa, targetCpa) {
    const impressions = Math.max(0, toNumber(row.impressions, 0));
    const clicks = Math.max(0, toNumber(row.clicks, 0));
    const spend = Math.max(0, toNumber(row.spend, 0));
    const conversions = Math.max(0, toNumber(row.conversions, 0));

    const cpa = conversions > 0 ? safeDivide(spend, conversions) : 0;
    const ctr = safeDivide(clicks, impressions);

    let status = 'maintain';
    if (spend <= 0 && conversions <= 0) {
        status = 'no_data';
    } else if (conversions <= 0 && spend >= 50000) {
        status = 'pause';
    } else if (nationalCpa > 0 && cpa > 0) {
        const ratio = cpa / nationalCpa;
        if (ratio <= 0.8) status = 'boost';
        else if (ratio <= 1.2) status = 'maintain';
        else if (ratio <= 1.8) status = 'reduce';
        else status = 'pause';
    } else if (targetCpa > 0 && cpa > 0) {
        const ratio = cpa / targetCpa;
        if (ratio <= 0.9) status = 'boost';
        else if (ratio <= 1.3) status = 'maintain';
        else if (ratio <= 1.8) status = 'reduce';
        else status = 'pause';
    }

    let recommendedAction = 'MAINTAIN';
    let priority = 'low';
    let expectedImpact = 'Menjaga performa lokasi tetap stabil.';

    if (status === 'boost') {
        recommendedAction = 'BID_MODIFIER:+15%';
        priority = 'medium';
        expectedImpact = 'Potensi kenaikan konversi pada lokasi efisien.';
    } else if (status === 'reduce') {
        recommendedAction = 'BID_MODIFIER:-20%';
        priority = 'medium';
        expectedImpact = 'Menurunkan pemborosan di lokasi underperform.';
    } else if (status === 'pause') {
        recommendedAction = 'PAUSE_LOCATION';
        priority = 'high';
        expectedImpact = 'Mengurangi spend tanpa konversi dari lokasi boros.';
    } else if (status === 'no_data') {
        recommendedAction = 'NO_OP';
        priority = 'low';
        expectedImpact = 'Kumpulkan data geo lebih banyak sebelum optimasi.';
    }

    const vsNationalAvgPct = nationalCpa > 0 && cpa > 0
        ? Number((((cpa - nationalCpa) / nationalCpa) * 100).toFixed(2))
        : null;

    const confidence = Number(Math.max(0.2, Math.min(0.95, 0.3 + (clicks / 20) * 0.2 + (impressions / 5000) * 0.2)).toFixed(2));

    const reason = `CPA ${cpa > 0 ? `Rp ${Math.round(cpa)}` : 'n/a'} vs national ${nationalCpa > 0 ? `Rp ${Math.round(nationalCpa)}` : 'n/a'}; priority=${priority}; expected_impact=${expectedImpact}`;

    return {
        locationName: pickLocationName(row),
        impressions,
        clicks,
        spend,
        conversions,
        cpa: cpa > 0 ? Number(cpa.toFixed(2)) : null,
        ctr: Number(ctr.toFixed(4)),
        status,
        vsNationalAvgPct,
        confidence,
        recommendedAction,
        reason,
    };
}

async function runLocationOptimizer(options = {}) {
    const db = openDb();
    const lookbackDays = options.lookbackDays;
    const dryRun = Boolean(options.dryRun);
    const analysisDate = todayYmd();

    try {
        await ensureLocationTable(db);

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
                const targetCpa = resolveTargetCpa(seed, client, {});
                const rows = await dbAll(
                    db,
                    `SELECT
                        country,
                        region,
                        city,
                        SUM(COALESCE(impressions, 0)) AS impressions,
                        SUM(COALESCE(clicks, 0)) AS clicks,
                        SUM(COALESCE(spend, 0)) AS spend,
                        SUM(COALESCE(conversions, 0)) AS conversions
                     FROM ads_geo_breakdown
                     WHERE client_id = ?
                       AND campaign_id = ?
                       AND datetime(timestamp) >= datetime('now', ?)
                     GROUP BY country, region, city
                     ORDER BY spend DESC, impressions DESC`,
                    [client.client_id, seed.campaignId || '', `-${lookbackDays} day`]
                );

                const totalSpend = rows.reduce((sum, row) => sum + Math.max(0, toNumber(row.spend, 0)), 0);
                const totalConv = rows.reduce((sum, row) => sum + Math.max(0, toNumber(row.conversions, 0)), 0);
                const nationalCpa = totalConv > 0 ? safeDivide(totalSpend, totalConv) : 0;

                let classified = rows.map((row) => classifyLocation(row, nationalCpa, targetCpa));

                if (classified.length === 0) {
                    classified = [{
                        locationName: 'NO_GEO_DATA',
                        impressions: 0,
                        clicks: 0,
                        spend: 0,
                        conversions: 0,
                        cpa: null,
                        ctr: 0,
                        status: 'no_data',
                        vsNationalAvgPct: null,
                        confidence: 0.25,
                        recommendedAction: 'NO_OP',
                        reason: 'Geo breakdown belum tersedia; priority=low; expected_impact=collect_geo_data_first',
                    }];
                }

                if (!dryRun) {
                    await dbRun(
                        db,
                        `DELETE FROM location_optimization
                         WHERE client_id = ? AND campaign_id = ? AND analysis_date = ?`,
                        [client.client_id, seed.campaignId || seed.key, analysisDate]
                    );

                    for (const row of classified) {
                        await dbRun(
                            db,
                            `INSERT INTO location_optimization (
                                client_id,
                                campaign_id,
                                location_id,
                                location_name,
                                analysis_date,
                                impressions,
                                clicks,
                                spend,
                                conversions,
                                cpa,
                                avg_position,
                                ctr,
                                status,
                                vs_national_avg_pct,
                                confidence,
                                recommended_action,
                                reason,
                                action_status,
                                updated_at
                            )
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)`,
                            [
                                client.client_id,
                                seed.campaignId || seed.key,
                                null,
                                row.locationName,
                                analysisDate,
                                row.impressions,
                                row.clicks,
                                Number(row.spend.toFixed(2)),
                                Number(row.conversions.toFixed(4)),
                                row.cpa,
                                row.ctr,
                                row.status,
                                row.vsNationalAvgPct,
                                row.confidence,
                                row.recommendedAction,
                                row.reason,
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
    try {
        const result = await runLocationOptimizer(options);
        await updateWorkerStatus('location-optimizer', 'success').catch(() => {});
        console.log(JSON.stringify({ ok: true, mode: 'location-optimizer', result }, null, 2));
    } catch (err) {
        await updateWorkerStatus('location-optimizer', 'error', err.message).catch(() => {});
        throw err;
    }
}

module.exports = {
    runLocationOptimizer,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[location-optimizer] fatal:', err.message);
        process.exit(1);
    });
}
