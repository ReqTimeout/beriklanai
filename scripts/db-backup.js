/**
 * DB BACKUP — Daily SQLite backup with 7-day rotation
 * Registered as cron: db-backup (daily 00:00 WIB)
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const BACKUP_DIR = '/root/.openclaw/workspace/backups';
const MAX_BACKUPS = 7;

async function runDbBackup() {
  console.log('[DB-Backup] Starting daily backup...');

  // Ensure backup directory
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupFile = path.join(BACKUP_DIR, `agency-${timestamp}.db`);

  try {
    // Use SQLite .backup command for safe hot backup
    execSync(`sqlite3 "${DB_PATH}" ".backup '${backupFile}'"`, { timeout: 60000 });

    const stats = fs.statSync(backupFile);
    console.log(`[DB-Backup] Created: ${backupFile} (${(stats.size / 1024 / 1024).toFixed(1)} MB)`);

    // Rotate old backups (keep last 7)
    const backups = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('agency-') && f.endsWith('.db'))
      .sort()
      .reverse();

    if (backups.length > MAX_BACKUPS) {
      const toDelete = backups.slice(MAX_BACKUPS);
      for (const old of toDelete) {
        fs.unlinkSync(path.join(BACKUP_DIR, old));
        console.log(`[DB-Backup] Rotated: ${old}`);
      }
    }

    console.log(`[DB-Backup] Done. ${Math.min(backups.length, MAX_BACKUPS)} backups kept.`);
    return { status: 'ok', file: backupFile, size: stats.size, kept: Math.min(backups.length, MAX_BACKUPS) };
  } catch (e) {
    console.error('[DB-Backup] Failed:', e.message);
    // Try simple copy as fallback
    try {
      fs.copyFileSync(DB_PATH, backupFile);
      console.log('[DB-Backup] Fallback copy created.');
      return { status: 'fallback', file: backupFile };
    } catch (e2) {
      console.error('[DB-Backup] Fallback also failed:', e2.message);
      return { status: 'error', error: e2.message };
    }
  }
}

module.exports = { runDbBackup };
