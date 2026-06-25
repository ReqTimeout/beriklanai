#!/usr/bin/env node
'use strict';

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
    tableExists,
    toNumber,
    safeDivide,
    resolveTargetCpa,
} = require('./c7-weekly-optimizer-common');

async function ensureDiagnosisTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS campaign_diagnosis (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            campaign_name TEXT,
            diagnosed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            data_range_from DATE,
            data_range_to DATE,
            overall_score INTEGER,
            overall_status TEXT,
            dimensions_json TEXT,
            issues_json TEXT,
            prescriptions_json TEXT,
            gsc_correlation TEXT,
            ga4_correlation TEXT,
            competitive_correlation TEXT,
            diagnosis_version TEXT DEFAULT 'v1',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );
}

function evaluateLandingPage(metrics, targetCpa) {
    const finalUrl = String(metrics.finalUrl || '').trim();
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));
    const conversions = Math.max(0, toNumber(metrics.conversions, 0));
    const cvr = safeDivide(conversions, clicks);
    const cpa = toNumber(metrics.cpa, 0);

    let score = 70;
    let status = 'warning';
    let issue = null;

    if (!finalUrl) {
        score = 32;
        status = 'critical';
        issue = {
            dimension: 'landing_page_match',
            severity: 'critical',
            symptom: 'Final URL tidak tersedia untuk campaign ini.',
            root_cause: 'Data landing page tidak lengkap dari snapshot ads.',
            evidence: 'final_url kosong pada snapshot terbaru.',
            confidence: 0.9,
        };
    } else if (clicks >= 20 && conversions <= 0) {
        score = 28;
        status = 'critical';
        issue = {
            dimension: 'landing_page_match',
            severity: 'critical',
            symptom: `Clicks ${clicks} tanpa conversion.`,
            root_cause: 'Mismatch intent iklan vs landing page atau friction conversion.',
            evidence: `URL=${finalUrl}; CVR ${(cvr * 100).toFixed(2)}%.`,
            confidence: 0.84,
        };
    } else if ((/\/blog|\/artikel|\/news|\/insight/i).test(finalUrl) && clicks >= 10 && conversions <= 1) {
        score = 46;
        status = 'warning';
        issue = {
            dimension: 'landing_page_match',
            severity: 'warning',
            symptom: 'Traffic ads mengarah ke halaman konten non-konversi.',
            root_cause: 'URL landing bersifat informational, bukan conversion intent.',
            evidence: `URL=${finalUrl}; clicks=${clicks}; conversions=${conversions}.`,
            confidence: 0.76,
        };
    } else if (targetCpa > 0 && cpa > targetCpa * 1.5 && clicks >= 10) {
        score = 58;
        status = 'warning';
        issue = {
            dimension: 'landing_page_match',
            severity: 'warning',
            symptom: `CPA Rp ${Math.round(cpa)} di atas target Rp ${Math.round(targetCpa)}.`,
            root_cause: 'Landing experience kemungkinan menurunkan conversion efficiency.',
            evidence: `URL=${finalUrl}; CPA ratio ${(cpa / targetCpa).toFixed(2)}x.`,
            confidence: 0.69,
        };
    } else if (cvr >= 0.03 && conversions >= 2) {
        score = 86;
        status = 'healthy';
    }

    const prescriptions = [];
    if (status === 'critical' || status === 'warning') {
        prescriptions.push({
            priority: status === 'critical' ? 'high' : 'medium',
            action_area: 'landing_page',
            action: 'Audit landing page (headline-CTA-form-trust-speed) untuk campaign terkait.',
            expected_impact: 'Meningkatkan CVR dan menurunkan CPA pada traffic iklan aktif.',
            effort: 'medium',
            risk: 'low',
            approval_needed: true,
        });
        prescriptions.push({
            priority: 'high',
            action_area: 'tracking',
            action: 'Verifikasi event conversion (GA4/GTM/Google Ads tag) di landing page.',
            expected_impact: 'Memastikan akurasi atribusi sebelum keputusan scale/pause.',
            effort: 'low',
            risk: 'low',
            approval_needed: true,
        });
    } else {
        prescriptions.push({
            priority: 'low',
            action_area: 'landing_page',
            action: 'NO_OP - LP saat ini masih selaras dengan intent campaign.',
            expected_impact: 'Menjaga baseline konversi tetap stabil.',
            effort: 'low',
            risk: 'low',
            approval_needed: false,
        });
    }

    return {
        score,
        status,
        dimensions: {
            landing_page_match: {
                score,
                status,
                detail: `URL=${finalUrl || 'n/a'} | clicks=${clicks} | conversions=${conversions} | CVR ${(cvr * 100).toFixed(2)}%`,
            },
        },
        issues: issue ? [issue] : [],
        prescriptions,
    };
}

async function runLandingPageCorrelation(options = {}) {
    const db = openDb();
    const lookbackDays = options.lookbackDays;
    const dryRun = Boolean(options.dryRun);
    const analysisDate = todayYmd();
    const periodFrom = dateDaysAgoYmd(lookbackDays);
    const periodTo = analysisDate;

    try {
        await ensureDiagnosisTable(db);

        const hasGscSnapshots = await tableExists(db, 'gsc_snapshots');
        const hasGa4Snapshots = await tableExists(db, 'ga4_snapshots');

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
                const analysis = evaluateLandingPage(metrics, targetCpa);

                if (!dryRun) {
                    await dbRun(
                        db,
                        `DELETE FROM campaign_diagnosis
                         WHERE client_id = ?
                           AND campaign_id = ?
                           AND date(diagnosed_at) = date('now')
                           AND diagnosis_version = 'lp-correlation-v1'`,
                        [client.client_id, seed.campaignId || seed.key]
                    );

                    await dbRun(
                        db,
                        `INSERT INTO campaign_diagnosis (
                            client_id,
                            campaign_id,
                            campaign_name,
                            diagnosed_at,
                            data_range_from,
                            data_range_to,
                            overall_score,
                            overall_status,
                            dimensions_json,
                            issues_json,
                            prescriptions_json,
                            gsc_correlation,
                            ga4_correlation,
                            competitive_correlation,
                            diagnosis_version,
                            updated_at
                        )
                        VALUES (?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'lp-correlation-v1', CURRENT_TIMESTAMP)`,
                        [
                            client.client_id,
                            seed.campaignId || seed.key,
                            seed.campaignName || (seed.campaignId || seed.key),
                            periodFrom,
                            periodTo,
                            analysis.score,
                            analysis.status,
                            JSON.stringify(analysis.dimensions),
                            JSON.stringify(analysis.issues),
                            JSON.stringify(analysis.prescriptions),
                            hasGscSnapshots
                                ? 'GSC snapshots tersedia untuk korelasi query-level.'
                                : 'GSC snapshots belum tersedia, gunakan keywords table sebagai proxy.',
                            hasGa4Snapshots
                                ? 'GA4 snapshots tersedia untuk korelasi bounce/session.'
                                : 'GA4 snapshots belum tersedia, gunakan sinyal CVR ads sebagai proxy.',
                            'LP correlation fokus pada kualitas URL tujuan vs performa konversi.',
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
    const result = await runLandingPageCorrelation(options);
    console.log(JSON.stringify({ ok: true, mode: 'landing-page-correlation', result }, null, 2));
}

module.exports = {
    runLandingPageCorrelation,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[landing-page-correlation] fatal:', err.message);
        process.exit(1);
    });
}
