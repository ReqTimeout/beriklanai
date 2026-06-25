/**
 * Disk I/O Health Monitor for Agency OS
 * Tracks SQLite I/O errors and suggests when disk is struggling
 */

const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const { execSync } = require('child_process');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOG_FILE = '/root/.openclaw/workspace/logs/disk-io-health.log';

const IO_ERROR_THRESHOLD = 3; // Alert if more than 3 I/O errors in an hour

function log(msg) {
    const ts = new Date().toISOString();
    const line = `[${ts}] ${msg}`;
    console.log(line);
    fs.appendFileSync(LOG_FILE, line + '\n');
}

function getDiskSpace() {
    try {
        const df = execSync('df -h / | tail -1', { encoding: 'utf8' });
        const parts = df.trim().split(/\s+/);
        return {
            total: parts[1],
            used: parts[2],
            available: parts[3],
            percent: parts[4]
        };
    } catch (e) {
        return { error: e.message };
    }
}

function getDiskIOStats() {
    try {
        // Get I/O wait and CPU stats
        const top = execSync("top -bn1 | grep Cpu | awk '{print $4}'", { encoding: 'utf8' });
        const iostat = execSync('iostat -d -x 1 1 2>/dev/null | tail -4', { encoding: 'utf8', timeout: 5000 });

        return {
            iowait: top.trim(),
            iostat: iostat.trim()
        };
    } catch (e) {
        return { error: e.message };
    }
}

function checkSQLiteErrors() {
    const errors = [];

    try {
        // Check error_logs table for recent SQLite errors
        const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY);
db.configure('busyTimeout', 5000);

        db.all(`
            SELECT created_at, message
            FROM error_logs
            WHERE message LIKE '%SQLITE_IOERR%' OR message LIKE '%disk I/O%'
            AND created_at > datetime('now', '-1 hour')
            ORDER BY created_at DESC
        `, [], (err, rows) => {
            if (!err && rows) {
                errors.push(...rows);
            }
            db.close();
        });
    } catch (e) {
        log(`Error checking SQLite errors: ${e.message}`);
    }

    return errors;
}

async function checkSqliteLocks() {
    try {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        let lockCount = 0;

        db.on('busy', () => {
            lockCount++;
        });

        // Try a simple query
        await new Promise((resolve, reject) => {
            db.all('SELECT COUNT(*) FROM clients', [], (err) => {
                if (err) {
                    log(`SQLite busy error: ${err.message}`);
                }
                db.close();
                resolve();
            });
        });

        return { lockCount, status: 'ok' };
    } catch (e) {
        return { lockCount: 0, status: 'error', message: e.message };
    }
}

async function runHealthCheck() {
    log('=== Disk I/O Health Check ===');

    const disk = getDiskSpace();
    log(`Disk Space: ${JSON.stringify(disk)}`);

    const ioStats = getDiskIOStats();
    log(`I/O Stats: ${JSON.stringify(ioStats)}`);

    const sqliteErrors = checkSQLiteErrors();
    if (sqliteErrors.length > IO_ERROR_THRESHOLD) {
        log(`⚠️ WARNING: ${sqliteErrors.length} SQLite I/O errors in the last hour`);
        log(`Recent errors: ${JSON.stringify(sqliteErrors.slice(0, 3))}`);
    } else {
        log(`✅ SQLite: ${sqliteErrors.length} I/O errors in last hour (threshold: ${IO_ERROR_THRESHOLD})`);
    }

    // Check if disk is getting full (>90% used)
    if (disk.percent && disk.percent.includes('%')) {
        const usedPct = parseInt(disk.percent);
        if (usedPct > 90) {
            log(`🔴 CRITICAL: Disk ${usedPct}% full!`);
            log(`Action: Free up disk space or expand disk`);
        } else if (usedPct > 80) {
            log(`🟡 WARNING: Disk ${usedPct}% used`);
        } else {
            log(`✅ Disk ${usedPct}% used - healthy`);
        }
    }

    log('=== Health Check Complete ===\n');
}

if (require.main === module) {
    runHealthCheck()
        .then(async () => {
            await updateWorkerStatus('disk-io-health', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('disk-io-health', 'error', e.message).catch(() => {});
            console.error('Health check failed:', e);
            process.exit(1);
        });
}

module.exports = { runHealthCheck, getDiskSpace, getDiskIOStats, checkSQLiteErrors };