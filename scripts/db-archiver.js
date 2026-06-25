#!/usr/bin/env node
/**
 * db-archiver.js — Archive old ads_snapshots to memory-tiering/COLD
 * Run via: node scripts/db-archiver.js [--dry-run] [--before=YYYY-MM-DD]
 *
 * Archives data older than ARCHIVE_BEFORE_DAYS (default 90 days) to:
 *   /root/memory-tiering/COLD/archives/<client_id>/<year>/<month>/
 *
 * Keeps recent data in DB for fast queries.
 */

const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const COLD_ROOT = process.env.MEMORY_TIERING_ROOT || '/root/memory-tiering';
const ARCHIVE_DIR = path.join(COLD_ROOT, 'archives');
const DEFAULT_ARCHIVE_BEFORE_DAYS = parseInt(process.env.ARCHIVE_BEFORE_DAYS || '90', 10);
const DRY_RUN = process.argv.includes('--dry-run');

function parseArgs() {
    const beforeArg = process.argv.find((a) => a.startsWith('--before='));
    if (beforeArg) {
        const date = new Date(beforeArg.split('=')[1]);
        if (!Number.isNaN(date.getTime())) return date;
    }
    const d = new Date();
    d.setDate(d.getDate() - DEFAULT_ARCHIVE_BEFORE_DAYS);
    return d;
}

const cutoffDate = parseArgs();
console.log(`[db-archiver] Starting at ${new Date().toISOString()}`);
console.log(`[db-archiver] Cutoff: ${cutoffDate.toISOString().split('T')[0]} (${DEFAULT_ARCHIVE_BEFORE_DAYS} days old)`);
console.log(`[db-archiver] Dry run: ${DRY_RUN}`);

if (DRY_RUN) console.warn('[db-archiver] DRY RUN — no data will be written or deleted\n');

function db() {
    const instance = new sqlite3.Database(DB_PATH);
    instance.configure('busyTimeout', 30000);
    return instance;
}

function ensureDir(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

async function getArchivedStats() {
    return new Promise((resolve, reject) => {
        const archiveDb = db();
        archiveDb.all(
            `SELECT COUNT(*) as total, COUNT(DISTINCT client_id) as clients,
                    MIN(archived_at) as oldest, MAX(archived_at) as newest
             FROM archived_snapshots`,
            [],
            (err, rows) => {
                archiveDb.close();
                if (err) reject(err);
                else resolve(rows[0] || { total: 0, clients: 0 });
            }
        );
    });
}

async function archiveOldSnapshots() {
    const cutoffStr = cutoffDate.toISOString().split('T')[0];
    console.log(`[db-archiver] Looking for snapshots older than ${cutoffStr}...`);

    const srcDb = db();
    return new Promise((resolve, reject) => {
        // Get distinct (client_id, year/month) groups to archive
        srcDb.all(
            `SELECT client_id, strftime('%Y', date) as yr, strftime('%m', date) as mo,
                    COUNT(*) as row_count
             FROM ads_snapshots
             WHERE date < ?
             GROUP BY client_id, strftime('%Y', date), strftime('%m', date)
             ORDER BY client_id, yr, mo`,
            [cutoffStr],
            async (err, groups) => {
                if (err) {
                    srcDb.close();
                    return reject(err);
                }

                if (groups.length === 0) {
                    srcDb.close();
                    console.log('[db-archiver] No snapshots older than cutoff found.');
                    return resolve({ archived: 0, deleted: 0, groups: 0 });
                }

                console.log(`[db-archiver] Found ${groups.length} month-groups to process.`);

                let totalArchived = 0;
                let totalDeleted = 0;

                for (const group of groups) {
                    const { client_id, yr, mo, row_count } = group;
                    const destDir = path.join(ARCHIVE_DIR, String(client_id), yr, mo);
                    const jsonPath = path.join(destDir, 'snapshots.jsonl');

                    if (!DRY_RUN) ensureDir(jsonPath);

                    // Read all rows for this group
                    const rows = await new Promise((res2, rej2) => {
                        srcDb.all(
                            `SELECT * FROM ads_snapshots
                             WHERE client_id = ? AND date >= ? AND date < date(?, 'start of month', '+1 month')
                             ORDER BY date ASC`,
                            [client_id, `${yr}-${mo}-01`, `${yr}-${mo}-01`],
                            (err2, r) => (err2 ? rej2(err2) : res2(r || []))
                        );
                    });

                    console.log(`[db-archiver] ${client_id}/${yr}-${mo}: ${rows.length} rows → ${jsonPath}`);

                    if (!DRY_RUN) {
                        ensureDir(jsonPath);
                        const lines = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
                        fs.appendFileSync(jsonPath, lines, 'utf8');
                    }

                    totalArchived += rows.length;

                    if (!DRY_RUN) {
                        await new Promise((res2, rej2) => {
                            srcDb.run(
                                `DELETE FROM ads_snapshots
                                 WHERE client_id = ? AND date >= ? AND date < date(?, 'start of month', '+1 month')`,
                                [client_id, `${yr}-${mo}-01`, `${yr}-${mo}-01`],
                                function (delErr) {
                                    if (delErr) rej2(delErr);
                                    else {
                                        totalDeleted += this.changes;
                                        res2();
                                    }
                                }
                            );
                        });
                    } else {
                        totalDeleted += rows.length;
                    }
                }

                srcDb.close();
                resolve({ archived: totalArchived, deleted: totalDeleted, groups: groups.length });
            }
        );
    });
}

async function getDbStats() {
    return new Promise((resolve, reject) => {
        const instance = db();
        instance.all(
            `SELECT
                (SELECT COUNT(*) FROM ads_snapshots) as total_snapshots,
                (SELECT COUNT(DISTINCT client_id) FROM ads_snapshots) as active_clients,
                (SELECT MIN(date) FROM ads_snapshots) as oldest,
                (SELECT MAX(date) FROM ads_snapshots) as newest,
                (SELECT page_count * page_size / 1024 / 1024 FROM pragma_page_count(), pragma_page_size()) as db_size_mb`,
            [],
            (err, rows) => {
                instance.close();
                if (err) reject(err);
                else resolve(rows[0] || {});
            }
        );
    });
}

async function main() {
    try {
        // Ensure archive dir
        if (!DRY_RUN) fs.mkdirSync(ARCHIVE_DIR, { recursive: true });

        const beforeStats = await getDbStats();
        console.log(`[db-archiver] DB before: ${beforeStats.total_snapshots} snapshots, ${beforeStats.db_size_mb?.toFixed(1) || '?'} MB`);

        const result = await archiveOldSnapshots();
        console.log(`\n[db-archiver] Done. Archived ${result.archived} rows, deleted ${result.deleted} rows from ${result.groups} groups.`);

        if (!DRY_RUN) {
            // Run VACUUM to reclaim space
            console.log('[db-archiver] Running VACUUM...');
            const vacuumDb = db();
            await new Promise((res, rej) => {
                vacuumDb.exec('VACUUM', (err) => {
                    vacuumDb.close();
                    if (err) rej(err);
                    else res();
                });
            });
            console.log('[db-archiver] VACUUM complete.');
        }

        const afterStats = await getDbStats();
        console.log(`[db-archiver] DB after: ${afterStats.total_snapshots} snapshots, ${afterStats.db_size_mb?.toFixed(1) || '?'} MB`);
    } catch (err) {
        console.error('[db-archiver] Error:', err.message);
        process.exit(1);
    }
}

main();