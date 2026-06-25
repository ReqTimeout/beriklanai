#!/usr/bin/env node
'use strict';

/**
 * SYSTEM HEARTBEAT MONITOR
 * 
 * Tracks semua cron execution via heartbeat file
 * Sends Telegram alert jika cron MISSED schedule
 * 
 * Run: node scripts/system-heartbeat-monitor.js
 * Cron: every 15min * * * * root cd /root/.openclaw/workspace && /usr/bin/node scripts/system-heartbeat-monitor.js
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const LOG_DIR = '/root/.openclaw/workspace/logs';
const HEARTBEAT_FILE = path.join(LOG_DIR, 'cron-heartbeats.json');
const ALERT_HISTORY_FILE = path.join(LOG_DIR, 'heartbeat-alerts.json');
const DB = '/root/.openclaw/workspace/agency.db';

// Load alert module
let sendAlert;
try {
    const alert = require('./middleware/alert');
    sendAlert = (msg) => alert.sendAlertToChat('1474849212', msg).catch(() => {});
} catch(e) {
    sendAlert = (msg) => console.log('[ALERT]', msg);
}

// CRON SCHEDULE DEFINITIONS (minutes)
const CRON_SCHEDULES = {
    // Every 10 min
    'cns-watcher': { interval: 10, label: 'CNS Watcher' },
    'dashboard': { interval: 10, label: 'Dashboard Generator' },
    
    // Every 15 min
    'queue-processor': { interval: 15, label: 'Queue Processor' },
    'execute-approved': { interval: 15, label: 'Execute Approved' },
    'supervision-worker-health': { interval: 15, label: 'Worker Health' },
    
    // Every 30 min
    'meta-ads': { interval: 30, label: 'Meta Ads Patrol' },
    'notification-dispatcher': { interval: 30, label: 'Notification Dispatcher' },
    
    // Every hour
    'gsc': { interval: 60, label: 'GSC Hourly' },
    'hourly-metrics-collector': { interval: 60, label: 'Hourly Metrics' },
    'strategy-log-sync': { interval: 60, label: 'Strategy Log Sync' },
    'queue-escalation': { interval: 60, label: 'Queue Escalation' },
    'supervision-dead-letters': { interval: 60, label: 'Dead Letters' },
    
    // Every 2 hours
    'ads': { interval: 120, label: 'Google Ads Patrol' },
    'gsc-indexer': { interval: 120, label: 'GSC Indexer' },
    'strategist-action-runner': { interval: 120, label: 'Strategist Action' },
    
    // Every 3 hours
    'seo': { interval: 180, label: 'SEO Writer' },
    'supervision-data': { interval: 180, label: 'Data Supervision' },
    
    // Every 6 hours
    'keyword-intelligence': { interval: 360, label: 'Keyword Intelligence' },
    'google-ads-winning-engine': { interval: 360, label: 'Google Ads Winning Engine' },
    'analytics-daily': { interval: 360, label: 'Analytics Daily' },
    'backlink': { interval: 360, label: 'Backlink Processor' },
    'memory-indexer': { interval: 360, label: 'Memory Indexer' },
    'analytics-funnel': { interval: 360, label: 'Analytics Funnel' },
    'competitor-intelligence': { interval: 360, label: 'Competitor Intel' },
    'division-scoring': { interval: 360, label: 'Division Scoring' },
    'supervision-credential': { interval: 360, label: 'Credential Supervision' },
    'outbound-orchestrator': { interval: 360, label: 'Outbound Orchestrator' },
    
    // Every 12 hours
    'system-health-report': { interval: 720, label: 'System Health Report' },
    'zero-cpc-keyword-miner': { interval: 720, label: 'Zero-CPC Keyword Miner' },
    
    // Daily
    'supervision-daily-report': { interval: 1440, label: 'Daily Report' },
    'negative-keyword-learner': { interval: 1440, label: 'Negative Keyword Learner' },
    'negative-keyword-daily-report': { interval: 1440, label: 'Negative Keyword Daily Report' },
    'meta-daily-report': { interval: 1440, label: 'Meta Daily Report' },
    'meta-campaign-audit': { interval: 1440, label: 'Meta Campaign Audit' },
    'briefing-orchestrator-am': { interval: 1440, label: 'Briefing AM' },
    'budget-pacing': { interval: 1440, label: 'Budget Pacing' },
    'watchdog': { interval: 1440, label: 'Watchdog' },
    'briefing-orchestrator-pm': { interval: 1440, label: 'Briefing PM' },
    'ai-learning': { interval: 1440, label: 'AI Learning' },
    'service-sheets-sync': { interval: 1440, label: 'Service Sheets Sync' },
    'reconciliation-daily': { interval: 1440, label: 'Reconciliation' },
    'db-backup': { interval: 1440, label: 'DB Backup' },
    
    // Monday weekly
    'ads-weekly-insight': { interval: 10080, label: 'Ads Weekly Insight' },
    'extract-campaign-dna': { interval: 10080, label: 'Extract Campaign DNA' },
    'dayparting-optimizer': { interval: 10080, label: 'Dayparting Optimizer' },
    'dayparting-precision': { interval: 10080, label: 'Dayparting Precision' },
    'location-optimizer': { interval: 10080, label: 'Location Optimizer' },
    'device-optimizer': { interval: 10080, label: 'Device Optimizer' },
};

// Also check worker_status from DB
function getWorkerStatus() {
    try {
        const result = execSync(`sqlite3 "${DB}" "SELECT worker_name, status, last_run, consecutive_failures FROM worker_status WHERE status != 'success'" 2>/dev/null`, { encoding: 'utf8' });
        if (!result.trim()) return [];
        return result.trim().split('\n').map(line => {
            const [worker_name, status, last_run, consecutive_failures] = line.split('|');
            return { worker_name, status, last_run, consecutive_failures: parseInt(consecutive_failures) || 0 };
        });
    } catch(e) {
        return [];
    }
}

// Load heartbeat data
function loadHeartbeats() {
    try {
        if (fs.existsSync(HEARTBEAT_FILE)) {
            return JSON.parse(fs.readFileSync(HEARTBEAT_FILE, 'utf8'));
        }
    } catch(e) {}
    return {};
}

// Load alert history (prevent spam)
function loadAlertHistory() {
    try {
        if (fs.existsSync(ALERT_HISTORY_FILE)) {
            return JSON.parse(fs.readFileSync(ALERT_HISTORY_FILE, 'utf8'));
        }
    } catch(e) {}
    return { alerts: {}, resolved: [] };
}

// Save alert history
function saveAlertHistory(history) {
    try {
        fs.writeFileSync(ALERT_HISTORY_FILE, JSON.stringify(history, null, 2));
    } catch(e) {}
}

// Check if cron is stale
function checkCronHealth(scriptName, schedule) {
    const heartbeats = loadHeartbeats();
    const hb = heartbeats[scriptName];
    const now = Date.now();
    
    // Allow 20% buffer beyond interval
    const maxAge = schedule.interval * 60 * 1000 * 1.2;
    const minAge = schedule.interval * 60 * 1000 * 0.5; // Not run too soon either
    
    if (!hb) {
        return {
            status: '❌ NEVER_RUN',
            ageMinutes: null,
            detail: 'No heartbeat ever recorded'
        };
    }
    
    const lastRun = new Date(hb.lastRun).getTime();
    const ageMs = now - lastRun;
    const ageMinutes = ageMs / (60000);
    
    if (ageMs > maxAge) {
        return {
            status: '🔴 STALE',
            ageMinutes: Math.round(ageMinutes),
            detail: `${Math.round(ageMinutes)}min old (max: ${Math.round(maxAge/60000)}min)`
        };
    }
    
    if (ageMs < minAge && ageMinutes > 2) {
        return {
            status: '⚠️ TOO_SOON',
            ageMinutes: Math.round(ageMinutes),
            detail: `Ran ${Math.round(ageMinutes)}min ago, expected ${schedule.interval}min interval`
        };
    }
    
    return {
        status: '✅ OK',
        ageMinutes: Math.round(ageMinutes),
        detail: `Last ran ${Math.round(ageMinutes)}min ago`
    };
}

// Main check
async function runHealthCheck() {
    console.log('\n========================================');
    console.log('   SYSTEM HEARTBEAT MONITOR');
    console.log('========================================');
    console.log(`Waktu: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB\n`);
    
    const history = loadAlertHistory();
    const workerIssues = getWorkerStatus();
    const heartbeats = loadHeartbeats();
    
    const report = {
        timestamp: new Date().toISOString(),
        total: Object.keys(CRON_SCHEDULES).length,
        healthy: 0,
        stale: 0,
        neverRan: 0,
        workerIssues: workerIssues.length,
        alerts: []
    };
    
    let alertLines = [
        `🔴 SYSTEM HEARTBEAT ALERT`,
        `${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`,
        ''
    ];
    
    // Check each cron
    Object.entries(CRON_SCHEDULES).forEach(([scriptName, schedule], i) => {
        const health = checkCronHealth(scriptName, schedule);
        
        const icon = health.status === '✅ OK' ? '✅' : 
                    health.status === '🔴 STALE' ? '🔴' : 
                    health.status === '❌ NEVER_RUN' ? '❌' : '⚠️';
        
        console.log(`${icon} [${i+1}] ${schedule.label} (${scriptName})`);
        console.log(`   ${health.detail}`);
        
        if (health.status !== '✅ OK') {
            report.stale++;
            alertLines.push(`${icon} ${schedule.label}`);
            alertLines.push(`   ${health.detail}`);
            
            // Check if we already alerted recently (within 3 intervals)
            const alertKey = scriptName;
            const lastAlert = history.alerts[alertKey];
            const cooldown = schedule.interval * 3 * 60000;
            
            if (!lastAlert || (Date.now() - lastAlert) > cooldown) {
                report.alerts.push({ scriptName, schedule, health });
                history.alerts[alertKey] = Date.now();
            }
        } else {
            report.healthy++;
        }
    });
    
    // Worker status check
    if (workerIssues.length > 0) {
        console.log('\n⚠️ WORKER ISSUES:');
        alertLines.push('');
        alertLines.push('⚠️ WORKER ISSUES:');
        
        workerIssues.forEach(w => {
            console.log(`   ${w.worker_name}: ${w.status} (${w.consecutive_failures} failures)`);
            alertLines.push(`• ${w.worker_name}: ${w.status}`);
        });
    }
    
    console.log('\n----------------------------------------');
    console.log(`✅ HEALTHY: ${report.healthy} | 🔴 STALE: ${report.stale} | ❌ NEVER: ${report.neverRan} | ⚠️ WORKERS: ${report.workerIssues}`);
    console.log('========================================\n');
    
    // Send alert if there are new issues
    if (report.alerts.length > 0 || workerIssues.length > 0) {
        alertLines.push('');
        alertLines.push(`Total: ${report.total} | 🔴 Stale: ${report.stale} | ⚠️ Workers: ${report.workerIssues}`);
        alertLines.push('');
        alertLines.push('— Tim Beriklan Agency');
        
        await sendAlert(alertLines.join('\n'));
        saveAlertHistory(history);
    }
    
    return report;
}

// Add heartbeat for a script (called by scripts)
function addHeartbeat(scriptName) {
    const heartbeats = loadHeartbeats();
    heartbeats[scriptName] = {
        lastRun: new Date().toISOString(),
        pid: process.pid
    };
    fs.writeFileSync(HEARTBEAT_FILE, JSON.stringify(heartbeats, null, 2));
}

// CLI
if (require.main === module) {
    const args = process.argv.slice(2);
    
    if (args.includes('--add')) {
        const scriptName = args[args.indexOf('--add') + 1];
        if (scriptName) {
            addHeartbeat(scriptName);
            console.log(`[Heartbeat] Recorded: ${scriptName}`);
        } else {
            console.log('Usage: --add <script-name>');
        }
        return;
    }
    
    if (args.includes('--check')) {
        const scriptName = args[args.indexOf('--check') + 1];
        if (scriptName && CRON_SCHEDULES[scriptName]) {
            const health = checkCronHealth(scriptName, CRON_SCHEDULES[scriptName]);
            console.log(`${health.status} ${scriptName}: ${health.detail}`);
        } else {
            console.log('Usage: --check <script-name>');
            console.log('Available:', Object.keys(CRON_SCHEDULES).join(', '));
        }
        return;
    }
    
    if (args.includes('--list')) {
        const heartbeats = loadHeartbeats();
        console.log('\n=== HEARTBEAT STATUS ===\n');
        Object.entries(CRON_SCHEDULES).forEach(([scriptName, schedule]) => {
            const hb = heartbeats[scriptName];
            if (hb) {
                const age = Math.round((Date.now() - new Date(hb.lastRun).getTime()) / 60000);
                console.log(`✅ ${schedule.label}: ${age}min ago`);
            } else {
                console.log(`❌ ${schedule.label}: never run`);
            }
        });
        return;
    }
    
    // Default: run health check
    runHealthCheck().then(report => {
        if (report.stale > 0 || report.workerIssues > 0) {
            process.exit(1);
        }
    }).catch(e => {
        console.error('Error:', e.message);
        process.exit(1);
    });
}

module.exports = { addHeartbeat, checkCronHealth, runHealthCheck };
