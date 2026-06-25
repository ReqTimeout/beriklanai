/**
 * hourly-metrics-collector.js
 * 
 * Collects hourly metrics from all divisions:
 * - Google Ads: impressions, clicks, conversions, cost
 * - GA4: users, sessions, bounce rate
 * - GSC: clicks, impressions, position
 * - SEO: articles published, backlinks
 * 
 * Cron: Run every hour
 * 
 * Usage:
 *   node scripts/hourly-metrics-collector.js
 */

require('dotenv').config({ override: true });

const sqlite3 = require('sqlite3').verbose();
const { addHeartbeat } = require('/root/.openclaw/workspace/scripts/system-heartbeat-monitor.js');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { updateWorkerStatus } = require('./shared/worker-status');
const path = require('path');
try { addHeartbeat('hourly-metrics-collector'); } catch(e) { console.error('[Heartbeat]', e.message); }

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MEMORY_DIR = '/root/.openclaw/workspace/memory';

// Google APIs
let adsApi = null;
let sheetsApi = null;
try {
    const { GoogleAdsApi, GoogleDriveClient } = require('./middleware/skill-bridge');
    adsApi = new GoogleAdsApi();
    sheetsApi = new GoogleDriveClient();
} catch (e) {
    console.error('[HourlyMetrics] API init error:', e.message);
}

function db() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function getJakartaDate() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getJakartaHour() {
    const now = new Date();
    const jakartaTime = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    const hours = String(jakartaTime.getHours()).padStart(2, '0');
    const minutes = String(jakartaTime.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
}

function parseArgs(argv) {
    return argv.slice(2).includes('--dry-run');
}

async function collectGoogleAdsMetrics(client, hourKey) {
    if (!adsApi) return null;
    
    const customerId = String(client.google_ads_customer_id || '').replace(/-/g, '');
    if (!customerId) return null;
    
    const today = getJakartaDate();
    
    // Query for today
    const query = `
        SELECT metrics.impressions, metrics.clicks, metrics.conversions,
               metrics.cost_micros, metrics.average_cpc, metrics.ctr
        FROM campaign
        WHERE campaign.status IN ('ENABLED', 'PAUSED')
        AND segments.date = '${today}'
    `;
    
    try {
        const result = await adsApi.query(customerId, query);
        const rows = result.results || [];
        
        let totalImpressions = 0, totalClicks = 0, totalConversions = 0, totalCost = 0;
        
        for (const row of rows) {
            totalImpressions += parseInt(row.metrics?.impressions || 0);
            totalClicks += parseInt(row.metrics?.clicks || 0);
            totalConversions += parseInt(row.metrics?.conversions || 0);
            totalCost += (row.metrics?.costMicros || 0) / 1000000;
        }
        
        return {
            source: 'google_ads',
            client_id: client.client_id,
            domain: client.domain,
            hour_key: hourKey,
            date: today,
            impressions: totalImpressions,
            clicks: totalClicks,
            conversions: totalConversions,
            cost: totalCost,
            ctr: totalClicks > 0 ? totalClicks / totalImpressions : 0,
            cpa: totalConversions > 0 ? totalCost / totalConversions : 0,
            recorded_at: new Date().toISOString(),
        };
    } catch (e) {
        console.error(`[HourlyMetrics] Google Ads error for ${client.nama}:`, e.message);
        return null;
    }
}

async function collectSeoMetrics(client, hourKey) {
    const today = getJakartaDate();
    
    return new Promise((resolve) => {
        const database = db();
        
        // Count articles published today
        database.get(`
            SELECT COUNT(*) as count 
            FROM article_publications 
            WHERE client_id = ? 
            AND DATE(published_at) = ?
        `, [client.client_id, today], (err, row) => {
            if (err) {
                resolve(null);
                return;
            }
            
            // Count pending keywords
            database.get(`
                SELECT COUNT(*) as count 
                FROM keywords 
                WHERE client_id = ? AND status = 'pending'
            `, [client.client_id], (err2, pendingRow) => {
                database.close();
                
                resolve({
                    source: 'seo',
                    client_id: client.client_id,
                    domain: client.domain,
                    hour_key: hourKey,
                    date: today,
                    articles_published_today: row?.count || 0,
                    pending_keywords: pendingRow?.count || 0,
                    recorded_at: new Date().toISOString(),
                });
            });
        });
    });
}

async function collectBacklinkMetrics(client, hourKey) {
    const today = getJakartaDate();
    
    return new Promise((resolve) => {
        const database = db();
        
        // Count backlinks submitted today
        database.get(`
            SELECT COUNT(*) as count 
            FROM backlink_submissions 
            WHERE DATE(submitted_at) = ?
        `, [today], (err, row) => {
            if (err) {
                resolve(null);
                return;
            }
            
            // Count pending submissions
            database.get(`
                SELECT COUNT(*) as count 
                FROM backlink_submission_queue 
                WHERE status = 'pending'
            `, [], (err2, pendingRow) => {
                database.close();
                
                resolve({
                    source: 'backlink',
                    client_id: client.client_id,
                    domain: client.domain,
                    hour_key: hourKey,
                    date: today,
                    submitted_today: row?.count || 0,
                    pending_queue: pendingRow?.count || 0,
                    recorded_at: new Date().toISOString(),
                });
            });
        });
    });
}

async function collectOutboundMetrics(hourKey) {
    const today = getJakartaDate();
    
    return new Promise((resolve) => {
        const database = db();
        
        // Count emails sent today
        database.get(`
            SELECT COUNT(*) as sent,
                   SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered,
                   SUM(CASE WHEN status = 'opened' THEN 1 ELSE 0 END) as opened,
                   SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) as replied
            FROM sent_emails
            WHERE DATE(sent_at) = ?
        `, [today], (err, row) => {
            database.close();
            
            resolve({
                source: 'outbound',
                hour_key: hourKey,
                date: today,
                emails_sent: row?.sent || 0,
                emails_delivered: row?.delivered || 0,
                emails_opened: row?.opened || 0,
                emails_replied: row?.replied || 0,
                open_rate: row?.delivered > 0 ? row?.opened / row?.delivered : 0,
                reply_rate: row?.delivered > 0 ? row?.replied / row?.delivered : 0,
                recorded_at: new Date().toISOString(),
            });
        });
    });
}

async function saveHourlyMetrics(metrics) {
    return new Promise((resolve, reject) => {
        const database = db();
        
        // Create hourly_metrics table if not exists
        database.exec(`
            CREATE TABLE IF NOT EXISTS hourly_metrics (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source TEXT NOT NULL,
                client_id TEXT,
                domain TEXT,
                hour_key TEXT NOT NULL,
                date TEXT NOT NULL,
                metrics_json TEXT,
                impressions INTEGER,
                clicks INTEGER,
                conversions INTEGER,
                cost REAL,
                ctr REAL,
                cpa REAL,
                recorded_at TEXT,
                UNIQUE(source, client_id, hour_key, date)
            )
        `, (err) => {
            if (err) {
                reject(err);
                return;
            }
            
            // Insert or update
            const upsert = `
                INSERT INTO hourly_metrics (source, client_id, domain, hour_key, date, metrics_json, impressions, clicks, conversions, cost, ctr, cpa, recorded_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(source, client_id, hour_key, date) 
                DO UPDATE SET 
                    impressions = excluded.impressions,
                    clicks = excluded.clicks,
                    conversions = excluded.conversions,
                    cost = excluded.cost,
                    ctr = excluded.ctr,
                    cpa = excluded.cpa,
                    recorded_at = excluded.recorded_at
            `;
            
            database.run(upsert, [
                metrics.source,
                metrics.client_id || null,
                metrics.domain || null,
                metrics.hour_key,
                metrics.date,
                JSON.stringify(metrics),
                metrics.impressions || 0,
                metrics.clicks || 0,
                metrics.conversions || 0,
                metrics.cost || 0,
                metrics.ctr || 0,
                metrics.cpa || 0,
                metrics.recorded_at,
            ], function(err2) {
                database.close();
                if (err2) reject(err2);
                else resolve(this.changes);
            });
        });
    });
}

function updateDailyMemory(metrics) {
    const today = getJakartaDate();
    const memFile = path.join(MEMORY_DIR, `${today}.md`);
    
    let content = '';
    if (fs.existsSync(memFile)) {
        content = fs.readFileSync(memFile, 'utf8');
    }
    
    // Find or create hourly section
    const hourSection = `## ${metrics.hour_key} - Hourly Metrics`;
    if (content.includes(hourSection)) {
        // Update existing section
        const sectionStart = content.indexOf(hourSection);
        const nextSection = content.indexOf('\n## ', sectionStart + 1);
        const sectionEnd = nextSection > 0 ? nextSection : content.length;
        
        const newSection = `${hourSection}\n\n${metrics.source}: ${metrics.clicks || 0} clicks, ${metrics.conversions || 0} conv, Rp ${(metrics.cost || 0).toFixed(0)} spend\n`;
        content = content.slice(0, sectionStart) + newSection + content.slice(sectionEnd);
    } else {
        content += `\n${hourSection}\n\n${metrics.source}: ${metrics.clicks || 0} clicks, ${metrics.conversions || 0} conv, Rp ${(metrics.cost || 0).toFixed(0)} spend\n`;
    }
    
    fs.writeFileSync(memFile, content);
}

const fs = require('fs');

async function getClients() {
    return new Promise((resolve, reject) => {
        const database = db();
        database.all('SELECT * FROM clients WHERE status = ?', ['active'], (err, rows) => {
            database.close();
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

async function main() {
    const dryRun = parseArgs(process.argv);
    console.log('[HourlyMetrics] Starting...');
    if (dryRun) console.log('[HourlyMetrics] DRY RUN MODE');
    
    const hourKey = getJakartaHour();
    const today = getJakartaDate();
    console.log(`[HourlyMetrics] Collecting for ${today} ${hourKey}`);
    
    let collected = 0;
    let saved = 0;
    
    await jobStarted('SYSTEM', 'System');
    
    try {
        // Collect outbound metrics (no client dependency)
        console.log('[HourlyMetrics] Collecting outbound...');
        const outboundMetrics = await collectOutboundMetrics(hourKey);
        if (outboundMetrics) {
            console.log(`[HourlyMetrics] Outbound: ${outboundMetrics.emails_sent} sent, ${outboundMetrics.emails_replied} replied`);
            if (!dryRun) {
                await saveHourlyMetrics(outboundMetrics);
                updateDailyMemory(outboundMetrics);
                saved++;
            }
            collected++;
        }
        
        // Get clients and collect per-client metrics
        const clients = await getClients();
        console.log(`[HourlyMetrics] Processing ${clients.length} clients...`);
        
        for (const client of clients) {
            // Google Ads
            if (client.layanan?.includes('google-ads')) {
                console.log(`[HourlyMetrics] Collecting Google Ads for ${client.nama}...`);
                const adsMetrics = await collectGoogleAdsMetrics(client, hourKey);
                if (adsMetrics) {
                    console.log(`  -> ${adsMetrics.clicks} clicks, ${adsMetrics.conversions} conv, Rp ${adsMetrics.cost.toFixed(0)}`);
                    if (!dryRun) {
                        await saveHourlyMetrics(adsMetrics);
                        updateDailyMemory(adsMetrics);
                        saved++;
                    }
                    collected++;
                }
            }
            
            // SEO
            if (client.layanan?.includes('seo')) {
                console.log(`[HourlyMetrics] Collecting SEO for ${client.nama}...`);
                const seoMetrics = await collectSeoMetrics(client, hourKey);
                if (seoMetrics) {
                    console.log(`  -> ${seoMetrics.articles_published_today} articles, ${seoMetrics.pending_keywords} pending`);
                    if (!dryRun) {
                        await saveHourlyMetrics(seoMetrics);
                        saved++;
                    }
                    collected++;
                }
            }
            
            // Backlinks
            if (client.layanan?.includes('backlink')) {
                console.log(`[HourlyMetrics] Collecting Backlinks...`);
                const blMetrics = await collectBacklinkMetrics(client, hourKey);
                if (blMetrics) {
                    console.log(`  -> ${blMetrics.submitted_today} submitted, ${blMetrics.pending_queue} pending`);
                    if (!dryRun) {
                        await saveHourlyMetrics(blMetrics);
                        saved++;
                    }
                    collected++;
                }
            }
        }
        
        console.log(`\n[HourlyMetrics] Complete!`);
        console.log(`  Metrics collected: ${collected}`);
        console.log(`  Metrics saved: ${saved}`);
        await jobCompleted('SYSTEM', 'System', `Collected ${collected} metrics for ${saved} clients`);
        
    } catch (e) {
        console.error('[HourlyMetrics] Error:', e.message);
        await jobCompleted('SYSTEM', 'System', `Failed: ${e.message}`);
        process.exit(1);
    }
}

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('hourly-metrics-collector', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('hourly-metrics-collector', 'error', e.message).catch(() => {});
            console.error('[HourlyMetrics] Error:', e.message);
            await jobCompleted('SYSTEM', 'System', `Failed: ${e.message}`);
            process.exit(1);
        });
}

module.exports = { 
    collectGoogleAdsMetrics, 
    collectSeoMetrics, 
    collectBacklinkMetrics, 
    collectOutboundMetrics,
    saveHourlyMetrics 
};
