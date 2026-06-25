// scripts/email-reporting.js
// Automated Email Reporting System - Sends daily/weekly/monthly reports to clients
// Uses multi-template rendering system with data aggregation from all divisions

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const dotenv = require('dotenv');
const { sendEmail, isSmtpReady } = require('./middleware/mailer');
const { sendAlert } = require('./middleware/alert');
const { renderEmailReport } = require('./email-renderer');
const { generateDualReportingArtifacts } = require('./reporting-artifacts');
const { logDecisionAudit } = require('./middleware/decision-audit');
const {
    prepareStrategyForClient,
    queueReportApprovalRequest,
    listPendingReportApprovals,
    markApprovalStatus,
    ensureStrategistTables,
} = require('./pipeline-strategist');

// Load environment
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config({ path: path.resolve(__dirname, '..', '.env.smtp') });
dotenv.config({ path: '/root/.env' });

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

function dbGetAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row || null));
    });
}

function dbAllAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
    });
}

function dbRunAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

let reportDeliveryLogReady = false;
let reportDeliveryBackfilled = false;

async function getLatestApprovalQueueRow(clientId, reportType) {
    return dbGetAsync(
        `SELECT id, client_id, report_type, snapshot_id, email_target, status, requested_at, sent_at, notes
         FROM report_approval_queue
         WHERE client_id = ? AND report_type = ?
         ORDER BY requested_at DESC, id DESC
         LIMIT 1`,
        [clientId, reportType]
    );
}

async function upsertReportDeliveryStatus(payload = {}) {
    const approvalQueueId = payload.approvalQueueId || null;
    const clientId = payload.clientId || null;
    const reportType = payload.reportType || null;
    const snapshotId = payload.snapshotId || null;
    const emailTarget = payload.emailTarget || null;
    const artifactStatus = payload.artifactStatus || null;
    const artifactSheetUrl = payload.artifactSheetUrl || null;
    const artifactDocUrl = payload.artifactDocUrl || null;
    const artifactError = payload.artifactError || null;
    const deliveryStatus = payload.deliveryStatus || null;
    const deliveryError = payload.deliveryError || null;
    const queuedAt = payload.queuedAt || null;
    const deliveredAt = payload.deliveredAt || null;

    await dbRunAsync(
        `INSERT INTO report_delivery_log
         (approval_queue_id, client_id, report_type, snapshot_id, email_target,
          artifact_status, artifact_sheet_url, artifact_doc_url, artifact_error,
          delivery_status, delivery_error, queued_at, delivered_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, CURRENT_TIMESTAMP)
         ON CONFLICT(approval_queue_id) DO UPDATE SET
            client_id = COALESCE(excluded.client_id, report_delivery_log.client_id),
            report_type = COALESCE(excluded.report_type, report_delivery_log.report_type),
            snapshot_id = COALESCE(excluded.snapshot_id, report_delivery_log.snapshot_id),
            email_target = COALESCE(excluded.email_target, report_delivery_log.email_target),
            artifact_status = COALESCE(excluded.artifact_status, report_delivery_log.artifact_status),
            artifact_sheet_url = COALESCE(excluded.artifact_sheet_url, report_delivery_log.artifact_sheet_url),
            artifact_doc_url = COALESCE(excluded.artifact_doc_url, report_delivery_log.artifact_doc_url),
            artifact_error = COALESCE(excluded.artifact_error, report_delivery_log.artifact_error),
            delivery_status = COALESCE(excluded.delivery_status, report_delivery_log.delivery_status),
            delivery_error = excluded.delivery_error,
            queued_at = COALESCE(excluded.queued_at, report_delivery_log.queued_at),
            delivered_at = COALESCE(excluded.delivered_at, report_delivery_log.delivered_at),
            updated_at = CURRENT_TIMESTAMP`,
        [
            approvalQueueId,
            clientId,
            reportType,
            snapshotId,
            emailTarget,
            artifactStatus,
            artifactSheetUrl,
            artifactDocUrl,
            artifactError,
            deliveryStatus,
            deliveryError,
            queuedAt,
            deliveredAt,
        ]
    );
}

async function backfillReportDeliveryStatus() {
    const queueRows = await dbAllAsync(
        `SELECT id, client_id, report_type, snapshot_id, email_target, status, requested_at, sent_at, notes
         FROM report_approval_queue
         ORDER BY id DESC
         LIMIT 300`
    );

    for (const row of queueRows) {
        let artifact = null;
        if (row.snapshot_id) {
            artifact = await dbGetAsync(
                `SELECT status, sheet_url, doc_url, error_msg
                 FROM reporting_artifacts_log
                 WHERE client_id = ? AND report_type = ? AND snapshot_id = ?
                 ORDER BY id DESC
                 LIMIT 1`,
                [row.client_id, row.report_type, row.snapshot_id]
            ).catch(() => null);
        }
        if (!artifact) {
            artifact = await dbGetAsync(
                `SELECT status, sheet_url, doc_url, error_msg
                 FROM reporting_artifacts_log
                 WHERE client_id = ? AND report_type = ?
                 ORDER BY id DESC
                 LIMIT 1`,
                [row.client_id, row.report_type]
            ).catch(() => null);
        }

        const emailLog = await dbGetAsync(
            `SELECT status, error_msg, sent_at
             FROM email_report_log
             WHERE client_id = ? AND report_type = ? AND sent_to = ?
             ORDER BY id DESC
             LIMIT 1`,
            [row.client_id, row.report_type, row.email_target]
        ).catch(() => null);

        let deliveryStatus = String(row.status || 'pending');
        if ((deliveryStatus === 'approved' || deliveryStatus === 'pending') && emailLog) {
            if (String(emailLog.status || '').toLowerCase() === 'success') {
                deliveryStatus = 'sent';
            } else if (String(emailLog.status || '').toLowerCase() === 'failed') {
                deliveryStatus = 'failed';
            }
        }

        await upsertReportDeliveryStatus({
            approvalQueueId: row.id,
            clientId: row.client_id,
            reportType: row.report_type,
            snapshotId: row.snapshot_id,
            emailTarget: row.email_target,
            artifactStatus: artifact?.status || null,
            artifactSheetUrl: artifact?.sheet_url || null,
            artifactDocUrl: artifact?.doc_url || null,
            artifactError: artifact?.error_msg || null,
            deliveryStatus,
            deliveryError: deliveryStatus === 'failed' ? (emailLog?.error_msg || row.notes || null) : null,
            queuedAt: row.requested_at || null,
            deliveredAt: row.sent_at || emailLog?.sent_at || null,
        }).catch(() => null);
    }
}

async function ensureReportDeliveryStatusTable() {
    if (!reportDeliveryLogReady) {
        await dbRunAsync(`
            CREATE TABLE IF NOT EXISTS report_delivery_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                approval_queue_id INTEGER UNIQUE,
                client_id TEXT NOT NULL,
                report_type TEXT NOT NULL,
                snapshot_id INTEGER,
                email_target TEXT,
                artifact_status TEXT,
                artifact_sheet_url TEXT,
                artifact_doc_url TEXT,
                artifact_error TEXT,
                delivery_status TEXT NOT NULL DEFAULT 'pending',
                delivery_error TEXT,
                queued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                delivered_at DATETIME,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(approval_queue_id) REFERENCES report_approval_queue(id),
                FOREIGN KEY(snapshot_id) REFERENCES client_strategy_snapshots(id)
            )
        `);
        await dbRunAsync(`
            CREATE INDEX IF NOT EXISTS idx_report_delivery_client_type
            ON report_delivery_log (client_id, report_type, updated_at DESC)
        `);
        reportDeliveryLogReady = true;
    }

    if (!reportDeliveryBackfilled) {
        await backfillReportDeliveryStatus().catch(() => null);
        reportDeliveryBackfilled = true;
    }
}

function buildApprovalMessage(client, reportType, strategy) {
    const metrics = strategy.metrics || {};
    const kpi = metrics.kpi || {};
    const ga = metrics.googleAds || {};
    const meta = metrics.metaAds || {};
    const funnel = metrics.funnel || {};
    const seo = metrics.seo || {};

    const rec = strategy.recommendations || {};
    const firstRec = [
        ...(rec.google_ads || []),
        ...(rec.meta_ads || []),
        ...(rec.ui_ux || []),
        ...(rec.content_promo || []),
        ...(rec.seo_gsc_backlink || []),
    ].slice(0, 3);

    // Get health/division scores and strategy
    const divisionScores = strategy.divisionScores || {};
    const phase = strategy.phase || 'IMPLEMENT';
    const strategySummary = strategy.strategySummary || strategy.nextSteps || null;
    
    // Calculate overall health from division scores
    const scoreValues = Object.values(divisionScores).filter(v => typeof v === 'number');
    const overallHealth = scoreValues.length > 0 
        ? (scoreValues.reduce((a, b) => a + b, 0) / scoreValues.length).toFixed(1) 
        : null;
    
    // Format health emoji
    const healthEmoji = (score) => {
        if (score >= 8) return '🟢';
        if (score >= 5) return '🟡';
        return '🔴';
    };
    
    // Build health/score section
    let healthSection = '';
    if (overallHealth) {
        healthSection = [
            '🏥 Health Score',
            `Overall: ${healthEmoji(overallHealth)} ${overallHealth}/10 (${phase})`,
            Object.entries(divisionScores).map(([div, score]) => 
                `• ${div}: ${healthEmoji(score)} ${score}/10`
            ).join('\n'),
            '',
        ].join('\n');
    }
    
    // Build strategy section
    let strategySection = '';
    if (strategySummary) {
        strategySection = [
            '📋 Strategy Overview',
            strategySummary,
            '',
        ].join('\n');
    }

    return [
        reportType === 'morning' ? '🌅 REPORT PAGI' : '🌇 REPORT SORE',
        `${client.nama} (${client.domain})`,
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '',
        healthSection,
        '📊 Metrik Kemarin',
        ga.spend > 0 || meta.spend > 0 || funnel.sessions > 0 ? [
            ga.spend > 0 ? `Google Ads: Rp${Math.round(ga.spend || 0).toLocaleString('id-ID')} spend | ${ga.conversions || 0} conv` : null,
            meta.spend > 0 ? `Meta Ads: Rp${Math.round(meta.spend || 0).toLocaleString('id-ID')} spend | ${meta.conversions || 0} conv` : null,
            funnel.sessions > 0 ? `Analytics: ${funnel.sessions || 0} sessions | ${funnel.conversions || 0} conv | bounce ${(Number(funnel.bounceRate || 0) * 100).toFixed(1)}%` : null,
            seo.totalKeywords > 0 ? `SEO: ${seo.indexedKeywords || 0}/${seo.totalKeywords || 0} indexed | best pos ${seo.bestPosition || '-'}` : null,
        ].filter(Boolean).join('\n') : '• Data belum tersedia',
        '',
        kpi.totalConversions > 0 ? `✅ Conversion: ${kpi.totalConversions} (${kpi.conversionSource || 'direct'})` : '',
        '',
        strategySection,
        '🧠 Rekomendasi',
        firstRec.length > 0 
            ? firstRec.map((item, idx) => `${idx + 1}. ${item}`).join('\n')
            : '• Lanjutkan monitoring 24 jam',
        '',
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
        'Beriklan Ai Agency - beriklan.co.id',
        'Tanya apapun? Reply chat ini!',
    ].filter(Boolean).join('\n');
}

// Get all active clients with email configured
async function getClientsForReport() {
    return new Promise((resolve, reject) => {
        db.all(
            `SELECT client_id, nama, domain, email_reporting, layanan, telegram_chat_id, drive_folder_id
             FROM clients WHERE status = 'active' AND email_reporting IS NOT NULL AND email_reporting != ''`,
            (err, rows) => err ? reject(err) : resolve(rows || [])
        );
    });
}

// Send email report for a single client
async function sendClientReport(clientId, emailTarget, reportType) {
    try {
        if (!isSmtpReady()) {
            throw new Error('SMTP belum siap (pastikan SMTP_HOST, SMTP_USER, SMTP_PASS)');
        }

        console.log(`[EmailReport] Rendering ${reportType} report for client: ${clientId}`);
        
        const html = await renderEmailReport(clientId, reportType);
        
        const subject = `📊 ${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Report - Beriklan Ai Agency`;
        
        await sendEmail(emailTarget, subject, html, { isHtml: true });
        
        console.log(`[EmailReport] ✅ ${reportType} report sent to ${emailTarget}`);
        
        // Log to DB
        await new Promise((resolve) => {
            db.run(`
                INSERT INTO email_report_log (client_id, report_type, sent_to, sent_at, status)
                VALUES (?, ?, ?, ?, 'success')
            `, [clientId, reportType, emailTarget, new Date().toISOString()], () => resolve());
        });

        return { success: true };
    } catch (err) {
        console.error(`[EmailReport] ❌ Error sending report:`, err.message);
        
        // Log error to DB
        await new Promise((resolve) => {
            db.run(`
                INSERT INTO email_report_log (client_id, report_type, sent_to, sent_at, status, error_msg)
                VALUES (?, ?, ?, ?, 'failed', ?)
            `, [clientId, reportType, emailTarget, new Date().toISOString(), err.message], () => resolve());
        });

        await sendAlert(`🚨 Email report failed for ${clientId}: ${err.message}`);
        return { success: false, error: err.message };
    }
}

async function prepareClientReportApproval(client, reportType) {
    await ensureStrategistTables();
    await ensureReportDeliveryStatusTable();
    const strategy = await prepareStrategyForClient(client.client_id, reportType);
    
    // Fetch division scores for health section
    try {
        const latestScore = db.prepare(`
            SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score, created_at
            FROM division_scores 
            WHERE client_id = ? 
            ORDER BY created_at DESC 
            LIMIT 1
        `).get(client.client_id);
        
        if (latestScore) {
            strategy.divisionScores = {
                'SEO': latestScore.seo_score || 0,
                'Google Ads': latestScore.google_ads_score || 0,
                'Meta Ads': latestScore.meta_ads_score || 0,
                'Analytics': latestScore.analytics_score || 0,
                'BI': latestScore.bi_score || 0,
            };
            strategy.overallScore = latestScore.overall_score || 0;
        } else {
            strategy.divisionScores = {};
            strategy.overallScore = null;
        }
    } catch(e) {
        strategy.divisionScores = {};
        strategy.overallScore = null;
    }
    
    const dualArtifact = await generateDualReportingArtifacts(client, reportType, strategy);

    await queueReportApprovalRequest(
        client.client_id,
        reportType,
        client.email_reporting,
        strategy.snapshotId,
        'Auto-generated before email distribution'
    );

    const approvalRow = await getLatestApprovalQueueRow(client.client_id, reportType).catch(() => null);
    await upsertReportDeliveryStatus({
        approvalQueueId: approvalRow?.id || null,
        clientId: client.client_id,
        reportType,
        snapshotId: strategy.snapshotId || approvalRow?.snapshot_id || null,
        emailTarget: client.email_reporting,
        artifactStatus: dualArtifact.ok ? 'ok' : (dualArtifact.status || 'fallback'),
        artifactSheetUrl: dualArtifact.sheetUrl || null,
        artifactDocUrl: dualArtifact.docUrl || null,
        artifactError: dualArtifact.error || null,
        deliveryStatus: String(approvalRow?.status || 'pending'),
        queuedAt: approvalRow?.requested_at || new Date().toISOString(),
    }).catch(() => null);

    await logDecisionAudit({
        clientId: client.client_id,
        decisionType: 'report_prepare',
        reportType,
        decisionPayload: {
            snapshotId: strategy.snapshotId,
            dualReportingOk: dualArtifact.ok,
            sheetUrl: dualArtifact.sheetUrl,
            docUrl: dualArtifact.docUrl,
            artifactError: dualArtifact.error,
        },
        skillExpected: 'pipeline-strategist,google-sheets-api,google-docs-skill',
        skillUsed: dualArtifact.ok
            ? 'pipeline-strategist,google-sheets-api,google-docs-skill'
            : 'pipeline-strategist,google-sheets-api,google-docs-skill',
        complianceStatus: dualArtifact.ok ? 'ok' : 'fallback',
        fallbackUsed: !dualArtifact.ok,
        confidenceScore: Number(strategy.confidenceScore || 0),
    });

    const approvalMsg = buildApprovalMessage(client, reportType, strategy);
    const artifactMsg = dualArtifact.ok
        ? `\n\n📎 Artifact:\nSheet: ${dualArtifact.sheetUrl}\nDoc: ${dualArtifact.docUrl}`
        : `\n\n⚠️ Dual reporting artifact gagal: ${dualArtifact.error || 'unknown error'}`;

    await sendAlert('INFO', 'REPORT_APPROVAL_REQUEST', client.nama, `${approvalMsg}${artifactMsg}`);

    return {
        queued: true,
        snapshotId: strategy.snapshotId,
        confidence: strategy.confidenceScore,
        dualArtifact,
    };
}

async function runReportDistribution(reportType) {
    await ensureReportDeliveryStatusTable();
    const clients = await getClientsForReport();
    const delayMs = reportType === 'monthly' ? 3000 : 2000;

    let queued = 0;
    let failed = 0;

    for (const client of clients) {
        try {
            await prepareClientReportApproval(client, reportType);
            queued += 1;
        } catch (err) {
            failed += 1;
            await sendAlert('WARNING', 'REPORT_PREPARE_FAILED', client.nama, `Gagal prepare report approval: ${err.message}`);
        }
        await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    return { success: failed === 0, reportType, clientsProcessed: clients.length, queued, failed };
}

async function approveQueuedReport(clientId, reportType, chatId = '') {
    const client = await new Promise((resolve, reject) => {
        db.get(
            `SELECT * FROM clients WHERE client_id = ?`,
            [clientId],
            (err, row) => err ? reject(err) : resolve(row)
        );
    });

    if (!client) throw new Error(`Client not found: ${clientId}`);

    if (reportType === 'onboarding') {
        await markApprovalStatus(clientId, reportType, 'approved', chatId, 'Onboarding KPI baseline approved from Telegram');
        await sendAlert('SUCCESS', 'ONBOARDING_BASELINE_APPROVED', client.nama, 'Baseline KPI onboarding disetujui owner via Telegram.');
        return { success: true, approved: true, onboarding: true };
    }

    if (!client.email_reporting) throw new Error(`No email configured for client: ${clientId}`);

    await ensureReportDeliveryStatusTable();
    await markApprovalStatus(clientId, reportType, 'approved', chatId, 'Approved from Telegram');
    const approvalRow = await getLatestApprovalQueueRow(clientId, reportType).catch(() => null);
    const result = await sendClientReport(clientId, client.email_reporting, reportType);
    const nowIso = new Date().toISOString();
    const deliveryStatus = result.success ? 'sent' : 'failed';
    const queueUpdateNote = result.success
        ? '\nEmail sent after approval'
        : `\nEmail delivery failed after approval: ${result.error || 'unknown error'}`;

    await dbRunAsync(
        `UPDATE report_approval_queue
         SET status = ?, sent_at = ?, notes = COALESCE(notes, '') || ?
         WHERE id = ?`,
        [deliveryStatus, nowIso, queueUpdateNote, approvalRow?.id || 0]
    ).catch(() => null);

    await upsertReportDeliveryStatus({
        approvalQueueId: approvalRow?.id || null,
        clientId,
        reportType,
        snapshotId: approvalRow?.snapshot_id || null,
        emailTarget: client.email_reporting,
        deliveryStatus,
        deliveryError: result.success ? null : (result.error || 'email_send_failed'),
        queuedAt: approvalRow?.requested_at || null,
        deliveredAt: nowIso,
    }).catch(() => null);

    if (result.success) {
        await sendAlert('SUCCESS', 'REPORT_SENT', client.nama, `Report ${reportType} sudah dikirim ke ${client.email_reporting}`);
    } else {
        await sendAlert('WARNING', 'REPORT_SEND_FAILED', client.nama, `Report ${reportType} gagal dikirim: ${result.error || 'unknown error'}`);
    }
    return result;
}

async function rejectQueuedReport(clientId, reportType, chatId = '', reason = '') {
    if (reportType === 'onboarding') {
        const client = await new Promise((resolve, reject) => {
            db.get(
                `SELECT * FROM clients WHERE client_id = ?`,
                [clientId],
                (err, row) => err ? reject(err) : resolve(row)
            );
        });
        await markApprovalStatus(clientId, reportType, 'rejected', chatId, reason || 'Onboarding KPI baseline rejected from Telegram');
        if (client) {
            await sendAlert('WARNING', 'ONBOARDING_BASELINE_REJECTED', client.nama, `Baseline KPI onboarding ditolak owner. Alasan: ${reason || 'perlu revisi'}`);
        }
        return { success: true, rejected: true, onboarding: true };
    }
    await ensureReportDeliveryStatusTable();
    await markApprovalStatus(clientId, reportType, 'rejected', chatId, reason || 'Rejected from Telegram');
    const approvalRow = await getLatestApprovalQueueRow(clientId, reportType).catch(() => null);
    await upsertReportDeliveryStatus({
        approvalQueueId: approvalRow?.id || null,
        clientId,
        reportType,
        snapshotId: approvalRow?.snapshot_id || null,
        emailTarget: approvalRow?.email_target || null,
        deliveryStatus: 'rejected',
        deliveryError: reason || null,
        queuedAt: approvalRow?.requested_at || null,
    }).catch(() => null);
    return { success: true, rejected: true };
}

async function getPendingApprovals() {
    await ensureReportDeliveryStatusTable();
    return listPendingReportApprovals(20);
}

function startBuiltinEmailScheduler() {
    const cron = require('node-cron');

    // Scheduler: Daily reports at 06:30 WIB
    cron.schedule('30 6 * * *', async () => {
        console.log('[EmailReport-Daily] Starting daily report distribution...');
        const result = await runReportDistribution('daily');
        
        console.log(`[EmailReport-Daily] ✅ Daily reports sent to ${result.clientsProcessed} clients`);
    });

    // Scheduler: Weekly reports on Monday at 08:00 WIB
    cron.schedule('0 8 * * 1', async () => {
        console.log('[EmailReport-Weekly] Starting weekly report distribution...');
        const result = await runReportDistribution('weekly');
        
        console.log(`[EmailReport-Weekly] ✅ Weekly reports sent to ${result.clientsProcessed} clients`);
    });

    // Scheduler: Monthly reports on 1st of month at 09:00 WIB
    cron.schedule('0 9 1 * *', async () => {
        console.log('[EmailReport-Monthly] Starting monthly report distribution...');
        const result = await runReportDistribution('monthly');
        
        console.log(`[EmailReport-Monthly] ✅ Monthly reports sent to ${result.clientsProcessed} clients`);
    });

    console.log('✅ Email Reporting Scheduler started (internal cron mode)');
}

// Manual trigger for testing
async function triggerReportManual(clientId, reportType = 'daily', emailOverride = '') {
    try {
        const client = await new Promise((resolve, reject) => {
            db.get(
                `SELECT * FROM clients WHERE client_id = ?`,
                [clientId],
                (err, row) => err ? reject(err) : resolve(row)
            );
        });

        if (!client) throw new Error(`Client not found: ${clientId}`);
        const target = emailOverride || client.email_reporting;
        if (!target) throw new Error(`No email configured for client: ${clientId}`);

        return await sendClientReport(clientId, target, reportType);
    } catch (err) {
        console.error('[EmailReport-Manual] Error:', err.message);
        throw err;
    }
}

// Export for use in other modules
module.exports = {
    sendClientReport,
    triggerReportManual,
    getClientsForReport,
    runReportDistribution,
    startBuiltinEmailScheduler,
    approveQueuedReport,
    rejectQueuedReport,
    getPendingApprovals,
};

if (require.main === module) {
    startBuiltinEmailScheduler();
    console.log('✅ Email Reporting System initialized');
    console.log('  📬 Daily reports: 06:30 WIB');
    console.log('  📬 Weekly reports: Every Monday at 08:00 WIB');
    console.log('  📬 Monthly reports: 1st of month at 09:00 WIB');
}
