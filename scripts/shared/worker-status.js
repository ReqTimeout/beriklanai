#!/usr/bin/env node
'use strict';

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve) => db.close(() => resolve()));
}

async function updateWorkerStatus(workerName, status, errorMessage = null, workMarker = null) {
    const db = openDb();
    try {
        const nowIso = new Date().toISOString();
        const normalizedStatus = status === 'warning' ? 'warning' : (status === 'success' ? 'success' : 'error');
        const nonFailure = normalizedStatus === 'success' || normalizedStatus === 'warning';
        const failureCount = nonFailure ? 0 : 1;
        // 2026-06-15: actual_work_done=1 when status is success/warning (proves real work),
        //              0 when status is error/unknown (silent-fail signal)
        const actualWorkDone = nonFailure ? 1 : 0;

        await dbRun(
            db,
            `INSERT INTO worker_status
                (key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at, actual_work_done, work_marker)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
                worker_name = excluded.worker_name,
                last_run = excluded.last_run,
                last_success = CASE
                    WHEN excluded.last_success IS NOT NULL THEN excluded.last_success
                    ELSE worker_status.last_success
                END,
                consecutive_failures = CASE
                    WHEN excluded.status IN ('success','warning') THEN 0
                    ELSE COALESCE(worker_status.consecutive_failures, 0) + 1
                END,
                status = excluded.status,
                error_message = excluded.error_message,
                updated_at = excluded.updated_at,
                actual_work_done = excluded.actual_work_done,
                work_marker = COALESCE(excluded.work_marker, worker_status.work_marker)`,
            [
                `cron:${workerName}`,
                workerName,
                nowIso,
                nonFailure ? nowIso : null,
                failureCount,
                normalizedStatus,
                errorMessage,
                nowIso,
                actualWorkDone,
                workMarker,
            ]
        );
    } finally {
        closeDb(db);
    }
}

module.exports = { openDb, dbRun, dbGet, closeDb, updateWorkerStatus };
