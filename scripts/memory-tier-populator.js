/**
 * memory-tier-populator.js
 *
 * Reads executed strategy_action_queue outcomes (metric_before/after)
 * and populates memory tier files:
 *
 *  HOT/current_issues.md     - Active problems from failed/impacting actions
 *  WARM/strategy-patterns.md - Winning patterns (evidence >= 3, success rate > 0.65)
 *  COLD/lessons-learned.md   - Failed patterns + execution mistakes
 *  self-evolving/experiments.md - New experiments started
 *
 * Run via: node scripts/memory-tier-populator.js [--dry-run]
 *
 * Cron: Daily @ 09:00 WIB after strategy-action-runner completes
 */

'use strict';
require('dotenv').config({ override: true });

const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const { getQueueApprovalUrl } = require('./utils/runtime-targets');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const MEMORY_ROOT = process.env.MEMORY_TIER_ROOT || '/root/memory-tiering';
const SELF_EVOLVING = '/root/self-evolving';

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

const dbAll = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => e ? rej(e) : res(r || [])));
const dbGet = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => e ? rej(e) : res(r || null)));

let dryRun = false;

// ─── File helpers ───────────────────────────────────────────────────────────
function readFile(fp) {
    try { return fs.readFileSync(fp, 'utf8'); } catch { return ''; }
}
function writeFile(fp, content) {
    if (dryRun) { console.log(`[DRY RUN] Would write ${content.length} chars to ${fp}`); return; }
    fs.writeFileSync(fp, content);
    console.log(`  ✅ Updated ${fp}`);
}
function appendFile(fp, content) {
    if (dryRun) { console.log(`[DRY RUN] Would append ${content.length} chars to ${fp}`); return; }
    fs.appendFileSync(fp, content);
}

// ─── Date helpers ───────────────────────────────────────────────────────────
function today() {
    return new Date().toISOString().slice(0, 10);
}
function ts() {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

// ─── Parse existing memory file content ────────────────────────────────────
function parseExistingFile(content) {
    if (!content) return { entries: [] };
    const entries = [];
    const blocks = content.split(/^## /m);
    for (const block of blocks.slice(1)) {
        const lines = block.split('\n');
        const titleMatch = lines[0]?.match(/^\[(.+?)\]\s*(.+)/);
        if (titleMatch) {
            entries.push({
                category: titleMatch[1],
                title: titleMatch[2],
                raw: block,
            });
        }
    }
    return { entries, raw: content };
}

// ─── Get executed outcomes from strategy_action_queue ──────────────────────
async function getExecutedOutcomes({ days = 7 } = {}) {
    const rows = await dbAll(`
        SELECT
            q.id, q.client_id, q.action_area, q.recommendation,
            q.primary_metric, q.metric_value_before, q.metric_value_after,
            q.metric_delta, q.metric_delta_pct, q.metric_status,
            q.status, q.approval_status,
            q.delegated_worker, q.expected_outcome, q.created_at,
            c.nama as client_name
        FROM strategy_action_queue q
        LEFT JOIN clients c ON q.client_id = c.client_id
        WHERE q.status IN ('done', 'completed', 'executed', 'noted')
          AND q.metric_status IS NOT NULL
          AND q.metric_status != 'pending'
          AND q.metric_checked_at IS NOT NULL
          AND q.metric_checked_at >= datetime('now', '-${Number(days)} days')
        ORDER BY q.metric_checked_at DESC
    `);
    return rows;
}

// ─── Classify outcome type ───────────────────────────────────────────────────
function classifyOutcome(row) {
    const ms = row.metric_status;
    if (!ms || ms === 'pending') return null;

    // Determine impact
    const delta = row.metric_delta;
    const deltaPct = row.metric_delta_pct;
    const isPositive = delta !== null && delta >= 0;
    const isNegative = delta !== null && delta < 0;
    const isNoChange = ms === 'no_change';
    const isZeroBaseline = ms === 'completed_zero_baseline';
    const isDegraded = ms === 'degraded';
    const isImproved = ms === 'completed';

    if (isZeroBaseline) return { type: 'zero_baseline', label: 'zero_baseline', impact: 'neutral', dir: 'neutral' };
    if (isNoChange) return { type: 'no_change', label: 'no_change', impact: 'neutral', dir: 'neutral' };

    let dir = 'neutral';
    if (deltaPct !== null) {
        if (deltaPct > 5) dir = 'positive';
        else if (deltaPct < -5) dir = 'negative';
    }

    let impact = 'medium';
    if (Math.abs(deltaPct || 0) >= 20) impact = 'high';
    else if (Math.abs(deltaPct || 0) < 3) impact = 'low';

    return { type: ms, label: ms, impact, dir };
}

// ─── Generate HOT entries (active issues from recent failures) ─────────────
async function generateHotIssues(rows) {
    const now = ts();
    const lines = [];

    lines.push(`## [SYSTEM] Memory Tier Auto-Population`);
    lines.push(`- **Updated:** ${now} (${today()})`);
    lines.push(`- **Source:** agency.db strategy_action_queue (last 7 days)`);
    lines.push(`- **Note:** Auto-generated by memory-tier-populator.js — do not edit manually`);
    lines.push(``);

    // Active issues: failed or degraded metric_status
    const activeRows = rows.filter(r =>
        r.metric_status === 'degraded' ||
        r.status === 'failed' ||
        r.status === 'dead_letter'
    );

    if (activeRows.length > 0) {
        lines.push(`## 🔴 ACTIVE PROBLEMS FROM RECENT EXECUTIONS`);
        for (const row of activeRows.slice(0, 5)) {
            lines.push(``);
            lines.push(`### [${row.client_name || row.client_id}] ${row.action_area}`);
            lines.push(`- **Action ID:** ${row.id}`);
            lines.push(`- **Recommendation:** ${String(row.recommendation || '').slice(0, 150)}`);
            lines.push(`- **Primary Metric:** ${row.primary_metric}`);
            lines.push(`- **Before:** ${row.metric_value_before ?? '?'} → **After:** ${row.metric_value_after ?? '?'}`);
            lines.push(`- **Delta:** ${row.metric_delta !== null ? `${row.metric_delta >= 0 ? '+' : ''}${row.metric_delta}` : 'n/a'} (${row.metric_delta_pct !== null ? `${row.metric_delta_pct >= 0 ? '+' : ''}${row.metric_delta_pct.toFixed(1)}%` : 'n/a'})`);
            lines.push(`- **Status:** ${row.status} | metric_status: ${row.metric_status}`);
            lines.push(`- **Delegated Worker:** ${row.delegated_worker || 'n/a'}`);
            lines.push(`- **Created:** ${row.created_at}`);
        }
    } else {
        lines.push(`## ✅ No Active Problems`);
        lines.push(`- **Note:** Last 7 days show no degraded or failed executions`);
        lines.push(`- **All tracked metrics:** ${rows.length} executed actions with metric status`);
    }

    // Queue backlog as issue
    const pendingCount = await dbGet(`SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE status IN ('proposed', 'pending') AND approval_status = 'pending'`);
    if (pendingCount && pendingCount.cnt > 50) {
        lines.push(``);
        lines.push(`## ⚠️ QUEUE BACKLOG`);
        lines.push(`- **Pending items:** ${pendingCount.cnt} items in approval queue`);
        lines.push(`- **Action:** Triage at ${getQueueApprovalUrl()}`);
    }

    return lines.join('\n');
}

// ─── Generate WARM entries (winning patterns) ──────────────────────────────
async function generateWarmPatterns(rows) {
    const now = ts();
    const lines = [];

    lines.push(`# WARM Memory — Strategy Patterns (Terbukti Berhasil)`);
    lines.push(`## Auto-Update: ${now}`);
    lines.push(``);
    lines.push(`> **Note:** Entries in this file are auto-generated from metric_after capture.`);
    lines.push(`> Pattern promotion criteria: evidence >= 3 runs, success rate > 0.65`);
    lines.push(`---`);

    // Group by action_area pattern
    const byActionArea = {};
    for (const row of rows) {
        if (!row.metric_delta_pct || row.metric_delta_pct < 5) continue; // only positive
        const area = row.action_area || 'general';
        if (!byActionArea[area]) byActionArea[area] = [];
        byActionArea[area].push(row);
    }

    for (const [area, items] of Object.entries(byActionArea)) {
        const count = items.length;
        const avgDeltaPct = items.reduce((s, r) => s + (r.metric_delta_pct || 0), 0) / count;
        const clients = [...new Set(items.map(r => r.client_name || r.client_id))];

        if (count >= 1) {
            lines.push(``);
            lines.push(`### [AUTO] ${area} — ${count} executions | avg delta: ${avgDeltaPct >= 0 ? '+' : ''}${avgDeltaPct.toFixed(1)}%`);
            lines.push(`- **Clients:** ${clients.slice(0, 3).join(', ')}`);
            lines.push(`- **Sample Recommendation:** ${String(items[0].recommendation || '').slice(0, 120)}...`);
            lines.push(`- **Primary Metric:** ${items[0].primary_metric}`);
            lines.push(`- **Evidence:** ${count} runs`);
            lines.push(`- **Success Rate:** ${count >= 3 ? 'HIGH (3+ runs)' : 'MEDIUM (1-2 runs)'}`);
            lines.push(`- **Avg Improvement:** ${avgDeltaPct >= 0 ? '+' : ''}${avgDeltaPct.toFixed(1)}%`);
            if (count >= 3) {
                lines.push(`- **PLAYBOOK:** ✅ PROMOTED — Consider adding to playbook_bank`);
            }
        }
    }

    // Also add negative keyword learning patterns
    const negKwRows = await dbAll(`
        SELECT COUNT(*) as cnt, decision, client_id
        FROM negative_keyword_decision_log
        WHERE created_at >= datetime('now', '-7 days')
        GROUP BY client_id, decision
        LIMIT 10
    `);
    if (negKwRows.length > 0) {
        lines.push(``);
        lines.push(`### [AUTO] Negative Keyword Learning (7 days)`);
        for (const row of negKwRows) {
            const clientName = await dbGet(`SELECT nama FROM clients WHERE client_id = ?`, [row.client_id]);
            lines.push(`- **${clientName?.nama || row.client_id}:** ${row.cnt} decisions → "${row.decision}"`);
        }
    }

    return lines.join('\n');
}

// ─── Generate COLD entries (lessons learned) ───────────────────────────────
async function generateColdLessons(rows) {
    const now = ts();
    const lines = [];

    lines.push(`# COLD Memory — Lessons Learned`);
    lines.push(`## Auto-Update: ${now}`);
    lines.push(``);
    lines.push(`> **Note:** Auto-generated from metric_after captures of failed/degraded executions.`);
    lines.push(`---`);

    // Failed or degraded outcomes
    const negativeRows = rows.filter(r =>
        r.metric_delta_pct !== null && r.metric_delta_pct < -5
    );

    if (negativeRows.length > 0) {
        lines.push(``);
        lines.push(`## Failed Pattern Detected (Auto-Log)`);
        for (const row of negativeRows.slice(0, 5)) {
            lines.push(``);
            lines.push(`### [${row.client_name || row.client_id}] ${row.action_area} — DEGRADED`);
            lines.push(`- **Action ID:** ${row.id}`);
            lines.push(`- **Recommendation:** ${String(row.recommendation || '').slice(0, 150)}`);
            lines.push(`- **Primary Metric:** ${row.primary_metric}`);
            lines.push(`- **Before:** ${row.metric_value_before} → **After:** ${row.metric_value_after}`);
            lines.push(`- **Delta:** ${row.metric_delta_pct !== null ? `${row.metric_delta_pct >= 0 ? '+' : ''}${row.metric_delta_pct.toFixed(1)}%` : 'n/a'}`);
            lines.push(`- **Delegated Worker:** ${row.delegated_worker || 'n/a'}`);
            lines.push(`- **Created:** ${row.created_at}`);
            lines.push(`- **Lesson:** AVOID — this pattern degraded performance for this client/action_area`);
        }
    }

    // Failed executions
    const failedRows = await dbAll(`
        SELECT id, client_id, action_area, recommendation, last_result,
               failure_count, dead_letter_reason, created_at
        FROM strategy_action_queue
        WHERE status IN ('failed', 'dead_letter')
          AND updated_at >= datetime('now', '-7 days')
        ORDER BY updated_at DESC
        LIMIT 5
    `);
    if (failedRows.length > 0) {
        lines.push(``);
        lines.push(`## Failed Executions (7 days)`);
        for (const row of failedRows) {
            lines.push(``);
            lines.push(`### Action #${row.id} — ${row.action_area}`);
            lines.push(`- **Error:** ${String(row.last_result || row.dead_letter_reason || 'unknown').slice(0, 200)}`);
            lines.push(`- **Failure Count:** ${row.failure_count}`);
            lines.push(`- **Created:** ${row.created_at}`);
        }
    }

    return lines.join('\n');
}

// ─── Generate self-evolving experiments ────────────────────────────────────
async function generateSelfEvolving(rows) {
    const now = ts();
    const lines = [];

    lines.push(`# Self-Evolving — Active Experiments`);
    lines.push(`## Auto-Updated: ${now}`);
    lines.push(``);

    // New experiments: recently approved actions with zero baseline
    const newExps = rows.filter(r => r.metric_status === 'completed_zero_baseline');
    if (newExps.length > 0) {
        lines.push(`## 🧪 New Experiments (Zero Baseline — Awaiting Verdict)`);
        for (const row of newExps.slice(0, 5)) {
            lines.push(``);
            lines.push(`### [${row.client_name || row.client_id}] ${row.action_area}`);
            lines.push(`- **Action ID:** ${row.id}`);
            lines.push(`- **Recommendation:** ${String(row.recommendation || '').slice(0, 150)}`);
            lines.push(`- **Primary Metric:** ${row.primary_metric}`);
            lines.push(`- **Delegated Worker:** ${row.delegated_worker || 'n/a'}`);
            lines.push(`- **Created:** ${row.created_at}`);
            lines.push(`- **Verdict:** PENDING — next metric_after check will determine success/failure`);
        }
    }

    // Check skill-trigger-log for experiments
    const skillLogCount = await dbGet(`SELECT COUNT(*) as cnt FROM skill_trigger_log WHERE created_at >= datetime('now', '-7 days')`);
    lines.push(``);
    lines.push(`## 📊 Skill Trigger Activity (7 days)`);
    lines.push(`- **Total skill triggers logged:** ${skillLogCount?.cnt || 0}`);
    lines.push(`- **Source:** skill_trigger_log table (executor.js middleware)`);
    lines.push(``);

    return lines.join('\n');
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function run() {
    const args = process.argv.slice(2);
    dryRun = args.includes('--dry-run');

    console.log(`\n🧠 Memory Tier Populator — ${today()}${dryRun ? ' [DRY RUN]' : ''}`);
    console.log('─'.repeat(60));

    // Ensure directories
    for (const dir of [MEMORY_ROOT, SELF_EVOLVING]) {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }

    // Fetch data
    const rows = await getExecutedOutcomes({ days: 7 });
    console.log(`  📊 Found ${rows.length} executed actions with metric tracking`);

    // Generate HOT
    console.log(`\n  📝 Generating HOT tier...`);
    const hotPath = path.join(MEMORY_ROOT, 'HOT', 'current_issues.md');
    const hotContent = await generateHotIssues(rows);
    writeFile(hotPath, hotContent);

    // Generate WARM
    console.log(`\n  📝 Generating WARM tier...`);
    const warmPath = path.join(MEMORY_ROOT, 'WARM', 'strategy-patterns.md');
    const warmContent = await generateWarmPatterns(rows);
    writeFile(warmPath, warmContent);

    // Generate COLD
    console.log(`\n  📝 Generating COLD tier...`);
    const coldPath = path.join(MEMORY_ROOT, 'COLD', 'lessons-learned.md');
    const coldContent = await generateColdLessons(rows);
    writeFile(coldPath, coldContent);

    // Generate Self-Evolving
    console.log(`\n  📝 Generating self-evolving tier...`);
    const sePath = path.join(SELF_EVOLVING, 'experiments.md');
    const seContent = await generateSelfEvolving(rows);
    writeFile(sePath, seContent);

    // Summary
    console.log(`\n✅ Memory tier populated successfully`);
    console.log(`   HOT: ${hotPath}`);
    console.log(`   WARM: ${warmPath}`);
    console.log(`   COLD: ${coldPath}`);
    console.log(`   SELF-EVOLVING: ${sePath}`);

    db.close();
    process.exit(0);
}

run().catch(e => {
    console.error('Error:', e.message);
    db.close();
    process.exit(1);
});