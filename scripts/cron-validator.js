#!/usr/bin/env node
'use strict';

/**
 * CRON VALIDATOR — Controller for all Cron Jobs
 * 
 * Purpose: Monitor semua cron agar berjalan real
 * - Cek every 15 menit via linux cron
 * - Alert ke Telegram jika cron tidak jalan
 * - Auto-fix jika bisa, eskalasi jika tidak
 * 
 * Run: node scripts/cron-validator.js
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const CRON_FILE = '/etc/cron.d/agency-os';
const LOG_DIR = '/root/.openclaw/workspace/logs';
const TELEGRAM_CHAT_ID = '1474849212';

// ─── LOAD ALERT SYSTEM ─────────────────────────────────────────────────────────
let sendAlert;
try {
    const alert = require('./middleware/alert');
    sendAlert = (msg) => alert.sendAlertToChat(TELEGRAM_CHAT_ID, msg).catch(() => {});
} catch(e) {
    sendAlert = (msg) => console.log('[ALERT]', msg);
}

// ─── PARSE LINUX CRON TABLE ───────────────────────────────────────────────────
function parseLinuxCron() {
    const content = fs.readFileSync(CRON_FILE, 'utf8');
    const crons = [];
    
    content.split('\n').forEach(line => {
        line = line.trim();
        if (!line || line.startsWith('#')) return;
        
        // Match: schedule + command
        const match = line.match(/^([^#]+?)\s+root\s+(.+?)(?:\s+>>\s+|\s*$)/);
        if (match) {
            const schedule = match[1];
            const command = match[2].trim();
            const logFile = line.match(/>>\s+(.+?)(?:\s+2>|\s+$)/)?.[1] || null;
            
            crons.push({ schedule, command, logFile, source: 'linux' });
        }
    });
    
    return crons;
}

// ─── CRON LABEL FROM COMMAND ──────────────────────────────────────────────────
function getCronLabel(command) {
    if (command.includes('keyword-intelligence')) return 'keyword-intelligence';
    if (command.includes('google-ads-winning-engine')) return 'google-ads-winning-engine';
    if (command.includes('zero-cpc-keyword-miner')) return 'zero-cpc-keyword-miner';
    if (command.includes('dayparting-optimizer')) return 'dayparting-optimizer';
    if (command.includes('dayparting-precision')) return 'dayparting-precision';
    if (command.includes('location-optimizer')) return 'location-optimizer';
    if (command.includes('device-optimizer')) return 'device-optimizer';
    if (command.includes('extract-campaign-dna')) return 'extract-campaign-dna';
    if (command.includes('google-ads-pattern')) return 'google-ads-pattern-analyzer';
    if (command.includes('ads-monitor') || command.includes('executor.js ads')) return 'ads-patrol';
    if (command.includes('negative-keyword-learner')) return 'negative-keyword-learner';
    if (command.includes('negative-keyword-daily-report')) return 'negative-keyword-daily-report';
    if (command.includes('analytics-worker') || command.includes('analytics-daily')) return 'analytics-worker';
    if (command.includes('gsc-submission') || command.includes('executor.js gsc')) return 'gsc-submission';
    if (command.includes('seo --live') || command.includes('executor.js seo')) return 'seo-writer';
    if (command.includes('meta-ads') || command.includes('meta-daily')) return 'meta-ads';
    if (command.includes('backlink')) return 'backlink';
    if (command.includes('outbound')) return 'outbound';
    if (command.includes('executor.js')) return command.split('executor.js')[1]?.trim() || 'executor';
    return path.basename(command.replace(/.*scripts\//, '').split(' ')[0], '.js');
}

// ─── CHECK LAST RUN FROM LOG ───────────────────────────────────────────────────
function getLastRunTime(logFile) {
    if (!logFile) return null;
    
    try {
        const fullPath = logFile.startsWith('/') ? logFile : path.join(LOG_DIR, logFile);
        if (!fs.existsSync(fullPath)) return { exists: false, age: null };
        
        const stat = fs.statSync(fullPath);
        const ageMs = Date.now() - stat.mtimeMs;
        return { exists: true, age: ageMs, mtime: stat.mtime };
    } catch(e) {
        return { exists: false, age: null, error: e.message };
    }
}

// ─── GET CRON SCHEDULE DETAILS ────────────────────────────────────────────────
function parseSchedule(schedule) {
    const parts = schedule.trim().split(/\s+/);
    if (parts.length < 5) return schedule;
    
    const [min, hour, dom, mon, dow] = parts;
    
    // Every X hours
    if (min !== '*' && hour.includes('*/')) {
        const interval = hour.split('*/')[1];
        return `every ${interval}h (at min ${min})`;
    }
    
    // Daily at specific hour
    if (dom === '*' && mon === '*' && dow === '*') {
        return `daily at ${hour}:${min.padStart(2, '0')}`;
    }
    
    // Weekly (specific day)
    if (dow !== '*' && dow !== '0' && dow !== '7') {
        const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const day = days[parseInt(dow)] || dow;
        return `weekly ${day} at ${hour}:${min.padStart(2, '0')}`;
    }
    
    // Monday specific
    if (dow === '1' || dow === 'Mon') {
        return `Mon at ${hour}:${min.padStart(2, '0')}`;
    }
    
    // Every X minutes
    if (min.includes('*/')) {
        return `every ${min.split('*/')[1]}min`;
    }
    
    return schedule;
}

// ─── CHECK DB FOR LAST RUN ─────────────────────────────────────────────────────
function checkDbLastRun(cronLabel) {
    try {
        const { execSync: _exec } = require('child_process');
        const db = '/root/.openclaw/workspace/agency.db';
        
        // Check worker_status for executor jobs
        const result = require('child_process').execSync(
            `sqlite3 ${db} "SELECT worker_name, status, last_run, last_success, consecutive_failures FROM worker_status WHERE worker_name LIKE '%${cronLabel}%' LIMIT 1" 2>/dev/null`,
            { encoding: 'utf8' }
        );
        
        if (result.trim()) {
            const [worker_name, status, last_run, last_success, consecutive_failures] = result.trim().split('|');
            return {
                worker_name,
                status,
                last_run: last_run || null,
                last_success: last_success || null,
                failures: parseInt(consecutive_failures) || 0
            };
        }
    } catch(e) {
        // Ignore
    }
    return null;
}

// ─── BUILD REPORT ──────────────────────────────────────────────────────────────
function buildReport() {
    const crons = parseLinuxCron();
    const now = new Date();
    
    const report = {
        timestamp: now.toISOString(),
        total: crons.length,
        healthy: 0,
        stale: 0,
        missing: 0,
        alerts: []
    };
    
    console.log('\n========================================');
    console.log('   CRON VALIDATOR REPORT');
    console.log('========================================');
    console.log(`Waktu: ${now.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`);
    console.log(`Total Cron Jobs: ${crons.length}\n`);
    
    crons.forEach((cron, i) => {
        const label = getCronLabel(cron.command);
        const schedule = parseSchedule(cron.schedule);
        const logCheck = getLastRunTime(cron.logFile);
        const dbCheck = checkDbLastRun(label);
        
        let status = '✅';
        let statusDetail = '';
        let isStale = false;
        
        // Check log age
        if (logCheck && logCheck.exists && logCheck.age !== null) {
            const ageHours = logCheck.age / (1000 * 60 * 60);
            
            // Stale threshold by frequency
            let staleThreshold = 36; // default 36h
            
            if (schedule.includes('every') && schedule.includes('h') && !schedule.includes('min')) {
                // Every X hours - threshold is 3x interval, min 30min
                const intervalHours = parseInt(schedule.match(/every (\d+)h/)?.[1] || '24');
                staleThreshold = Math.max(intervalHours * 3, 0.5);
            } else if (schedule.includes('every') && schedule.includes('min')) {
                staleThreshold = 0.5; // 30min for frequent crons
            } else if (schedule.includes('daily') || schedule.includes('at *:')) {
                staleThreshold = 28; // daily → 28h stale
            } else if (schedule.includes('Mon at') || schedule.includes('weekly')) {
                staleThreshold = 170; // weekly → ~7 days + buffer
            } else {
                staleThreshold = 36;
            }
            
            if (ageHours > staleThreshold) {
                status = '🔴';
                isStale = true;
                statusDetail = `STALE (${Math.round(ageHours)}h old, threshold: ${staleThreshold}h)`;
                report.alerts.push({
                    label,
                    cron: cron.command,
                    schedule,
                    issue: `Log stale: ${Math.round(ageHours)}h old`,
                    severity: 'critical'
                });
                report.stale++;
            } else {
                report.healthy++;
                statusDetail = `OK (log: ${Math.round(ageHours * 60)}min old)`;
            }
        } else if (!logCheck?.exists) {
            status = '⚠️';
            statusDetail = 'NO LOG FILE';
            report.missing++;
        } else {
            report.healthy++;
            statusDetail = 'OK (no log check)';
        }
        
        // DB failure check
        if (dbCheck && dbCheck.failures > 2) {
            status = '🔴';
            statusDetail += ` | FAILURES: ${dbCheck.failures}`;
            report.alerts.push({
                label,
                cron: cron.command,
                schedule,
                issue: `${dbCheck.failures} consecutive failures`,
                severity: 'critical'
            });
        }
        
        console.log(`${status} [${i+1}] ${label}`);
        console.log(`   Schedule: ${schedule}`);
        console.log(`   Status: ${statusDetail}`);
        if (dbCheck) {
            console.log(`   DB: ${dbCheck.status} | failures: ${dbCheck.failures}`);
        }
        console.log('');
    });
    
    console.log('----------------------------------------');
    console.log(`✅ HEALTHY: ${report.healthy} | 🔴 STALE: ${report.stale} | ⚠️ MISSING: ${report.missing}`);
    console.log('========================================\n');
    
    return report;
}

// ─── SEND ALERT TO TELEGRAM ────────────────────────────────────────────────────
async function sendAlertReport(report) {
    if (report.alerts.length === 0) {
        await sendAlert(`✅ Cron Validator: All ${report.total} cron jobs healthy\n${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`);
        return;
    }
    
    const lines = [
        `🔴 CRON VALIDATOR ALERT`,
        `${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`,
        '',
        `Total: ${report.total} | 🔴 Stale: ${report.stale} | ⚠️ Missing: ${report.missing}`,
        ''
    ];
    
    report.alerts.slice(0, 10).forEach((alert, i) => {
        lines.push(`[${i+1}] ${alert.label}`);
        lines.push(`   ${alert.issue}`);
    });
    
    if (report.alerts.length > 10) {
        lines.push(`... +${report.alerts.length - 10} more alerts`);
    }
    
    lines.push('');
    lines.push('— Tim Beriklan Agency');
    
    await sendAlert(lines.join('\n'));
}

// ─── MANUAL TRIGGER ───────────────────────────────────────────────────────────
async function manualTrigger(cronLabel) {
    console.log(`\n[METHOD] Manual trigger for: ${cronLabel}`);
    
    const cronMap = {
        'keyword-intelligence': 'node scripts/keyword-intelligence.js',
        'google-ads-winning-engine': 'node scripts/google-ads-winning-engine.js',
        'zero-cpc-keyword-miner': 'node scripts/zero-cpc-keyword-miner.js',
        'dayparting-optimizer': 'node scripts/dayparting-optimizer.js',
        'dayparting-precision': 'node scripts/dayparting-precision.js',
        'location-optimizer': 'node scripts/location-optimizer.js',
        'device-optimizer': 'node scripts/device-optimizer.js',
        'extract-campaign-dna': 'node scripts/extract-campaign-dna.js',
        'google-ads-pattern-analyzer': 'node scripts/google-ads-pattern-analyzer.js',
        'negative-keyword-learner': 'node scripts/negative-keyword-learner.js',
        'negative-keyword-daily-report': 'node scripts/negative-keyword-daily-report.js',
        'analytics-worker': 'node scripts/analytics-worker.js',
        'gsc-submission': 'node scripts/gsc-submission.js',
        'seo-writer': 'node scripts/executor.js seo --live',
        'meta-ads': 'node scripts/executor.js meta-ads',
        'ads-patrol': 'node scripts/ads-monitor.js patrol',
        'backlink': 'node scripts/executor.js backlink',
        'outbound': 'node scripts/outbound/orchestrator.js --all-clients'
    };
    
    const command = cronMap[cronLabel];
    if (!command) {
        console.log(`Unknown cron label: ${cronLabel}`);
        console.log('Available:', Object.keys(cronMap).join(', '));
        return;
    }
    
    console.log(`Running: ${command}`);
    
    const { execSync: exec } = require('child_process');
    try {
        const result = exec(command, { 
            cwd: '/root/.openclaw/workspace',
            timeout: 120000,
            encoding: 'utf8'
        });
        console.log('Result:', result.slice(-200));
        return { ok: true, output: result.slice(-500) };
    } catch(e) {
        console.error('Error:', e.message);
        return { ok: false, error: e.message };
    }
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
    const args = process.argv.slice(2);
    
    if (args.includes('--help') || args.includes('-h')) {
        console.log(`
CRON VALIDATOR

Usage:
  node scripts/cron-validator.js           # Full report
  node scripts/cron-validator.js --report  # Report only
  node scripts/cron-validator.js --trigger <cron-label>  # Manual trigger
  node scripts/cron-validator.js --list   # List all crons

Examples:
  node scripts/cron-validator.js --report
  node scripts/cron-validator.js --trigger keyword-intelligence
  node scripts/cron-validator.js --trigger seo-writer
`);
        return;
    }
    
    if (args.includes('--list')) {
        const crons = parseLinuxCron();
        console.log('\n=== ALL CRON JOBS ===\n');
        crons.forEach((cron, i) => {
            console.log(`[${i+1}] ${getCronLabel(cron.command)}`);
            console.log(`   ${cron.schedule} → ${cron.command}`);
        });
        return;
    }
    
    if (args.includes('--trigger')) {
        const idx = args.indexOf('--trigger');
        const cronLabel = args[idx + 1];
        if (!cronLabel) {
            console.log('--trigger requires a cron label');
            return;
        }
        await manualTrigger(cronLabel);
        return;
    }
    
    // Default: full report
    const report = buildReport();
    await sendAlertReport(report);
    
    // Exit with error if alerts
    if (report.stale > 0 || report.missing > 0) {
        process.exit(1);
    }
}

main().catch(e => {
    console.error('Validator error:', e.message);
    process.exit(1);
});
