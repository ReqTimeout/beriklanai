// scripts/outbound/content-learner.js
// Worker: outbound-content-learner
// Weekly optimization loop: reads sent_emails + dm_sent_log from the last 7 days,
// computes reply rates per template/channel, and persists best-performing angles
// to outbound_campaign_events for the reporting layer to surface.
//
// Usage:
//   node scripts/outbound/content-learner.js <clientId> [--dry-run]

'use strict';

const {
    getDB, dbAll, dbRun,
    enforceGuardrails, getSettings, logRun, isDryRun,
} = require('./_base');
const { syncOutboundSheets } = require('./sheets-sync');

const WORKER = 'outbound-content-learner';

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        await getSettings(db, clientId);   // guard — ensures row exists

        const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();

        console.log(`[${WORKER}] client=${clientId} dryRun=${dryRun} since=${since.slice(0, 10)}`);

        // ── Email performance ───────────────────────────────────────────────
        const emailStats = await dbAll(db,
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) as replied
             FROM sent_emails
             WHERE client_id=? AND sent_at >= ?`,
            [clientId, since]
        );
        const emailTotal = emailStats[0]?.total || 0;
        const emailReplied = emailStats[0]?.replied || 0;
        const emailReplyRate = emailTotal > 0
            ? parseFloat(((emailReplied / emailTotal) * 100).toFixed(1))
            : 0;

        // ── DM performance ──────────────────────────────────────────────────
        const dmStats = await dbAll(db,
            `SELECT platform,
                    COUNT(*) as total,
                    SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) as replied
             FROM dm_sent_log
             WHERE client_id=? AND sent_at >= ?
             GROUP BY platform`,
            [clientId, since]
        );

        const dmSummary = {};
        for (const row of dmStats) {
            const rate = row.total > 0
                ? parseFloat(((row.replied / row.total) * 100).toFixed(1))
                : 0;
            dmSummary[row.platform] = { total: row.total, replied: row.replied, replyRate: rate };
        }

        // ── Best channel determination ──────────────────────────────────────
        let bestChannel = 'email';
        let bestRate = emailReplyRate;
        for (const [plat, s] of Object.entries(dmSummary)) {
            if (s.replyRate > bestRate) { bestChannel = plat; bestRate = s.replyRate; }
        }

        const insights = {
            period_start: since.slice(0, 10),
            period_end: new Date().toISOString().slice(0, 10),
            email: { total: emailTotal, replied: emailReplied, replyRate: emailReplyRate },
            dm: dmSummary,
            best_channel: bestChannel,
            best_reply_rate: bestRate,
        };

        console.log(`[${WORKER}] Insights: best_channel=${bestChannel} rate=${bestRate}%`);
        console.log(`[${WORKER}] Email: ${emailTotal} sent, ${emailReplied} replied`);

        if (dryRun) {
            const sheetSync = await syncOutboundSheets(clientId, { days: 30, dryRun: true });
            console.log(`[${WORKER}]   [DRY-RUN] Insights (not persisted):`);
            console.log(JSON.stringify(insights, null, 2));
            console.log(`[${WORKER}]   [DRY-RUN] Sheet sync preview: ${JSON.stringify(sheetSync)}`);
            await logRun(db, WORKER, clientId, 'success', 'dry-run', {
                dryRun: true,
                sheet_sync: sheetSync,
            });
            return { status: 'success', insights, sheetSync, dryRun: true };
        }

        // Persist learning snapshot as a daily report entry
        // Upsert today's row in outbound_daily_reports (no dedicated learning table yet)
        const today = new Date().toISOString().slice(0, 10);
        await dbRun(db,
            `INSERT INTO outbound_daily_reports
             (client_id, report_date, notes)
             VALUES (?,?,?)
             ON CONFLICT(client_id, report_date) DO UPDATE SET
               notes=excluded.notes, updated_at=CURRENT_TIMESTAMP`,
            [clientId, today, JSON.stringify(insights)]
        );

        // Phase 5: provision outbound tabs and sync latest prospects + daily report metrics.
        const sheetSync = await syncOutboundSheets(clientId, { days: 30, dryRun: false });

        const metrics = {
            best_channel: bestChannel,
            best_rate: bestRate,
            email_total: emailTotal,
            dryRun,
            sheet_sync: sheetSync,
        };
        await logRun(db, WORKER, clientId, 'success', null, metrics);
        return { status: 'success', ...metrics, sheetSync };

    } catch (err) {
        console.error(`[${WORKER}] ERROR: ${err.message}`);
        await logRun(db, WORKER, clientId, 'failed', err.message, {});
        throw err;
    } finally {
        db.close();
    }
}

// ─── CLI entry ────────────────────────────────────────────────────────────────

if (require.main === module) {
    const clientId = process.argv[2];
    if (!clientId) {
        console.error(`Usage: node scripts/outbound/content-learner.js <clientId> [--dry-run]`);
        process.exit(1);
    }
    run(clientId).catch(() => process.exit(1));
}

module.exports = { run };
