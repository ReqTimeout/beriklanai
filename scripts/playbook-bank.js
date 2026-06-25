#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { ensurePlaybookTables } = require('./playbook-generator');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function parseJsonSafe(value, fallback) {
    try {
        if (!value) return fallback;
        return JSON.parse(value);
    } catch (_) {
        return fallback;
    }
}

async function listPlaybooks() {
    await ensurePlaybookTables();
    const rows = await dbAll(
        `SELECT * FROM playbook_bank WHERE status = 'active' ORDER BY success_rate DESC, updated_at DESC`
    );

    return rows.map((row) => ({
        ...row,
        phases: parseJsonSafe(row.phases_json, []),
        winning_patterns: parseJsonSafe(row.winning_patterns_json, []),
        failed_patterns: parseJsonSafe(row.failed_patterns_json, []),
        kpi_targets: parseJsonSafe(row.kpi_targets_json, {}),
    }));
}

async function getPlaybook(id) {
    await ensurePlaybookTables();
    const row = await dbGet(`SELECT * FROM playbook_bank WHERE id = ?`, [id]);
    if (!row) return null;

    return {
        ...row,
        phases: parseJsonSafe(row.phases_json, []),
        winning_patterns: parseJsonSafe(row.winning_patterns_json, []),
        failed_patterns: parseJsonSafe(row.failed_patterns_json, []),
        kpi_targets: parseJsonSafe(row.kpi_targets_json, {}),
    };
}

async function applyPlaybook(clientId, playbookId, notes = '') {
    await ensurePlaybookTables();

    const playbook = await dbGet(`SELECT * FROM playbook_bank WHERE id = ?`, [playbookId]);
    if (!playbook) throw new Error(`playbook ${playbookId} not found`);

    const latestSnap = await dbGet(
        `SELECT id FROM client_strategy_snapshots WHERE client_id = ? ORDER BY id DESC LIMIT 1`,
        [clientId]
    );

    const recommendation = `Apply playbook ${playbook.name} (${playbook.industry || 'general'})`;

    const app = await dbRun(
        `INSERT INTO playbook_applications
         (playbook_id, client_id, status, notes)
         VALUES (?, ?, 'pending', ?)`,
        [playbookId, clientId, notes || 'applied via playbook-bank']
    );

    await dbRun(
        `INSERT INTO strategy_action_queue
         (snapshot_id, client_id, report_type, action_area, priority, recommendation,
          delegated_worker, expected_outcome, status, approval_status, queue_type, division)
         VALUES (?, ?, 'playbook_apply', 'playbook-bank', 'high', ?,
                 'strategy-orchestrator', 'playbook rollout', 'proposed', 'pending', 'brain', 'bi')`,
        [latestSnap?.id || 0, clientId, recommendation]
    );

    await dbRun(
        `UPDATE playbook_bank SET times_applied = COALESCE(times_applied, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [playbookId]
    );

    return {
        application_id: app.lastID,
        client_id: clientId,
        playbook_id: playbookId,
        recommendation,
    };
}

async function main() {
    const [cmd, arg1, arg2] = process.argv.slice(2);

    if (!cmd || cmd === 'list') {
        const rows = await listPlaybooks();
        console.log(JSON.stringify({ total: rows.length, playbooks: rows }, null, 2));
        return;
    }

    if (cmd === 'get') {
        const row = await getPlaybook(Number(arg1));
        console.log(JSON.stringify({ playbook: row }, null, 2));
        return;
    }

    if (cmd === 'apply') {
        if (!arg1 || !arg2) {
            throw new Error('Usage: node scripts/playbook-bank.js apply <clientId> <playbookId>');
        }
        const res = await applyPlaybook(arg1, Number(arg2));
        console.log(JSON.stringify({ ok: true, ...res }, null, 2));
        return;
    }

    throw new Error(`Unknown command: ${cmd}`);
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[playbook-bank] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    listPlaybooks,
    getPlaybook,
    applyPlaybook,
};
