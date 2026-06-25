#!/usr/bin/env node
'use strict';

/**
 * zero-cpa-strategy skill
 * Classify and mine zero-competition keywords for Rp50-200 CPC
 * Formula #3: Zero-CPC Keyword Hack
 */

const sqlite3 = require('sqlite3').verbose();
const DB_PATH = '/root/.openclaw/workspace/agency.db';

// ─── Zero-CPC Analysis ─────────────────────────────────────────────────────────

/**
 * Classify keyword competition based on search term data
 */
function classifyCompetition(keyword, impressions, clicks, competitors = 0) {
    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
    const wordCount = keyword.split(/\s+/).length;

    // Zero competition signal: high impressions, low clicks (0-5%)
    // This means searchers are looking but no competitors bidding
    if (wordCount >= 5 && ctr < 5) return 'very-low';
    if (wordCount >= 4 && ctr < 8) return 'low';
    if (wordCount >= 3 && ctr < 12) return 'medium';
    return 'high';
}

/**
 * Estimate CPC based on competition classification
 */
function estimateCpc(competition) {
    const estimates = {
        'very-low': 500,    // Rp500 - very few competitors
        'low': 1500,        // Rp1500 - few competitors
        'medium': 3000,    // Rp3000 - moderate
        'high': 5000,      // Rp5000+ - high competition
    };
    return estimates[competition] || estimates['high'];
}

/**
 * Analyze search term for zero-CPC opportunity
 */
function analyzeZeroCpcCandidate(searchTerm, impressions, clicks) {
    const wordCount = searchTerm.split(/\s+/).length;
    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;

    // Zero CPC signals:
    // 1. 4+ words (specific intent)
    // 2. High impressions but low CTR (<10%) = competition is low
    // 3. Low competitor count

    const classification = classifyCompetition(searchTerm, impressions, clicks);
    const cpcEstimate = estimateCpc(classification);

    // Opportunity score: higher = better zero-CPC candidate
    const opportunityScore =
        (wordCount >= 5 ? 30 : wordCount >= 4 ? 20 : wordCount >= 3 ? 10 : 0) +
        (ctr < 5 ? 25 : ctr < 10 ? 15 : ctr < 15 ? 5 : 0) +
        (classification === 'very-low' ? 30 : classification === 'low' ? 20 : classification === 'medium' ? 10 : 0);

    return {
        searchTerm,
        wordCount,
        impressions,
        clicks,
        ctr: ctr.toFixed(2),
        competition: classification,
        cpcEstimate,
        opportunityScore,
        recommendation: classification === 'very-low' ? 'ADD_IMMEDIATELY' :
                       classification === 'low' ? 'ADD' :
                       classification === 'medium' ? 'TEST' : 'SKIP',
    };
}

/**
 * Mine zero-CPC keywords from search terms table
 */
async function mineZeroCpcKeywords(db, clientId, options = {}) {
    const minImpressions = options.minImpressions || 10;
    const maxCpc = options.maxCpc || 2000;
    const limit = options.limit || 50;

    return new Promise((resolve, reject) => {
        const query = `
            SELECT
                search_term,
                SUM(impressions) as impressions,
                SUM(clicks) as clicks,
                SUM(spend) as spend
            FROM ads_search_terms
            WHERE client_id = ?
              AND impressions >= ?
            GROUP BY search_term
            ORDER BY impressions DESC
            LIMIT ?
        `;

        db.all(query, [clientId, minImpressions, limit], (err, rows) => {
            if (err) return reject(err);

            const candidates = [];
            for (const row of rows) {
                const analysis = analyzeZeroCpcCandidate(
                    row.search_term,
                    row.impressions,
                    row.clicks
                );

                if (analysis.cpcEstimate <= maxCpc && analysis.recommendation !== 'SKIP') {
                    candidates.push({
                        ...analysis,
                        spend: row.spend,
                        roi_potential: row.spend > 0 ? (row.clicks / row.spend) : 0,
                    });
                }
            }

            // Sort by opportunity score descending
            candidates.sort((a, b) => b.opportunityScore - a.opportunityScore);

            resolve(candidates);
        });
    });
}

/**
 * Get zero-CPC keywords already mined
 */
async function getMinedZeroCpcKeywords(db, clientId) {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT keyword, competition_level, estimated_cpc, impressions, ctr, status
            FROM zero_cpc_keywords
            WHERE client_id = ?
            ORDER BY competition_level ASC, impressions DESC
        `, [clientId], (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

// ─── Export ─────────────────────────────────────────────────────────────────────
module.exports = {
    classifyCompetition,
    estimateCpc,
    analyzeZeroCpcCandidate,
    mineZeroCpcKeywords,
    getMinedZeroCpcKeywords,
};

// ─── CLI for Testing ──────────────────────────────────────────────────────────
if (require.main === module) {
    const db = new sqlite3.Database(DB_PATH);

    const testTerms = [
        { term: 'sewa bus pensiun jakarta untuk karyawan', impressions: 150, clicks: 3 },
        { term: 'sewa bus jakarta', impressions: 500, clicks: 45 },
        { term: 'rental mobil premium untuk pernikahan jakarta', impressions: 80, clicks: 2 },
        { term: 'property agent malaysia free listing', impressions: 200, clicks: 8 },
    ];

    console.log('Zero-CPC Analysis:\n');
    for (const t of testTerms) {
        const result = analyzeZeroCpcCandidate(t.term, t.impressions, t.clicks);
        console.log(`[${result.recommendation}] ${result.searchTerm}`);
        console.log(`  → ${result.competition} competition, ~Rp${result.cpcEstimate} est CPC, score: ${result.opportunityScore}\n`);
    }

    db.close();
}
