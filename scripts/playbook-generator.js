#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();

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

async function ensurePlaybookTables() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS playbook_bank (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            industry TEXT,
            geography TEXT,
            budget_range TEXT,
            phases_json TEXT,
            winning_patterns_json TEXT,
            failed_patterns_json TEXT,
            kpi_targets_json TEXT,
            success_rate REAL DEFAULT 0,
            times_applied INTEGER DEFAULT 0,
            version TEXT DEFAULT '1.0',
            status TEXT DEFAULT 'active',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await dbRun(`
        CREATE TABLE IF NOT EXISTS playbook_applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            playbook_id INTEGER NOT NULL,
            client_id TEXT NOT NULL,
            applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            result_score REAL,
            status TEXT DEFAULT 'pending',
            notes TEXT,
            FOREIGN KEY(playbook_id) REFERENCES playbook_bank(id),
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )
    `);
}

function deriveIndustry(serviceText) {
    const text = String(serviceText || '').toLowerCase();
    if (text.includes('property') || text.includes('real-estate')) return 'real-estate';
    if (text.includes('ecommerce') || text.includes('shop')) return 'e-commerce';
    if (text.includes('b2b')) return 'b2b-services';
    if (text.includes('travel')) return 'travel';
    return 'general';
}

function buildPlaybookPayload(industry, stats, patternRows) {
    const phases = [
        {
            phase: 1,
            name: 'Foundation',
            goal: 'Stabilkan tracking, baseline KPI, dan quality traffic.',
            duration_weeks: 4,
        },
        {
            phase: 2,
            name: 'Scale',
            goal: 'Scale channel dengan conversion efficiency terbaik.',
            duration_weeks: 4,
        },
    ];

    const winningPatterns = patternRows.slice(0, 8).map((r) => ({
        pattern: `${r.action_area || 'general-optimization'} | ${String(r.recommendation || '').slice(0, 180)}`,
        confidence: Number(r.success_rate || 0),
        evidence: `success=${Number(r.done_count || 0)} failed=${Number(r.failed_count || 0)} total=${Number(r.total_count || 0)}`,
    }));

    const failedPatterns = patternRows
        .filter((r) => Number(r.failed_count || 0) > Number(r.done_count || 0))
        .slice(0, 5)
        .map((r) => ({
            pattern: `${r.action_area || 'general-optimization'} | ${String(r.recommendation || '').slice(0, 180)}`,
            confidence: Number(r.failure_rate || 0),
            evidence: `failed=${Number(r.failed_count || 0)} done=${Number(r.done_count || 0)}`,
        }));

    const kpiTargets = {
        month_1: {
            overall_score: Number(stats.avg_score || 55),
            ads_efficiency: Number(stats.avg_ads_score || 50),
            seo_score: Number(stats.avg_seo_score || 50),
        },
        month_3: {
            overall_score: Math.min(100, Number(stats.avg_score || 55) + 8),
            ads_efficiency: Math.min(100, Number(stats.avg_ads_score || 50) + 10),
            seo_score: Math.min(100, Number(stats.avg_seo_score || 50) + 10),
        },
    };

    return {
        name: `Playbook ${industry.toUpperCase()}`,
        industry,
        geography: 'indonesia',
        budget_range: 'dynamic',
        phases_json: JSON.stringify(phases),
        winning_patterns_json: JSON.stringify(winningPatterns),
        failed_patterns_json: JSON.stringify(failedPatterns),
        kpi_targets_json: JSON.stringify(kpiTargets),
        success_rate: Number(stats.avg_success_rate || 0),
    };
}

async function generateForIndustry(industry) {
    const industryClients = await dbAll(
        `SELECT client_id, layanan
         FROM clients
         WHERE status IN ('active', 'pending-data')`
    );

    const industryClientIds = industryClients
        .filter((row) => deriveIndustry(row.layanan) === industry)
        .map((row) => row.client_id)
        .filter(Boolean);

    if (industryClientIds.length === 0) {
        return { industry, mode: 'skipped', reason: 'no-clients-for-industry' };
    }

    const placeholders = industryClientIds.map(() => '?').join(', ');

    const stats = await dbGet(
        `SELECT
            COALESCE(AVG(ds.overall_score), 55) AS avg_score,
            COALESCE(AVG(ds.google_ads_score), 50) AS avg_ads_score,
            COALESCE(AVG(ds.seo_score), 50) AS avg_seo_score,
            COALESCE(AVG(CASE WHEN q.status = 'done' THEN 1 ELSE 0 END), 0) AS avg_success_rate
         FROM clients c
         LEFT JOIN division_scores ds ON ds.client_id = c.client_id
         LEFT JOIN strategy_action_queue q ON q.client_id = c.client_id
         WHERE c.client_id IN (${placeholders})`,
        industryClientIds
    );

    const patternRows = await dbAll(
        `SELECT
            action_area,
            recommendation,
            SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_count,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
            SUM(CASE WHEN status IN ('done', 'failed') THEN 1 ELSE 0 END) AS total_count,
            CASE
                WHEN SUM(CASE WHEN status IN ('done', 'failed') THEN 1 ELSE 0 END) = 0 THEN 0
                ELSE 1.0 * SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END)
                     / SUM(CASE WHEN status IN ('done', 'failed') THEN 1 ELSE 0 END)
            END AS success_rate,
            CASE
                WHEN SUM(CASE WHEN status IN ('done', 'failed') THEN 1 ELSE 0 END) = 0 THEN 0
                ELSE 1.0 * SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END)
                     / SUM(CASE WHEN status IN ('done', 'failed') THEN 1 ELSE 0 END)
            END AS failure_rate
         FROM strategy_action_queue
         WHERE client_id IN (${placeholders})
         GROUP BY action_area, recommendation
         HAVING SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) >= 3
         ORDER BY success_rate DESC, done_count DESC
         LIMIT 40`,
        industryClientIds
    );

    if (patternRows.length === 0) {
        return { industry, mode: 'skipped', reason: 'no-winning-strategy-ge-3x' };
    }

    const payload = buildPlaybookPayload(industry, stats || {}, patternRows);

    const existing = await dbGet(
        `SELECT id FROM playbook_bank WHERE industry = ? ORDER BY updated_at DESC LIMIT 1`,
        [industry]
    );

    if (existing?.id) {
        await dbRun(
            `UPDATE playbook_bank
             SET name = ?, geography = ?, budget_range = ?, phases_json = ?,
                 winning_patterns_json = ?, failed_patterns_json = ?, kpi_targets_json = ?,
                 success_rate = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [
                payload.name,
                payload.geography,
                payload.budget_range,
                payload.phases_json,
                payload.winning_patterns_json,
                payload.failed_patterns_json,
                payload.kpi_targets_json,
                payload.success_rate,
                existing.id,
            ]
        );
        return { playbook_id: existing.id, industry, mode: 'updated' };
    }

    const ins = await dbRun(
        `INSERT INTO playbook_bank
         (name, industry, geography, budget_range, phases_json, winning_patterns_json,
          failed_patterns_json, kpi_targets_json, success_rate, times_applied, version, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '1.0', 'active')`,
        [
            payload.name,
            payload.industry,
            payload.geography,
            payload.budget_range,
            payload.phases_json,
            payload.winning_patterns_json,
            payload.failed_patterns_json,
            payload.kpi_targets_json,
            payload.success_rate,
        ]
    );

    return { playbook_id: ins.lastID, industry, mode: 'created' };
}

async function runPlaybookGenerator(options = {}) {
    await ensurePlaybookTables();

    let industries = [];
    if (options.industry) {
        industries = [String(options.industry).toLowerCase()];
    } else {
        const rows = await dbAll(`SELECT DISTINCT layanan FROM clients WHERE layanan IS NOT NULL AND layanan != ''`);
        industries = [...new Set(rows.map((r) => deriveIndustry(r.layanan)).filter(Boolean))];
        if (industries.length === 0) industries = ['general'];
    }

    const results = [];
    for (const industry of industries) {
        const result = await generateForIndustry(industry);
        results.push(result);
    }

    return {
        industries,
        results,
        generated_at: new Date().toISOString(),
    };
}

async function main() {
    const args = process.argv.slice(2);
    const industryIdx = args.indexOf('--industry');
    const industry = industryIdx >= 0 ? args[industryIdx + 1] : null;
    const result = await runPlaybookGenerator({ industry });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[playbook-generator] fatal:', err.message);
        process.exit(1);
    });
}

module.exports = {
    runPlaybookGenerator,
    ensurePlaybookTables,
};
