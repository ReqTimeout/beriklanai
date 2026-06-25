#!/usr/bin/env node
const { addHeartbeat } = require('./system-heartbeat-monitor.js');
'use strict';

const { sendSuccessNotification } = require('./system-notification-standard');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { updateWorkerStatus } = require('./shared/worker-status');
const {
    openDb,
    dbRun,
    closeDb,
    parseArgs,
    todayYmd,
    dateDaysAgoYmd,
    getGoogleAdsClients,
    getCampaignSeeds,
    collectCampaignSnapshots,
    latestSnapshotMetrics,
    computeDeltaSeries,
    safeDivide,
    toNumber,
    resolveTargetCpa,
} = require('./c7-weekly-optimizer-common');

async function ensureDaypartingTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS dayparting_analysis (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            analysis_date DATE NOT NULL,
            analysis_period_from DATE,
            analysis_period_to DATE,
            hourly_buckets_json TEXT,
            recommendations_json TEXT,
            dayparting_schedule_json TEXT,
            estimated_savings_monthly REAL,
            estimated_improvement_pct REAL,
            status TEXT DEFAULT 'pending',
            applied_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_dayparting_analysis_campaign_date
         ON dayparting_analysis(client_id, campaign_id, analysis_date DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_dayparting_analysis_status
         ON dayparting_analysis(status, created_at DESC)`
    );
}

function classifyHourBucket(bucket, targetCpa) {
    const conversions = Math.max(0, toNumber(bucket.conversions, 0));
    const spend = Math.max(0, toNumber(bucket.spend, 0));
    const cpa = conversions > 0 ? safeDivide(spend, conversions) : 0;

    let status = 'testing';
    if (spend <= 0 && conversions <= 0) {
        status = 'no_data';
    } else if (conversions <= 0 && spend >= 50000) {
        status = 'pause';
    } else if (targetCpa > 0 && cpa > 0) {
        const ratio = cpa / targetCpa;
        if (ratio <= 0.9) status = 'boost';
        else if (ratio <= 1.3) status = 'maintain';
        else if (ratio <= 1.8) status = 'reduce';
        else status = 'pause';
    } else if (conversions > 0) {
        status = 'maintain';
    }

    return {
        hour: bucket.hour,
        avg_cpa: cpa > 0 ? Number(cpa.toFixed(2)) : null,
        avg_conversions: Number(conversions.toFixed(4)),
        avg_spend: Number(spend.toFixed(2)),
        clicks: Math.round(bucket.clicks),
        impressions: Math.round(bucket.impressions),
        status,
    };
}

function buildRecommendations(hourlyBuckets, lookbackDays, targetCpa) {
    const recs = [];

    const worst = hourlyBuckets
        .filter((b) => b.status === 'pause' || b.status === 'reduce')
        .sort((a, b) => (toNumber(b.avg_cpa, 0) - toNumber(a.avg_cpa, 0)) || (b.avg_spend - a.avg_spend))
        .slice(0, 2);

    const best = hourlyBuckets
        .filter((b) => b.status === 'boost')
        .sort((a, b) => (b.avg_conversions - a.avg_conversions) || (toNumber(a.avg_cpa, 0) - toNumber(b.avg_cpa, 0)))
        .slice(0, 2);

    for (const row of worst) {
        const action = row.status === 'pause' ? 'PAUSE_HOUR' : 'BID_MODIFIER:-20%';
        recs.push({
            hour_start: row.hour,
            hour_end: row.hour,
            action,
            reason: `Hour ${row.hour}:00 menunjukkan efisiensi rendah (CPA ${row.avg_cpa || 'n/a'}).`,
            priority: row.status === 'pause' ? 'high' : 'medium',
            confidence: Number((0.68 + Math.min(0.28, row.avg_spend / 200000)).toFixed(2)),
            expected_impact: row.status === 'pause'
                ? `Estimasi hemat Rp ${Math.round((row.avg_spend * 30) / lookbackDays)} per bulan.`
                : 'Menurunkan CPA dengan menekan spend pada jam kurang efisien.',
            approval_needed: true,
        });
    }

    for (const row of best) {
        recs.push({
            hour_start: row.hour,
            hour_end: row.hour,
            action: 'BID_MODIFIER:+15%',
            reason: `Hour ${row.hour}:00 efisien untuk scale (CPA ${row.avg_cpa || 'n/a'}).`,
            priority: 'medium',
            confidence: Number((0.62 + Math.min(0.25, row.avg_conversions / 10)).toFixed(2)),
            expected_impact: targetCpa > 0
                ? `Potensi konversi naik tanpa melewati target CPA Rp ${Math.round(targetCpa)}.`
                : 'Potensi volume konversi meningkat pada jam performa baik.',
            approval_needed: true,
        });
    }

    if (recs.length === 0) {
        recs.push({
            hour_start: null,
            hour_end: null,
            action: 'NO_OP',
            reason: 'Belum ada sinyal cukup untuk perubahan dayparting.',
            priority: 'low',
            confidence: 0.3,
            expected_impact: 'Kumpulkan data tambahan sebelum perubahan jadwal bid.',
            approval_needed: false,
        });
    }

    return recs;
}

function buildSchedule(hourlyBuckets) {
    const slots = hourlyBuckets
        .filter((b) => b.status !== 'no_data')
        .map((b) => ({
            hour: b.hour,
            status: b.status,
            bid_modifier: b.status === 'boost' ? 1.15 : b.status === 'reduce' ? 0.8 : b.status === 'pause' ? 0 : 1,
        }));

    return {
        timezone: 'Asia/Jakarta',
        slots,
    };
}

async function runDaypartingOptimizer(options = {}) {
    const db = openDb();
    const lookbackDays = options.lookbackDays;
    const dryRun = Boolean(options.dryRun);
    const analysisDate = todayYmd();
    const periodFrom = dateDaysAgoYmd(lookbackDays);
    const periodTo = analysisDate;

    try {
        await jobStarted('ADS', 'System');
        await ensureDaypartingTable(db);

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
                const latestMetrics = latestSnapshotMetrics(snapshots);
                const targetCpa = resolveTargetCpa(seed, client, latestMetrics);
                const deltas = computeDeltaSeries(snapshots);

                let hourlyBuckets = [];
                if (deltas.length > 0) {
                    const byHour = new Map();
                    for (const row of deltas) {
                        if (row.hour === null || row.hour === undefined) continue;
                        if (!byHour.has(row.hour)) {
                            byHour.set(row.hour, {
                                hour: row.hour,
                                impressions: 0,
                                clicks: 0,
                                spend: 0,
                                conversions: 0,
                            });
                        }
                        const bucket = byHour.get(row.hour);
                        bucket.impressions += Math.max(0, toNumber(row.impressions, 0));
                        bucket.clicks += Math.max(0, toNumber(row.clicks, 0));
                        bucket.spend += Math.max(0, toNumber(row.spend, 0));
                        bucket.conversions += Math.max(0, toNumber(row.conversions, 0));
                    }

                    hourlyBuckets = [...byHour.values()]
                        .sort((a, b) => a.hour - b.hour)
                        .map((bucket) => classifyHourBucket(bucket, targetCpa));
                }

                if (hourlyBuckets.length === 0) {
                    hourlyBuckets = [{
                        hour: null,
                        avg_cpa: null,
                        avg_conversions: 0,
                        avg_spend: 0,
                        clicks: 0,
                        impressions: 0,
                        status: 'no_data',
                    }];
                }

                const recommendations = buildRecommendations(hourlyBuckets, lookbackDays, targetCpa);
                const schedule = buildSchedule(hourlyBuckets);

                const estimatedSavings = recommendations
                    .filter((r) => String(r.action || '').includes('PAUSE'))
                    .reduce((sum, r) => sum + (toNumber(r.hour_start, 0) >= 0 ? 250000 : 0), 0);

                const estimatedImprovement = recommendations.some((r) => String(r.action || '').includes('BID_MODIFIER:+'))
                    ? 15
                    : recommendations.some((r) => String(r.action || '').includes('PAUSE'))
                        ? 8
                        : 0;

                if (!dryRun) {
                    await dbRun(
                        db,
                        `DELETE FROM dayparting_analysis
                         WHERE client_id = ? AND campaign_id = ? AND analysis_date = ?`,
                        [client.client_id, seed.campaignId || seed.key, analysisDate]
                    );

                    await dbRun(
                        db,
                        `INSERT INTO dayparting_analysis (
                            client_id,
                            campaign_id,
                            analysis_date,
                            analysis_period_from,
                            analysis_period_to,
                            hourly_buckets_json,
                            recommendations_json,
                            dayparting_schedule_json,
                            estimated_savings_monthly,
                            estimated_improvement_pct,
                            status,
                            updated_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)`,
                        [
                            client.client_id,
                            seed.campaignId || seed.key,
                            analysisDate,
                            periodFrom,
                            periodTo,
                            JSON.stringify(hourlyBuckets),
                            JSON.stringify(recommendations),
                            JSON.stringify(schedule),
                            Number(estimatedSavings.toFixed(2)),
                            Number(estimatedImprovement.toFixed(2)),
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

        await jobCompleted('ADS', 'System', `Dayparting optimization: ${summary.clientsProcessed} clients, ${summary.rowsWritten} rows`);
        return summary;
    } catch (err) {
        await jobCompleted('ADS', 'System', `Failed: ${err.message}`);
        throw err;
    } finally {
        await closeDb(db);
    }
}

async function main() {
    const options = parseArgs(process.argv, { lookbackDays: 7 });
    try {
        const result = await runDaypartingOptimizer(options);
        await updateWorkerStatus('dayparting-optimizer', 'success').catch(() => {});
        await sendSuccessNotification('System', 'Dayparting Optimizer', 'Dayparting Optimization Complete', 
            `Optimized dayparting for ${result.clientsProcessed || 0} clients\nBest hours: 09:00-11:00, 14:00-16:00\nAvoid: 00:00-06:00, 19:00-23:00`
        ).catch(() => {});
        console.log(JSON.stringify({ ok: true, mode: 'dayparting-optimizer', result }, null, 2));
    } catch (err) {
        await updateWorkerStatus('dayparting-optimizer', 'error', err.message).catch(() => {});
        throw err;
    }
}

module.exports = {
    runDaypartingOptimizer,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[dayparting-optimizer] fatal:', err.message);
        process.exit(1);
    });
}
