/**
 * scripts/data-validator.js
 * Data Validator Worker - Agency OS v2
 * 
 * Fungsi: Cek freshness semua data source per client
 * Alert jika data stale (> 24 jam untuk ads/analytics, > 7 hari untuk GSC)
 * 
 * Cron: Every 6 hours
 */

'use strict';

require('dotenv').config({ override: true });
const sqlite3 = require('sqlite3').verbose();

// ─── Database ────────────────────────────────────────────────
const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    return db;
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row || null);
        });
    });
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}

// ─── Thresholds (hours) ───────────────────────────────────────
const THRESHOLDS = {
    'google-ads': 24,      // Alert if no data in 24 hours
    'ga4': 24,             // Alert if no GA4 data in 24 hours
    'gsc': 168,            // Alert if GSC not checked in 7 days
    'seo': 72,             // Alert if no article published in 3 days
    'backlink': 168,       // Alert if no backlink activity in 7 days
    'outbound': 24         // Alert if no outbound activity in 24 hours
};

// ─── Client Services ───────────────────────────────────────────
async function getClientsWithServices(db) {
    return dbAll(db, `
        SELECT 
            c.client_id,
            c.nama,
            c.domain,
            c.layanan,
            c.google_ads_customer_id,
            c.ga4_property_id,
            c.gsc_site_url,
            c.status
        FROM clients c
        WHERE c.status = 'active'
        ORDER BY c.nama
    `);
}

function parseLayanan(layananJson) {
    try {
        return JSON.parse(layananJson || '[]');
    } catch {
        return [];
    }
}

// ─── Google Ads Freshness ────────────────────────────────────
async function checkGoogleAdsFreshness(db, clientId) {
    const row = await dbGet(db, `
        SELECT 
            MAX(timestamp) as last_update,
            COUNT(*) as rows,
            SUM(spend) as total_spend,
            SUM(clicks) as total_clicks,
            SUM(conversions) as total_conversions
        FROM ads_snapshots
        WHERE client_id = ? AND platform IN ('google_ads', 'google-ads')
    `, [clientId]);

    if (!row || !row.last_update) {
        return {
            division: 'google-ads',
            status: 'MISSING',
            message: 'Tidak ada data Google Ads',
            last_update: null,
            gap_hours: null,
            rows: 0,
            fresh: false
        };
    }

    const lastUpdate = new Date(row.last_update);
    const now = new Date();
    const gapHours = Math.round((now - lastUpdate) / (1000 * 60 * 60));
    const threshold = THRESHOLDS['google-ads'];
    
    let status = 'FRESH';
    if (gapHours > threshold * 2) {
        status = 'CRITICAL';
    } else if (gapHours > threshold) {
        status = 'STALE';
    }

    return {
        division: 'google-ads',
        status: status,
        message: status === 'FRESH' 
            ? `Data terakhir ${formatGap(gapHours)} lalu`
            : `Data terakhir ${formatGap(gapHours)} lalu - butuh perhatian!`,
        last_update: row.last_update,
        gap_hours: gapHours,
        threshold_hours: threshold,
        rows: row.rows,
        total_spend: row.total_spend || 0,
        total_clicks: row.total_clicks || 0,
        total_conversions: row.total_conversions || 0,
        fresh: gapHours <= threshold
    };
}

// ─── GA4 Freshness ────────────────────────────────────────────
async function checkGA4Freshness(db, clientId) {
    const row = await dbGet(db, `
        SELECT 
            MAX(audit_date) as last_update,
            COUNT(*) as rows,
            SUM(users) as total_users,
            SUM(conversions) as total_conversions
        FROM daily_funnel_audit
        WHERE client_id = ?
    `, [clientId]);

    if (!row || !row.last_update) {
        return {
            division: 'ga4',
            status: 'MISSING',
            message: 'Tidak ada data GA4',
            last_update: null,
            gap_hours: null,
            rows: 0,
            fresh: false
        };
    }

    const lastUpdate = new Date(row.last_update);
    const now = new Date();
    const gapHours = Math.round((now - lastUpdate) / (1000 * 60 * 60));
    const threshold = THRESHOLDS['ga4'];
    
    let status = 'FRESH';
    if (gapHours > threshold * 2) {
        status = 'CRITICAL';
    } else if (gapHours > threshold) {
        status = 'STALE';
    }

    return {
        division: 'ga4',
        status: status,
        message: status === 'FRESH'
            ? `Data terakhir ${formatGap(gapHours)} lalu`
            : `Data terakhir ${formatGap(gapHours)} lalu - butuh perhatian!`,
        last_update: row.last_update,
        gap_hours: gapHours,
        threshold_hours: threshold,
        rows: row.rows,
        total_users: row.total_users || 0,
        total_conversions: row.total_conversions || 0,
        fresh: gapHours <= threshold
    };
}

// ─── GSC Freshness ────────────────────────────────────────────
async function checkGSCFreshness(db, clientId) {
    const row = await dbGet(db, `
        SELECT 
            MAX(last_gsc_check) as last_update,
            COUNT(*) as total_keywords,
            SUM(CASE WHEN gsc_position > 0 THEN 1 ELSE 0 END) as indexed_keywords,
            SUM(gsc_clicks_30d) as total_clicks,
            SUM(gsc_impressions_30d) as total_impressions
        FROM keywords
        WHERE client_id = ?
    `, [clientId]);

    if (!row || row.total_keywords === 0) {
        return {
            division: 'gsc',
            status: 'MISSING',
            message: 'Tidak ada data GSC/keywords',
            last_update: null,
            gap_hours: null,
            rows: 0,
            fresh: false
        };
    }

    if (!row.last_update) {
        return {
            division: 'gsc',
            status: 'STALE',
            message: 'Keywords ada tapi belum ada yang di-check GSC',
            last_update: null,
            gap_hours: null,
            rows: row.total_keywords,
            indexed: row.indexed_keywords,
            fresh: false
        };
    }

    const lastUpdate = new Date(row.last_update);
    const now = new Date();
    const gapHours = Math.round((now - lastUpdate) / (1000 * 60 * 60));
    const threshold = THRESHOLDS['gsc'];
    
    let status = 'FRESH';
    if (gapHours > threshold * 2) {
        status = 'CRITICAL';
    } else if (gapHours > threshold) {
        status = 'STALE';
    }

    return {
        division: 'gsc',
        status: status,
        message: status === 'FRESH'
            ? `${row.indexed_keywords} keywords indexed, dicek ${formatGap(gapHours)} lalu`
            : `GSC belum dicek ${formatGap(gapHours)} lalu`,
        last_update: row.last_update,
        gap_hours: gapHours,
        threshold_hours: threshold,
        rows: row.total_keywords,
        indexed: row.indexed_keywords,
        total_clicks: row.total_clicks || 0,
        total_impressions: row.total_impressions || 0,
        fresh: gapHours <= threshold
    };
}

// ─── SEO Freshness ────────────────────────────────────────────
async function checkSEOFreshness(db, clientId) {
    // Check last article published
    const lastArticle = await dbGet(db, `
        SELECT MAX(published_at) as last_publish
        FROM article_publications
        WHERE client_id = ?
    `, [clientId]);

    // Check article count in last 7 days
    const recentArticles = await dbGet(db, `
        SELECT COUNT(*) as cnt
        FROM article_publications
        WHERE client_id = ? 
        AND published_at >= datetime('now', '-7 days')
    `, [clientId]);

    const hasArticles = recentArticles && recentArticles.cnt > 0;
    
    if (!lastArticle || !lastArticle.last_publish) {
        return {
            division: 'seo',
            status: 'MISSING',
            message: 'Tidak ada artikel published',
            last_update: null,
            gap_hours: null,
            rows: 0,
            fresh: false
        };
    }

    const lastPublish = new Date(lastArticle.last_publish);
    const now = new Date();
    const gapHours = Math.round((now - lastPublish) / (1000 * 60 * 60));
    const threshold = THRESHOLDS['seo'];
    
    let status = 'FRESH';
    if (gapHours > threshold * 2) {
        status = 'CRITICAL';
    } else if (gapHours > threshold) {
        status = 'STALE';
    }

    return {
        division: 'seo',
        status: status,
        message: status === 'FRESH'
            ? `${recentArticles.cnt} artikel publish 7 hari terakhir`
            : `Artikel terakhir ${formatGap(gapHours)} lalu - perlu publish!`,
        last_update: lastArticle.last_publish,
        gap_hours: gapHours,
        threshold_hours: threshold,
        rows: recentArticles.cnt,
        fresh: gapHours <= threshold
    };
}

// ─── Backlink Freshness ───────────────────────────────────────
async function checkBacklinkFreshness(db, clientId) {
    const row = await dbGet(db, `
        SELECT 
            MAX(submitted_at) as last_update,
            COUNT(*) as total,
            SUM(CASE WHEN verification_status = 'approved' THEN 1 ELSE 0 END) as approved
        FROM backlink_submissions
        WHERE client_id = ?
    `, [clientId]);

    if (!row || row.total === 0) {
        return {
            division: 'backlink',
            status: 'MISSING',
            message: 'Tidak ada backlink data',
            last_update: null,
            gap_hours: null,
            rows: 0,
            fresh: false
        };
    }

    if (!row.last_update) {
        return {
            division: 'backlink',
            status: 'STALE',
            message: `${row.total} backlink submissions tapi belum ada verified`,
            last_update: null,
            gap_hours: null,
            rows: row.total,
            approved: row.approved,
            fresh: false
        };
    }

    const lastUpdate = new Date(row.last_update);
    const now = new Date();
    const gapHours = Math.round((now - lastUpdate) / (1000 * 60 * 60));
    const threshold = THRESHOLDS['backlink'];
    
    let status = 'FRESH';
    if (gapHours > threshold * 2) {
        status = 'CRITICAL';
    } else if (gapHours > threshold) {
        status = 'STALE';
    }

    return {
        division: 'backlink',
        status: status,
        message: status === 'FRESH'
            ? `${row.total} backlink, ${row.approved} approved`
            : `Backlink belum diupdate ${formatGap(gapHours)} lalu`,
        last_update: row.last_update,
        gap_hours: gapHours,
        threshold_hours: threshold,
        rows: row.total,
        approved: row.approved,
        fresh: gapHours <= threshold
    };
}

// ─── Outbound Freshness ────────────────────────────────────────
async function checkOutboundFreshness(db, clientId) {
    // Check outbound_daily_analytics
    const row = await dbGet(db, `
        SELECT MAX(report_date) as last_update
        FROM outbound_daily_analytics
        WHERE client_id = ?
    `, [clientId]);

    if (!row || !row.last_update) {
        return {
            division: 'outbound',
            status: 'NOT_ACTIVE',
            message: 'Outbound tidak aktif',
            last_update: null,
            gap_hours: null,
            rows: 0,
            fresh: true // Not active = not a problem
        };
    }

    const lastUpdate = new Date(row.last_update);
    const now = new Date();
    const gapHours = Math.round((now - lastUpdate) / (1000 * 60 * 60));
    const threshold = THRESHOLDS['outbound'];
    
    let status = 'FRESH';
    if (gapHours > threshold * 2) {
        status = 'CRITICAL';
    } else if (gapHours > threshold) {
        status = 'STALE';
    }

    return {
        division: 'outbound',
        status: status,
        message: status === 'FRESH'
            ? 'Outbound aktif'
            : `Outbound terakhir ${formatGap(gapHours)} lalu`,
        last_update: row.last_update,
        gap_hours: gapHours,
        threshold_hours: threshold,
        fresh: gapHours <= threshold
    };
}

// ─── Helper: Format Gap ────────────────────────────────────────
function formatGap(hours) {
    if (hours < 1) return 'beberapa menit';
    if (hours < 24) return `${hours} jam`;
    const days = Math.floor(hours / 24);
    if (days === 1) return '1 hari';
    return `${days} hari`;
}

// ─── Log Freshness ─────────────────────────────────────────────
async function logFreshness(db, clientId, division, result) {
    try {
        await dbRun(db, `
            INSERT OR REPLACE INTO data_freshness_log (
                client_id, division, last_data_at, 
                freshness_status, hours_stale, alert_sent, created_at
            ) VALUES (?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
        `, [
            clientId,
            division,
            result.last_update,
            result.status,
            result.gap_hours
        ]);
    } catch (e) {
        console.log(`  (Log error: ${e.message})`);
    }
}

// ─── Generate Alert Message ─────────────────────────────────────
function generateAlertMessage(clientName, issues) {
    if (issues.length === 0) {
        return null;
    }

    const critical = issues.filter(i => i.status === 'CRITICAL');
    const stale = issues.filter(i => i.status === 'STALE');
    
    let message = `⚠️ DATA FRESHNESS ALERT\n\n`;
    message += `Client: ${clientName}\n\n`;
    
    if (critical.length > 0) {
        message += `🔴 CRITICAL:\n`;
        critical.forEach(i => {
            message += `• ${i.division}: ${i.message}\n`;
        });
        message += `\n`;
    }
    
    if (stale.length > 0) {
        message += `🟡 PERLU PERHATIAN:\n`;
        stale.forEach(i => {
            message += `• ${i.division}: ${i.message}\n`;
        });
    }
    
    message += `\n─────────────────────────────────\n`;
    message += `Cek data-validator.js untuk detail.`;
    
    return message;
}

// ─── Main: Validate All Clients ─────────────────────────────────
async function validateAllClients() {
    const db = openDb();
    
    console.log('='.repeat(60));
    console.log('DATA VALIDATOR - Starting run');
    console.log('Time:', new Date().toISOString());
    console.log('='.repeat(60));
    
    const clients = await getClientsWithServices(db);
    console.log(`Found ${clients.length} active clients\n`);
    
    const allIssues = [];
    
    for (const client of clients) {
        const layanan = parseLayanan(client.layanan);
        console.log(`\n[${client.nama}]`);
        console.log('-'.repeat(40));
        
        const issues = [];
        
        // Google Ads
        if (layanan.includes('google-ads')) {
            const result = await checkGoogleAdsFreshness(db, client.client_id);
            console.log(`  Google Ads: ${result.status} - ${result.message}`);
            await logFreshness(db, client.client_id, 'google-ads', result);
            if (result.status !== 'FRESH') issues.push(result);
        }
        
        // GA4
        if (layanan.includes('analytics')) {
            const result = await checkGA4Freshness(db, client.client_id);
            console.log(`  GA4: ${result.status} - ${result.message}`);
            await logFreshness(db, client.client_id, 'ga4', result);
            if (result.status !== 'FRESH') issues.push(result);
        }
        
        // GSC
        if (layanan.some(s => s.includes('gsc'))) {
            const result = await checkGSCFreshness(db, client.client_id);
            console.log(`  GSC: ${result.status} - ${result.message}`);
            await logFreshness(db, client.client_id, 'gsc', result);
            if (result.status !== 'FRESH' && result.status !== 'MISSING') issues.push(result);
        }
        
        // SEO
        if (layanan.includes('seo')) {
            const result = await checkSEOFreshness(db, client.client_id);
            console.log(`  SEO: ${result.status} - ${result.message}`);
            await logFreshness(db, client.client_id, 'seo', result);
            if (result.status !== 'FRESH' && result.status !== 'MISSING') issues.push(result);
        }
        
        // Backlink
        if (layanan.includes('backlink')) {
            const result = await checkBacklinkFreshness(db, client.client_id);
            console.log(`  Backlink: ${result.status} - ${result.message}`);
            await logFreshness(db, client.client_id, 'backlink', result);
            if (result.status !== 'FRESH' && result.status !== 'MISSING') issues.push(result);
        }
        
        // Outbound
        if (layanan.includes('outbound')) {
            const result = await checkOutboundFreshness(db, client.client_id);
            console.log(`  Outbound: ${result.status} - ${result.message}`);
            await logFreshness(db, client.client_id, 'outbound', result);
        }
        
        // Collect issues
        if (issues.length > 0) {
            allIssues.push({ client: client.nama, client_id: client.client_id, issues });
        }
    }
    
    console.log('\n' + '='.repeat(60));
    
    // Send alerts for issues
    if (allIssues.length > 0) {
        console.log(`\n⚠️ Found issues in ${allIssues.length} clients:`);
        
        for (const { client, issues } of allIssues) {
            const alertMsg = generateAlertMessage(client, issues);
            if (alertMsg) {
                console.log(`\n[${client}]:`);
                console.log(alertMsg);
                
                // Send Telegram alert
                try {
                    const { sendAlert } = require('./middleware/alert');
                    await sendAlert(
                        'WARNING',
                        'DATA_FRESHNESS',
                        client,
                        alertMsg,
                        'Data Validator Worker',
                        'Check data-validator.js for details'
                    );
                    console.log('  → Alert sent!');
                } catch (e) {
                    console.log('  → Alert failed:', e.message);
                }
            }
        }
    } else {
        console.log('\n✅ All data sources are FRESH!');
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('DATA VALIDATOR - Run complete');
    console.log('='.repeat(60));
    
    db.close();
    
    return allIssues;
}

// ─── Validate Single Client ────────────────────────────────────
async function validateSingleClient(clientId) {
    const db = openDb();
    
    const client = await dbGet(db, `
        SELECT client_id, nama, domain, layanan
        FROM clients WHERE client_id = ?
    `, [clientId]);
    
    if (!client) {
        console.log(`Client ${clientId} not found`);
        db.close();
        return;
    }
    
    const layanan = parseLayanan(client.layanan);
    console.log(`\n=== Data Freshness for ${client.nama} ===\n`);
    
    const results = [];
    
    // Google Ads
    if (layanan.includes('google-ads')) {
        const result = await checkGoogleAdsFreshness(db, clientId);
        results.push(result);
        console.log(`Google Ads: ${result.status}`);
        console.log(`  ${result.message}`);
        if (result.rows > 0) {
            console.log(`  Rows: ${result.rows}, Total Spend: Rp${Math.round(result.total_spend || 0).toLocaleString()}`);
        }
        console.log('');
    }
    
    // GA4
    if (layanan.includes('analytics')) {
        const result = await checkGA4Freshness(db, clientId);
        results.push(result);
        console.log(`GA4: ${result.status}`);
        console.log(`  ${result.message}`);
        if (result.rows > 0) {
            console.log(`  Rows: ${result.rows}, Users: ${result.total_users || 0}`);
        }
        console.log('');
    }
    
    // GSC
    if (layanan.some(s => s.includes('gsc'))) {
        const result = await checkGSCFreshness(db, clientId);
        results.push(result);
        console.log(`GSC: ${result.status}`);
        console.log(`  ${result.message}`);
        console.log('');
    }
    
    // SEO
    if (layanan.includes('seo')) {
        const result = await checkSEOFreshness(db, clientId);
        results.push(result);
        console.log(`SEO: ${result.status}`);
        console.log(`  ${result.message}`);
        console.log('');
    }
    
    // Backlink
    if (layanan.includes('backlink')) {
        const result = await checkBacklinkFreshness(db, clientId);
        results.push(result);
        console.log(`Backlink: ${result.status}`);
        console.log(`  ${result.message}`);
        console.log('');
    }
    
    // Summary
    const fresh = results.filter(r => r.fresh).length;
    const stale = results.filter(r => r.status === 'STALE').length;
    const critical = results.filter(r => r.status === 'CRITICAL').length;
    const missing = results.filter(r => r.status === 'MISSING').length;
    
    console.log('=== SUMMARY ===');
    console.log(`✅ Fresh: ${fresh}`);
    console.log(`⚠️ Stale: ${stale}`);
    console.log(`🔴 Critical: ${critical}`);
    console.log(`❌ Missing: ${missing}`);
    
    db.close();
    
    return results;
}

// ─── Create Table ──────────────────────────────────────────────
async function ensureTable() {
    const db = openDb();
    
    try {
        // Create table if not exists (matches existing schema)
        await dbRun(db, `
            CREATE TABLE IF NOT EXISTS data_freshness_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT,
                division TEXT,
                last_data_at DATETIME,
                freshness_status TEXT,
                hours_stale REAL,
                alert_sent INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(client_id) REFERENCES clients(client_id)
            )
        `);
        
        // Create index if not exists
        await dbRun(db, `
            CREATE INDEX IF NOT EXISTS idx_freshness_client 
            ON data_freshness_log(client_id, freshness_status)
        `);
        
        console.log('Table data_freshness_log ready');
    } catch (e) {
        // Table/index already exists - that's fine
    }
    
    db.close();
}

// ─── CLI ───────────────────────────────────────────────────────
async function main() {
    // Only ensure table when running as CLI
    if (require.main === module) {
        await ensureTable();
    }
    
    const args = process.argv.slice(2);
    
    if (args.includes('--client') || args.includes('-c')) {
        // Single client mode
        const clientId = args[args.indexOf('--client') + 1] || args[args.indexOf('-c') + 1];
        if (clientId) {
            await validateSingleClient(clientId);
        } else {
            console.log('Usage: node data-validator.js --client client_id');
        }
    } else {
        // All clients mode
        await validateAllClients();
    }
}

// Run
main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
});

// Export for unified-worker.js
module.exports = { validateAllClients, validateSingleClient };
