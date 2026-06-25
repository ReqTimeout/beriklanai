'use strict';

const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { provisionClientDrive } = require('./drive-provisioner');
const { syncServiceSheets } = require('./service-sheets-sync');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

const SERVICE_ALIAS = {
    seo: 'seo',
    'google-ads': 'google-ads',
    google_ads: 'google-ads',
    googleads: 'google-ads',
    ads: 'google-ads',
    'meta-ads': 'meta-ads',
    meta_ads: 'meta-ads',
    metaads: 'meta-ads',
    meta: 'meta-ads',
    analytics: 'analytics',
    ga4: 'analytics',
    gsc: 'gsc',
    'search-console': 'gsc',
    search_console: 'gsc',
    backlink: 'backlink',
    backlinks: 'backlink',
};

const SERVICE_FOLDER_NAME = {
    seo: 'SEO',
    'google-ads': 'Google Ads',
    'meta-ads': 'Meta Ads',
    analytics: 'Analytics',
    gsc: 'GSC',
    backlink: 'Backlink',
};

const SHEET_PREFIX = {
    seo: 'SEO',
    'google-ads': 'Ads',
    'meta-ads': 'Meta',
    analytics: 'Analytics',
    gsc: 'GSC',
    backlink: 'Backlink',
};

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve) => db.close(() => resolve()));
}

function parseServices(raw) {
    if (Array.isArray(raw)) {
        return [...new Set(raw.map((s) => SERVICE_ALIAS[String(s).trim().toLowerCase()]).filter(Boolean))];
    }

    if (typeof raw !== 'string' || raw.trim() === '') return [];

    let items = [];
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            items = parsed;
        } else {
            items = String(raw).split(',');
        }
    } catch {
        items = String(raw).split(',');
    }

    return [...new Set(items
        .map((s) => SERVICE_ALIAS[String(s).trim().toLowerCase()])
        .filter(Boolean))];
}

function escapeQueryValue(value) {
    return String(value || '').replace(/'/g, "\\'");
}

function getServiceSheetTitle(service, clientName) {
    const prefix = SHEET_PREFIX[service] || service;
    return `${prefix}_${clientName}`;
}

function getCurrentMonthLabel(date = new Date()) {
    return date.toLocaleDateString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    }).replace(/\s+/g, '_');
}

function getDefaultTabs(service) {
    const monthLabel = getCurrentMonthLabel();
    if (service === 'seo') return ['Publication Log', 'GSC Index Log', 'Backlink Log', 'Competitor Analysis'];
    if (service === 'analytics') return ['Analysis', `Analytics_${monthLabel}`];
    if (service === 'google-ads') return [`Ads_${monthLabel}`, `Ads_Log_${monthLabel}`, 'Master Analysis'];
    if (service === 'meta-ads') return [`Meta_${monthLabel}`, 'Master Analysis'];
    if (service === 'gsc') return ['GSC Index Log'];
    if (service === 'backlink') return ['Backlink Log'];
    return [];
}

async function findOrCreateFolder(drive, name, parentId) {
    const safeName = escapeQueryValue(name);
    let query = `name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    if (parentId) query += ` and '${parentId}' in parents`;

    const found = await drive.call('google-drive', `drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)`, 'GET');
    if (Array.isArray(found?.files) && found.files.length > 0) {
        return found.files[0];
    }
    return drive.createFolder(name, parentId || null);
}

async function findOrCreateSheet(drive, title, parentId) {
    const safeName = escapeQueryValue(title);
    let query = `name='${safeName}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    if (parentId) query += ` and '${parentId}' in parents`;

    const found = await drive.call('google-drive', `drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)`, 'GET');
    if (Array.isArray(found?.files) && found.files.length > 0) {
        return { id: found.files[0].id, spreadsheetId: found.files[0].id, reused: true };
    }
    try {
        const created = await drive.createSheet(title, parentId || null);
        return { id: created.id || created.spreadsheetId, spreadsheetId: created.spreadsheetId || created.id, reused: false };
    } catch (err) {
        const msg = String(err?.message || '').toLowerCase();
        if (parentId && msg.includes('file not found')) {
            const created = await drive.createSheet(title, null);
            return {
                id: created.id || created.spreadsheetId,
                spreadsheetId: created.spreadsheetId || created.id,
                reused: false,
                parentMoveSkipped: true,
            };
        }
        throw err;
    }
}

async function ensureDefaultTabs(drive, sheetId, service) {
    const tabs = getDefaultTabs(service);
    for (const tab of tabs) {
        try {
            await drive.addSheet(sheetId, tab);
        } catch (err) {
            const msg = String(err?.message || '').toLowerCase();
            if (msg.includes('already exists') || msg.includes('duplicate') || msg.includes('sudah ada')) {
                continue;
            }
            throw err;
        }
    }
}

async function upsertCredentialContext(db, clientId, platform, accountId) {
    if (!accountId) return { created: 0, updated: 0, skipped: 1 };

    const row = await dbGet(
        db,
        `SELECT id, account_id, notes
         FROM client_credentials
         WHERE client_id = ? AND platform = ?
         ORDER BY CASE WHEN refresh_token IS NOT NULL AND refresh_token != '' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1`,
        [clientId, platform]
    );

    const note = 'bootstrap-account-context (global token fallback allowed)';

    if (row) {
        const currentAccount = String(row.account_id || '').trim();
        if (!currentAccount) {
            await dbRun(
                db,
                `UPDATE client_credentials
                 SET account_id = ?, is_active = 1, is_valid = 1, notes = COALESCE(notes, ?), updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [String(accountId), note, row.id]
            );
            return { created: 0, updated: 1, skipped: 0 };
        }

        await dbRun(
            db,
            `UPDATE client_credentials
             SET is_active = 1, notes = COALESCE(notes, ?), updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [note, row.id]
        );
        return { created: 0, updated: 1, skipped: 0 };
    }

    await dbRun(
        db,
        `INSERT INTO client_credentials
         (client_id, platform, account_id, is_active, is_valid, notes, created_at, updated_at)
         VALUES (?, ?, ?, 1, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [clientId, platform, String(accountId), note]
    );
    return { created: 1, updated: 0, skipped: 0 };
}

async function remediateClientProvisioning(clientId, options = {}) {
    const bootstrapCredentials = options.bootstrapCredentials !== false;

    const summary = {
        clientId,
        clientName: null,
        driveProvisioned: false,
        syncedServiceRows: null,
        services: [],
        primarySheetUpdated: false,
        credentials: {
            created: 0,
            updated: 0,
            skipped: 0,
        },
    };

    summary.syncedServiceRows = await syncServiceSheets({ prune: false });

    const db = openDb();
    try {
        let client = await dbGet(db, 'SELECT * FROM clients WHERE client_id = ?', [clientId]);
        if (!client) {
            throw new Error(`Client not found: ${clientId}`);
        }

        summary.clientName = client.nama || client.domain || clientId;

        if (!client.drive_folder_id) {
            await provisionClientDrive(clientId, summary.clientName);
            summary.driveProvisioned = true;
            client = await dbGet(db, 'SELECT * FROM clients WHERE client_id = ?', [clientId]);
        }

        if (!client.drive_folder_id) {
            throw new Error(`drive_folder_id still missing for ${clientId}`);
        }

        const services = parseServices(client.layanan);
        if (services.length === 0) {
            throw new Error(`No normalized services found for ${clientId}`);
        }

        const drive = new GoogleDriveClient();

        for (const service of services) {
            let row = await dbGet(
                db,
                'SELECT id, folder_id, sheet_id FROM service_sheets WHERE client_id = ? AND service = ? ORDER BY id ASC LIMIT 1',
                [clientId, service]
            );

            if (!row) {
                const ins = await dbRun(
                    db,
                    'INSERT INTO service_sheets (client_id, service, folder_id, sheet_id) VALUES (?, ?, NULL, NULL)',
                    [clientId, service]
                );
                row = { id: ins.lastID, folder_id: null, sheet_id: null };
            }

            const folderName = SERVICE_FOLDER_NAME[service] || service;
            let folderId = row.folder_id;
            let createdFolder = false;
            if (!folderId) {
                const folder = await findOrCreateFolder(drive, folderName, client.drive_folder_id);
                folderId = folder.id;
                createdFolder = true;
            }

            let sheetId = row.sheet_id;
            let createdSheet = false;
            let parentMoveSkipped = false;
            if (!sheetId) {
                const title = getServiceSheetTitle(service, summary.clientName);
                const sheet = await findOrCreateSheet(drive, title, folderId);
                sheetId = sheet.id;
                createdSheet = !sheet.reused;
                parentMoveSkipped = Boolean(sheet.parentMoveSkipped);
            }

            await ensureDefaultTabs(drive, sheetId, service);

            await dbRun(
                db,
                'UPDATE service_sheets SET folder_id = ?, sheet_id = ? WHERE id = ?',
                [folderId, sheetId, row.id]
            );

            summary.services.push({
                service,
                folderId,
                sheetId,
                folderCreated: createdFolder,
                sheetCreated: createdSheet,
                parentMoveSkipped,
            });
        }

        if (!client.sheet_id) {
            const analytics = summary.services.find((s) => s.service === 'analytics');
            const fallback = analytics || summary.services[0];
            if (fallback?.sheetId) {
                await dbRun(
                    db,
                    'UPDATE clients SET sheet_id = ? WHERE client_id = ?',
                    [fallback.sheetId, clientId]
                );
                summary.primarySheetUpdated = true;
            }
        }

        if (bootstrapCredentials) {
            const credentialTargets = [
                { platform: 'google_ads', accountId: client.google_ads_customer_id },
                { platform: 'ga4', accountId: client.ga4_property_id },
                { platform: 'gsc', accountId: client.gsc_site_url },
            ];

            for (const target of credentialTargets) {
                const res = await upsertCredentialContext(db, clientId, target.platform, target.accountId);
                summary.credentials.created += res.created;
                summary.credentials.updated += res.updated;
                summary.credentials.skipped += res.skipped;
            }
        }

        return summary;
    } finally {
        await closeDb(db);
    }
}

if (require.main === module) {
    const clientId = process.argv[2];
    const bootstrapCredentials = !process.argv.includes('--no-credentials');

    if (!clientId) {
        console.error('Usage: node scripts/remediate-client-provisioning.js <clientId> [--no-credentials]');
        process.exit(1);
    }

    remediateClientProvisioning(clientId, { bootstrapCredentials })
        .then((result) => {
            console.log(JSON.stringify({ ok: true, result }, null, 2));
            process.exit(0);
        })
        .catch((err) => {
            console.error(`[remediate-client-provisioning] ${err.message}`);
            process.exit(1);
        });
}

module.exports = {
    remediateClientProvisioning,
};
