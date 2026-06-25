/**
 * agency-os-supervisor.js
 * 
 * OpenClaw's awareness and proactive controller.
 * Runs continuously to:
 * 1. Monitor all divisions
 * 2. Execute proactive optimizations
 * 3. Alert when action needed
 * 4. Learn from results
 * 
 * This is the "BRAIN" that keeps OpenClaw aware and proactive.
 * 
 * Cron: Every 15 minutes
 */

require('dotenv').config({ override: true });
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';
const { jobStarted, jobCompleted } = require('./middleware/notify');
const MEMORY = path.join(WORKSPACE, 'memory');
const MEMORY_TIERING = path.join(WORKSPACE, 'memory-tiering');
const DIVISION_MEMORY = path.join(MEMORY, 'divisions');

function db() { return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000); }

function getJakartaTime() {
    const d = new Date();
    return d.toLocaleString('en-GB', { timeZone: 'Asia/Jakarta' });
}

function getJakartaDate() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

// ============= OPENCLAW AWARENESS =============

/**
 * What OpenClaw needs to be aware of:
 * 1. All active client campaigns
 * 2. Winning/Wasteful keywords
 * 3. SEO performance
 * 4. Outbound status
 * 5. System health
 * 6. Today's learnings
 */

function getActiveClients() {
    return new Promise((resolve, reject) => {
        const database = db();
        database.all(`
            SELECT client_id, nama, domain, layanan, google_ads_customer_id,
                   ads_paused, status, overall_score
            FROM clients WHERE status = 'active'
        `, [], (err, rows) => {
            database.close();
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function getWinningCampaignAnalysis() {
    const hotDir = path.join(MEMORY_TIERING, 'HOT');
    if (!fs.existsSync(hotDir)) return null;
    
    const files = fs.readdirSync(hotDir).filter(f => f.includes('winning'));
    if (files.length === 0) return null;
    
    // Get most recent winning analysis
    const latest = files.sort().reverse()[0];
    const content = fs.readFileSync(path.join(hotDir, latest), 'utf8');
    
    return {
        file: latest,
        content,
        // Extract key findings
        hasWinningCampaigns: content.includes('WINNING') || content.includes('winning'),
        hasWastefulKeywords: content.includes('WASTEFUL') || content.includes('wasteful'),
        pendingApprovals: (content.match(/PENDING APPROVAL/g) || []).length,
    };
}

function getHourlyMetrics() {
    const today = getJakartaDate();
    
    return new Promise((resolve) => {
        const database = db();
        database.all(`
            SELECT source, client_id, impressions, clicks, conversions, cost
            FROM hourly_metrics WHERE date = ?
            ORDER BY recorded_at DESC
        `, [today], (err, rows) => {
            database.close();
            if (err) resolve({});
            
            const bySource = { google_ads: null, seo: null, backlink: null, outbound: null };
            for (const row of rows || []) {
                if (!bySource[row.source]) {
                    bySource[row.source] = {
                        impressions: row.impressions || 0,
                        clicks: row.clicks || 0,
                        conversions: row.conversions || 0,
                        cost: row.cost || 0,
                    };
                }
            }
            resolve(bySource);
        });
    });
}

function getDivisionHealth() {
    return new Promise((resolve) => {
        const database = db();
        const health = {
            ads: { status: 'unknown', issues: [] },
            seo: { status: 'unknown', issues: [] },
            outbound: { status: 'unknown', issues: [] },
        };
        
        // Check ads health
        database.get(`
            SELECT COUNT(*) as count FROM worker_status 
            WHERE worker_name LIKE '%ads%' AND status = 'error'
        `, [], (err, row) => {
            if (!err && row?.count > 0) {
                health.ads.status = 'warning';
                health.ads.issues.push(`${row.count} ads workers with errors`);
            } else {
                health.ads.status = 'ok';
            }
            
            // Check SEO
            database.get(`
                SELECT COUNT(*) as count FROM keywords WHERE status = 'pending'
            `, [], (err2, row2) => {
                if (!err2 && row2?.count > 500) {
                    health.seo.status = 'warning';
                    health.seo.issues.push(`${row2.count} pending keywords`);
                } else {
                    health.seo.status = 'ok';
                }
                
                // Check outbound
                database.get(`
                    SELECT MAX(created_at) as last_event FROM outbound_campaign_events
                `, [], (err3, row3) => {
                    database.close();
                    
                    if (!err3 && row3?.last_event) {
                        const lastEvent = new Date(row3.last_event);
                        const now = new Date();
                        const hoursSince = (now - lastEvent) / (1000 * 60 * 60);
                        
                        if (hoursSince > 48) {
                            health.outbound.status = 'warning';
                            health.outbound.issues.push(`No outbound activity for ${Math.round(hoursSince)}h`);
                        } else {
                            health.outbound.status = 'ok';
                        }
                    } else {
                        health.outbound.status = 'warning';
                        health.outbound.issues.push('No outbound events recorded');
                    }
                    
                    resolve(health);
                });
            });
        });
    });
}

function getTodaysLearning() {
    const today = getJakartaDate();
    const dailyFile = path.join(WORKSPACE, 'self-evolving', 'daily', `${today}.md`);
    
    if (fs.existsSync(dailyFile)) {
        return fs.readFileSync(dailyFile, 'utf8');
    }
    
    // Check for winning analysis
    const winningAnalysis = getWinningCampaignAnalysis();
    if (winningAnalysis) {
        return `## Today's Winning Campaign Analysis\n\n${winningAnalysis.content}`;
    }
    
    return null;
}

// ============= PROACTIVE ACTIONS =============

/**
 * What OpenClaw should PROACTIVELY do:
 */

async function checkAndAlert() {
    const alerts = [];
    
    // 1. Check for winning campaigns
    const winning = getWinningCampaignAnalysis();
    if (winning?.hasWinningCampaigns) {
        alerts.push({
            type: 'win',
            priority: 'high',
            message: '🏆 Winning campaigns detected! Check HOT memory for details.',
            action: 'Scale winning keywords',
        });
    }
    
    // 2. Check for wasteful spend
    if (winning?.hasWastefulKeywords) {
        alerts.push({
            type: 'waste',
            priority: 'high',
            message: '💸 Wasteful keywords detected. Consider adding negatives.',
            action: 'Add negative keywords',
        });
    }
    
    // 3. Check pending approvals
    if (winning?.pendingApprovals > 0) {
        alerts.push({
            type: 'approval',
            priority: 'medium',
            message: `⚠️ ${winning.pendingApprovals} actions pending your approval.`,
            action: 'Review and approve/reject',
        });
    }
    
    // 4. Check division health
    const health = await getDivisionHealth();
    
    if (health.ads.status === 'warning') {
        alerts.push({
            type: 'ads_warning',
            priority: 'high',
            message: `📊 Ads: ${health.ads.issues.join(', ')}`,
            action: 'Check ads-monitor logs',
        });
    }
    
    if (health.seo.status === 'warning') {
        alerts.push({
            type: 'seo_warning',
            priority: 'medium',
            message: `✍️ SEO: ${health.seo.issues.join(', ')}`,
            action: 'Keywords building up',
        });
    }
    
    if (health.outbound.status === 'warning') {
        alerts.push({
            type: 'outbound_warning',
            priority: 'high',
            message: `📧 Outbound: ${health.outbound.issues.join(', ')}`,
            action: 'Outbound stalled - needs attention',
        });
    }
    
    return alerts;
}

async function generateSupervisorReport() {
    const clients = await getActiveClients();
    const metrics = await getHourlyMetrics();
    const health = await getDivisionHealth();
    const learning = getTodaysLearning();
    const alerts = await checkAndAlert();
    const winning = getWinningCampaignAnalysis();
    
    const now = getJakartaTime();
    
    let report = `# OPENCLAW SUPERVISOR REPORT\n`;
    report += `**Time:** ${now} WIB\n`;
    report += `**Active Clients:** ${clients.length}\n\n`;
    
    // Division Health
    report += `## 📊 DIVISION HEALTH\n\n`;
    report += `| Division | Status | Issues |\n`;
    report += `|----------|--------|--------|\n`;
    report += `| Paid Ads | ${health.ads.status === 'ok' ? '✅' : '⚠️'} | ${health.ads.issues.join(', ') || 'None'} |\n`;
    report += `| SEO | ${health.seo.status === 'ok' ? '✅' : '⚠️'} | ${health.seo.issues.join(', ') || 'None'} |\n`;
    report += `| Outbound | ${health.outbound.status === 'ok' ? '✅' : '⚠️'} | ${health.outbound.issues.join(', ') || 'None'} |\n`;
    report += `\n`;
    
    // Today's Metrics
    report += `## 📈 TODAY'S METRICS\n\n`;
    if (metrics.google_ads) {
        report += `**Google Ads:**\n`;
        report += `- Clicks: ${metrics.google_ads.clicks}\n`;
        report += `- Conversions: ${metrics.google_ads.conversions}\n`;
        report += `- Spend: Rp ${metrics.google_ads.cost.toLocaleString()}\n`;
    } else {
        report += `**Google Ads:** No data yet\n`;
    }
    
    if (metrics.seo) {
        report += `\n**SEO:**\n`;
        report += `- Pending keywords: ${metrics.seo.articles || 'N/A'}\n`;
    }
    
    // Winning Campaigns
    if (winning) {
        report += `\n## 🏆 WINNING CAMPAIGNS\n\n`;
        report += `Latest analysis: ${winning.file}\n`;
        report += `See memory-tiering/HOT/ for details.\n`;
    }
    
    // Alerts
    if (alerts.length > 0) {
        report += `\n## 🚨 ACTIVE ALERTS\n\n`;
        for (const alert of alerts) {
            const icon = alert.priority === 'high' ? '🔴' : '🟡';
            report += `${icon} **${alert.type}**: ${alert.message}\n`;
            report += `   → ${alert.action}\n\n`;
        }
    } else {
        report += `\n## ✅ NO CRITICAL ALERTS\n\n`;
    }
    
    // Today's Learning
    if (learning) {
        report += `\n## 🧠 TODAY'S LEARNING\n\n`;
        report += learning.substring(0, 1000); // First 1000 chars
        report += `\n\n*(See self-evolving/daily/ for full learning)*\n`;
    }
    
    // Active Clients
    report += `\n## 👥 ACTIVE CLIENTS\n\n`;
    for (const client of clients.slice(0, 5)) {
        report += `- **${client.nama}** (${client.domain})\n`;
        report += `  Services: ${client.layanan}\n`;
        report += `  Score: ${client.overall_score?.toFixed(1) || 'N/A'}\n\n`;
    }
    
    return report;
}

async function updateDivisionMemory() {
    const health = await getDivisionHealth();
    const today = getJakartaDate();
    
    const divisions = ['paid-ads', 'seo-content-backlink', 'outbound-marketing', 'analytics-reporting'];
    
    for (const div of divisions) {
        const filePath = path.join(DIVISION_MEMORY, `${div}.md`);
        let content = '';
        
        if (fs.existsSync(filePath)) {
            content = fs.readFileSync(filePath, 'utf8');
        } else {
            content = `# ${div}\n\n`;
        }
        
        // Add daily status
        const status = health[div.replace('-', '_').replace('seo_content_backlink', 'seo').replace('paid_ads', 'ads')] || { status: 'unknown' };
        const newSection = `\n## ${today} Status\n\n- Status: ${status.status}\n`;
        const newIssueSection = status.issues?.length > 0 
            ? `- Issues: ${status.issues.join(', ')}\n` 
            : '';
        
        // Prepend to file (keep recent)
        const headerEnd = content.indexOf('\n##', 10);
        const header = headerEnd > 0 ? content.substring(0, headerEnd) : content.substring(0, 200);
        
        content = header + `\n\n## ${today} Status\n\n- Status: ${status.status}\n${newIssueSection}\n`;
        
        fs.writeFileSync(filePath, content);
    }
}

function saveSupervisorReport(report) {
    const today = getJakartaDate();
    const reportsDir = path.join(MEMORY, 'supervisor-reports');
    
    if (!fs.existsSync(reportsDir)) {
        fs.mkdirSync(reportsDir, { recursive: true });
    }
    
    const filepath = path.join(reportsDir, `${today}.md`);
    fs.writeFileSync(filepath, report);
    
    // Also save as latest
    const latestPath = path.join(MEMORY, 'supervisor-report-latest.md');
    fs.writeFileSync(latestPath, report);
    
    console.log(`[Supervisor] Report saved to ${filepath}`);
}

async function main() {
    console.log('[Supervisor] Running awareness check...');
    console.log(`[Supervisor] Time: ${getJakartaTime()} WIB`);
    await jobStarted('SYSTEM', 'System');
    
    try {
        // Generate comprehensive report
        const report = await generateSupervisorReport();
        
        // Save report
        saveSupervisorReport(report);
        
        // Update division memory
        await updateDivisionMemory();
        
        // Print alerts summary
        const alerts = await checkAndAlert();
        console.log(`\n[Supervisor] Alerts: ${alerts.length}`);
        
        for (const alert of alerts.slice(0, 5)) {
            console.log(`  ${alert.priority === 'high' ? '🔴' : '🟡'} ${alert.type}: ${alert.message}`);
        }
        
        console.log('\n[Supervisor] Awareness check complete.');
        await jobCompleted('SYSTEM', 'System', 'Awareness check complete');
        
        // Print report summary
        console.log('\n' + '='.repeat(50));
        console.log(report.substring(0, 2000));
        console.log('...(see full report in memory/supervisor-report-latest.md)');
        
    } catch (e) {
        console.error('[Supervisor] Error:', e.message);
        await jobCompleted('SYSTEM', 'System', `Failed: ${e.message}`);
    }
}

if (require.main === module) {
    main();
}

module.exports = { 
    generateSupervisorReport, 
    checkAndAlert, 
    getDivisionHealth,
    getActiveClients,
    getWinningCampaignAnalysis,
};
