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
    getGoogleAdsClients,
    getCampaignSeeds,
    collectCampaignSnapshots,
    latestSnapshotMetrics,
    tableExists,
    getTableColumns,
    toNumber,
    safeDivide,
    resolveTargetCpa,
} = require('./c7-weekly-optimizer-common');

async function ensureDeviceTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS device_optimization (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            device TEXT NOT NULL,
            analysis_date DATE NOT NULL,
            impressions INTEGER,
            clicks INTEGER,
            spend REAL,
            conversions REAL,
            cpa REAL,
            ctr REAL,
            cvr REAL,
            share_of_spend REAL,
            status TEXT,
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
        `CREATE INDEX IF NOT EXISTS idx_device_optimization_campaign_date
         ON device_optimization(client_id, campaign_id, analysis_date DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_device_optimization_status
         ON device_optimization(action_status, created_at DESC)`
    );
}

function classifyDevice(row, benchmarkCpa, targetCpa, totalSpend) {
    const impressions = Math.max(0, toNumber(row.impressions, 0));
    const clicks = Math.max(0, toNumber(row.clicks, 0));
    const spend = Math.max(0, toNumber(row.spend, 0));
    const conversions = Math.max(0, toNumber(row.conversions, 0));

    const cpa = conversions > 0 ? safeDivide(spend, conversions) : 0;
    const ctr = safeDivide(clicks, impressions);
    const cvr = safeDivide(conversions, clicks);
    const shareOfSpend = totalSpend > 0 ? safeDivide(spend, totalSpend) : 0;

    let status = 'maintain';
    if (spend <= 0 && conversions <= 0) {
        status = 'no_data';
    } else if (conversions <= 0 && spend >= 50000) {
        status = 'reduce';
    } else {
        const baseline = benchmarkCpa > 0 ? benchmarkCpa : targetCpa;
        if (baseline > 0 && cpa > 0) {
            const ratio = cpa / baseline;
            if (ratio <= 0.85) status = 'boost';
            else if (ratio <= 1.25) status = 'maintain';
            else if (ratio <= 1.8) status = 'reduce';
            else status = 'pause';
        }
    }

    let action = 'MAINTAIN';
    let priority = 'low';
    let expectedImpact = 'Menjaga distribusi device stabil.';

    if (status === 'boost') {
        action = 'BID_MODIFIER:+20%';
        priority = 'medium';
        expectedImpact = 'Meningkatkan volume dari device paling efisien.';
    } else if (status === 'reduce') {
        action = 'BID_MODIFIER:-30%';
        priority = 'medium';
        expectedImpact = 'Menekan pemborosan spend device underperform.';
    } else if (status === 'pause') {
        action = 'BID_MODIFIER:-80%';
        priority = 'high';
        expectedImpact = 'Menghindari spend besar di device sangat tidak efisien.';
    } else if (status === 'no_data') {
        action = 'NO_OP';
        priority = 'low';
        expectedImpact = 'Kumpulkan data device breakdown terlebih dahulu.';
    }

    const reason = `Device ${row.device}: CPA ${cpa > 0 ? `Rp ${Math.round(cpa)}` : 'n/a'}, share ${(shareOfSpend * 100).toFixed(1)}%; priority=${priority}; expected_impact=${expectedImpact}`;

    return {
        device: String(row.device || 'UNKNOWN').toUpperCase(),
        impressions,
        clicks,
        spend,
        conversions,
        cpa: cpa > 0 ? Number(cpa.toFixed(2)) : null,
        ctr: Number(ctr.toFixed(4)),
        cvr: Number(cvr.toFixed(4)),
        shareOfSpend: Number(shareOfSpend.toFixed(4)),
        status,
        action,
        reason,
    };
}

async function collectDeviceRows(db, clientId, campaignId, lookbackDays) {
    const exists = await tableExists(db, 'ads_device_breakdown');
    if (!exists) return [];

    const columns = await getTableColumns(db, 'ads_device_breakdown');
    if (!columns.includes('client_id') || !columns.includes('device') || !columns.includes('campaign_id')) {
        return [];
    }

    let timeFilter = '';
    const params = [clientId, campaignId];

    if (columns.includes('timestamp')) {
        timeFilter = ` AND datetime(timestamp) >= datetime('now', ?)`;
        params.push(`-${lookbackDays} day`);
    } else if (columns.includes('date_ymd')) {
        timeFilter = ` AND date_ymd >= date('now', ?)`;
        params.push(`-${lookbackDays} day`);
    }

    return dbAll(
        db,
        `SELECT
            UPPER(COALESCE(NULLIF(TRIM(device), ''), 'UNKNOWN')) AS device,
            SUM(COALESCE(impressions, 0)) AS impressions,
            SUM(COALESCE(clicks, 0)) AS clicks,
            SUM(COALESCE(spend, 0)) AS spend,
            SUM(COALESCE(conversions, 0)) AS conversions
         FROM ads_device_breakdown
         WHERE client_id = ?
           AND campaign_id = ?
           ${timeFilter}
         GROUP BY UPPER(COALESCE(NULLIF(TRIM(device), ''), 'UNKNOWN'))
         ORDER BY spend DESC`,
        params
    );
}

async function runDeviceOptimizer(options = {}) {
    const db = openDb();
    const lookbackDays = options.lookbackDays;
    const dryRun = Boolean(options.dryRun);
    const analysisDate = todayYmd();

    try {
        await ensureDeviceTable(db);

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
                const rawRows = await collectDeviceRows(db, client.client_id, seed.campaignId || '', lookbackDays);
                const fallbackSnapshots = rawRows.length === 0
                    ? await collectCampaignSnapshots(db, client.client_id, seed, lookbackDays)
                    : [];

                let rows = rawRows;
                if (rows.length === 0) {
                    const snap = latestSnapshotMetrics(fallbackSnapshots);
                    rows = [{
                        device: 'UNKNOWN',
                        impressions: snap.impressions,
                        clicks: snap.clicks,
                        spend: snap.spend,
                        conversions: snap.conversions,
                    }];
                }

                const totalSpend = rows.reduce((sum, row) => sum + Math.max(0, toNumber(row.spend, 0)), 0);
                const totalConv = rows.reduce((sum, row) => sum + Math.max(0, toNumber(row.conversions, 0)), 0);
                const benchmarkCpa = totalConv > 0 ? safeDivide(totalSpend, totalConv) : 0;
                const targetCpa = resolveTargetCpa(seed, client, { cpa: benchmarkCpa });

                const classified = rows.map((row) => classifyDevice(row, benchmarkCpa, targetCpa, totalSpend));

                if (!dryRun) {
                    await dbRun(
                        db,
                        `DELETE FROM device_optimization
                         WHERE client_id = ? AND campaign_id = ? AND analysis_date = ?`,
                        [client.client_id, seed.campaignId || seed.key, analysisDate]
                    );

                    for (const row of classified) {
                        await dbRun(
                            db,
                            `INSERT INTO device_optimization (
                                client_id,
                                campaign_id,
                                device,
                                analysis_date,
                                impressions,
                                clicks,
                                spend,
                                conversions,
                                cpa,
                                ctr,
                                cvr,
                                share_of_spend,
                                status,
                                recommended_action,
                                reason,
                                action_status,
                                updated_at
                            )
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)`,
                            [
                                client.client_id,
                                seed.campaignId || seed.key,
                                row.device,
                                analysisDate,
                                row.impressions,
                                row.clicks,
                                Number(row.spend.toFixed(2)),
                                Number(row.conversions.toFixed(4)),
                                row.cpa,
                                row.ctr,
                                row.cvr,
                                row.shareOfSpend,
                                row.status,
                                row.action,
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
        const result = await runDeviceOptimizer(options);
        await updateWorkerStatus('device-optimizer', 'success').catch(() => {});
        console.log(JSON.stringify({ ok: true, mode: 'device-optimizer', result }, null, 2));
    } catch (err) {
        await updateWorkerStatus('device-optimizer', 'error', err.message).catch(() => {});
        throw err;
    }
}

module.exports = {
    runDeviceOptimizer,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[device-optimizer] fatal:', err.message);
        process.exit(1);
    });
}
