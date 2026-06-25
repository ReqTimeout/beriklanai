#!/usr/bin/env node
'use strict';

/**
 * competitor-undercut skill
 * Target competitor keywords to steal high-intent audience
 * Formula #8: Competitor Spy → Competitor Steal
 */

const path = require('path');
const fs = require('fs');

// ─── Competitor Analysis ──────────────────────────────────────────────────────

/**
 * Known competitors by client (for Indonesia/Malaysia market)
 */
const KNOWN_COMPETITORS = {
    'for-yourtrip': ['foryoutour', 'sewa bus executive', 'charter bus jakarta', 'bus premium jakarta'],
    'for-you-tour': ['foryourtrip', 'sewa bus jakarta', 'rental mobil jakarta', 'rental bus jakarta'],
    'best-property': ['iproperty', 'propertyagent', 'listing property malaysia', 'free property listing'],
    'lisaboy': ['supplier kemasan', 'distributor kemasan', 'toko kemasan', 'grosir kemasan kosmetik'],
    'default': ['competitor', 'vs', 'alternative to', 'better than'],
};

/**
 * Generate competitor brand keywords to target
 */
function generateCompetitorKeywords(clientId, clientName = '') {
    const competitors = KNOWN_COMPETITORS[clientId] || KNOWN_COMPETITORS['default'];
    const keywords = [];

    for (const competitor of competitors) {
        // Pattern: brand name as keyword
        keywords.push({
            keyword: competitor.toLowerCase(),
            type: 'competitor_brand',
            competition: 'medium',  // Will be medium since competitor is bidding on own name
            cpcEstimate: 3000,     // Brand terms usually higher CPC
            strategy: 'UNDERCUT',
            message: `Target competitor "${competitor}" brand terms`,
        });

        // Pattern: "vs [Competitor]"
        keywords.push({
            keyword: `vs ${competitor}`,
            type: 'competitor_comparison',
            competition: 'low',
            cpcEstimate: 1500,
            strategy: 'DIFFERENTIATE',
            message: `Position as better alternative to "${competitor}"`,
        });

        // Pattern: "competitor + [benefit]"
        const benefits = ['murah', 'terbaik', 'terkangkau', 'terpercaya', 'premium'];
        for (const benefit of benefits.slice(0, 2)) {
            keywords.push({
                keyword: `${competitor} ${benefit}`,
                type: 'competitor_benefit',
                competition: 'low',
                cpcEstimate: 1500,
                strategy: 'BENEFIT_COMPARISON',
                message: `Highlight value vs "${competitor}": ${benefit}`,
            });
        }
    }

    return keywords;
}

/**
 * Generate ad copy that positions against competitor
 */
function generateCompetitorAdCopy(competitorName, ourBenefits = []) {
    const templates = [
        {
            headline: `Better Than {competitor}`,
            description: `Get {benefit} without the high costs. Free consultation available.`,
        },
        {
            headline: `{benefit} - Skip {competitor}`,
            description: `We offer better rates and flexible options. Contact us now!`,
        },
        {
            headline: `Why Pay More at {competitor}?`,
            description: `Our {benefit} solutions save you money. WhatsApp for instant quote.`,
        },
    ];

    const benefit = ourBenefits[0] || 'affordable pricing';
    const template = templates[Math.floor(Math.random() * templates.length)];

    return {
        headlines: [
            template.headline.replace('{competitor}', competitorName).replace('{benefit}', benefit),
            `Skip ${competitorName} - Contact Us`,
            `Free Quote - No ${competitorName} Costs`,
        ],
        descriptions: [
            template.description.replace('{competitor}', competitorName).replace('{benefit}', benefit),
            `Call/WA now for same-day response and best pricing guaranteed.`,
        ],
        cta: 'WhatsApp Now',
    };
}

/**
 * Analyze competitor opportunity score
 */
function analyzeCompetitorOpportunity(competitorKeyword, ourPosition, competitorPosition, searchVolume) {
    // If we're already ahead, no need to target
    if (ourPosition <= competitorPosition && ourPosition <= 3) {
        return {
            opportunity: 'LOW',
            reason: 'We already outrank this competitor',
            recommendation: 'MONITOR',
        };
    }

    // If competitor is ahead and search volume is high
    if (competitorPosition < ourPosition && searchVolume > 100) {
        return {
            opportunity: 'HIGH',
            reason: `Competitor ahead (pos ${competitorPosition}) with high volume (${searchVolume})`,
            recommendation: 'TARGET_AGGRESSIVELY',
        };
    }

    // If competitor is ahead but we have differentiated offering
    if (competitorPosition < ourPosition) {
        return {
            opportunity: 'MEDIUM',
            reason: `Competitor ahead but we can differentiate on ${ourBenefits || 'price'}`,
            recommendation: 'TARGET_WITH_DIFFERENTIATION',
        };
    }

    return {
        opportunity: 'LOW',
        reason: 'Limited opportunity',
        recommendation: 'SKIP',
    };
}

/**
 * Find competitor keywords from auction insights data
 */
function findCompetitorKeywordsFromAuctions(auctionData = []) {
    const competitorTerms = [];

    for (const entry of auctionData) {
        const competitors = entry.competitors || [];

        for (const comp of competitors) {
            if (!comp.name || comp.name.length < 3) continue;

            // Extract brand names from competitor names
            const brandMatch = comp.name.match(/([a-z]+)/gi);
            if (brandMatch && brandMatch.length > 0) {
                const brand = brandMatch[0].toLowerCase();

                competitorTerms.push({
                    competitorName: brand,
                    keyword: brand,
                    impressionShare: comp.impressionShare || 0,
                    avgPosition: comp.avgPosition || comp.position || 99,
                    opportunityScore: calculateOpportunityScore(comp),
                });
            }
        }
    }

    // Dedupe and sort by opportunity score
    const seen = new Set();
    const unique = [];
    for (const term of competitorTerms) {
        if (!seen.has(term.competitorName)) {
            seen.add(term.competitorName);
            unique.push(term);
        }
    }

    unique.sort((a, b) => b.opportunityScore - a.opportunityScore);

    return unique;
}

function calculateOpportunityScore(comp) {
    const impressionShare = comp.impressionShare || 0;
    const position = comp.avgPosition || comp.position || 99;
    const searches = comp.searches || comp.searchVolume || 0;

    // Higher score for:
    // - High impression share (competitor is strong)
    // - Position 1-3 (worth targeting)
    // - High search volume

    let score = impressionShare * 0.3;
    score += (10 - Math.min(position, 10)) * 10;
    score += Math.log10(searches + 1) * 5;

    return Math.round(score);
}

// ─── Export ─────────────────────────────────────────────────────────────────────
module.exports = {
    generateCompetitorKeywords,
    generateCompetitorAdCopy,
    analyzeCompetitorOpportunity,
    findCompetitorKeywordsFromAuctions,
    KNOWN_COMPETITORS,
};

// ─── CLI for Testing ──────────────────────────────────────────────────────────
if (require.main === module) {
    const testClients = ['for-yourtrip', 'best-property'];

    for (const clientId of testClients) {
        console.log(`\n=== Competitor keywords for ${clientId} ===\n`);
        const keywords = generateCompetitorKeywords(clientId);

        for (const kw of keywords.slice(0, 6)) {
            console.log(`[${kw.strategy}] ${kw.keyword}`);
            console.log(`  → ${kw.message} (~Rp${kw.cpcEstimate} est CPC)\n`);
        }
    }
}
