// filepath: backend/modules/clients/repository.js
// DB queries for clients module.
// Phase 1 of master.md rebuild.
// Standards (master.md §5.5):
//   - Prepared statements (better-sqlite3 / sqlite3 prepared)
//   - Explicit columns (no SELECT *)
//   - LIMIT required for non-aggregations

const { dbGet, dbAll, dbRun } = require('../../shared/db');

// Columns to expose in client list (stable order, used by service layer).
const CLIENT_LIST_COLUMNS = `
    c.client_id, c.nama, c.domain, c.status, c.layanan, c.sheet_id,
    c.drive_folder_id, c.ga4_property_id, c.gsc_site_url,
    c.google_ads_customer_id, c.meta_ad_account_id, c.email_reporting,
    c.telegram_chat_id, c.created_at, c.access_key, c.ads_paused
`;

const CLIENT_DETAIL_COLUMNS = `
    client_id, nama, domain, status, layanan, sheet_id, drive_folder_id,
    ga4_property_id, gsc_site_url, google_ads_customer_id, meta_ad_account_id,
    email_reporting, telegram_chat_id, created_at, access_key, ads_paused
`;

async function findAll({ q = '', page = 1, pageSize = 12 }) {
    const offset = (page - 1) * pageSize;
    const whereClauses = [];
    const whereValues = [];
    if (q) {
        const like = `%${q.toLowerCase()}%`;
        whereClauses.push('(LOWER(c.nama) LIKE ? OR LOWER(c.domain) LIKE ? OR LOWER(c.layanan) LIKE ?)');
        whereValues.push(like, like, like);
    }
    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const totalRow = await dbGet(
        `SELECT COUNT(*) AS total FROM clients c ${whereSql}`,
        whereValues
    );
    const total = Number(totalRow?.total || 0);

    const clients = await dbAll(`
        SELECT ${CLIENT_LIST_COLUMNS},
            (SELECT COUNT(*) FROM keywords WHERE client_id = c.client_id AND status = 'published') AS articles_published,
            (SELECT COUNT(*) FROM keywords WHERE client_id = c.client_id AND status = 'pending') AS keywords_pending
        FROM clients c
        ${whereSql}
        ORDER BY c.created_at DESC
        LIMIT ? OFFSET ?
    `, [...whereValues, pageSize, offset]);

    return { clients, total, page, pageSize };
}

async function findById(clientId) {
    return dbGet(
        `SELECT ${CLIENT_DETAIL_COLUMNS} FROM clients WHERE client_id = ?`,
        [clientId]
    );
}

async function insert(clientsRow) {
    return dbRun(`
        INSERT INTO clients (client_id, nama, domain, status, layanan,
            sheet_id, drive_folder_id, ga4_property_id, gsc_site_url,
            google_ads_customer_id, meta_ad_account_id, email_reporting,
            telegram_chat_id, access_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        clientsRow.client_id, clientsRow.nama, clientsRow.domain, clientsRow.status || 'active',
        clientsRow.layanan, clientsRow.sheet_id || null, clientsRow.drive_folder_id || null,
        clientsRow.ga4_property_id || null, clientsRow.gsc_site_url || null,
        clientsRow.google_ads_customer_id || null, clientsRow.meta_ad_account_id || null,
        clientsRow.email_reporting || null, clientsRow.telegram_chat_id || null,
        clientsRow.access_key || null, clientsRow.created_at || new Date().toISOString()
    ]);
}

async function update(clientId, fields) {
    const allowed = [
        'nama', 'domain', 'status', 'layanan', 'sheet_id', 'drive_folder_id',
        'ga4_property_id', 'gsc_site_url', 'google_ads_customer_id', 'meta_ad_account_id',
        'email_reporting', 'telegram_chat_id', 'ads_paused'
    ];
    const keys = Object.keys(fields).filter((k) => allowed.includes(k));
    if (keys.length === 0) return { changes: 0 };
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    const values = keys.map((k) => fields[k]);
    return dbRun(
        `UPDATE clients SET ${sets} WHERE client_id = ?`,
        [...values, clientId]
    );
}

async function softDelete(clientId) {
    return dbRun(
        `UPDATE clients SET status = 'deleted' WHERE client_id = ?`,
        [clientId]
    );
}

async function countActive() {
    const row = await dbGet(`SELECT COUNT(*) AS n FROM clients WHERE status != 'deleted'`);
    return Number(row?.n || 0);
}

async function listActiveIds() {
    const rows = await dbAll(`SELECT client_id FROM clients WHERE status != 'deleted'`);
    return rows.map((r) => r.client_id);
}

module.exports = {
    findAll,
    findById,
    insert,
    update,
    softDelete,
    countActive,
    listActiveIds,
};
