// scripts/rag-pattern-learner.js
// RAG Pattern Learning - Extracts, stores and updates strategy patterns
// Uses simple keyword/topic embedding for similarity matching (no external vector DB required)

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const crypto = require('crypto');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 30000);

const CRON_NAME = 'rag-pattern-learner';

// ─── Tables ────────────────────────────────────────────────────────────────────

async function ensureRagTables() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS rag_pattern_embeddings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pattern_id INTEGER NOT NULL,
            client_id TEXT,
            source TEXT NOT NULL,
            text_content TEXT NOT NULL,
            topic_hash TEXT NOT NULL,
            keywords TEXT NOT NULL,
            confidence REAL DEFAULT 0.5,
            learned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_accessed_at DATETIME,
            access_count INTEGER DEFAULT 0,
            relevance_score REAL DEFAULT 0,
            FOREIGN KEY (pattern_id) REFERENCES strategy_patterns(id),
            FOREIGN KEY (client_id) REFERENCES clients(client_id),
            UNIQUE(pattern_id, source)
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_rag_embeddings_topic
        ON rag_pattern_embeddings(topic_hash, relevance_score DESC)
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_rag_embeddings_client
        ON rag_pattern_embeddings(client_id, last_accessed_at DESC)
    `);

    await dbRun(`
        CREATE TABLE IF NOT EXISTS rag_learning_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pattern_id INTEGER,
            client_id TEXT,
            action TEXT NOT NULL,
            old_value TEXT,
            new_value TEXT,
            learned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (pattern_id) REFERENCES strategy_patterns(id),
            FOREIGN KEY (client_id) REFERENCES clients(client_id)
        )
    `);
}

// ─── Helpers ───────────────────────────────────────────────────────────────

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

function extractKeywords(text) {
    if (!text) return '';
    const words = text.toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 2)
        .filter(w => !['the','and','for','with','from','this','that','were','been','have','has','had','not','but','out','all','any','you','your','was','are'].includes(w));
    return [...new Set(words)].slice(0, 50).join(' ');
}

function computeTopicHash(keywords) {
    return crypto.createHash('md5').update(keywords).digest('hex').substring(0, 12);
}

// ─── Learn from strategy patterns ──────────────────────────────────────────

async function learnFromStrategyPatterns() {
    const patterns = await dbAll(`
        SELECT id, client_id, pattern_text, confidence, evidence,
               confirmed_at, times_repeated, success_count, failure_count
        FROM strategy_patterns
        WHERE pattern_status IN ('learning', 'confirmed')
          AND confirmed_at IS NOT NULL
          AND pattern_text IS NOT NULL
        ORDER BY confirmed_at DESC
        LIMIT 100
    `);

    let learned = 0;
    for (const p of patterns) {
        const keywords = extractKeywords(p.pattern_text + ' ' + p.evidence);
        const topicHash = computeTopicHash(keywords);

        const successRate = p.success_count + p.failure_count > 0
            ? p.success_count / (p.success_count + p.failure_count)
            : p.confidence;

        await dbRun(`
            INSERT OR REPLACE INTO rag_pattern_embeddings
            (pattern_id, client_id, source, text_content, topic_hash, keywords, confidence, relevance_score)
            VALUES (?, ?, 'strategy_patterns', ?, ?, ?, ?, ?)
        `, [p.id, p.client_id, p.pattern_text, topicHash, keywords, p.confidence, successRate]);

        await dbRun(`
            INSERT INTO rag_learning_log (pattern_id, client_id, action, new_value)
            VALUES (?, ?, 'learned', ?)
        `, [p.id, p.client_id, `confidence=${p.confidence}, successRate=${successRate.toFixed(2)}`]);

        learned++;
    }

    return learned;
}

// ─── Learn from playbook bank ───────────────────────────────────────────────

async function learnFromPlaybooks() {
    const playbooks = await dbAll(`
        SELECT id, name, industry, geography, budget_range,
               winning_patterns_json, kpi_targets_json, success_rate, times_applied
        FROM playbook_bank
        WHERE status = 'active'
          AND success_rate > 0.3
        LIMIT 50
    `);

    let learned = 0;
    for (const pb of playbooks) {
        const textContent = [
            pb.name,
            pb.industry,
            pb.geography,
            pb.budget_range,
            pb.winning_patterns_json,
            pb.kpi_targets_json
        ].filter(Boolean).join(' ');

        const keywords = extractKeywords(textContent);
        const topicHash = computeTopicHash(keywords);

        await dbRun(`
            INSERT OR IGNORE INTO rag_pattern_embeddings
            (pattern_id, source, text_content, topic_hash, keywords, confidence, relevance_score)
            VALUES (?, 'playbook_bank', ?, ?, ?, ?, ?)
        `, [pb.id, textContent, topicHash, keywords, pb.success_rate, pb.success_rate]);

        await dbRun(`
            INSERT INTO rag_learning_log (pattern_id, action, new_value)
            VALUES (?, 'playbook_learned', ?)
        `, [pb.id, `playbook=${pb.name}, success_rate=${pb.success_rate}`]);

        learned++;
    }

    return learned;
}

// ─── Learn from approved strategy actions ───────────────────────────────────

async function learnFromStrategyActions() {
    const actions = await dbAll(`
        SELECT saq.id, saq.client_id, saq.action_area, saq.recommendation, saq.expected_outcome,
               saq.created_at, saq.status, c.nama as client_name
        FROM strategy_action_queue saq
        LEFT JOIN clients c ON saq.client_id = c.client_id
        WHERE saq.status IN ('approved', 'applied', 'completed')
          AND saq.created_at > datetime('now', '-30 days')
        ORDER BY saq.created_at DESC
        LIMIT 50
    `);

    let learned = 0;
    for (const a of actions) {
        const textContent = `${a.action_area} ${a.recommendation} ${a.expected_outcome} ${a.client_name}`;
        const keywords = extractKeywords(textContent);
        const topicHash = computeTopicHash(keywords);

        await dbRun(`
            INSERT OR IGNORE INTO rag_pattern_embeddings
            (pattern_id, client_id, source, text_content, topic_hash, keywords, confidence, relevance_score)
            VALUES (?, ?, 'strategy_action', ?, ?, ?, ?, ?)
        `, [a.id, a.client_id, textContent, topicHash, keywords, 0.6, 0.7]);

        learned++;
    }

    return learned;
}

// ─── Update relevance scores based on access ─────────────────────────────────

async function updateRelevanceScores() {
    await dbRun(`
        UPDATE rag_pattern_embeddings
        SET relevance_score = confidence * (1 + 0.1 * access_count)
        WHERE access_count > 0
    `);
}

// ─── Main learner ────────────────────────────────────────────────────────────

async function runPatternLearner() {
    await ensureRagTables();

    console.log(`[${CRON_NAME}] Starting pattern learning...`);

    const [fromPatterns, fromPlaybooks, fromActions] = await Promise.all([
        learnFromStrategyPatterns(),
        learnFromPlaybooks(),
        learnFromStrategyActions()
    ]);

    await updateRelevanceScores();

    const totalEmbeddings = await dbGet(`SELECT COUNT(*) as cnt FROM rag_pattern_embeddings`);

    console.log(`[${CRON_NAME}] Learning complete:`);
    console.log(`  - From strategy patterns: ${fromPatterns}`);
    console.log(`  - From playbooks: ${fromPlaybooks}`);
    console.log(`  - From strategy actions: ${fromActions}`);
    console.log(`  - Total embeddings: ${totalEmbeddings?.cnt || 0}`);

    return {
        ok: true,
        learned: { patterns: fromPatterns, playbooks: fromPlaybooks, actions: fromActions },
        totalEmbeddings: totalEmbeddings?.cnt || 0
    };
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
    const args = process.argv.slice(2);

    if (args.includes('--help') || args.includes('-h')) {
        console.log(`
Usage: node rag-pattern-learner.js [options]

Options:
  --help              Show this help
        `);
        return;
    }

    const result = await runPatternLearner();
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[${CRON_NAME}] Fatal:`, err.message);
        process.exit(1);
    });
}

module.exports = { runPatternLearner };
