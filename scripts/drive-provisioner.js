/**
 * drive-provisioner.js
 * Provisions Google Drive folder structure for a client:
 *
 *   📁 Beriklan Agency/
 *     └── 📁 [Nama Klien]/
 *           ├── 📁 Google Ads/
 *           ├── 📁 SEO/
 *           ├── 📁 Analytics/
 *           ├── 📁 Meta/
 *           └── 📁 Dokumen Klien/
 *
 * Saves folder IDs (drive_folder_id, drive_ads_id, etc.) back to the clients table.
 */

'use strict';

const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const AGENCY_ROOT_NAME = 'Beriklan Agency';

const DIVISION_FOLDERS = [
    { key: 'drive_ads_id',       name: 'Google Ads',      services: ['google-ads', 'ads'] },
    { key: 'drive_seo_id',       name: 'SEO',             services: ['seo'] },
    { key: 'drive_analytics_id', name: 'Analytics',       services: ['analytics', 'ga4'] },
    { key: 'drive_meta_id',      name: 'Meta',            services: ['meta', 'meta-ads'] },
    { key: 'drive_docs_id',      name: 'Dokumen Klien',   services: null }, // always create
];

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbGet(db, sql, params) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => { if (err) reject(err); else resolve(row); });
    });
}

function dbRun(db, sql, params) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) { if (err) reject(err); else resolve(this); });
    });
}

/**
 * Find an existing Drive folder by name (optionally within a parent) or create it.
 * @param {GoogleDriveClient} drive
 * @param {string} name
 * @param {string|null} parentId
 * @returns {Promise<{id: string, name: string}>}
 */
async function findOrCreateFolder(drive, name, parentId = null) {
    const safeName = name.replace(/'/g, "\\'");
    let q = `name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    if (parentId) q += ` and '${parentId}' in parents`;

    const res = await drive.call(
        'google-drive',
        `drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`,
        'GET'
    );

    if (res && res.files && res.files.length > 0) {
        return res.files[0];
    }

    // Not found — create it
    return drive.createFolder(name, parentId);
}

/**
 * Provision the full Drive folder structure for a client.
 * Idempotent: skips creation if folder ID already saved in DB.
 *
 * @param {string} clientId
 * @param {string} clientName  — used as the folder name under Beriklan Agency
 * @returns {Promise<{clientId, drive_folder_id, drive_ads_id, drive_seo_id, drive_analytics_id, drive_meta_id, drive_docs_id}>}
 */
async function provisionClientDrive(clientId, clientName) {
    const db = openDb();
    try {
        const client = await dbGet(db, 'SELECT * FROM clients WHERE client_id = ?', [clientId]);
        if (!client) throw new Error(`Client not found: ${clientId}`);

        const drive = new GoogleDriveClient();

        // 1. Find / create top-level "Beriklan Agency" folder
        const agencyRoot = await findOrCreateFolder(drive, AGENCY_ROOT_NAME, null);

        // 2. Find / create client root folder under Beriklan Agency
        let clientFolderId = client.drive_folder_id;
        if (!clientFolderId) {
            const clientFolder = await findOrCreateFolder(drive, clientName || client.nama, agencyRoot.id);
            clientFolderId = clientFolder.id;
        }

        // 3. Determine which services this client has
        let services = [];
        try {
            const raw = client.layanan || '[]';
            services = (Array.isArray(JSON.parse(raw)) ? JSON.parse(raw) : raw.split(','))
                .map(s => String(s).trim().toLowerCase())
                .filter(Boolean);
        } catch {
            services = String(client.layanan || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        }

        // 4. Create division sub-folders (only needed ones, skip if ID already stored)
        const updates = { drive_folder_id: clientFolderId };

        for (const div of DIVISION_FOLDERS) {
            if (client[div.key]) {
                // Already provisioned — keep existing
                updates[div.key] = client[div.key];
                continue;
            }

            // Check if this division is relevant for the client
            const needed = div.services === null // always create (Dokumen Klien)
                || div.services.some(s => services.includes(s));

            if (!needed) continue;

            const folder = await drive.createFolder(div.name, clientFolderId);
            updates[div.key] = folder.id;
        }

        // 5. Save all folder IDs to DB
        const setClauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
        const values = [...Object.values(updates), clientId];
        await dbRun(db, `UPDATE clients SET ${setClauses} WHERE client_id = ?`, values);

        return { ok: true, clientId, ...updates };
    } finally {
        db.close();
    }
}

module.exports = { provisionClientDrive };

// CLI: node drive-provisioner.js <clientId> <clientName>
if (require.main === module) {
    const [, , clientId, clientName] = process.argv;
    if (!clientId) {
        console.error('Usage: node drive-provisioner.js <clientId> [clientName]');
        process.exit(1);
    }
    provisionClientDrive(clientId, clientName || clientId)
        .then(r => console.log(JSON.stringify(r, null, 2)))
        .catch(e => { console.error(e.message); process.exit(1); });
}
