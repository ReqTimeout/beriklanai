#!/usr/bin/env node
// scripts/agency-os-watchdog.js
// PM2 Watchdog: Auto-restart agency-os/agency-web + Cron health monitor
// Runs as standalone PM2 process for resilience

const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

// Phase 2 slice 6 — workers migration: use shared structured logger
const { createLogger } = require(path.join(WORKSPACE, 'backend/shared/logger/worker'));

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const LOG_FILE = '/root/logs/agency-watchdog.log';
const LOCK_FILE = '/tmp/agency-watchdog.lock';

const CRITICAL_PROCESSES = ['agency-os', 'agency-web'];
const STALE_THRESHOLD_HOURS = 2;
const CRON_CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

// Restart cooldown to prevent rapid crash loops (in ms)
const RESTART_COOLDOWN_MS = 60 * 1000; // 1 minute minimum between restarts
const _lastRestartTime = new Map();

// Dual-write: file (legacy) + structured (Phase 2 slice 6)
const log = createLogger({ name: 'agency-os-watchdog', file: LOG_FILE });

function execCmd(cmd, timeout = 30000) {
    return new Promise((resolve) => {
        exec(cmd, { timeout, cwd: WORKSPACE }, (err, stdout, stderr) => {
            resolve({ err, stdout: stdout?.trim() || '', stderr: stderr?.trim() || '' });
        });
    });
}

function acquireLock() {
    if (fs.existsSync(LOCK_FILE)) {
        const pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim());
        try {
            process.kill(pid, 0);
            if (pid !== process.pid) {
                log(`ERROR: Lock exists with PID ${pid}, another watchdog is running`);
                process.exit(1);
            }
        } catch (e) {
            log(`Stale lock found, overwriting`);
        }
    }
    fs.writeFileSync(LOCK_FILE, String(process.pid));
}

function releaseLock() {
    try { fs.unlinkSync(LOCK_FILE); } catch (e) {}
}

// ─── PM2 Process Monitoring ───────────────────────────────────────────────────

async function checkPM2Process(name) {
    const { stdout } = await execCmd(`pm2 jlist 2>/dev/null || echo "[]"`);
    try {
        const processes = JSON.parse(stdout || '[]');
        const proc = processes.find(p => p.name === name);
        if (!proc) return { name, status: 'NOT_FOUND', pm2_err: true };
        return {
            name,
            status: proc.pm2_env?.status || 'unknown',
            uptime: proc.pm2_env?.pm_uptime ? Date.now() - proc.pm2_env.pm_uptime : 0,
            restarts: proc.pm2_env?.restart_time || 0,
            memory: proc.monit?.memory || 0,
            cpu: proc.monit?.cpu || 0,
            pid: proc.pid
        };
    } catch (e) {
        return { name, status: 'PARSE_ERROR', error: e.message };
    }
}

async function restartPM2Process(name) {
    // Check cooldown to prevent rapid crash loops
    const lastRestart = _lastRestartTime.get(name) || 0;
    const now = Date.now();
    if (now - lastRestart < RESTART_COOLDOWN_MS) {
        const waitMs = RESTART_COOLDOWN_MS - (now - lastRestart);
        log(`COOLDOWN: ${name} must wait ${Math.round(waitMs/1000)}s before next restart (recent restart detected)`);
        await new Promise(resolve => setTimeout(resolve, waitMs));
    }

    log(`RESTARTING ${name}...`);
    const { err, stdout } = await execCmd(`pm2 restart ${name} 2>&1`);
    _lastRestartTime.set(name, Date.now());

    if (err) {
        log(`ERROR: Failed to restart ${name}: ${stdout}`);
        return false;
    }
    log(`SUCCESS: ${name} restarted`);
    return true;
}

async function startPM2Process(name) {
    log(`STARTING ${name}...`);
    const { err, stdout } = await execCmd(`pm2 start ${name} 2>&1`);
    if (err) {
        log(`ERROR: Failed to start ${name}: ${stdout}`);
        return false;
    }
    log(`SUCCESS: ${name} started`);
    return true;
}

async function monitorPM2Processes() {
    const results = [];
    const now = Date.now();

    for (const name of CRITICAL_PROCESSES) {
        const info = await checkPM2Process(name);
        results.push(info);

        // Check for rapid restart loops (more than 3 restarts in 5 minutes)
        const recentRestarts = info.restarts || 0;
        const lastRestartTs = _lastRestartTime.get(name) || 0;
        const recentWindow = 5 * 60 * 1000; // 5 minutes

        if (info.status === 'stopped' || info.status === 'errored' || info.status === 'not_found') {
            // Alert if process keeps crashing repeatedly
            if (recentWindow && (now - lastRestartTs) < recentWindow && recentRestarts > 3) {
                log(`CRITICAL: ${name} crash loop detected (${recentRestarts} restarts in 5min)! Manual intervention needed.`);
                // Send alert before restart
                await sendAlert('URGENT', `${name} CRASH LOOP`, `Process restarting rapidly - ${recentRestarts} restarts in 5 min. Check logs.`);
            }
            log(`ALERT: ${name} is ${info.status}!`);
            await restartPM2Process(name);
        } else if (info.status === 'online') {
            if (info.uptime > 0 && info.uptime < 60000) {
                log(`INFO: ${name} just restarted (uptime: ${Math.round(info.uptime/1000)}s, restarts: ${info.restarts})`);
            }
        }
    }
    return results;
}

// ─── OpenClaw Cron Health Monitoring ─────────────────────────────────────────

async function checkOpenClawCronHealth() {
    try {
        const { execSync } = require('child_process');
        const out = execSync('openclaw cron list --all --json 2>/dev/null', {
            timeout: 60000,
            cwd: WORKSPACE,
            stdio: ['ignore', 'pipe', 'ignore']
        });
        
        const data = JSON.parse(out.toString().trim());
        const jobs = data.jobs || [];
        const now = Date.now();
        const STALE_HOURS = 4;
        
        const LEGIT_IDLE = ['weekly', 'monthly', 'report-monthly', 'competitor-research', 
                           'seo-competitor', 'portfolio-weekly-summary', 'analytics-weekly',
                           'report-weekly', 'ads-weekly-strategy', 'skill-compliance-audit',
                           'skill-portfolio-strategy', 'google-ads-pattern-analyzer-weekly',
                           'briefing-orchestrator-pm-retry', 'briefing-orchestrator-am-retry',
                           'meta-weekly-insight', 'ads-weekly-insight'];
        
        const stale = jobs.filter(j => {
            if (!j.state) return false;
            const name = j.name.toLowerCase();
            if (LEGIT_IDLE.some(idle => name.includes(idle))) return false;
            
            if (!j.state.lastRunAtMs) return j.enabled !== false;
            
            const lastRun = j.state.lastRunAtMs;
            const nextRun = j.state.nextRunAtMs;
            const hoursSinceRun = (now - lastRun) / (1000 * 60 * 60);
            const hoursUntilNext = nextRun ? (nextRun - now) / (1000 * 60 * 60) : 0;
            
            return hoursSinceRun > STALE_HOURS && hoursUntilNext <= 0;
        });
        
        return {
            total: jobs.length,
            stale: stale.length,
            jobs: stale.slice(0, 10).map(j => ({
                name: j.name,
                lastRun: j.state.lastRunAtMs ? new Date(j.state.lastRunAtMs).toISOString() : 'never',
                lastStatus: j.state.lastStatus || 'unknown',
                consecutiveErrors: j.state.consecutiveErrors || 0,
                nextRun: j.state.nextRunAtMs ? new Date(j.state.nextRunAtMs).toISOString() : 'none'
            }))
        };
    } catch (e) {
        return { error: e.message };
    }
}

async function getCronJobStatus() {
    const { stdout } = await execCmd(
        `openclaw cron list --all 2>/dev/null | head -30`, 30000
    );
    return stdout;
}

async function healCronJob(jobName) {
    log(`Attempting to heal cron job: ${jobName}`);
    const { err, stdout } = await execCmd(
        `openclaw cron run "${jobName}" 2>&1`, 60000
    );
    if (err) {
        log(`WARN: Could not trigger ${jobName}: ${stdout.substring(0, 100)}`);
        return false;
    }
    log(`INFO: Triggered run for ${jobName}`);
    return true;
}

async function checkAndHealCrons() {
    const health = await checkOpenClawCronHealth();
    
    if (health.error) {
        log(`WARN: Cannot check cron health: ${health.error}`);
        return;
    }
    
    log(`Cron Health: ${health.total} total jobs, ${health.stale} stale`);
    
    if (health.stale > 0 && health.jobs && health.jobs.length > 0) {
        const staleNames = health.jobs.map(j => j.name).join(', ');
        log(`STALE JOBS: ${staleNames}`);
        
        // Alert if too many jobs are stale
        if (health.stale > 10) {
            await sendAlert('WARNING', 'Many Stale Cron Jobs', 
                `${health.stale} of ${health.total} cron jobs are stale.\n\nJobs: ${staleNames}\n\nCheck OpenClaw cron status.`);
        }
    }
}

// ─── Database Health Check ─────────────────────────────────────────────────────

async function checkDatabaseHealth() {
    return new Promise((resolve) => {
        const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY, (err) => {
            if (err) {
                resolve({ ok: false, error: err.message });
                return;
            }
            db.get('SELECT COUNT(*) as cnt FROM clients', (err, row) => {
                db.close();
                if (err) {
                    resolve({ ok: false, error: err.message });
                } else {
                    resolve({ ok: true, clients: row.cnt });
                }
            });
        });
    });
}

// ─── Telegram Alert ────────────────────────────────────────────────────────────

async function sendAlert(type, title, message) {
    const { TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID } = process.env;
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_OWNER_ID) return;
    
    const text = `🔔 *${title}*\n${message}`;
    try {
        await execCmd(
            `curl -s -X POST https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage \
            -d "chat_id=${TELEGRAM_OWNER_ID}" \
            -d "text=${encodeURIComponent(text)}" \
            -d "parse_mode=Markdown" 2>&1`, 10000
        );
    } catch (e) {
        log(`Telegram alert failed: ${e.message}`);
    }
}

// ─── Main Loop ────────────────────────────────────────────────────────────────

async function runWatchdogCycle() {
    log('=== Watchdog Cycle Started ===');
    
    try {
        // 1. PM2 Process Health
        const pm2Results = await monitorPM2Processes();
        log(`PM2 Check: ${pm2Results.map(r => `${r.name}:${r.status}`).join(', ')}`);
        
        const pm2Issues = pm2Results.filter(r => 
            r.status === 'errored' || r.status === 'stopped' || r.status === 'NOT_FOUND'
        );
        
        if (pm2Issues.length > 0) {
            const msg = pm2Issues.map(r => `• ${r.name}: ${r.status}`).join('\n');
            log(`PM2 ISSUES: ${msg}`);
            await sendAlert('URGENT', 'PM2 Process Down', msg);
        }
    } catch (e) {
        log(`ERROR in PM2 check: ${e.message}`);
    }
    
    try {
        // 2. Cron Health Check
        log('Checking cron health...');
        await checkAndHealCrons();
    } catch (e) {
        log(`ERROR in cron health check: ${e.message}`);
    }
    
    try {
        // 3. Database Health
        const dbHealth = await checkDatabaseHealth();
        if (!dbHealth.ok) {
            log(`DATABASE ERROR: ${dbHealth.error}`);
            await sendAlert('WARNING', 'Database Issue', dbHealth.error);
        }
    } catch (e) {
        log(`ERROR in DB health check: ${e.message}`);
    }
    
    log('=== Watchdog Cycle Complete ===');
}

// ─── Startup ──────────────────────────────────────────────────────────────────

async function main() {
    // Ensure log directory exists
    const logDir = path.dirname(LOG_FILE);
    if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, { recursive: true });
    }
    
    acquireLock();
    log('Agency OS Watchdog starting...');
    
    // Load env
    const envFile = path.join(WORKSPACE, '.env');
    if (fs.existsSync(envFile)) {
        const envContent = fs.readFileSync(envFile, 'utf8');
        envContent.split('\n').forEach(line => {
            const [key, ...vals] = line.split('=');
            if (key && vals.length > 0) {
                process.env[key.trim()] = vals.join('=').trim();
            }
        });
    }
    
    // Run immediately once
    await runWatchdogCycle();
    
    // Then run every 5 minutes
    setInterval(async () => {
        try {
            await runWatchdogCycle();
        } catch (e) {
            log(`ERROR in watchdog cycle: ${e.message}`);
        }
    }, CRON_CHECK_INTERVAL_MS);
    
    log('Watchdog running. Checking every 5 minutes.');
}

main().catch(e => {
    log(`FATAL: ${e.message}`);
    releaseLock();
    process.exit(1);
});

process.on('SIGTERM', () => {
    log('Received SIGTERM, shutting down...');
    releaseLock();
    process.exit(0);
});

process.on('SIGINT', () => {
    log('Received SIGINT, shutting down...');
    releaseLock();
    process.exit(0);
});
