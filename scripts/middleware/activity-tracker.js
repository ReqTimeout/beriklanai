// scripts/middleware/activity-tracker.js
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

function ensureColumns() {
    db.all("PRAGMA table_info(daily_activity)", (err, rows) => {
        if (err || !rows) return;
        const cols = new Set(rows.map((r) => r.name));
        const addIfMissing = (name, type, defaultVal) => {
            if (!cols.has(name)) {
                db.run(`ALTER TABLE daily_activity ADD COLUMN ${name} ${type} DEFAULT ${defaultVal}`);
            }
        };

        addIfMissing('llm_calls_total', 'INTEGER', 0);
        addIfMissing('token_estimate', 'INTEGER', 0);
        addIfMissing('no_llm_runs', 'INTEGER', 0);
        addIfMissing('quality_useful', 'INTEGER', 0);
        addIfMissing('quality_not_useful', 'INTEGER', 0);
    });
}

ensureColumns();

function ensureSingleColumn(name, type, defaultVal) {
    return new Promise((resolve) => {
        db.run(`ALTER TABLE daily_activity ADD COLUMN ${name} ${type} DEFAULT ${defaultVal}`, () => resolve());
    });
}

async function handleMissingColumnAndRetry(err, retryFn) {
    const msg = String(err && err.message ? err.message : err || '');
    if (msg.includes('no column named no_llm_runs')) {
        await ensureSingleColumn('no_llm_runs', 'INTEGER', 0);
        return retryFn();
    }
    if (msg.includes('no column named llm_calls_total')) {
        await ensureSingleColumn('llm_calls_total', 'INTEGER', 0);
        return retryFn();
    }
    if (msg.includes('no column named token_estimate')) {
        await ensureSingleColumn('token_estimate', 'INTEGER', 0);
        return retryFn();
    }
    if (msg.includes('no column named quality_useful')) {
        await ensureSingleColumn('quality_useful', 'INTEGER', 0);
        return retryFn();
    }
    if (msg.includes('no column named quality_not_useful')) {
        await ensureSingleColumn('quality_not_useful', 'INTEGER', 0);
        return retryFn();
    }
    throw err;
}

async function trackActivity(type, count = 1, cost = 0) {
    const today = new Date().toISOString().split('T')[0];
    
    const doWrite = () => new Promise((resolve, reject) => {
        const column = {
            'article': 'articles_published',
            'index': 'urls_indexed',
            'ads': 'campaigns_monitored',
            'backlink': 'backlinks_submitted',
            'openrouter': 'openrouter_calls',
            'gemini': 'gemini_calls',
            'analytics': 'campaigns_monitored', // Using campaigns_monitored for analytics temporarily
            'llm-call': 'llm_calls_total',
            'no-llm-run': 'no_llm_runs',
        }[type];

        if (!column) return reject(new Error('Invalid activity type'));

        db.run(`
            INSERT INTO daily_activity (date, ${column}, est_cost)
            VALUES (?, ?, ?)
            ON CONFLICT(date) DO UPDATE SET 
                ${column} = ${column} + EXCLUDED.${column},
                est_cost = est_cost + EXCLUDED.est_cost
        `, [today, count, cost], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    try {
        return await doWrite();
    } catch (err) {
        return handleMissingColumnAndRetry(err, doWrite);
    }
}

async function trackTokenEstimate(tokens = 0, cost = 0) {
    const today = new Date().toISOString().split('T')[0];
    const doWrite = () => new Promise((resolve, reject) => {
        db.run(`
            INSERT INTO daily_activity (date, token_estimate, est_cost)
            VALUES (?, ?, ?)
            ON CONFLICT(date) DO UPDATE SET
                token_estimate = token_estimate + EXCLUDED.token_estimate,
                est_cost = est_cost + EXCLUDED.est_cost
        `, [today, Number(tokens) || 0, Number(cost) || 0], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    try {
        return await doWrite();
    } catch (err) {
        return handleMissingColumnAndRetry(err, doWrite);
    }
}

async function trackQuality(useful = true) {
    const today = new Date().toISOString().split('T')[0];
    const col = useful ? 'quality_useful' : 'quality_not_useful';
    const doWrite = () => new Promise((resolve, reject) => {
        db.run(`
            INSERT INTO daily_activity (date, ${col})
            VALUES (?, 1)
            ON CONFLICT(date) DO UPDATE SET
                ${col} = ${col} + 1
        `, [today], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });

    try {
        return await doWrite();
    } catch (err) {
        return handleMissingColumnAndRetry(err, doWrite);
    }
}

async function getDailySummary() {
    const today = new Date().toISOString().split('T')[0];
    return new Promise((resolve, reject) => {
        db.get("SELECT * FROM daily_activity WHERE date = ?", [today], (err, row) => {
            if (err) reject(err);
            else resolve(row || {
                articles_published: 0,
                urls_indexed: 0,
                campaigns_monitored: 0,
                backlinks_submitted: 0,
                openrouter_calls: 0,
                gemini_calls: 0,
                est_cost: 0,
                llm_calls_total: 0,
                token_estimate: 0,
                no_llm_runs: 0,
                quality_useful: 0,
                quality_not_useful: 0,
            });
        });
    });
}

async function getKPIStatus() {
    const summary = await getDailySummary();
    const totalQuality = (summary.quality_useful || 0) + (summary.quality_not_useful || 0);
    const qualityScore = totalQuality > 0
        ? ((summary.quality_useful || 0) / totalQuality) * 100
        : 0;
    return {
        llm_calls_total: summary.llm_calls_total || 0,
        no_llm_runs: summary.no_llm_runs || 0,
        token_estimate: summary.token_estimate || 0,
        est_cost: summary.est_cost || 0,
        quality_score_pct: Number(qualityScore.toFixed(1)),
    };
}

async function getActiveClientsCount() {
    return new Promise((resolve, reject) => {
        db.get("SELECT COUNT(*) as count FROM clients WHERE status = 'active'", (err, row) => {
            if (err) reject(err);
            else resolve(row.count);
        });
    });
}

module.exports = {
    trackActivity,
    trackTokenEstimate,
    trackQuality,
    getDailySummary,
    getKPIStatus,
    getActiveClientsCount,
};
