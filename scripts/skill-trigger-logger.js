/**
 * skill-trigger-logger.js
 * Records every skill trigger from cron/executor into skill_trigger_log table.
 * Bridge between skill-task-map.json (documentation) and actual execution evidence.
 *
 * Usage:
 *   const { logSkillTrigger, getSkillTriggerLog } = require('./skill-trigger-logger');
 *   await logSkillTrigger({ skill, task, triggerSource, input, output, success, duration_ms, clientId });
 */

'use strict';
require('dotenv').config({ override: true });

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const SKILL_TASK_MAP_PATH = path.join(WORKSPACE, 'config/skill-task-map.json');

let _db = null;

function getDb() {
    if (!_db) {
        _db = new sqlite3.Database(DB_PATH);
        _db.configure('busyTimeout', 5000);
    }
    return _db;
}

function closeDb() {
    if (_db) {
        _db.close();
        _db = null;
    }
}

// ─── Ensure skill_trigger_log table exists ─────────────────────────────────
function ensureTable() {
    return new Promise((resolve, reject) => {
        const db = getDb();
        db.run(`CREATE TABLE IF NOT EXISTS skill_trigger_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            skill TEXT NOT NULL,
            task TEXT NOT NULL,
            trigger_source TEXT NOT NULL DEFAULT 'executor',
            client_id TEXT,
            execution_input TEXT,
            execution_output TEXT,
            success INTEGER DEFAULT 0,
            error_message TEXT,
            duration_ms INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            idx_task_skill TEXT,
            idx_client_created TEXT
        )`, (err) => {
            if (err) return reject(err);

            // Create composite indexes
            db.run(`CREATE INDEX IF NOT EXISTS idx_skill_trigger_task_skill
                    ON skill_trigger_log(task, skill, created_at DESC)`, () => {});
            db.run(`CREATE INDEX IF NOT EXISTS idx_skill_trigger_client_created
                    ON skill_trigger_log(client_id, created_at DESC)`, () => {});
            resolve();
        });
    });
}

// ─── Log a skill trigger ─────────────────────────────────────────────────────
async function logSkillTrigger({
    skill,
    task,
    triggerSource = 'executor',
    clientId = null,
    executionInput = null,
    executionOutput = null,
    success = false,
    errorMessage = null,
    durationMs = null,
} = {}) {
    await ensureTable();

    const idx = `${task}__${skill}`;
    const inputJson = executionInput ? JSON.stringify(executionInput).slice(0, 2000) : null;
    const outputJson = executionOutput ? JSON.stringify(executionOutput).slice(0, 2000) : null;

    return new Promise((resolve, reject) => {
        getDb().run(`INSERT INTO skill_trigger_log
            (skill, task, trigger_source, client_id, execution_input, execution_output,
             success, error_message, duration_ms, idx_task_skill)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [skill, task, triggerSource, clientId, inputJson, outputJson,
             success ? 1 : 0, errorMessage, durationMs, idx],
            function(err) {
                if (err) return reject(err);
                resolve({ id: this.lastID, skill, task, success: !!success });
            });
    });
}

// ─── Get trigger log for a skill ─────────────────────────────────────────────
async function getSkillTriggerLog({ skill, task, limit = 50, offset = 0 } = {}) {
    await ensureTable();

    let sql = `SELECT * FROM skill_trigger_log WHERE 1=1`;
    const params = [];

    if (skill) {
        sql += ` AND skill = ?`;
        params.push(skill);
    }
    if (task) {
        sql += ` AND task = ?`;
        params.push(task);
    }

    sql += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    return new Promise((resolve, reject) => {
        getDb().all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows.map(r => ({
                ...r,
                success: !!r.success,
                execution_input: r.execution_input ? JSON.parse(r.execution_input) : null,
                execution_output: r.execution_output ? JSON.parse(r.execution_output) : null,
            })));
        });
    });
}

// ─── Get skill usage summary ─────────────────────────────────────────────────
async function getSkillUsageSummary({ days = 7 } = {}) {
    await ensureTable();

    const sql = `SELECT
            skill,
            task,
            trigger_source,
            COUNT(*) as trigger_count,
            SUM(success) as success_count,
            SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failure_count,
            ROUND(AVG(duration_ms), 2) as avg_duration_ms,
            MAX(created_at) as last_triggered_at
        FROM skill_trigger_log
        WHERE created_at >= datetime('now', '-${Number(days)} days')
        GROUP BY skill, task, trigger_source
        ORDER BY trigger_count DESC`;

    return new Promise((resolve, reject) => {
        getDb().all(sql, [], (err, rows) => {
            if (err) return reject(err);
            resolve(rows.map(r => ({
                ...r,
                success_rate: r.trigger_count > 0 ? r.success_count / r.trigger_count : 0,
            })));
        });
    });
}

// ─── Check which skills in skill-task-map.json are actually triggered ────────
async function compareSkillMapVsActual({ days = 7 } = {}) {
    const fs = require('fs');
    let taskMap = {};
    try {
        taskMap = JSON.parse(fs.readFileSync(SKILL_TASK_MAP_PATH, 'utf8'));
    } catch {
        taskMap = { tasks: {} };
    }

    const usedSkills = await getSkillUsageSummary({ days });

    const mappedSkills = new Set();
    const taskSkillPairs = [];

    Object.entries(taskMap.tasks || {}).forEach(([task, skills]) => {
        (skills || []).forEach(skill => {
            mappedSkills.add(skill);
            taskSkillPairs.push({ task, skill });
        });
    });

    const usedSkillSet = new Set(usedSkills.map(r => r.skill));

    const documentedNotTriggered = [...mappedSkills].filter(s => !usedSkillSet.has(s));
    const triggeredNotDocumented = [...usedSkillSet].filter(s => !mappedSkills.has(s));

    return {
        documented_skills_count: mappedSkills.size,
        triggered_skills_count: usedSkillSet.size,
        documented_not_triggered: documentedNotTriggered,
        triggered_not_documented: triggeredNotDocumented,
        task_skill_pairs: taskSkillPairs.slice(0, 20),
        used_skills: usedSkills,
    };
}

// ─── Middleware wrapper to auto-log skill triggers ───────────────────────────
function createSkillTriggerMiddleware(skill, task) {
    return async function logSkillTriggerMiddleware(ctx, next) {
        const startMs = Date.now();
        let success = false;
        let output = null;
        let error = null;

        try {
            await next();
            success = true;
            output = ctx.result || ctx.response;
        } catch (e) {
            error = e.message;
            throw e;
        } finally {
            const durationMs = Date.now() - startMs;
            await logSkillTrigger({
                skill,
                task,
                triggerSource: ctx.triggerSource || 'executor',
                clientId: ctx.clientId || null,
                executionInput: ctx.input || null,
                executionOutput: output,
                success,
                errorMessage: error,
                durationMs,
            }).catch(() => {}); // non-blocking
        }
    };
}

// ─── CLI ──────────────────────────────────────────────────────────────────────
if (require.main === module) {
    const [cmd, ...args] = process.argv.slice(2);

    (async () => {
        try {
            if (cmd === 'summary') {
                const days = Number(args[0]) || 7;
                const summary = await getSkillUsageSummary({ days });
                console.log(`\n📊 Skill Trigger Summary (last ${days} days)`);
                console.log('─'.repeat(80));
                summary.forEach(row => {
                    const rate = (row.success_rate * 100).toFixed(0);
                    console.log(`  ${row.skill} [${row.task}] | triggered: ${row.trigger_count} | success: ${rate}% | avg: ${row.avg_duration_ms}ms | last: ${row.last_triggered_at}`);
                });
            } else if (cmd === 'compare') {
                const days = Number(args[0]) || 7;
                const result = await compareSkillMapVsActual({ days });
                console.log(`\n📊 Skill Map vs Actual Trigger (last ${days} days)`);
                console.log('─'.repeat(80));
                console.log(`  Documented skills: ${result.documented_skills_count}`);
                console.log(`  Actually triggered: ${result.triggered_skills_count}`);
                if (result.documented_not_triggered.length) {
                    console.log(`  ⚠️ Documented but never triggered:`);
                    result.documented_not_triggered.forEach(s => console.log(`    - ${s}`));
                }
                if (result.triggered_not_documented.length) {
                    console.log(`  ⚠️ Triggered but not in skill-task-map.json:`);
                    result.triggered_not_documented.forEach(s => console.log(`    - ${s}`));
                }
            } else if (cmd === 'log') {
                const [skill, task, success, duration] = args;
                const result = await logSkillTrigger({
                    skill: skill || 'unknown',
                    task: task || 'unknown',
                    success: success === '1' || success === 'true',
                    durationMs: Number(duration) || null,
                });
                console.log(`✅ Logged: #${result.id} ${result.skill}/${result.task}`);
            } else {
                console.log(`Usage:
  node scripts/skill-trigger-logger.js summary [days=7]
  node scripts/skill-trigger-logger.js compare [days=7]
  node scripts/skill-trigger-logger.js log <skill> <task> [success] [duration_ms]`);
            }
        } catch (e) {
            console.error('Error:', e.message);
            process.exit(1);
        } finally {
            closeDb();
        }
    })();
}

module.exports = {
    logSkillTrigger,
    getSkillTriggerLog,
    getSkillUsageSummary,
    compareSkillMapVsActual,
    createSkillTriggerMiddleware,
};