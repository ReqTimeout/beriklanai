#!/usr/bin/env node
/**
 * client-context-loader.js
 * 
 * RAG (Retrieval Augmented Generation) System untuk Client Context
 * 
 * Fungsi:
 * 1. Load business context dari memory/clients/{domain}/
 * 2. Validate data freshness
 * 3. Trigger audit jika data stale
 * 4. Supply context ke AI agents
 * 
 * Usage:
 *   node client-context-loader.js --domain <domain>    # Load single client
 *   node client-context-loader.js --all                # Load all clients
 *   node client-context-loader.js --audit <domain>      # Audit & refresh data
 *   node client-context-loader.js --new <domain>        # New client onboarding
 */

'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');
const DB_PATH = path.join(WORKSPACE, 'agency.db');

// Domain mapping dari database
function getClientDomainFromDB(clientId) {
    try {
        const Database = require('better-sqlite3');
        const db = new Database(DB_PATH);
        
        const row = db.prepare('SELECT domain FROM clients WHERE client_id = ?').get(clientId);
        db.close();
        return row?.domain || null;
    } catch (e) {
        return null;
    }
}

// Load profile.md
function loadProfile(domain) {
    // Check both locations for backward compatibility
    const paths = [
        path.join(CLIENTS_DIR, domain, 'profile.md'),      // New: domain/profile.md
        path.join(CLIENTS_DIR, `${domain}_profile.md`)     // Old: domain_profile.md
    ];
    
    for (const profilePath of paths) {
        if (fs.existsSync(profilePath)) {
            return fs.readFileSync(profilePath, 'utf8');
        }
    }
    
    return null;
}

// Load goals.md
function loadGoals(domain) {
    const paths = [
        path.join(CLIENTS_DIR, domain, 'goals.md'),
        path.join(CLIENTS_DIR, `${domain}_goals.md`)
    ];
    
    for (const goalsPath of paths) {
        if (fs.existsSync(goalsPath)) {
            return fs.readFileSync(goalsPath, 'utf8');
        }
    }
    
    return null;
}

// Load business context
function loadBusinessContext(domain) {
    const contextPath = path.join(CLIENTS_DIR, domain, 'business_context.md');
    if (fs.existsSync(contextPath)) {
        return fs.readFileSync(contextPath, 'utf8');
    }
    
    return null;
}

// Load RAG data
function loadRAG(domain) {
    // Try both folder structures:
    // 1. memory/clients/{domain}_rag/ (original)
    // 2. memory/clients/{domain}/_rag/ (new)
    const ragDirs = [
        path.join(CLIENTS_DIR, `${domain}_rag`),
        path.join(CLIENTS_DIR, domain, '_rag')
    ];
    
    for (const ragDir of ragDirs) {
        if (fs.existsSync(ragDir)) {
            const ragFiles = fs.readdirSync(ragDir).filter(f => !f.startsWith('.') && (f.endsWith('.md') || f.endsWith('.json')));
            const ragData = {};
            
            for (const file of ragFiles) {
                const filePath = path.join(ragDir, file);
                const content = fs.readFileSync(filePath, 'utf8');
                ragData[file.replace(/\.(md|json)$/, '')] = content;
            }
            
            return ragData;
        }
    }
    
    return null;
}

// Load scraped content
function loadScraped(domain) {
    const scrapes = [
        path.join(CLIENTS_DIR, domain, 'scraped_raw.txt'),
        path.join(CLIENTS_DIR, `${domain}_scraped_raw.txt`),
    ];
    
    for (const scrape of scrapes) {
        if (fs.existsSync(scrape)) {
            return fs.readFileSync(scrape, 'utf8');
        }
    }
    
    return null;
}

// Load ads strategy
function loadAdsStrategy(domain) {
    const strategies = [
        path.join(CLIENTS_DIR, domain, 'ads_strategy.md'),
        path.join(CLIENTS_DIR, `${domain}_ads_strategy.md`),
    ];
    
    for (const strategy of strategies) {
        if (fs.existsSync(strategy)) {
            return fs.readFileSync(strategy, 'utf8');
        }
    }
    
    return null;
}

// Check data freshness
function checkFreshness(domain) {
    const clientDir = path.join(CLIENTS_DIR, domain);
    
    if (!fs.existsSync(clientDir)) {
        return { status: 'not_found', freshness: 'unknown' };
    }
    
    const files = fs.readdirSync(clientDir).filter(f => !f.startsWith('.') && !f.startsWith('_'));
    const latestFile = files
        .map(f => {
            const stats = fs.statSync(path.join(clientDir, f));
            return { file: f, mtime: stats.mtime };
        })
        .sort((a, b) => b.mtime - a.mtime)[0];
    
    const now = new Date();
    const lastUpdate = latestFile?.mtime || new Date(0);
    const daysOld = (now - lastUpdate) / (1000 * 60 * 60 * 24);
    
    let freshness = 'fresh';
    if (daysOld > 7) freshness = 'stale';
    if (daysOld > 30) freshness = 'very_stale';
    
    return {
        status: 'found',
        freshness: freshness,
        days_old: Math.round(daysOld),
        last_update: lastUpdate.toISOString(),
        latest_file: latestFile?.file
    };
}

// Load complete client context (RAG)
function loadCompleteContext(domain) {
    const context = {
        domain: domain,
        loaded_at: new Date().toISOString(),
        sources: [],
        profile: null,
        goals: null,
        business_context: null,
        rag: null,
        scraped: null,
        ads_strategy: null,
        freshness: checkFreshness(domain)
    };
    
    const profile = loadProfile(domain);
    if (profile) {
        context.profile = profile;
        context.sources.push('profile.md');
    }
    
    const goals = loadGoals(domain);
    if (goals) {
        context.goals = goals;
        context.sources.push('goals.md');
    }
    
    const businessContext = loadBusinessContext(domain);
    if (businessContext) {
        context.business_context = businessContext;
        context.sources.push('business_context.md');
    }
    
    const rag = loadRAG(domain);
    if (rag) {
        context.rag = rag;
        context.sources.push('_rag/');
    }
    
    const scraped = loadScraped(domain);
    if (scraped) {
        context.scraped = scraped;
        context.sources.push('scraped_raw.txt');
    }
    
    const adsStrategy = loadAdsStrategy(domain);
    if (adsStrategy) {
        context.ads_strategy = adsStrategy;
        context.sources.push('ads_strategy.md');
    }
    
    return context;
}

// Validate client context
function validateContext(context) {
    const issues = [];
    const warnings = [];
    
    if (!context.profile) {
        issues.push('MISSING: profile.md');
    }
    
    if (!context.goals) {
        issues.push('MISSING: goals.md');
    }
    
    if (!context.business_context) {
        issues.push('MISSING: business_context.md');
    }
    
    if (context.freshness.freshness === 'very_stale') {
        issues.push(`STALE DATA: ${context.freshness.days_old} days old`);
    }
    
    if (context.freshness.freshness === 'stale') {
        warnings.push(`DATA STALE: ${context.freshness.days_old} days old - consider refresh`);
    }
    
    // Check if profile has valid business context
    // Only flag if "Unknown" or "N/A" appears in Business Context section
    if (context.profile) {
        const profileLines = context.profile.split('\n');
        let inBusinessContext = false;
        let hasInvalidType = false;
        let hasNotspecified = false;
        
        for (const line of profileLines) {
            // Track if we're in Business Context section
            if (line.includes('## Business Context') || line.includes('## Business Overview')) {
                inBusinessContext = true;
            }
            if (inBusinessContext && line.startsWith('## ') && !line.includes('Business Context')) {
                inBusinessContext = false;
            }
            
            // Only check for issues within Business Context section
            if (inBusinessContext) {
                if (line.includes('Unknown')) {
                    hasInvalidType = true;
                }
                if (line.includes('N/A') && !line.includes('N/A\'')) {
                    hasNotspecified = true;
                }
            }
        }
        
        if (hasInvalidType) {
            issues.push('INVALID: Business type is "Unknown" - needs manual verification');
        }
        if (hasNotspecified) {
            issues.push('INCOMPLETE: Business context has "N/A" values - needs manual fill');
        }
    }
    
    // CRITICAL: Check business_context.md for "Unknown" type
    if (context.business_context) {
        const bcLower = context.business_context.toLowerCase();
        
        // Check for "Unknown" business type
        if (bcLower.includes('**type**: unknown') || bcLower.includes('type: unknown') ||
            bcLower.includes('**type** unknown') || bcLower.includes('type unknown')) {
            issues.push('CRITICAL: Business type is "Unknown" - AI will make wrong assumptions!');
        }
        
        // Check for "Unknown" revenue model
        if (bcLower.includes('revenue model**: unknown') || bcLower.includes('revenue model: unknown')) {
            issues.push('CRITICAL: Revenue model is "Unknown" - needs manual verification');
        }
        
        // Check for "Unknown" target audience
        if (bcLower.includes('target audience**: unknown') || bcLower.includes('target audience: unknown') ||
            bcLower.includes('target audience**:**')) {
            issues.push('CRITICAL: Target audience is "Unknown" - needs manual verification');
        }
        
        // Check for WRONG audience keywords (common mistakes)
        const wrongKeywordPatterns = [
            { pattern: /buy property/i, reason: 'Should target property AGENTS, not buyers' },
            { pattern: /apartment for sale/i, reason: 'Wrong audience - targets buyers not agents' },
            { pattern: /jual rumah/i, reason: 'Indonesian property search - wrong market' },
            { pattern: /gamis/i, reason: 'Fashion keyword for B2B packaging business' },
            { pattern: /fashion muslimah/i, reason: 'Wrong business type - this is B2B packaging' },
        ];
        
        for (const check of wrongKeywordPatterns) {
            if (check.pattern.test(context.business_context)) {
                warnings.push(`⚠️ POSSIBLE WRONG KEYWORDS: "${check.pattern.source}" - ${check.reason}`);
            }
        }
    }
    
    return {
        valid: issues.length === 0,
        issues: issues,
        warnings: warnings
    };
}

// Generate audit report
async function auditClient(domain) {
    console.log(`\n🔍 AUDITING: ${domain}`);
    console.log('='.repeat(60));
    
    const context = loadCompleteContext(domain);
    const validation = validateContext(context);
    
    console.log('\n📁 DATA SOURCES:');
    if (context.sources.length === 0) {
        console.log('   ❌ NO DATA FOUND');
    } else {
        for (const source of context.sources) {
            console.log('   ✅ ' + source);
        }
    }
    
    console.log('\n📊 FRESHNESS: ' + context.freshness.freshness.toUpperCase());
    console.log('   Days old: ' + context.freshness.days_old);
    console.log('   Last update: ' + context.freshness.last_update);
    
    console.log('\n✅ VALIDATION:');
    if (validation.valid) {
        console.log('   ✅ All checks passed');
    } else {
        for (const issue of validation.issues) {
            console.log('   ❌ ' + issue);
        }
    }
    
    if (validation.warnings && validation.warnings.length > 0) {
        console.log('\n⚠️ WARNINGS:');
        for (const warning of validation.warnings) {
            console.log('   ⚠️ ' + warning);
        }
    }
    
    // Parse profile for business context
    if (context.profile) {
        console.log('\n📋 BUSINESS CONTEXT FROM PROFILE:');
        const lines = context.profile.split('\n');
        let inSection = false;
        
        for (const line of lines) {
            if (line.includes('## Business Context') || line.includes('## Sales Funnel')) {
                inSection = true;
            }
            if (inSection && line.startsWith('## ') && !line.includes('Business Context') && !line.includes('Sales Funnel')) {
                inSection = false;
            }
            if (inSection && line.trim() && !line.startsWith('#') && !line.startsWith('```')) {
                console.log('   ' + line);
            }
        }
    }
    
    // Parse goals
    if (context.goals) {
        console.log('\n🎯 GOALS FROM GOALS.MD:');
        const lines = context.goals.split('\n');
        for (const line of lines) {
            if (line.includes('target:') || line.includes('Target:')) {
                console.log('   ' + line.trim());
            }
        }
    }
    
    return {
        domain: domain,
        context: context,
        validation: validation,
        needs_update: !validation.valid
    };
}

// Onboard new client (create folder structure)
function onboardNewClient(domain) {
    const clientDir = path.join(CLIENTS_DIR, domain);
    const ragDir = path.join(clientDir, '_rag');
    
    console.log(`\n🚀 ONBOARDING NEW CLIENT: ${domain}`);
    console.log('='.repeat(60));
    
    // Create directories
    if (!fs.existsSync(clientDir)) {
        fs.mkdirSync(clientDir, { recursive: true });
        console.log('✅ Created: ' + clientDir);
    }
    
    if (!fs.existsSync(ragDir)) {
        fs.mkdirSync(ragDir, { recursive: true });
        console.log('✅ Created: ' + ragDir);
    }
    
    // Create template files
    const profileTemplate = `# Business Profile - ${domain}
*Generated: ${new Date().toISOString()}*

## Business Context
- **Type**: 
- **Products**: 
- **Target Market**: 
- **Value Proposition**: 
- **Pain Points**: 
- **Revenue Model**: 

## Sales Funnel
\`\`\`
[Describe the conversion funnel]
\`\`\`

## Competitors
- [List main competitors]

## Unique Selling Points
- [What makes them different]

## Website Crawl Baseline
- Status: PENDING (run website audit first)

## Services Ordered
- [List services from onboarding form]

## Onboarding Status
*Generated at onboarding - MUST BE FILLED IN*
`;
    
    const goalsTemplate = `# Conversion Goals & KPI Targets - ${domain}
*Generated: ${new Date().toISOString()}*

## Primary Conversion Goals
- [What constitutes a conversion?]
- Target: [X leads/sales per month]

## KPI Targets
| Metric | Target | Notes |
|--------|--------|-------|
| CPA | Rp | |
| ROAS | x | |
| Conversion Rate | % | |

## Monthly Targets
- Traffic Growth: +%
- Conversion Rate: +%
- Revenue Growth: +%

## Decisions Log
*Log optimization decisions and results here*
`;
    
    const businessContextTemplate = `# Business Context - ${domain}
*Generated: ${new Date().toISOString()}*
*CRITICAL: Fill this before any Google Ads analysis*

## Business Overview
**Apa bisnis mereka?**
[Detailed description of what they sell/do]

**Siapa customer mereka?**
[Target customer description]

**Kenapa customer beli dari mereka?**
[Unique value proposition]

## Product/Service Details
[Specific products or services]

## Target Market
- Geography: 
- Demographics: 
- Income level: 
- Pain points: 

## Competitive Landscape
- Main competitors: 
- Their advantage: 
- Market position: 

## Goals
- Monthly leads target: 
- Conversion rate target: 
- CPA target: 
- Revenue target: 

## Keywords Validation Required
*AI must validate these against actual website content*
- Primary keywords: [List]
- Negative keywords: [List]
`;
    
    const profilePath = path.join(clientDir, 'profile.md');
    if (!fs.existsSync(profilePath)) {
        fs.writeFileSync(profilePath, profileTemplate);
        console.log('✅ Created: profile.md (NEEDS FILL-IN)');
    }
    
    const goalsPath = path.join(clientDir, 'goals.md');
    if (!fs.existsSync(goalsPath)) {
        fs.writeFileSync(goalsPath, goalsTemplate);
        console.log('✅ Created: goals.md (NEEDS FILL-IN)');
    }
    
    const businessContextPath = path.join(clientDir, 'business_context.md');
    if (!fs.existsSync(businessContextPath)) {
        fs.writeFileSync(businessContextPath, businessContextTemplate);
        console.log('✅ Created: business_context.md (NEEDS FILL-IN)');
    }
    
    console.log('\n⚠️  IMPORTANT: Files created but NOT YET FILLED');
    console.log('   Run website audit: node scripts/website-audit.js --domain ' + domain);
    console.log('   Then fill in business_context.md manually');
    
    return {
        domain: domain,
        created: true,
        needs_manual_input: true
    };
}

// CLI
async function main() {
    const args = process.argv.slice(2);
    const command = args[0];
    const domain = args[1];
    
    switch (command) {
        case '--domain':
            if (!domain) {
                console.error('Usage: --domain <domain>');
                process.exit(1);
            }
            const context = loadCompleteContext(domain);
            console.log(JSON.stringify(context, null, 2));
            break;
            
        case '--all':
            const clients = fs.readdirSync(CLIENTS_DIR).filter(f => 
                fs.statSync(path.join(CLIENTS_DIR, f)).isDirectory() && 
                !f.startsWith('_')
            );
            
            console.log(`\n📋 LOADING ${clients.length} CLIENTS:`);
            const results = {};
            
            for (const client of clients) {
                const ctx = loadCompleteContext(client);
                const validation = validateContext(ctx);
                results[client] = {
                    sources: ctx.sources,
                    freshness: ctx.freshness,
                    valid: validation.valid,
                    issues: validation.issues
                };
            }
            
            console.log('\n' + JSON.stringify(results, null, 2));
            break;
            
        case '--audit':
            if (!domain) {
                console.error('Usage: --audit <domain>');
                process.exit(1);
            }
            const auditResult = await auditClient(domain);
            console.log('\n' + JSON.stringify(auditResult, null, 2));
            break;
            
        case '--new':
            if (!domain) {
                console.error('Usage: --new <domain>');
                process.exit(1);
            }
            const onboardResult = onboardNewClient(domain);
            console.log('\n' + JSON.stringify(onboardResult, null, 2));
            break;
            
        case '--validate':
            if (!domain) {
                console.error('Usage: --validate <domain>');
                process.exit(1);
            }
            const ctx = loadCompleteContext(domain);
            const validation = validateContext(ctx);
            console.log(JSON.stringify({ domain, validation }, null, 2));
            break;
            
        default:
            console.log(`
Client Context Loader (RAG System)
==================================

Usage: node client-context-loader.js <command> [domain]

Commands:
  --domain <domain>    Load complete context for one client
  --all                Load all clients context
  --audit <domain>     Audit & validate client data
  --new <domain>       Onboard new client (create structure)
  --validate <domain>  Validate client data freshness

Examples:
  node client-context-loader.js --domain bestproperty.biz
  node client-context-loader.js --all
  node client-context-loader.js --audit bestproperty.biz
  node client-context-loader.js --new newclient.com
            `);
    }
}

if (require.main === module) {
    main().catch(err => {
        console.error('Fatal error:', err);
        process.exit(1);
    });
}

module.exports = {
    loadCompleteContext,
    loadProfile,
    loadGoals,
    loadBusinessContext,
    loadRAG,
    loadScraped,
    checkFreshness,
    validateContext,
    auditClient,
    onboardNewClient
};
