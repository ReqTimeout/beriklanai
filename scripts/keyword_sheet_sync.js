/**
 * keyword_sheet_sync.js
 * Sync keywords between Google Sheets and agency.db
 * Ensures SEO Writer uses same data source as Keyword Research
 */

const { google } = require('googleapis');
const sqlite3 = require('sqlite3').verbose();

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
const DB_PATH = '/root/.openclaw/workspace/agency.db';

// Load credentials
let creds = null;
if (require('fs').existsSync('/root/credentials.json')) {
    creds = require('/root/credentials.json');
} else if (require('fs').existsSync('/root/service-account.json')) {
    creds = require('/root/service-account.json');
}

class GoogleSheetsSync {
    constructor() {
        this.service = null;
        this.db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    }

    async authenticate() {
        if (!creds) {
            throw new Error('No credentials found');
        }

        const auth = new google.auth.GoogleAuth({
            credentials: creds,
            scopes: SCOPES
        });

        this.service = google.sheets({ version: 'v4', auth });
        return this;
    }

    async getAllClients() {
        return new Promise((resolve, reject) => {
            this.db.all(`
                SELECT c.client_id, c.nama as name, c.domain
                FROM clients c
                WHERE c.status = 'active'
            `, [], (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });
    }

    async getClientSeoSheet(clientId) {
        return new Promise((resolve, reject) => {
            this.db.get(`
                SELECT sheet_id FROM service_sheets
                WHERE client_id = ? AND service = 'seo' AND sheet_id IS NOT NULL
            `, [clientId], (err, row) => {
                if (err) reject(err);
                else resolve(row?.sheet_id || null);
            });
        });
    }

    async getSheetNames(spreadsheetId) {
        const res = await this.service.spreadsheets.get({
            spreadsheetId,
            fields: 'sheets(properties(title))'
        });
        return res.data.sheets.map(s => s.properties.title);
    }

    /**
     * Detect the correct tab name for keyword data.
     * Priority: Publication_Log > Publication Log > Sheet1
     */
    detectKeywordTab(tabNames) {
        const priority = ['Publication_Log', 'Publication Log', 'Sheet1'];
        for (const t of priority) {
            if (tabNames.includes(t)) return t;
        }
        return tabNames[0] || 'Sheet1';
    }

    async getPendingKeywords(sheetId, sheetName) {
        try {
            const range = `${sheetName}!A:L`;
            const res = await this.service.spreadsheets.values.get({
                spreadsheetId: sheetId,
                range: range
            });

            const rows = res.data.values || [];
            if (rows.length <= 1) return [];

            const pending = [];
            for (let i = 1; i < rows.length; i++) {
                const row = rows[i];
                const status = (row[8] || '').toUpperCase().trim();

                if (status === 'PENDING') {
                    pending.push({
                        row: i + 1,
                        keyword: row[3] || '',
                        base_keyword: row[2] || '',
                        priority: row[7] || 'Medium',
                        source: row[4] || 'manual'
                    });
                }
            }

            return pending;
        } catch (e) {
            console.error('Error getting pending:', e.message);
            return [];
        }
    }

    async importKeywordToDb(clientId, kw) {
        return new Promise((resolve, reject) => {
            // Check if exists
            this.db.get(
                "SELECT id FROM keywords WHERE keyword = ? AND client_id = ?",
                [kw.keyword, clientId],
                (err, row) => {
                    if (row) return resolve(false); // Already exists
                    
                    // Insert
                    this.db.run(`
                        INSERT INTO keywords (client_id, keyword, base_keyword, status, source, priority, created_at)
                        VALUES (?, ?, ?, 'pending', ?, ?, datetime('now'))
                    `, [clientId, kw.keyword, kw.base_keyword, kw.source, kw.priority], function(err) {
                        if (err) {
                            console.error('Insert error:', err.message);
                            resolve(false);
                        } else {
                            resolve(this.lastID > 0);
                        }
                    });
                }
            );
        });
    }

    async syncAllClients() {
        const clients = await this.getAllClients();
        let totalSynced = 0;

        for (const client of clients) {
            const sheetId = await this.getClientSeoSheet(client.client_id);
            if (!sheetId) {
                console.log(`⚠️  No SEO sheet found for ${client.name}`);
                continue;
            }

            const tabNames = await this.getSheetNames(sheetId);
            const sheetName = this.detectKeywordTab(tabNames);

            const pending = await this.getPendingKeywords(sheetId, sheetName);
            let synced = 0;

            for (const kw of pending) {
                const result = await this.importKeywordToDb(client.client_id, kw);
                if (result) synced++;
            }

            if (synced > 0) {
                console.log(`✅ ${client.name}: +${synced} keywords`);
                totalSynced += synced;
            }
        }

        return { totalSynced, clients: clients.length };
    }

    // Update sheet status after SEO Writer publishes
    async markKeywordPublished(sheetId, sheetName, keyword, articleUrl) {
        try {
            const range = `${sheetName}!A:L`;
            const res = await this.service.spreadsheets.values.get({
                spreadsheetId: sheetId,
                range: range
            });

            const rows = res.data.values || [];
            const today = new Date().toISOString().split('T')[0];

            for (let i = 1; i < rows.length; i++) {
                const row = rows[i];
                if ((row[3] || '').toLowerCase() === keyword.toLowerCase()) {
                    const rowNum = i + 1;

                    await this.service.spreadsheets.values.update({
                        spreadsheetId: sheetId,
                        range: `${sheetName}!I${rowNum}:K${rowNum}`,
                        valueInputOption: 'RAW',
                        resource: {
                            values: [['PUBLISHED', articleUrl, today]]
                        }
                    });

                    return true;
                }
            }

            return false;
        } catch (e) {
            console.error('Error marking published:', e.message);
            return false;
        }
    }

    // Get full stats for a client
    async getClientStats(clientId) {
        const sheetId = await this.getClientSeoSheet(clientId);
        if (!sheetId) {
            return { total: 0, pending: 0, published: 0, coverage: '0%' };
        }

        const tabNames = await this.getSheetNames(sheetId);
        const sheetName = this.detectKeywordTab(tabNames);

        const range = `${sheetName}!A:L`;
        const res = await this.service.spreadsheets.values.get({
            spreadsheetId: sheetId,
            range: range
        });

        const rows = res.data.values || [];
        if (rows.length <= 1) {
            return { total: 0, pending: 0, published: 0, coverage: '0%' };
        }

        let total = rows.length - 1;
        let pending = 0;
        let published = 0;

        for (let i = 1; i < rows.length; i++) {
            const status = (rows[i][8] || '').toUpperCase().trim();
            if (status === 'PENDING') pending++;
            else if (status === 'PUBLISHED') published++;
        }

        return {
            total,
            pending,
            published,
            coverage: total > 0 ? `${(published / total * 100).toFixed(1)}` : '0%'
        };
    }
}

module.exports = { GoogleSheetsSync };
