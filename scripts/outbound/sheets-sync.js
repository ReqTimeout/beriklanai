// scripts/outbound/sheets-sync.js
// Worker helper: provisions outbound sheet tabs and syncs DB outbound data to Google Sheets.
//
// Usage:
//   node scripts/outbound/sheets-sync.js <clientId> [--days 30] [--dry-run]

'use strict';

const { createSheet } = require('../middleware/drive-manager');
const { logToSheet, ensureSheetTab } = require('../log-to-sheet');
const {
    getDB, dbGet, dbAll, dbRun,
    isDryRun,
} = require('./_base');

const DEFAULT_DAYS = 30;

const PROSPECT_HEADERS = [
    'Created At',
    'Prospect ID',
    'Business Name',
    'Contact Name',
    'Email',
    'Phone',
    'Website',
    'Source',
    'Location',
    'Industry',
    'Score Hot',
    'Score Warm',
    'Score Cold',
    'Contacted',
];

const REPORT_HEADERS = [
    'Date',
    'Prospects Found',
    'Emails Sent',
    'DM Sent',
    'Forms Submitted',
    'Replies',
    'Conversions',
    'Blockers',
    'Notes',
];

function sanitizeTabName(value) {
    // Google Sheets tab rules: max ~100 chars, and avoid special chars []:*?/\
    return String(value || '')
        .replace(/[\[\]\*\?\/:\\]/g, '_')
        .replace(/\s+/g, '_')
        .slice(0, 90);
}

async function ensureSupportTables(db) {
    await dbRun(db,
        `CREATE TABLE IF NOT EXISTS service_sheets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            service TEXT,
            folder_id TEXT,
            sheet_id TEXT,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(db,
        `CREATE TABLE IF NOT EXISTS outbound_sheet_sync_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            tab_name TEXT NOT NULL,
            record_key TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(client_id, tab_name, record_key)
        )`
    );
}

async function ensureOutboundServiceSheetRow(db, clientId, sheetId) {
    const existing = await dbGet(
        db,
        `SELECT id, sheet_id
         FROM service_sheets
         WHERE client_id=? AND service='outbound'
         ORDER BY id DESC
         LIMIT 1`,
        [clientId]
    );

    if (!existing) {
        await dbRun(
            db,
            `INSERT INTO service_sheets (client_id, service, folder_id, sheet_id)
             VALUES (?, 'outbound', NULL, ?)`,
            [clientId, sheetId]
        );
        return;
    }

    if (existing.sheet_id !== sheetId) {
        await dbRun(db, `UPDATE service_sheets SET sheet_id=? WHERE id=?`, [sheetId, existing.id]);
    }
}

async function resolveOutboundSheet(db, clientId, dryRun) {
    const client = await dbGet(
        db,
        `SELECT client_id, nama, sheet_id, drive_folder_id
         FROM clients
         WHERE client_id=?`,
        [clientId]
    );
    if (!client) {
        throw new Error(`Client not found: ${clientId}`);
    }

    const outboundRow = await dbGet(
        db,
        `SELECT sheet_id
         FROM service_sheets
         WHERE client_id=? AND service='outbound' AND sheet_id IS NOT NULL
         ORDER BY id DESC
         LIMIT 1`,
        [clientId]
    );
    if (outboundRow?.sheet_id) {
        return { sheetId: outboundRow.sheet_id, clientName: client.nama, source: 'service_sheets' };
    }

    if (client.sheet_id) {
        await ensureOutboundServiceSheetRow(db, clientId, client.sheet_id);
        return { sheetId: client.sheet_id, clientName: client.nama, source: 'clients.sheet_id' };
    }

    if (dryRun) {
        return { sheetId: null, clientName: client.nama, source: 'dry-run-missing-sheet' };
    }

    const createResult = await createSheet(`${sanitizeTabName(client.nama)}_Outbound`, client.drive_folder_id || undefined);
    if (!createResult?.success || !createResult?.id) {
        throw new Error(`Failed to create outbound sheet for ${clientId}: ${createResult?.error || 'unknown error'}`);
    }

    await ensureOutboundServiceSheetRow(db, clientId, createResult.id);
    return { sheetId: createResult.id, clientName: client.nama, source: 'created' };
}

async function hasAuditRow(db, clientId, tabName, recordKey) {
    const row = await dbGet(
        db,
        `SELECT id
         FROM outbound_sheet_sync_audit
         WHERE client_id=? AND tab_name=? AND record_key=?
         LIMIT 1`,
        [clientId, tabName, recordKey]
    );
    return Boolean(row);
}

async function markAuditRow(db, clientId, tabName, recordKey) {
    await dbRun(
        db,
        `INSERT INTO outbound_sheet_sync_audit (client_id, tab_name, record_key)
         VALUES (?, ?, ?)`,
        [clientId, tabName, recordKey]
    );
}

async function appendIfNotSynced(db, sheetId, clientId, tabName, recordKey, rowValues, dryRun) {
    const alreadySynced = await hasAuditRow(db, clientId, tabName, recordKey);
    if (alreadySynced) return { appended: false, reason: 'already_synced' };

    if (!dryRun) {
        await logToSheet(sheetId, tabName, rowValues);
        await markAuditRow(db, clientId, tabName, recordKey);
    }

    return { appended: true, reason: dryRun ? 'dry_run' : 'synced' };
}

async function getJakartaToday(db) {
    const row = await dbGet(db, `SELECT DATE('now', '+7 hours') AS d`, []);
    return row?.d;
}

async function ensureTodayDailyRows(db, clientId, reportDate, dryRun) {
    const existing = await dbGet(
        db,
        `SELECT id FROM outbound_daily_reports WHERE client_id=? AND report_date=? LIMIT 1`,
        [clientId, reportDate]
    );
    if (existing || dryRun) return;

    const prospects = await dbGet(
        db,
        `SELECT COUNT(*) AS c FROM prospect_database WHERE client_id=? AND DATE(created_at)=?`,
        [clientId, reportDate]
    );
    const emails = await dbGet(
        db,
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS replied
         FROM sent_emails
         WHERE client_id=? AND DATE(sent_at)=?`,
        [clientId, reportDate]
    );
    const dms = await dbGet(
        db,
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS replied
         FROM dm_sent_log
         WHERE client_id=? AND DATE(sent_at)=?`,
        [clientId, reportDate]
    );
    const forms = await dbGet(
        db,
        `SELECT COUNT(*) AS c FROM contact_form_submissions WHERE client_id=? AND DATE(submitted_at)=?`,
        [clientId, reportDate]
    );
    const conversions = await dbGet(
        db,
        `SELECT COUNT(*) AS c FROM conversion_tracking WHERE client_id=? AND DATE(converted_at)=?`,
        [clientId, reportDate]
    );

    const repliesCount = Number(emails?.replied || 0) + Number(dms?.replied || 0);

    await dbRun(
        db,
        `INSERT INTO outbound_daily_reports
         (client_id, report_date, report_timezone, report_version,
          prospects_found, emails_sent, dm_sent, forms_submitted,
          replies_count, conversions_count, blockers_count, notes)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
            clientId,
            reportDate,
            'Asia/Jakarta',
            'v1',
            Number(prospects?.c || 0),
            Number(emails?.total || 0),
            Number(dms?.total || 0),
            Number(forms?.c || 0),
            repliesCount,
            Number(conversions?.c || 0),
            0,
            'auto-generated by outbound sheets sync',
        ]
    );

    const channelMetrics = [
        {
            channel: 'email',
            sent: Number(emails?.total || 0),
            replies: Number(emails?.replied || 0),
            conversions: await countChannelConversions(db, clientId, reportDate, 'email'),
        },
        {
            channel: 'contact_form',
            sent: Number(forms?.c || 0),
            replies: 0,
            conversions: await countChannelConversions(db, clientId, reportDate, 'contact_form'),
        },
    ];

    // Platform DM rows map to channel metric buckets.
    const dmByPlatform = await dbAll(
        db,
        `SELECT platform,
                COUNT(*) AS sent,
                SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS replied
         FROM dm_sent_log
         WHERE client_id=? AND DATE(sent_at)=?
         GROUP BY platform`,
        [clientId, reportDate]
    );

    for (const row of dmByPlatform) {
        const channel = ['instagram', 'tiktok', 'whatsapp'].includes(row.platform) ? row.platform : 'whatsapp';
        channelMetrics.push({
            channel,
            sent: Number(row.sent || 0),
            replies: Number(row.replied || 0),
            conversions: await countChannelConversions(db, clientId, reportDate, channel),
        });
    }

    for (const row of channelMetrics) {
        await dbRun(
            db,
            `INSERT INTO outbound_daily_report_channels
             (client_id, report_date, channel, sent_count, reply_count, conversion_count, blocker_count, notes)
             VALUES (?,?,?,?,?,?,0,?)
             ON CONFLICT(client_id, report_date, channel) DO UPDATE SET
               sent_count=excluded.sent_count,
               reply_count=excluded.reply_count,
               conversion_count=excluded.conversion_count,
               updated_at=CURRENT_TIMESTAMP`,
            [clientId, reportDate, row.channel, row.sent, row.replies, row.conversions, 'auto-generated by outbound sheets sync']
        );
    }
}

async function countChannelConversions(db, clientId, reportDate, channel) {
    const row = await dbGet(
        db,
        `SELECT COUNT(*) AS c
         FROM conversion_tracking
         WHERE client_id=? AND channel=? AND DATE(converted_at)=?`,
        [clientId, channel, reportDate]
    );
    return Number(row?.c || 0);
}

async function syncProspectsTab(db, sheetId, clientId, tabName, sinceIso, dryRun) {
    const rows = await dbAll(
        db,
        `SELECT id, created_at, business_name, contact_name, email, phone,
                website, source, location, industry,
                score_hot, score_warm, score_cold, contacted
         FROM prospect_database
         WHERE client_id=? AND created_at >= ?
         ORDER BY created_at ASC`,
        [clientId, sinceIso]
    );

    let appended = 0;
    let skipped = 0;

    for (const row of rows) {
        const recordKey = `prospect:${row.id}`;
        const result = await appendIfNotSynced(
            db,
            sheetId,
            clientId,
            tabName,
            recordKey,
            [
                row.created_at || '',
                row.id || '',
                row.business_name || '',
                row.contact_name || '',
                row.email || '',
                row.phone || '',
                row.website || '',
                row.source || '',
                row.location || '',
                row.industry || '',
                Number(row.score_hot || 0),
                Number(row.score_warm || 0),
                Number(row.score_cold || 0),
                Number(row.contacted || 0) ? 'yes' : 'no',
            ],
            dryRun
        );
        if (result.appended) appended += 1;
        else skipped += 1;
    }

    return { total: rows.length, appended, skipped };
}

async function syncDailyReportTab(db, sheetId, clientId, tabName, days, dryRun) {
    const rows = await dbAll(
        db,
        `SELECT report_date, prospects_found, emails_sent, dm_sent,
                forms_submitted, replies_count, conversions_count,
                blockers_count, notes
         FROM outbound_daily_reports
         WHERE client_id=? AND report_date >= DATE('now', '+' || 7 || ' hours', '-' || ? || ' days')
         ORDER BY report_date ASC`,
        [clientId, Number(days || DEFAULT_DAYS)]
    );

    let appended = 0;
    let skipped = 0;

    for (const row of rows) {
        const recordKey = `daily:${row.report_date}`;
        const result = await appendIfNotSynced(
            db,
            sheetId,
            clientId,
            tabName,
            recordKey,
            [
                row.report_date || '',
                Number(row.prospects_found || 0),
                Number(row.emails_sent || 0),
                Number(row.dm_sent || 0),
                Number(row.forms_submitted || 0),
                Number(row.replies_count || 0),
                Number(row.conversions_count || 0),
                Number(row.blockers_count || 0),
                String(row.notes || ''),
            ],
            dryRun
        );
        if (result.appended) appended += 1;
        else skipped += 1;
    }

    return { total: rows.length, appended, skipped };
}

async function syncOutboundSheets(clientId, options = {}) {
    const dryRun = Boolean(options.dryRun || isDryRun());
    const days = Number(options.days || DEFAULT_DAYS);
    const db = getDB();

    try {
        await ensureSupportTables(db);

        const today = await getJakartaToday(db);
        await ensureTodayDailyRows(db, clientId, today, dryRun);

        const sheet = await resolveOutboundSheet(db, clientId, dryRun);
        const clientKey = sanitizeTabName(sheet.clientName || clientId);
        const prospectsTab = `${clientKey}_Prospects`;
        const reportTab = `${clientKey}_Outbound_Report`;

        if (!sheet.sheetId) {
            return {
                status: 'dry-run',
                dryRun,
                days,
                sheet: { source: sheet.source, sheetId: null, prospectsTab, reportTab },
                prospects: { total: 0, appended: 0, skipped: 0 },
                reports: { total: 0, appended: 0, skipped: 0 },
                note: 'No sheet_id available in dry-run mode; provisioning skipped.',
            };
        }

        if (!dryRun) {
            await ensureSheetTab(sheet.sheetId, prospectsTab, PROSPECT_HEADERS);
            await ensureSheetTab(sheet.sheetId, reportTab, REPORT_HEADERS);
        }

        const sinceIso = new Date(Date.now() - days * 24 * 3600_000).toISOString();
        const prospects = await syncProspectsTab(db, sheet.sheetId, clientId, prospectsTab, sinceIso, dryRun);
        const reports = await syncDailyReportTab(db, sheet.sheetId, clientId, reportTab, days, dryRun);

        return {
            status: 'success',
            dryRun,
            days,
            sheet: {
                source: sheet.source,
                sheetId: sheet.sheetId,
                prospectsTab,
                reportTab,
            },
            prospects,
            reports,
        };
    } finally {
        db.close();
    }
}

if (require.main === module) {
    const clientId = process.argv[2];
    const daysIdx = process.argv.indexOf('--days');
    const days = daysIdx >= 0 ? Number(process.argv[daysIdx + 1]) || DEFAULT_DAYS : DEFAULT_DAYS;
    const dryRun = process.argv.includes('--dry-run');

    if (!clientId) {
        console.error('Usage: node scripts/outbound/sheets-sync.js <clientId> [--days 30] [--dry-run]');
        process.exit(1);
    }

    syncOutboundSheets(clientId, { days, dryRun })
        .then((result) => {
            console.log(JSON.stringify(result, null, 2));
            process.exit(0);
        })
        .catch((err) => {
            console.error(`[outbound-sheets-sync] ${err.message}`);
            process.exit(1);
        });
}

module.exports = { syncOutboundSheets };
