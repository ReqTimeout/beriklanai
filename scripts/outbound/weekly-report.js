// scripts/outbound/weekly-report.js
// Worker: outbound-weekly-report
// Aggregates last 7 days of outbound activity into a structured JSON summary.
// Sources: sent_emails, dm_sent_log, contact_form_submissions, prospect_database, outbound_campaign_events.
// In Phase 5 this will push to Google Sheets.
//
// Usage:
//   node scripts/outbound/weekly-report.js <clientId> [--dry-run]

'use strict';

const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, logRun, isDryRun,
} = require('./_base');
const { updateWorkerStatus } = require('../shared/worker-status');

const WORKER = 'outbound-weekly-report';

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);

        const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
        const periodEnd = new Date().toISOString().slice(0, 10);
        const periodStart = since.slice(0, 10);

        console.log(`[${WORKER}] client=${clientId} period=${periodStart}→${periodEnd} dryRun=${dryRun}`);

        // ── Prospects found this week ────────────────────────────────────────
        const [prospectRow] = await dbAll(db,
            `SELECT COUNT(*) as total,
                    SUM(score_hot) as hot_count,
                    SUM(score_warm) as warm_count
             FROM prospect_database
             WHERE client_id=? AND created_at >= ?`,
            [clientId, since]
        );

        // ── Target users discovered this week ────────────────────────────────
        const [targetRow] = await dbAll(db,
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN fit_score >= 80 THEN 1 ELSE 0 END) as hot,
                    SUM(CASE WHEN fit_score >= 60 AND fit_score < 80 THEN 1 ELSE 0 END) as warm
             FROM target_users
             WHERE client_id=? AND found_at >= ?`,
            [clientId, since]
        );

        // ── Emails ───────────────────────────────────────────────────────────
        const [emailRow] = await dbAll(db,
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) as replied,
                    SUM(CASE WHEN bounced=1 THEN 1 ELSE 0 END) as bounced
             FROM sent_emails
             WHERE client_id=? AND sent_at >= ?`,
            [clientId, since]
        );

        // ── DMs ──────────────────────────────────────────────────────────────
        const [dmRow] = await dbAll(db,
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) as replied
             FROM dm_sent_log
             WHERE client_id=? AND sent_at >= ?`,
            [clientId, since]
        );

        // ── Form submissions ─────────────────────────────────────────────────
        const [formRow] = await dbAll(db,
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN status='submitted' THEN 1 ELSE 0 END) as submitted,
                    SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) as errors
             FROM contact_form_submissions
             WHERE client_id=? AND submitted_at >= ?`,
            [clientId, since]
        );

        // ── Blockers: tasks that recently failed  ────────────────────────────
        // Read from outbound_daily_reports where blockers_count > 0
        const blockerRows = await dbAll(db,
            `SELECT report_date as created_at, blockers_json as reason
             FROM outbound_daily_reports
             WHERE client_id=? AND blockers_count > 0 AND report_date >= ?
             ORDER BY report_date DESC LIMIT 10`,
            [clientId, since.slice(0, 10)]
        );

        const report = {
            client_id: clientId,
            period_start: periodStart,
            period_end: periodEnd,
            prospects: {
                total_found: prospectRow?.total || 0,
                hot: prospectRow?.hot_count || 0,
                warm: prospectRow?.warm_count || 0,
            },
            social_users: {
                total_found: targetRow?.total || 0,
                hot: targetRow?.hot || 0,
                warm: targetRow?.warm || 0,
            },
            emails: {
                sent: emailRow?.total || 0,
                replied: emailRow?.replied || 0,
                bounced: emailRow?.bounced || 0,
                reply_rate: emailRow?.total > 0
                    ? parseFloat(((emailRow.replied / emailRow.total) * 100).toFixed(1)) : 0,
            },
            dms: {
                sent: dmRow?.total || 0,
                replied: dmRow?.replied || 0,
                reply_rate: dmRow?.total > 0
                    ? parseFloat(((dmRow.replied / dmRow.total) * 100).toFixed(1)) : 0,
            },
            forms: {
                submitted: formRow?.submitted || 0,
                errors: formRow?.errors || 0,
            },
            blockers: blockerRows.map(r => ({ date: r.created_at, detail: r.reason })),
            generated_at: new Date().toISOString(),
        };

        console.log(`[${WORKER}] Report summary:`);
        console.log(`  Prospects found: ${report.prospects.total_found}`);
        console.log(`  Emails sent: ${report.emails.sent} (reply rate: ${report.emails.reply_rate}%)`);
        console.log(`  DMs sent: ${report.dms.sent} (reply rate: ${report.dms.reply_rate}%)`);
        console.log(`  Forms submitted: ${report.forms.submitted}`);
        console.log(`  Blockers: ${report.blockers.length}`);

        if (dryRun) {
            console.log(`[${WORKER}]   [DRY-RUN] Report (not persisted):`);
            console.log(JSON.stringify(report, null, 2));
            await logRun(db, WORKER, clientId, 'success', 'dry-run', { dryRun: true });
            return { status: 'success', report, dryRun: true };
        }

        // Persist weekly report to outbound_daily_reports (upsert on report_date)
        await dbRun(db,
            `INSERT INTO outbound_daily_reports
             (client_id, report_date, prospects_found, emails_sent, dm_sent,
              forms_submitted, replies_count, blockers_count, blockers_json, notes)
             VALUES (?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(client_id, report_date) DO UPDATE SET
               prospects_found=excluded.prospects_found,
               emails_sent=excluded.emails_sent,
               dm_sent=excluded.dm_sent,
               forms_submitted=excluded.forms_submitted,
               replies_count=excluded.replies_count,
               blockers_count=excluded.blockers_count,
               blockers_json=excluded.blockers_json,
               updated_at=CURRENT_TIMESTAMP`,
            [
                clientId, periodEnd,
                report.prospects.total_found,
                report.emails.sent,
                report.dms.sent,
                report.forms.submitted,
                report.emails.replied + report.dms.replied,
                report.blockers.length,
                JSON.stringify(report.blockers),
                JSON.stringify(report),
            ]
        );

        // Phase 5: push to Google Sheets via skill google-sheets-update
        // await skillDispatch('google-sheets-update', { sheetId: settings.reporting_sheet_id, report });

        const metrics = {
            prospects_found: report.prospects.total_found,
            emails_sent: report.emails.sent,
            dms_sent: report.dms.sent,
            forms_submitted: report.forms.submitted,
            blockers: report.blockers.length,
        };
        await logRun(db, WORKER, clientId, 'success', null, metrics);
        await updateWorkerStatus(WORKER, 'success').catch(() => {});
        return { status: 'success', report };

    } catch (err) {
        console.error(`[${WORKER}] ERROR: ${err.message}`);
        await logRun(db, WORKER, clientId, 'failed', err.message, {});
        await updateWorkerStatus(WORKER, 'error', err.message).catch(() => {});
        throw err;
    } finally {
        db.close();
    }
}

// ─── CLI entry ────────────────────────────────────────────────────────────────

if (require.main === module) {
    const clientId = process.argv[2];
    if (!clientId) {
        console.error(`Usage: node scripts/outbound/weekly-report.js <clientId> [--dry-run]`);
        process.exit(1);
    }
    run(clientId).then(r => {
        if (r.report) console.log('\n=== WEEKLY REPORT ===\n' + JSON.stringify(r.report, null, 2));
    }).catch(async (err) => {
        console.error(`[${WORKER}] Fatal:`, err.message);
        await updateWorkerStatus(WORKER, 'error', err.message).catch(() => {});
        process.exit(1);
    });
}

module.exports = { run };
