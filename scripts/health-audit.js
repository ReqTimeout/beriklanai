#!/usr/bin/env node
/**
 * HEALTH AUDIT AGENT
 * Runs: Daily (早晨 06:00 WIB after data collectors)
 * Purpose: Audit ALL client services, detect missing data, alert if issues
 * 
 * Checks:
 * 1. Service vs Data Coverage - are all enabled services collecting data?
 * 2. Data Freshness - is data being updated?
 * 3. Credential Health - are credentials still valid?
 * 4. Anomalies - any suspicious patterns?
 */

require('dotenv').config();
const BetterSqlite = require('better-sqlite3');
const path = require('path');
const { sendAlert } = require('./middleware/alert');

const DB_PATH = path.join(__dirname, '../agency.db');
const db = new BetterSqlite(DB_PATH);

const HOURS_STALE = 24; // Data older than 24h = stale
const HOURS_CRITICAL = 48; // Data older than 48h = critical

function log(msg) {
    console.log(`[HealthAudit] ${new Date().toISOString()} ${msg}`);
}

async function auditAllClients() {
    log('Starting health audit...');
    
    const clients = db.prepare(`
        SELECT * FROM clients WHERE status = 'active'
    `).all();
    
    const issues = [];
    
    for (const client of clients) {
        const clientIssues = await auditClient(client);
        if (clientIssues.length > 0) {
            issues.push(...clientIssues);
        }
    }
    
    return { clients: clients.length, issues };
}

async function auditClient(client) {
    const issues = [];
    const services = JSON.parse(client.layanan || '[]');
    
    log(`Auditing ${client.nama}...`);
    
    // 1. GOOGLE ADS - if service enabled
    if (services.includes('google-ads')) {
        const lastData = db.prepare(`
            SELECT MAX(timestamp) as last_update, 
                   COUNT(*) as rows,
                   SUM(spend) as total_spend
            FROM ads_snapshots 
            WHERE client_id = ? AND platform = 'google_ads'
        `).get(client.client_id);
        
        if (!lastData.last_update) {
            issues.push({
                client: client.nama,
                service: 'google-ads',
                severity: 'CRITICAL',
                message: `Google Ads enabled but NO data collected`,
                action: `Check Google Ads API credentials or trigger sync`
            });
        } else {
            const hoursStale = (Date.now() - new Date(lastData.last_update).getTime()) / 3600000;
            if (hoursStale > HOURS_CRITICAL) {
                issues.push({
                    client: client.nama,
                    service: 'google-ads',
                    severity: 'CRITICAL',
                    message: `Google Ads data stale: ${Math.round(hoursStale)}h since last update`,
                    action: `Check API credentials or ADS sync`
                });
            } else if (hoursStale > HOURS_STALE) {
                issues.push({
                    client: client.nama,
                    service: 'google-ads',
                    severity: 'WARNING',
                    message: `Google Ads data old: ${Math.round(hoursStale)}h since update`,
                    action: `Monitor - may need attention`
                });
            }
        }
    } else {
        // No google-ads service - check if ANY ads data exists (shouldn't!)
        const anyAds = db.prepare(`
            SELECT COUNT(*) as cnt FROM ads_snapshots WHERE client_id = ?
        `).get(client.client_id);
        
        if (anyAds.cnt > 0) {
            issues.push({
                client: client.nama,
                service: 'google-ads',
                severity: 'WARNING',
                message: `No Google Ads service but has ${anyAds.cnt} records - possible wrong mapping`,
                action: `Verify campaign-client mapping`
            });
        }
    }
    
    // 2. KEYWORDS/SEO - if service enabled
    if (services.includes('seo')) {
        const keywords = db.prepare(`
            SELECT COUNT(*) as total, 
                   SUM(CASE WHEN gsc_position > 0 THEN 1 ELSE 0 END) as tracked
            FROM keywords 
            WHERE client_id = ?
        `).get(client.client_id);
        
        if (keywords.total === 0) {
            issues.push({
                client: client.nama,
                service: 'seo',
                severity: 'CRITICAL',
                message: `SEO enabled but NO keywords tracked`,
                action: `Setup keyword tracking or sitemap submission`
            });
        } else if (keywords.tracked === 0) {
            issues.push({
                client: client.nama,
                service: 'seo',
                severity: 'WARNING',
                message: `SEO has ${keywords.total} keywords but 0 GSC positions - not indexed?`,
                action: `Check GSC access and sitemap`
            });
        }
    }
    
    // 3. ANALYTICS/GA4 - if service enabled
    if (services.includes('analytics')) {
        const lastFunnel = db.prepare(`
            SELECT MAX(audit_date) as last_update, users, sessions
            FROM daily_funnel_audit 
            WHERE client_id = ?
        `).get(client.client_id);
        
        if (!lastFunnel.last_update) {
            issues.push({
                client: client.nama,
                service: 'analytics',
                severity: 'CRITICAL',
                message: `Analytics enabled but NO data in funnel audit`,
                action: `Verify GA4 tracking code on website`
            });
        } else {
            const daysStale = Math.floor((Date.now() - new Date(lastFunnel.last_update).getTime()) / 86400000);
            if (daysStale > 1) {
                issues.push({
                    client: client.nama,
                    service: 'analytics',
                    severity: 'WARNING',
                    message: `Analytics last update: ${daysStale} days ago`,
                    action: `Check GA4 data collection`
                });
            }
        }
    }
    
    // 4. GSC - if service enabled
    if (services.includes('gsc')) {
        // GSC data is in keywords table with gsc_position
        const gscData = db.prepare(`
            SELECT COUNT(*) as total,
                   SUM(CASE WHEN gsc_position > 0 THEN 1 ELSE 0 END) as has_position
            FROM keywords 
            WHERE client_id = ? AND domain IS NOT NULL
        `).get(client.client_id);
        
        if (gscData.total === 0) {
            issues.push({
                client: client.nama,
                service: 'gsc',
                severity: 'CRITICAL',
                message: `GSC enabled but NO site URLs mapped`,
                action: `Verify GSC property and sitemap`
            });
        } else if (gscData.has_position === 0) {
            issues.push({
                client: client.nama,
                service: 'gsc',
                severity: 'WARNING',
                message: `GSC has ${gscData.total} URLs but 0 positions - not indexed or wrong property`,
                action: `Verify GSC property ownership`
            });
        }
    }
    
    // 5. CREDENTIALS check
    const creds = db.prepare(`
        SELECT platform, is_valid, last_error, last_checked_at
        FROM client_credentials
        WHERE client_id = ? AND is_active = 1
    `).all(client.client_id);
    
    for (const cred of creds) {
        if (!cred.is_valid) {
            issues.push({
                client: client.nama,
                service: cred.platform,
                severity: 'CRITICAL',
                message: `Credential invalid: ${cred.last_error || 'Unknown error'}`,
                action: `Re-authenticate ${cred.platform}`
            });
        }
        
        if (cred.last_checked_at) {
            const hoursSince = (Date.now() - new Date(cred.last_checked_at).getTime()) / 3600000;
            if (hoursSince > 72) {
                issues.push({
                    client: client.nama,
                    service: cred.platform,
                    severity: 'WARNING',
                    message: `Credential not checked in ${Math.round(hoursSince)}h`,
                    action: `Run credential validation`
                });
            }
        }
    }
    
    return issues;
}

function formatAlert(issues) {
    if (issues.length === 0) {
        return `✅ Health Audit: All clear!\n${new Date().toLocaleString('id-ID', {timeZone: 'Asia/Jakarta'})}`;
    }
    
    const bySeverity = {
        CRITICAL: issues.filter(i => i.severity === 'CRITICAL'),
        WARNING: issues.filter(i => i.severity === 'WARNING')
    };
    
    let msg = `🏥 HEALTH AUDIT REPORT\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `Issues: ${issues.length} (${bySeverity.CRITICAL.length} critical, ${bySeverity.WARNING.length} warning)\n\n`;
    
    if (bySeverity.CRITICAL.length > 0) {
        msg += `🔴 CRITICAL:\n`;
        bySeverity.CRITICAL.forEach(i => {
            msg += `• ${i.client} - ${i.service}\n`;
            msg += `  ${i.message}\n`;
            msg += `  → ${i.action}\n\n`;
        });
    }
    
    if (bySeverity.WARNING.length > 0) {
        msg += `🟡 WARNING:\n`;
        bySeverity.WARNING.forEach(i => {
            msg += `• ${i.client} - ${i.service}\n`;
            msg += `  ${i.message}\n`;
            msg += `  → ${i.action}\n\n`;
        });
    }
    
    msg += `\nGenerated: ${new Date().toLocaleString('id-ID', {timeZone: 'Asia/Jakarta'})}`;
    
    return msg;
}

async function main() {
    log('Starting...');
    
    try {
        const { clients, issues } = await auditAllClients();
        
        // Send alert
        if (issues.length > 0) {
            const alertMsg = formatAlert(issues);
            await sendAlert('WARNING', 'HEALTH_AUDIT', 'System', alertMsg);
            log(`Found ${issues.length} issues - alert sent`);
        } else {
            log('All clear - no issues');
        }
        
        // Save to database
        db.prepare(`
            INSERT INTO supervision_audit_log (client_id, audit_type, severity, service, message, action, created_at)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        `).run(null, 'health', issues.length > 0 ? 'issues_found' : 'clear', null, 
               `Total: ${clients} clients, ${issues.length} issues`, null);
        
        return { clients, issues };
        
    } catch (error) {
        log(`Error: ${error.message}`);
        await sendAlert('ERROR', 'HEALTH_AUDIT_FAIL', 'System', `Health audit failed: ${error.message}`);
    } finally {
        db.close();
    }
}

// Create table if not exists
db.exec(`
    CREATE TABLE IF NOT EXISTS supervision_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        audit_type TEXT,
        severity TEXT,
        service TEXT,
        message TEXT,
        action TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`);

if (require.main === module) {
    main().then(r => {
        console.log('Result:', JSON.stringify(r, null, 2));
        process.exit(0);
    }).catch(e => {
        console.error(e);
        process.exit(1);
    });
}

module.exports = { main, auditAllClients, auditClient };
