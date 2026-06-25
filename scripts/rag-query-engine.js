// scripts/rag-query-engine.js
// RAG Semantic Query Engine - Searches similar patterns for recommendations
// Uses keyword overlap + topic hashing for similarity (no external vector DB required)

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const crypto = require('crypto');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 30000);

const CRON_NAME = 'rag-query-engine';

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
    if (!text) return [];
    const words = text.toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 2)
        .filter(w => !['the','and','for','with','from','this','that','were','been','have','has','had','not','but','out','all','any','you','your','was','are'].includes(w));
    return [...new Set(words)];
}

function computeTopicHash(keywords) {
    return crypto.createHash('md5').update(keywords.join(' ')).digest('hex').substring(0, 12);
}

function calculateSimilarity(keywords1, keywords2) {
    if (!keywords1.length || !keywords2.length) return 0;
    const set2 = new Set(keywords2);
    const intersection = keywords1.filter(k => set2.has(k)).length;
    const union = new Set([...keywords1, ...keywords2]).size;
    return union > 0 ? intersection / union : 0;
}

// ─── Query for similar patterns ──────────────────────────────────────────────

async function querySimilarPatterns(query, clientId = null, options = {}) {
    const {
        limit = 5,
        minConfidence = 0.3,
        minRelevance = 0
    } = options;

    const queryKeywords = extractKeywords(query);
    const queryHash = computeTopicHash(queryKeywords);

    console.log(`[${CRON_NAME}] Query keywords: ${queryKeywords.slice(0, 10).join(', ')}...`);

    // Get all candidate embeddings
    let sql = `
        SELECT rpe.*, c.nama as client_name
        FROM rag_pattern_embeddings rpe
        LEFT JOIN clients c ON rpe.client_id = c.client_id
        WHERE rpe.confidence >= ?
          AND rpe.relevance_score >= ?
    `;
    const params = [minConfidence, minRelevance];

    if (clientId) {
        sql += ` AND (rpe.client_id = ? OR rpe.client_id IS NULL)`;
        params.push(clientId);
    }

    sql += ` ORDER BY rpe.relevance_score DESC, rpe.confidence DESC LIMIT ?`;
    params.push(limit * 3);

    const candidates = await dbAll(sql, params);

    // Score by keyword overlap
    const scored = candidates.map(c => {
        const embedKeywords = extractKeywords(c.keywords);
        const similarity = calculateSimilarity(queryKeywords, embedKeywords);
        return { ...c, similarity };
    }).sort((a, b) => b.similarity - a.similarity);

    // Update access counts
    for (const match of scored.slice(0, limit)) {
        await dbRun(`
            UPDATE rag_pattern_embeddings
            SET access_count = access_count + 1, last_accessed_at = datetime('now')
            WHERE id = ?
        `, [match.id]);
    }

    return scored.slice(0, limit);
}

// ─── Get recommendations for client ─────────────────────────────────────────

async function getRecommendationsForClient(clientId, situation, limit = 3) {
    const patterns = await querySimilarPatterns(situation, clientId, { limit });

    if (patterns.length === 0) {
        // Fallback: get best general patterns
        const general = await dbAll(`
            SELECT rpe.*, c.nama as client_name
            FROM rag_pattern_embeddings rpe
            LEFT JOIN clients c ON rpe.client_id = c.client_id
            WHERE rpe.relevance_score >= 0.5
              AND rpe.confidence >= 0.5
            ORDER BY rpe.relevance_score DESC, rpe.confidence DESC
            LIMIT ?
        `, [limit]);

        return general.map(g => ({
            ...g,
            source_type: 'fallback',
            recommendation: g.text_content?.substring(0, 200) || g.keywords?.substring(0, 100)
        }));
    }

    return patterns.map(p => ({
        id: p.id,
        pattern_id: p.pattern_id,
        client_id: p.client_id,
        client_name: p.client_name,
        text_content: p.text_content?.substring(0, 200),
        keywords: p.keywords?.substring(0, 100),
        confidence: p.confidence,
        relevance_score: p.relevance_score,
        similarity: p.similarity,
        source: p.source,
        recommendation: p.text_content?.substring(0, 200) || p.keywords?.substring(0, 100)
    }));
}

// ─── Semantic search summary ──────────────────────────────────────────────────

async function getSemanticSearchStats() {
    const total = await dbGet(`SELECT COUNT(*) as cnt FROM rag_pattern_embeddings`);
    const bySource = await dbAll(`
        SELECT source, COUNT(*) as cnt, AVG(confidence) as avg_conf, AVG(relevance_score) as avg_rel
        FROM rag_pattern_embeddings
        GROUP BY source
    `);
    const recent = await dbAll(`
        SELECT id, source, text_content, confidence, relevance_score, last_accessed_at
        FROM rag_pattern_embeddings
        WHERE last_accessed_at IS NOT NULL
        ORDER BY last_accessed_at DESC
        LIMIT 5
    `);

    return { total: total?.cnt || 0, bySource, recent };
}

// ─── Main query interface ─────────────────────────────────────────────────────

async function runQuery(query, clientId = null, options = {}) {
    console.log(`[${CRON_NAME}] Query: "${query.substring(0, 50)}..."`);

    const results = await querySimilarPatterns(query, clientId, {
        limit: options.limit || 5,
        minConfidence: options.minConfidence || 0.3,
        minRelevance: options.minRelevance || 0
    });

    console.log(`[${CRON_NAME}] Found ${results.length} matching patterns`);

    return {
        ok: true,
        query,
        results: results.map(r => ({
            id: r.id,
            pattern_id: r.pattern_id,
            text_preview: r.text_content?.substring(0, 150),
            keywords: r.keywords?.substring(0, 80),
            confidence: r.confidence,
            relevance_score: r.relevance_score,
            similarity: r.similarity,
            source: r.source,
            client_name: r.client_name
        }))
    };
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function main() {
    const args = process.argv.slice(2);

    if (args.includes('--help') || args.includes('-h')) {
        console.log(`
Usage: node rag-query-engine.js <query> [options]

Options:
  --client-id <id>   Filter by client
  --limit <n>        Max results (default: 5)
  --stats            Show statistics

Examples:
  node rag-query-engine.js "bidding strategy for high CPC campaigns"
  node rag-query-engine.js "low conversion rate problem" --client-id client_xxx --limit 3
  node rag-query-engine.js --stats
        `);
        return;
    }

    if (args.includes('--stats')) {
        const stats = await getSemanticSearchStats();
        console.log(JSON.stringify(stats, null, 2));
        return;
    }

    const clientIdIdx = args.indexOf('--client-id');
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : null;
    const limitIdx = args.indexOf('--limit');
    const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1]) : 5;

    const query = args.filter(a => !a.startsWith('--'))[2] || 'campaign optimization';
    const options = { limit };

    const result = await runQuery(query, clientId, options);
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[${CRON_NAME}] Fatal:`, err.message);
        process.exit(1);
    });
}

module.exports = { runQuery, querySimilarPatterns, getRecommendationsForClient, getSemanticSearchStats };
