#!/usr/bin/env node
/**
 * google-ads-strategist-v2.js
 * 
 * Google Ads Strategist Agent V2 - Menggunakan RAG System
 * 
 * WAJIB: Load data dari memory/clients/{domain}/ sebelum analisis
 * 
 * Usage:
 *   node scripts/google-ads-strategist-v2.js <domain>
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const path = require('path');
const fs = require('fs');

const WORKSPACE = '/root/.openclaw/workspace';
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');
const DB_PATH = path.join(WORKSPACE, 'agency.db');

// ============================================================
// RAG: Load dari memory/clients/{domain}/
// ============================================================

function loadClientContext(domain) {
    console.log('\n📚 RAG LOADING: ' + domain);
    console.log('='.repeat(60));
    
    const context = {
        domain: domain,
        sources: [],
        scraped: null,
        profile: null,
        goals: null
    };
    
    // SCRAPED CONTENT (PRIMARY DATA) - check multiple locations
    const scrapedPaths = [
        path.join(CLIENTS_DIR, domain, 'scraped_raw.txt'),
        path.join(CLIENTS_DIR, domain + '_scraped_raw.txt'),
        path.join(CLIENTS_DIR, domain.replace(/\./g, '_') + '_scraped_raw.txt')
    ];
    
    for (const scrapedPath of scrapedPaths) {
        if (fs.existsSync(scrapedPath)) {
            context.scraped = fs.readFileSync(scrapedPath, 'utf8');
            context.sources.push('scraped_raw.txt');
            console.log('   ✅ scraped_raw.txt (PRIMARY)');
            break;
        }
    }
    
    // PROFILE
    const profilePaths = [
        path.join(CLIENTS_DIR, domain, 'profile.md'),
        path.join(CLIENTS_DIR, domain + '_profile.md')
    ];
    
    for (const profilePath of profilePaths) {
        if (fs.existsSync(profilePath)) {
            context.profile = fs.readFileSync(profilePath, 'utf8');
            context.sources.push('profile.md');
            console.log('   ✅ profile.md');
            break;
        }
    }
    
    // GOALS
    const goalsPaths = [
        path.join(CLIENTS_DIR, domain, 'goals.md'),
        path.join(CLIENTS_DIR, domain + '_goals.md')
    ];
    
    for (const goalsPath of goalsPaths) {
        if (fs.existsSync(goalsPath)) {
            context.goals = fs.readFileSync(goalsPath, 'utf8');
            context.sources.push('goals.md');
            console.log('   ✅ goals.md');
            break;
        }
    }
    
    return context;
}

// ============================================================
// Parse Business dari Scraped Content
// ============================================================

function parseBusinessFromScraped(scraped) {
    if (!scraped) return null;
    
    const result = {
        title: null,
        meta: null,
        type: null,
        locations: [],
        pricing: [],
        services: []
    };
    
    // Extract title
    const titleMatch = scraped.match(/TITLE:\s*([^\n]+)/);
    if (titleMatch) result.title = titleMatch[1].trim();
    
    // Extract meta
    const metaMatch = scraped.match(/META:\s*([^\n]+)/);
    if (metaMatch) result.meta = metaMatch[1].trim();
    
    // Detect business type
    if (scraped.includes('property') && scraped.includes('listing')) {
        result.type = 'Property Listing Platform';
    } else if (scraped.includes('Bus Pariwisata') || scraped.includes('sewa bus')) {
        result.type = 'Tourism Vehicle Rental';
    } else if (scraped.includes('tour') && scraped.includes('bali')) {
        result.type = 'Tour Package Provider';
    } else if (scraped.includes('gamis') || scraped.includes('fashion')) {
        result.type = 'Fashion Retail';
    }
    
    // Extract locations
    const locs = ['Bandung', 'Jakarta', 'Yogyakarta', 'Bali', 'Surabaya', 
                  'Kuala Lumpur', 'Penang', 'Johor', 'Selangor', 'Malaysia',
                  'Lombok', 'Labuan Bajo', 'Jawa', 'Sabah'];
    for (const loc of locs) {
        if (scraped.includes(loc)) result.locations.push(loc);
    }
    
    return result;
}

// ============================================================
// Extract Keywords dari Website Content
// ============================================================

function extractKeywordsFromWebsite(scraped, businessType) {
    const keywords = [];
    
    if (businessType === 'Property Listing Platform') {
        // Best Property keywords
        const propertyLocs = ['Kuala Lumpur', 'Penang', 'Johor', 'Selangor', 'Sabah'];
        for (const loc of propertyLocs) {
            if (scraped.includes(loc)) {
                keywords.push('property agent ' + loc);
                keywords.push('property listing ' + loc);
                keywords.push('real estate ' + loc);
            }
        }
        
        if (scraped.includes('apartment')) keywords.push('apartment for sale Malaysia');
        if (scraped.includes('land')) keywords.push('land for sale Malaysia');
        
    } else if (businessType === 'Tourism Vehicle Rental') {
        // ForYourTrip keywords
        if (scraped.includes('Bandung')) {
            keywords.push('sewa bus pariwisata bandung');
            keywords.push('sewa elf bandung');
            keywords.push('rental mobil bandung');
            keywords.push('pariwisata bandung');
            keywords.push('tour bandung');
        }
        if (scraped.includes('Hiace')) keywords.push('sewa hiace bandung');
        if (scraped.includes('Jetbus')) keywords.push('sewa jetbus jumbo bandung');
        if (scraped.includes('Paket Wisata')) keywords.push('paket wisata bandung');
        
    } else if (businessType === 'Tour Package Provider') {
        if (scraped.includes('Bali')) {
            keywords.push('bali tour package');
            keywords.push('private tour bali');
            keywords.push('bali day trip');
            keywords.push('bali airport transfer');
        }
    }
    
    return [...new Set(keywords)];
}

// ============================================================
// Analyze Search Terms
// ============================================================

async function analyzeSearchTerms(domain) {
    const Database = require('better-sqlite3');
    const db = new Database(DB_PATH);
    
    const clientRow = db.prepare('SELECT client_id FROM clients WHERE domain = ?').get(domain);
    if (!clientRow) {
        db.close();
        return null;
    }
    
    const terms = db.prepare(`
        SELECT search_term, clicks, impressions, spend, conversions
        FROM ads_search_terms
        WHERE client_id = ?
        AND datetime(timestamp) >= datetime('now', '-30 day')
        ORDER BY spend DESC
        LIMIT 100
    `).all(clientRow.client_id);
    
    db.close();
    
    return terms;
}

// ============================================================
// MAIN ANALYSIS
// ============================================================

async function main() {
    const domain = process.argv[2] || 'bestproperty.biz';
    
    console.log('\n' + '='.repeat(70));
    console.log('🏆 GOOGLE ADS STRATEGY (RAG-POWERED)');
    console.log('   Domain: ' + domain);
    console.log('='.repeat(70));
    
    // Step 1: LOAD DATA DARI RAG
    const context = loadClientContext(domain);
    
    if (context.sources.length === 0) {
        console.log('\n❌ NO DATA. Run: node scripts/website-audit.js --domain ' + domain);
        return;
    }
    
    // Step 2: PARSE BUSINESS
    const business = parseBusinessFromScraped(context.scraped);
    
    console.log('\n📋 BUSINESS UNDERSTANDING:');
    console.log('   Type: ' + (business?.type || 'Unknown'));
    console.log('   Title: ' + (business?.title || 'N/A'));
    console.log('   Locations: ' + (business?.locations?.join(', ') || 'N/A'));
    
    // Step 3: EXTRACT KEYWORDS
    const keywords = extractKeywordsFromWebsite(context.scraped, business?.type);
    
    console.log('\n🔑 KEYWORDS (from website content):');
    for (const kw of keywords.slice(0, 10)) {
        console.log('   → ' + kw);
    }
    
    // Step 4: ANALYZE SEARCH TERMS
    console.log('\n🔎 SEARCH TERM ANALYSIS...');
    const searchTerms = await analyzeSearchTerms(domain);
    
    if (searchTerms && searchTerms.length > 0) {
        console.log('   Found: ' + searchTerms.length + ' terms');
        
        const relevant = [];
        const irrelevant = [];
        
        for (const term of searchTerms) {
            const text = (term.search_term || '').toLowerCase();
            
            // Relevance check
            const isRelevant = business?.locations?.some(loc => 
                text.includes(loc.toLowerCase())
            ) || keywords.some(kw => 
                text.includes(kw.toLowerCase().split(' ')[0])
            );
            
            // Irrelevant patterns
            const isIrrelevant = /free|gratis|tutorial|course|job|lowongan/i.test(text);
            
            if (isRelevant && !isIrrelevant) {
                relevant.push(term);
            } else {
                irrelevant.push(term);
            }
        }
        
        console.log('\n   ✅ RELEVANT: ' + relevant.length);
        console.log('   ❌ IRRELEVANT: ' + irrelevant.length);
        
        if (irrelevant.length > 0) {
            console.log('\n   🚫 NEGATIVE KEYWORDS RECOMMENDATION:');
            for (const t of irrelevant.slice(0, 5)) {
                if (t.clicks > 2 || t.spend > 5000) {
                    console.log('      ✗ ' + t.search_term + ' (' + t.clicks + ' clicks)');
                }
            }
        }
    } else {
        console.log('   ⚠️  No search term data in DB');
    }
    
    // Step 5: GENERATE RECOMMENDATIONS
    console.log('\n' + '='.repeat(70));
    console.log('📋 RECOMMENDATIONS:');
    console.log('='.repeat(70));
    
    if (business?.type === 'Property Listing Platform') {
        console.log('\n🏢 Business: Property Listing Platform (B2B for Agents)');
        console.log('\n💡 INSIGHT: Target adalah AGENTS yang mau listing property, BUKAN end buyers');
        console.log('\n✅ KEYWORDS yang BENAR:');
        console.log('   - property agent Malaysia');
        console.log('   - property listing platform Malaysia');
        console.log('   - real estate agent software Malaysia');
        console.log('\n❌ KEYWORDS yang SALAH (untuk Best Property):');
        console.log('   - buy property Malaysia (ini untuk buyers, bukan agents)');
        console.log('   - apartment for sale (ini untuk buyers)');
    }
    
    console.log('\n' + '='.repeat(70));
}

if (require.main === module) {
    main().catch(err => {
        console.error('Error:', err);
        process.exit(1);
    });
}

module.exports = { loadClientContext, parseBusinessFromScraped, extractKeywordsFromWebsite };