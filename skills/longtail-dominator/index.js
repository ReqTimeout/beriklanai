#!/usr/bin/env node
'use strict';

/**
 * longtail-dominator skill
 * Generate long-tail keyword clusters from seed keywords
 * Formula #6: Long-tail Domination (own 100 long-tails = 1 big keyword)
 */

const path = require('path');
const fs = require('fs');

// ─── Long-tail Generation Helpers ────────────────────────────────────────────

const LONGTAIL_PATTERNS = [
    { template: '{seed} jakarta untuk {audience}', weight: 3 },
    { template: '{seed} murah di {location}', weight: 2 },
    { template: '{seed} {specs} untuk {use_case}', weight: 2 },
    { template: 'jasa {seed} {location} terpercaya', weight: 2 },
    { template: '{seed} terbaik {location}', weight: 2 },
    { template: '{seed} untuk acara {event}', weight: 1 },
    { template: 'rental {seed} {location} harga terjangkau', weight: 2 },
    { template: '{seed} {location} 24 jam', weight: 1 },
    { template: '{seed} premium untuk {audience}', weight: 1 },
    { template: '{seed} untuk perusahaan {size}', weight: 1 },
];

const WORD_FILLERS = ['tersedia', 'populer', 'terbaik', 'terkangkau', 'cepat', 'mudah', 'praktis'];
const SPECS = ['50pcs', '100pcs', '1 unit', '2 unit', '5 orang', '10 orang', '20 orang', '30 orang'];
const LOCATIONS = ['jakarta', 'bandung', 'surabaya', 'bali', 'yogyakarta', 'semarang', 'medan'];
const AUDIENCES = ['karyawan', 'keluarga', 'mahasiswa', 'pelajar', 'party', 'acara kantor', 'liburan'];
const USE_CASES = ['perjalanan', 'liburan', 'kantor', 'acara', 'wedding', 'tour', 'city tour'];
const EVENTS = ['pernikahan', 'ulang tahun', '家', 'corporate', 'sekolah', 'komunitas'];

/**
 * Generate long-tail clusters from seed keywords
 * @param {string[]} seedKeywords - Base keywords to expand
 * @param {object} options - { count: max clusters to generate }
 * @returns {Array} Array of cluster objects with keyword, wordCount, competition, cpcEstimate
 */
function generateLongtailClusters(seedKeywords = [], options = {}) {
    const count = Math.min(options.count || 20, 50);
    const clusters = [];
    const seen = new Set();

    for (const seed of seedKeywords) {
        if (clusters.length >= count) break;

        const seedClean = seed.toLowerCase().trim();
        if (!seedClean || seedClean.length < 3) continue;

        // Extract root word (first 1-2 words)
        const seedWords = seedClean.split(/\s+/);
        const seedRoot = seedWords.slice(0, 2).join(' ');

        // Generate patterns
        for (const pattern of LONGTAIL_PATTERNS) {
            if (clusters.length >= count) break;

            // Replace placeholder
            let phrase = pattern.template.replace('{seed}', seedRoot);

            // Add random location
            if (phrase.includes('{location}')) {
                const loc = LOCATIONS[Math.floor(Math.random() * LOCATIONS.length)];
                phrase = phrase.replace('{location}', loc);
            }

            // Add random audience
            if (phrase.includes('{audience}')) {
                const aud = AUDIENCES[Math.floor(Math.random() * AUDIENCES.length)];
                phrase = phrase.replace('{audience}', aud);
            }

            // Add random use case
            if (phrase.includes('{use_case}')) {
                const uc = USE_CASES[Math.floor(Math.random() * USE_CASES.length)];
                phrase = phrase.replace('{use_case}', uc);
            }

            // Add random event
            if (phrase.includes('{event}')) {
                const ev = EVENTS[Math.floor(Math.random() * EVENTS.length)];
                phrase = phrase.replace('{event}', ev);
            }

            // Add specs occasionally
            if (phrase.includes('{specs}') && Math.random() > 0.5) {
                const sp = SPECS[Math.floor(Math.random() * SPECS.length)];
                phrase = phrase.replace('{specs}', sp);
            } else if (phrase.includes('{specs}')) {
                phrase = phrase.replace('{specs}', '').replace(/\s+/g, ' ').trim();
            }

            const phraseClean = phrase.replace(/\s+/g, ' ').trim();
            if (!phraseClean || phraseClean.length < 10 || seen.has(phraseClean)) continue;
            seen.add(phraseClean);

            const wordCount = phraseClean.split(/\s+/).length;
            const competition = classifyCompetition(wordCount);
            const cpcEstimate = estimateCpc(competition);

            clusters.push({
                keyword: phraseClean,
                seed: seedRoot,
                wordCount,
                competition,
                cpcEstimate,
                priority: competition === 'very-low' ? 'high' : competition === 'low' ? 'medium' : 'low',
                pattern: pattern.template,
            });
        }
    }

    // Sort by priority (high first) then by word count (more words first)
    clusters.sort((a, b) => {
        const priorityOrder = { high: 0, medium: 1, low: 2 };
        if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
            return priorityOrder[a.priority] - priorityOrder[b.priority];
        }
        return b.wordCount - a.wordCount;
    });

    return clusters.slice(0, count);
}

/**
 * Classify competition based on word count
 */
function classifyCompetition(wordCount) {
    if (wordCount >= 5) return 'very-low';
    if (wordCount >= 4) return 'low';
    if (wordCount >= 3) return 'medium';
    return 'high';
}

/**
 * Estimate CPC based on competition level
 */
function estimateCpc(competition) {
    const estimates = {
        'very-low': 500,    // Rp500
        'low': 1500,        // Rp1500
        'medium': 3000,    // Rp3000
        'high': 5000,      // Rp5000+
    };
    return estimates[competition] || estimates['high'];
}

/**
 * Analyze if a keyword is a good long-tail candidate
 */
function analyzeLongtailOpportunity(keyword, impressions, clicks, competitors = 0) {
    const wordCount = keyword.split(/\s+/).length;
    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;

    return {
        keyword,
        wordCount,
        competition: classifyCompetition(wordCount),
        cpcEstimate: estimateCpc(classifyCompetition(wordCount)),
        intent: ctr > 5 ? 'high' : ctr > 2 ? 'medium' : 'low',
        recommendation: wordCount >= 4 ? 'ADD' : wordCount >= 3 ? 'TEST' : 'SKIP',
    };
}

// ─── Export for Skill System ─────────────────────────────────────────────────
module.exports = {
    generateLongtailClusters,
    classifyCompetition,
    estimateCpc,
    analyzeLongtailOpportunity,
};

// ─── CLI for Testing ──────────────────────────────────────────────────────────
if (require.main === module) {
    const seeds = process.argv.slice(2);
    const clusters = generateLongtailClusters(seeds.length > 0 ? seeds : ['sewa bus', 'property agent'], { count: 20 });

    console.log(`Generated ${clusters.length} long-tail keyword clusters:\n`);
    for (const c of clusters) {
        console.log(`[${c.priority.toUpperCase()}] ${c.keyword} (${c.wordCount} words, ~Rp${c.cpcEstimate} est CPC)`);
    }
}
