/**
 * Cron Watcher with Telegram Alerts
 * Monitors all cron jobs dan notify OWNER ke Telegram jika ada issues
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const https = require('https');
const { getOwnerTelegramChatId } = require('../utils/runtime-targets');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = getOwnerTelegramChatId();
const TELEGRAM_API = 'https://api.telegram.org';

if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn('[Cron-Watcher] Missing TELEGRAM_BOT_TOKEN or owner chat id — alerts disabled');
}

// Database untuk track cron execution
function initCronMetricsTable() {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    db.run(`
        CREATE TABLE IF NOT EXISTS cron_metrics (
            id INTEGER PRIMARY KEY,
            job_name TEXT NOT NULL,
            last_run DATETIME,
            last_status TEXT,
            last_error TEXT,
            consecutive_failures INTEGER DEFAULT 0,
            alert_sent_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `, (err) => {
        if (err) console.error('[Cron-Watcher] Init error:', err);
        db.close();
    });
}

// Send Telegram notification
async function sendTelegramAlert(message) {
    if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) return;
    
    return new Promise((resolve) => {
        const url = `${TELEGRAM_API}/bot${TELEGRAM_TOKEN}/sendMessage`;
        const postData = JSON.stringify({
            chat_id: TELEGRAM_CHAT_ID,
            text: message,
            parse_mode: 'HTML'
        });

        const options = {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData)
            }
        };

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    console.log(`[Cron-Watcher] Telegram alert sent: ${result.ok ? 'OK' : 'FAILED'}`);
                    resolve(result.ok);
                } catch (e) {
                    console.error('[Cron-Watcher] Telegram parse error:', e.message);
                    resolve(false);
                }
            });
        });

        req.on('error', (e) => {
            console.error('[Cron-Watcher] Telegram request error:', e.message);
            resolve(false);
        });

        req.write(postData);
        req.end();
    });
}

// Check cron job status
async function checkCronJob(jobName, command) {
    return new Promise((resolve) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.get(
            `SELECT * FROM cron_metrics WHERE job_name = ?`,
            [jobName],
            async (err, row) => {
                if (err) {
                    console.error(`[Cron-Watcher] Error checking ${jobName}:`, err);
                    resolve({ status: 'ERROR', message: err.message });
                    db.close();
                    return;
                }

                if (!row) {
                    // First time seeing this job
                    db.run(
                        `INSERT INTO cron_metrics (job_name, last_status, consecutive_failures)
                         VALUES (?, ?, ?)`,
                        [jobName, 'UNKNOWN', 0]
                    );
                    resolve({ status: 'UNKNOWN', message: 'New job, tracking started' });
                    db.close();
                    return;
                }

                // Check if job hasn't run for a while
                const lastRun = row.last_run ? new Date(row.last_run) : null;
                const now = new Date();
                const minsSinceLastRun = lastRun ? Math.floor((now - lastRun) / (1000 * 60)) : -1;

                // Thresholds
                const expectedIntervalMins = {
                    'Ads-Patrol': 30,
                    'Meta-Patrol': 30,
                    'Analytics-Patrol': 60,
                    'GSC-Patrol': 60,
                };
                const threshold = (expectedIntervalMins[jobName] || 60) + 15; // +15 min buffer

                let status = row.last_status;
                let alert = false;
                let message = '';

                if (minsSinceLastRun > threshold) {
                    status = 'STALLED';
                    alert = true;
                    message = `⚠️ <b>${jobName} STALLED</b>\nLast run: ${minsSinceLastRun} mins ago (expected every ${expectedIntervalMins[jobName]} mins)\nStatus: ${row.last_status || 'UNKNOWN'}`;
                } else if (row.last_status === 'FAILED' && row.consecutive_failures > 3) {
                    status = 'CRITICAL';
                    alert = true;
                    message = `🔴 <b>${jobName} CRITICAL</b>\nConsecutive failures: ${row.consecutive_failures}\nError: ${row.last_error || 'N/A'}`;
                } else if (row.last_status === 'FAILED') {
                    message = `⚠️ ${jobName} failed on last attempt`;
                    alert = minsSinceLastRun > expectedIntervalMins[jobName];
                }

                // Send alert if needed
                if (alert && (row.alert_sent_at === null || new Date(row.alert_sent_at) < new Date(now.getTime() - 60 * 60 * 1000))) {
                    await sendTelegramAlert(message);
                    db.run(
                        `UPDATE cron_metrics SET alert_sent_at = CURRENT_TIMESTAMP WHERE job_name = ?`,
                        [jobName]
                    );
                }

                db.close();
                resolve({
                    status: status,
                    lastRun: row.last_run,
                    lastStatus: row.last_status,
                    lastError: row.last_error,
                    message: message || `${jobName} OK (last: ${minsSinceLastRun} mins ago)`
                });
            }
        );
    });
}

// Log cron execution result
async function logCronExecution(jobName, status, error = null) {
    return new Promise((resolve) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        const isSuccess = status === 'SUCCESS';

        // Build query dynamically to properly handle SQL expression for consecutive_failures
        let updateQuery, updateParams;
        if (isSuccess) {
            updateQuery = `UPDATE cron_metrics SET last_run = CURRENT_TIMESTAMP, last_status = ?, last_error = ?, consecutive_failures = 0 WHERE job_name = ?`;
            updateParams = [status, error, jobName];
        } else {
            updateQuery = `UPDATE cron_metrics SET last_run = CURRENT_TIMESTAMP, last_status = ?, last_error = ?, consecutive_failures = consecutive_failures + 1 WHERE job_name = ?`;
            updateParams = [status, error, jobName];
        }

        db.run(updateQuery, updateParams,
            (updateErr) => {
                if (updateErr && updateErr.message.includes('no such table')) {
                    // Table might not exist yet
                    db.run(
                        `INSERT INTO cron_metrics (job_name, last_run, last_status, last_error, consecutive_failures)
                         VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?)`,
                        [jobName, status, error, isSuccess ? 0 : 1]
                    );
                }
                db.close();
                resolve();
            }
        );
    });
}

// Dashboard API endpoint handler (to be used in chat-server.js)
async function getCronStatusReport() {
    return new Promise((resolve) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.all(
            `SELECT job_name, last_run, last_status, last_error, consecutive_failures
             FROM cron_metrics
             ORDER BY job_name`,
            async (err, rows) => {
                if (err) {
                    db.close();
                    resolve({ error: err.message });
                    return;
                }

                const report = {};
                for (const row of rows || []) {
                    const check = await checkCronJob(row.job_name, '');
                    report[row.job_name] = {
                        lastRun: row.last_run,
                        lastStatus: row.last_status,
                        lastError: row.last_error,
                        consecutiveFailures: row.consecutive_failures,
                        currentCheck: check
                    };
                }

                db.close();
                resolve(report);
            }
        );
    });
}

module.exports = {
    initCronMetricsTable,
    sendTelegramAlert,
    checkCronJob,
    logCronExecution,
    getCronStatusReport
};

// Init table on module load
initCronMetricsTable();
