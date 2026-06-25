#!/usr/bin/env node
/**
 * SYSTEM HEALTH REPORT - Agency OS Guardian
 * Reports all division status to Telegram WITHOUT LLM processing
 * Run: node scripts/system-health-report.js
 */

const Database = require('better-sqlite3');
const { addHeartbeat } = require('/root/.openclaw/workspace/scripts/system-heartbeat-monitor.js');
const { updateWorkerStatus } = require('./shared/worker-status');

try { addHeartbeat('system-health-report'); } catch(e) { console.error('[Heartbeat]', e.message); }
const fs = require('fs');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOG_DIR = '/root/.openclaw/workspace/logs';

// ─── Telegram Sender ─────────────────────────────────────────────────────────
async function sendTelegram(message) {
    const token = process.env.TELEGRAM_BOT_TOKEN || '8751337806:AAFQCnl7M0e-ODxTRILO_iNwaH_OFVZPPDI';
    const chatId = process.env.TELEGRAM_OWNER_ID || '1474849212';

    try {
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'HTML' })
        });
        return response.ok;
    } catch (e) {
        console.error('Telegram send failed:', e.message);
        return false;
    }
}

// ─── Time Helpers ────────────────────────────────────────────────────────────
function minutesAgo(ts) {
    if (!ts) return 'never';
    const diff = Date.now() - new Date(ts).getTime();
    const min = Math.floor(diff / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
}

function formatTs(ts) {
    if (!ts) return 'N/A';
    return new Date(ts).toISOString().replace('T', ' ').substring(0, 19) + ' UTC';
}

// ─── DB Query Helpers ────────────────────────────────────────────────────────
function getDb() {
    return new Database(DB_PATH, { readonly: true });
}

function q(db, sql) {
    try {
        return db.prepare(sql).all();
    } catch (e) {
        return [];
    }
}

function q1(db, sql) {
    try {
        return db.prepare(sql).get();
    } catch (e) {
        return null;
    }
}

// ─── Division Report Functions ───────────────────────────────────────────────

function reportGoogleAds(db) {
    const lines = ['📊 <b>GOOGLE ADS</b>'];

    // Campaign status from ads_snapshots
    const campaigns = q(db, `
        SELECT c.nama, s.campaign_name, s.campaign_status,
               s.impressions, s.clicks, s.spend, s.conversions
        FROM ads_snapshots s
        JOIN clients c ON s.client_id = c.client_id
        WHERE c.ads_paused = 0
        ORDER BY s.timestamp DESC
        LIMIT 5
    `);

    if (campaigns.length === 0) {
        lines.push('  ❌ No campaign data');
    } else {
        campaigns.slice(0, 3).forEach(row => {
            const status = row.campaign_status === 'ENABLED' ? '✅' : '❌';
            lines.push(`  ${status} ${row.nama?.substring(0, 20) || 'Unknown'}`);
            lines.push(`     Campaign: ${(row.campaign_name || 'N/A').substring(0, 25)}`);
            lines.push(`     Spend: Rp ${(row.spend || 0).toLocaleString()} | Clicks: ${row.clicks || 0} | Conv: ${row.conversions || 0}`);
        });
    }

    // Last data pull
    const lastPull = q1(db, `SELECT MAX(timestamp) as ts FROM ads_snapshots`);
    lines.push(`  ⏱ Last pull: ${lastPull?.ts ? minutesAgo(lastPull.ts) : 'never'}`);

    // Strategy queue
    const queue = q1(db, `SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE status IN ('pending','running')`);
    if (queue) lines.push(`  📋 Queue: ${queue.cnt} pending/running`);

    return lines;
}

function reportSEO(db) {
    const lines = ['🔍 <b>SEO</b>'];

    // Keyword stats
    const kwStats = q1(db, `
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
            SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) as published
        FROM keywords
    `);
    if (kwStats) {
        lines.push(`  📝 Keywords: ${kwStats.total?.toLocaleString()} total | ${kwStats.pending?.toLocaleString()} pending | ${kwStats.published?.toLocaleString()} published`);
    }

    // Article publications
    const articles = q1(db, `
        SELECT COUNT(*) as cnt, MAX(published_at) as last
        FROM article_publications
        WHERE DATE(published_at) >= DATE('now', '-7 days')
    `);
    if (articles) {
        lines.push(`  📄 Articles (7d): ${articles.cnt || 0} published | Last: ${minutesAgo(articles.last)}`);
    }

    // GSC status
    const gscLast = q1(db, `SELECT MAX(timestamp) as ts FROM gsc_snapshots`);
    lines.push(`  🔎 GSC data: ${minutesAgo(gscLast?.ts)}`);

    // Backlinks
    const blStats = q1(db, `
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) as submitted
        FROM backlink_submission_queue
    `);
    if (blStats) {
        lines.push(`  🔗 Backlinks: ${blStats.total?.toLocaleString()} queued | ${blStats.submitted?.toLocaleString()} submitted`);
    }

    return lines;
}

function reportAnalytics(db) {
    const lines = ['📈 <b>ANALYTICS</b>'];

    // GA4 - data goes to Google Sheets via analytics-worker
    // Check hourly_metrics for google_ads data as proxy
    const adsLast = q1(db, `SELECT MAX(recorded_at) as ts FROM hourly_metrics WHERE source = 'google_ads'`);
    lines.push(`  📊 Ads data: ${adsLast?.ts ? minutesAgo(adsLast.ts) : 'never'}`);

    // Funnel
    const funnelLast = q1(db, `SELECT MAX(audit_date) as ts FROM conversion_funnel_snapshots`);
    lines.push(`  🎯 Funnel: ${funnelLast?.ts ? minutesAgo(funnelLast.ts) : 'never'}`);

    // Hourly metrics (all sources)
    const hourlyLast = q1(db, `SELECT MAX(recorded_at) as ts FROM hourly_metrics`);
    lines.push(`  ⏰ Hourly metrics: ${hourlyLast?.ts ? minutesAgo(hourlyLast.ts) : 'never'}`);

    // Data stale alerts
    const staleAlerts = q1(db, `SELECT COUNT(*) as cnt FROM cns_alerts WHERE type LIKE '%stale%' AND resolved = 0`);
    if (staleAlerts) lines.push(`  ⚠️ Stale alerts: ${staleAlerts.cnt}`);

    return lines;
}

function reportOutbound(db) {
    const lines = ['📧 <b>OUTBOUND</b>'];

    // Campaign status
    const campaigns = q1(db, `SELECT COUNT(*) as cnt, MAX(created_at) as last FROM outbound_campaigns WHERE status = 'active'`);
    if (campaigns) {
        lines.push(`  📋 Active campaigns: ${campaigns.cnt || 0} | Last: ${minutesAgo(campaigns.last)}`);
    }

    // Prospect database
    const prospects = q1(db, `SELECT COUNT(*) as cnt FROM scraped_prospects`);
    if (prospects) {
        lines.push(`  👥 Prospects: ${prospects.cnt?.toLocaleString()} total`);
    }

    // Campaign targets
    const targets = q1(db, `SELECT COUNT(*) as cnt FROM outbound_campaign_targets WHERE status = 'queued'`);
    if (targets) {
        lines.push(`  📬 Queued targets: ${targets.cnt}`);
    }

    // Daily analytics
    const daily = q1(db, `SELECT * FROM outbound_daily_analytics ORDER BY report_date DESC LIMIT 1`);
    if (daily) {
        lines.push(`  ✅ Last run: ${daily.report_date} | Emails: ${daily.emails_sent || 0} | Sent: ${daily.whatsapp_sent || 0}`);
    } else {
        lines.push(`  ❌ No recent runs`);
    }

    return lines;
}

function reportBriefing(db) {
    const lines = ['📅 <b>BRIEFING</b>'];

    // Morning/Evening brief from briefing_dispatch_audit
    const morning = q1(db, `SELECT MAX(created_at) as ts FROM briefing_dispatch_audit WHERE brief_key LIKE '%morning%' ORDER BY created_at DESC LIMIT 1`);
    const evening = q1(db, `SELECT MAX(created_at) as ts FROM briefing_dispatch_audit WHERE brief_key LIKE '%evening%' ORDER BY created_at DESC LIMIT 1`);
    lines.push(`  🌅 Last AM briefing: ${morning?.ts ? minutesAgo(morning.ts) : 'never'}`);
    lines.push(`  🌆 Last PM briefing: ${evening?.ts ? minutesAgo(evening.ts) : 'never'}`);

    // Pending approvals
    const approvals = q1(db, `SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE status = 'pending'`);
    if (approvals) lines.push(`  ⏳ Pending approvals: ${approvals.cnt}`);

    return lines;
}

function reportReporting(db) {
    const lines = ['📄 <b>REPORTING</b>'];

    // Weekly reports
    const weekly = q1(db, `SELECT MAX(generated_at) as ts FROM weekly_reports`);
    lines.push(`  📊 Weekly report: ${weekly?.ts ? minutesAgo(weekly.ts) : 'never'}`);

    // Monthly reports
    const monthly = q1(db, `SELECT MAX(generated_at) as ts FROM monthly_reports`);
    lines.push(`  📝 Monthly report: ${monthly?.ts ? minutesAgo(monthly.ts) : 'never'}`);

    // PDF generation
    const pdfs = q(db, `SELECT * FROM pdf_reports ORDER BY created_at DESC LIMIT 3`);
    if (pdfs.length > 0) {
        lines.push(`  📁 Recent PDFs:`);
        pdfs.slice(0, 2).forEach(p => {
            lines.push(`     - ${path.basename(p.file_path || 'unknown')} (${minutesAgo(p.created_at)})`);
        });
    }

    return lines;
}

function reportAILearning(db) {
    const lines = ['🤖 <b>AI LEARNING</b>'];

    // Pattern bank
    const patterns = q1(db, `SELECT COUNT(*) as cnt FROM strategy_patterns`);
    if (patterns) lines.push(`  🧠 Patterns: ${patterns.cnt}`);

    // Playbooks
    const playbooks = q1(db, `SELECT COUNT(*) as cnt FROM playbook_bank`);
    if (playbooks) lines.push(`  📖 Playbooks: ${playbooks.cnt}`);

    // Last completed learning job
    const lastLearn = q1(db, `SELECT MAX(started_at) as ts FROM ai_learning_jobs WHERE status = 'completed'`);
    lines.push(`  📚 Last completed: ${lastLearn?.ts ? minutesAgo(lastLearn.ts) : 'never'}`);

    // Check memory files directly (memory-indexer writes to files)
    const fs = require('fs');
    const memDir = '/root/.openclaw/workspace/memory/clients';
    let latestMemFile = null;
    if (fs.existsSync(memDir)) {
        const dirs = fs.readdirSync(memDir).filter(d => d.includes('_rag'));
        dirs.forEach(d => {
            const ragDir = path.join(memDir, d);
            const files = fs.readdirSync(ragDir).filter(f => f.endsWith('.md') || f.endsWith('.json'));
            files.forEach(f => {
                const stat = fs.statSync(path.join(ragDir, f));
                if (!latestMemFile || stat.mtime > latestMemFile.mtime) {
                    latestMemFile = { path: f, mtime: stat.mtime };
                }
            });
        });
    }
    lines.push(`  💾 Memory files: ${latestMemFile ? minutesAgo(latestMemFile.mtime) : 'no data'}`);

    return lines;
}

function reportSystem() {
    const lines = ['🔧 <b>SYSTEM</b>'];

    // Linux cron status from log
    const cronLogPath = path.join(LOG_DIR, 'agency-cron.log');
    let cronLastLine = 'N/A';
    if (fs.existsSync(cronLogPath)) {
        const content = fs.readFileSync(cronLogPath, 'utf8');
        const allLines = content.split('\n').filter(l => l.includes('Executor'));
        if (allLines.length > 0) {
            cronLastLine = allLines[allLines.length - 1].substring(0, 50);
        }
    }
    lines.push(`  ⏱ Cron log: ${cronLastLine}`);

    // Database size
    const dbStat = fs.statSync(DB_PATH);
    const dbSizeMB = (dbStat.size / 1024 / 1024).toFixed(1);
    lines.push(`  💽 Database: ${dbSizeMB} MB`);

    // PM2 status
    const pm2Out = require('child_process').execSync('pm2 jlist 2>/dev/null || echo "[]"', { encoding: 'utf8' });
    try {
        const pm2List = JSON.parse(pm2Out);
        const running = pm2List.filter(p => p.pm2_env?.status === 'online').length;
        lines.push(`  🟢 PM2: ${running}/${pm2List.length} processes online`);
    } catch (e) {
        lines.push(`  🟡 PM2: status unknown`);
    }

    return lines;
}

function reportCredentials(db) {
    const lines = ['🔐 <b>CREDENTIALS</b>'];

    const creds = q(db, `SELECT key, is_valid, error, DATE(checked_at) as checked FROM credential_status ORDER BY checked_at DESC`);
    if (creds.length === 0) {
        lines.push('  ❌ No credentials tracked');
    } else {
        creds.slice(0, 5).forEach(c => {
            const icon = c.is_valid ? '✅' : '❌';
            const name = c.key.replace(/_/g, ' ').substring(0, 25);
            lines.push(`  ${icon} ${name}: ${c.is_valid ? 'valid' : c.error?.substring(0, 30) || 'invalid'}`);
        });
    }

    return lines;
}

function reportWorkers(db) {
    const lines = ['👷 <b>WORKERS</b>'];

    const workers = q(db, `SELECT worker_name, status, consecutive_failures, last_run FROM worker_status ORDER BY last_run DESC LIMIT 10`);
    if (workers.length === 0) {
        lines.push('  ❌ No worker data');
    } else {
        workers.forEach(w => {
            const icon = w.consecutive_failures > 2 ? '🔴' : w.consecutive_failures > 0 ? '🟡' : '✅';
            lines.push(`  ${icon} ${w.worker_name.substring(0, 25)}: ${w.status} (${minutesAgo(w.last_run)})`);
        });
    }

    // Alerts
    const alerts = q1(db, `SELECT COUNT(*) as cnt FROM cns_alerts WHERE resolved = 0`);
    if (alerts) lines.push(`  🚨 Open alerts: ${alerts.cnt}`);

    return lines;
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
    console.log('🏥 System Health Report starting...');

    const db = getDb();
    let report = [];

    report.push('═══════════════════════════════════════');
    report.push('🏥 <b>AGENCY OS SYSTEM HEALTH REPORT</b>');
    report.push(`🕐 ${new Date().toISOString()}`);
    report.push('═══════════════════════════════════════');
    report.push('');

    // Division reports
    try {
        report.push(...reportGoogleAds(db));
    } catch (e) { report.push(`  ❌ Google Ads: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportSEO(db));
    } catch (e) { report.push(`  ❌ SEO: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportAnalytics(db));
    } catch (e) { report.push(`  ❌ Analytics: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportOutbound(db));
    } catch (e) { report.push(`  ❌ Outbound: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportBriefing(db));
    } catch (e) { report.push(`  ❌ Briefing: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportReporting(db));
    } catch (e) { report.push(`  ❌ Reporting: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportAILearning(db));
    } catch (e) { report.push(`  ❌ AI Learning: ${e.message}`); }
    report.push('');

    // System reports
    try {
        report.push(...reportSystem());
    } catch (e) { report.push(`  ❌ System: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportCredentials(db));
    } catch (e) { report.push(`  ❌ Credentials: ${e.message}`); }
    report.push('');

    try {
        report.push(...reportWorkers(db));
    } catch (e) { report.push(`  ❌ Workers: ${e.message}`); }

    db.close();

    report.push('');
    report.push('═══════════════════════════════════════');
    report.push('🛡️ <b>OpenClaw Guardian</b> — Data Mentahan');
    report.push('═══════════════════════════════════════');

    const message = report.join('\n');
    console.log(message);

    // Send to Telegram
    const sent = await sendTelegram(message);
    if (sent) {
        console.log('\n✅ Report sent to Telegram');
    } else {
        console.log('\n❌ Failed to send Telegram');
    }

    return sent;
}

main().then(async (success) => {
    await updateWorkerStatus('system-health-report', success ? 'success' : 'warning').catch(() => {});
    process.exit(success ? 0 : 1);
}).catch(async (e) => {
    await updateWorkerStatus('system-health-report', 'error', e.message).catch(() => {});
    console.error('Fatal:', e);
    process.exit(1);
});