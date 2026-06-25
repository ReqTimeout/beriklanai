'use strict';

const path = require('path');
const { execSync } = require('child_process');
const Database = require('better-sqlite3');

const { readCliOption } = require('./_base');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MONITORED_CRON_NAMES = [
    'queue-processor',
    'service-sheets-sync',
    'outbound-email-sender',
    'outbound-daily-report',
    'outbound-daily-orchestrator',
];

function openDb() {
    return new Database(DB_PATH, { readonly: true });
}

function parsePositiveInt(value, fallback) {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function sumRows(rows) {
    return (rows || []).reduce((acc, row) => acc + Number(row?.n || 0), 0);
}

function formatPercent(numerator, denominator) {
    if (!denominator) return 0;
    return Number(((numerator / denominator) * 100).toFixed(2));
}

function buildWindow(windowDays) {
    const now = new Date();
    const start = new Date(now.getTime() - ((windowDays - 1) * MS_PER_DAY));
    start.setUTCHours(0, 0, 0, 0);
    return {
        now,
        start,
        sinceIso: start.toISOString(),
        sinceDate: start.toISOString().slice(0, 10),
        windowDays,
    };
}

function resolveClient(db, clientRef) {
    const ref = String(clientRef || '').trim();
    if (!ref) {
        throw new Error('[outbound-stability-monitor] clientRef is required. Use <client_id|domain|nama>.');
    }

    const row = db.prepare(
        `SELECT client_id, nama, domain, status
         FROM clients
         WHERE client_id = ?
            OR domain = ?
            OR LOWER(nama) = LOWER(?)
         ORDER BY CASE
            WHEN client_id = ? THEN 0
            WHEN domain = ? THEN 1
            ELSE 2
         END
         LIMIT 1`
    ).get(ref, ref, ref, ref, ref);

    if (!row) {
        throw new Error(`[outbound-stability-monitor] client '${ref}' not found.`);
    }

    return row;
}

function readCronJobs() {
    try {
        const raw = execSync('openclaw cron list --all --json', {
            cwd: WORKSPACE,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const parsed = JSON.parse(raw.trim() || '[]');
        return Array.isArray(parsed) ? parsed : (parsed.jobs || []);
    } catch (err) {
        return { error: err.message, jobs: [] };
    }
}

function assessCronJob(job, nowMs) {
    const enabled = !!job?.enabled;
    const status = String(job?.state?.lastRunStatus || 'never');
    const consecutiveFailures = Number(job?.state?.consecutiveFailures || job?.state?.consecutiveErrors || 0);
    const nextRunAtMs = Number(job?.state?.nextRunAtMs || 0);
    const lastRunAtMs = Number(job?.state?.lastRunAtMs || 0);
    const schedule = job?.schedule?.expr || job?.cron || null;

    let classification = 'ok';
    let reason = 'healthy';

    if (!enabled) {
        classification = 'critical';
        reason = 'disabled';
    } else if (consecutiveFailures > 0) {
        classification = 'critical';
        reason = 'consecutive_failures';
    } else if (status === 'ok' || status === 'idle' || status === 'success') {
        classification = 'ok';
        reason = 'last_run_healthy';
    } else if (status === 'never' && nextRunAtMs > nowMs) {
        classification = 'ok';
        reason = 'not_due_yet';
    } else if (status === 'never') {
        classification = 'warning';
        reason = 'never_ran';
    } else {
        classification = 'critical';
        reason = `last_run_${status}`;
    }

    return {
        name: job?.name || 'unknown',
        enabled,
        schedule,
        lastRunStatus: status,
        lastRunAtMs: lastRunAtMs || null,
        nextRunAtMs: nextRunAtMs || null,
        consecutiveFailures,
        classification,
        reason,
        payload: job?.payload?.text || null,
    };
}

function getCronAssessment() {
    const result = readCronJobs();
    if (Array.isArray(result)) {
        const nowMs = Date.now();
        const jobs = MONITORED_CRON_NAMES
            .map((name) => result.find((job) => job?.name === name))
            .filter(Boolean)
            .map((job) => assessCronJob(job, nowMs));
        return {
            ok: true,
            jobs,
            critical: jobs.filter((job) => job.classification === 'critical'),
            warnings: jobs.filter((job) => job.classification === 'warning'),
        };
    }

    return {
        ok: false,
        error: result.error,
        jobs: [],
        critical: [],
        warnings: [],
    };
}

function getObservedWindow(db, clientId, now) {
    const row = db.prepare(
        `SELECT MIN(ts) AS first_seen_at
         FROM (
            SELECT MIN(e.created_at) AS ts
            FROM outbound_campaign_events e
            JOIN outbound_campaigns c ON c.id = e.campaign_id
            WHERE c.client_id = ?

            UNION ALL

            SELECT MIN(t.created_at) AS ts
            FROM outbound_campaign_targets t
            JOIN outbound_campaigns c ON c.id = t.campaign_id
            WHERE c.client_id = ?

            UNION ALL

            SELECT MIN(sent_at) AS ts
            FROM sent_emails
            WHERE client_id = ?

            UNION ALL

            SELECT MIN(sent_at) AS ts
            FROM dm_sent_log
            WHERE client_id = ?

            UNION ALL

            SELECT MIN(submitted_at) AS ts
            FROM contact_form_submissions
            WHERE client_id = ?
         )
         WHERE ts IS NOT NULL`
    ).get(clientId, clientId, clientId, clientId, clientId);

    if (!row?.first_seen_at) {
        return {
            firstSeenAt: null,
            observedDays: 0,
        };
    }

    const firstSeen = new Date(row.first_seen_at);
    const observedDays = Math.max(1, Math.floor((now.getTime() - firstSeen.getTime()) / MS_PER_DAY) + 1);
    return {
        firstSeenAt: row.first_seen_at,
        observedDays,
    };
}

async function run(clientRef, options = {}) {
    const windowDays = parsePositiveInt(options.windowDays, 7);
    const window = buildWindow(windowDays);
    const db = openDb();

    try {
        const client = resolveClient(db, clientRef);

        const currentTargetStates = db.prepare(
            `SELECT t.state AS state, COUNT(*) AS n
             FROM outbound_campaign_targets t
             JOIN outbound_campaigns c ON c.id = t.campaign_id
             WHERE c.client_id = ?
             GROUP BY t.state
             ORDER BY n DESC, t.state ASC`
        ).all(client.client_id);

        const windowTargetStates = db.prepare(
            `SELECT t.state AS state, COUNT(*) AS n
             FROM outbound_campaign_targets t
             JOIN outbound_campaigns c ON c.id = t.campaign_id
             WHERE c.client_id = ?
               AND datetime(COALESCE(t.updated_at, t.created_at)) >= datetime(?)
             GROUP BY t.state
             ORDER BY n DESC, t.state ASC`
        ).all(client.client_id, window.sinceIso);

        const complaints = db.prepare(
            `SELECT COALESCE(oc.status, 'open') AS status,
                    COALESCE(oc.severity, 'unknown') AS severity,
                    COUNT(*) AS n
             FROM outbound_complaints oc
             WHERE oc.client_id = ?
               AND datetime(COALESCE(oc.reported_at, oc.resolved_at, '1970-01-01')) >= datetime(?)
             GROUP BY COALESCE(oc.status, 'open'), COALESCE(oc.severity, 'unknown')
             ORDER BY n DESC, severity ASC`
        ).all(client.client_id, window.sinceIso);

        const dncEntries = db.prepare(
            `SELECT d.source AS source,
                    d.channel AS channel,
                    COUNT(*) AS n
             FROM outbound_do_not_contact d
             WHERE d.client_id = ?
               AND d.is_active = 1
               AND datetime(COALESCE(d.created_at, d.updated_at, '1970-01-01')) >= datetime(?)
             GROUP BY d.source, d.channel
             ORDER BY n DESC, d.source ASC, d.channel ASC`
        ).all(client.client_id, window.sinceIso);

                const dncHandledEvidence = db.prepare(
                        `SELECT COUNT(DISTINCT t.id) AS n
                         FROM outbound_campaign_targets t
                         JOIN outbound_campaigns c ON c.id = t.campaign_id
                         LEFT JOIN outbound_do_not_contact d
                             ON d.client_id = c.client_id
                            AND d.is_active = 1
                            AND datetime(COALESCE(d.created_at, d.updated_at, '1970-01-01')) >= datetime(?)
                         WHERE c.client_id = ?
                             AND t.state = 'blocked'
                             AND datetime(COALESCE(t.updated_at, t.created_at)) >= datetime(?)
                             AND (
                                        COALESCE(t.notes, '') LIKE '%[auto_block:%'
                                        OR (
                                                COALESCE(d.reason, '') <> ''
                                                AND COALESCE(t.notes, '') LIKE '%' || d.reason || '%'
                                        )
                             )`
                ).get(window.sinceIso, client.client_id, window.sinceIso);

        const workerRunByWorker = db.prepare(
            `SELECT e.worker_name AS worker_name,
                    e.status AS run_status,
                    COUNT(*) AS n
             FROM outbound_campaign_events e
             JOIN outbound_campaigns c ON c.id = e.campaign_id
             WHERE c.client_id = ?
               AND e.event_type = 'worker_run'
               AND datetime(COALESCE(e.created_at, '1970-01-01')) >= datetime(?)
             GROUP BY e.worker_name, e.status
             ORDER BY n DESC, e.worker_name ASC, e.status ASC`
        ).all(client.client_id, window.sinceIso);

        const workerRunTotals = db.prepare(
            `SELECT COUNT(*) AS total,
                    SUM(CASE WHEN e.status = 'success' THEN 1 ELSE 0 END) AS success_count,
                    SUM(CASE WHEN e.status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                    SUM(CASE WHEN e.status = 'warning' THEN 1 ELSE 0 END) AS warning_count,
                    SUM(CASE WHEN e.status = 'skipped' THEN 1 ELSE 0 END) AS skipped_count,
                    SUM(CASE WHEN LOWER(COALESCE(e.payload_json, '')) LIKE '%retry%' OR LOWER(COALESCE(e.payload_json, '')) LIKE '%attempt%' THEN 1 ELSE 0 END) AS retry_signal_count
             FROM outbound_campaign_events e
             JOIN outbound_campaigns c ON c.id = e.campaign_id
             WHERE c.client_id = ?
               AND e.event_type = 'worker_run'
               AND datetime(COALESCE(e.created_at, '1970-01-01')) >= datetime(?)`
        ).get(client.client_id, window.sinceIso);

        const latestDailyReports = db.prepare(
            `SELECT report_date,
                    prospects_found,
                    emails_sent,
                    dm_sent,
                    forms_submitted,
                    replies_count,
                    conversions_count,
                    blockers_count
             FROM outbound_daily_reports
             WHERE client_id = ?
               AND report_date >= ?
             ORDER BY report_date DESC
             LIMIT ?`
        ).all(client.client_id, window.sinceDate, windowDays);

        const channelTotals = {
            emailsSent: Number(db.prepare(
                `SELECT COUNT(*) AS n
                 FROM sent_emails
                 WHERE client_id = ?
                   AND datetime(sent_at) >= datetime(?)`
            ).get(client.client_id, window.sinceIso)?.n || 0),
            dmsSent: Number(db.prepare(
                `SELECT COUNT(*) AS n
                 FROM dm_sent_log
                 WHERE client_id = ?
                   AND datetime(sent_at) >= datetime(?)`
            ).get(client.client_id, window.sinceIso)?.n || 0),
            formsSubmitted: Number(db.prepare(
                `SELECT COUNT(*) AS n
                 FROM contact_form_submissions
                 WHERE client_id = ?
                   AND status = 'submitted'
                   AND datetime(submitted_at) >= datetime(?)`
            ).get(client.client_id, window.sinceIso)?.n || 0),
            formsFailed: Number(db.prepare(
                `SELECT COUNT(*) AS n
                 FROM contact_form_submissions
                 WHERE client_id = ?
                   AND status = 'failed'
                   AND datetime(submitted_at) >= datetime(?)`
            ).get(client.client_id, window.sinceIso)?.n || 0),
        };

        const observed = getObservedWindow(db, client.client_id, window.now);
        const actionableWorkerRuns = Number(workerRunTotals?.success_count || 0) + Number(workerRunTotals?.failed_count || 0);
        const failedWorkerRuns = Number(workerRunTotals?.failed_count || 0);
        const errorRatePct = formatPercent(failedWorkerRuns, actionableWorkerRuns);
        const complaintCount = sumRows(complaints);
        const dncCount = sumRows(dncEntries);
        const autoBlockedCount = Number(dncHandledEvidence?.n || 0);
        const cron = getCronAssessment();
        const windowComplete = observed.observedDays >= windowDays;
        const remainingDays = windowComplete ? 0 : Math.max(0, windowDays - observed.observedDays);

        const checks = {
            errorRateUnderFive: {
                ok: errorRatePct < 5,
                value: errorRatePct,
                threshold: '< 5%',
                failedRuns: failedWorkerRuns,
                actionableRuns: actionableWorkerRuns,
            },
            complianceIncidentsZero: {
                ok: complaintCount === 0,
                value: complaintCount,
                threshold: '0 complaints',
            },
            dncAutoHandled: {
                ok: dncCount === 0 || autoBlockedCount > 0,
                value: {
                    dncEntries: dncCount,
                    autoBlockedTargets: autoBlockedCount,
                },
                threshold: 'DNC evidence must be accompanied by auto_block target evidence',
            },
            cronNoCriticalMiss: {
                ok: cron.ok && cron.critical.length === 0,
                value: cron.critical.map((job) => ({ name: job.name, reason: job.reason })),
                threshold: '0 critical cron issues',
            },
            sevenDayWindowComplete: {
                ok: windowComplete,
                value: {
                    observedDays: observed.observedDays,
                    remainingDays,
                    firstSeenAt: observed.firstSeenAt,
                },
                threshold: `${windowDays} observed days`,
            },
        };

        const allKpiChecksOk =
            checks.errorRateUnderFive.ok &&
            checks.complianceIncidentsZero.ok &&
            checks.dncAutoHandled.ok &&
            checks.cronNoCriticalMiss.ok;

        const verdict = !windowComplete
            ? 'time-gated'
            : (allKpiChecksOk ? 'pass' : 'hold');

        return {
            ok: true,
            mode: 'outbound-stability-monitor',
            client,
            window: {
                days: windowDays,
                sinceIso: window.sinceIso,
                sinceDate: window.sinceDate,
                generatedAt: window.now.toISOString(),
                firstSeenAt: observed.firstSeenAt,
                observedDays: observed.observedDays,
                remainingDays,
                complete: windowComplete,
            },
            snapshots: {
                targetStates: {
                    current: currentTargetStates,
                    changedInWindow: windowTargetStates,
                },
                channels: channelTotals,
                complaints,
                dncEntries,
                workerRuns: {
                    total: Number(workerRunTotals?.total || 0),
                    success: Number(workerRunTotals?.success_count || 0),
                    failed: failedWorkerRuns,
                    warning: Number(workerRunTotals?.warning_count || 0),
                    skipped: Number(workerRunTotals?.skipped_count || 0),
                    retrySignals: Number(workerRunTotals?.retry_signal_count || 0),
                    errorRatePct,
                    byWorker: workerRunByWorker,
                },
                dailyReports: latestDailyReports,
                cron,
            },
            checks,
            verdict,
            nextSafeStep: windowComplete
                ? (allKpiChecksOk ? 'Boleh lanjut evaluasi scale ke client berikutnya dengan template yang sama.' : 'Tahan scale. Perbaiki check yang masih merah sebelum klaim running real stabil.')
                : `Lanjutkan monitoring 2x/hari sampai jendela ${windowDays} hari penuh selesai.`,
        };
    } finally {
        db.close();
    }
}

if (require.main === module) {
    const argv = process.argv.slice(2);
    const clientRef = readCliOption(argv, 'client-id') || argv.find((arg) => !String(arg || '').startsWith('--')) || '';
    const windowDays = parsePositiveInt(readCliOption(argv, 'days'), 7);

    run(clientRef, { windowDays })
        .then((result) => {
            console.log(JSON.stringify(result, null, 2));
        })
        .catch((err) => {
            console.error(`[outbound-stability-monitor] ERROR: ${err.message}`);
            process.exit(1);
        });
}

module.exports = { run };