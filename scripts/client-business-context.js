#!/usr/bin/env node
/**
 * client-business-context.js
 * 
 * SHARED MODULE - All scripts should use this to get client context
 * 
 * Fungsi:
 * 1. Load business context dari memory/clients/{domain}/
 * 2. Provide structured data ke semua scripts
 * 3. Validate sebelum digunakan
 * 
 * Usage:
 *   const { getClientContext } = require('./client-business-context');
 *   const ctx = getClientContext('bestproperty.biz');
 * 
 * IMPORTANT: Semua scripts yang butuh context client WAJIB pakai module ini!
 */

'use strict';

const path = require('path');
const fs = require('fs');

const WORKSPACE = '/root/.openclaw/workspace';
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');
const DB_PATH = path.join(WORKSPACE, 'agency.db');

// ============================================
// CORE: Load from memory (PRIMARY)
// ============================================

function loadBusinessContext(domain) {
    const paths = [
        path.join(CLIENTS_DIR, domain, 'business_context.md'),
        path.join(CLIENTS_DIR, domain + '_business_context.md'),
    ];
    
    for (const p of paths) {
        if (fs.existsSync(p)) {
            return fs.readFileSync(p, 'utf8');
        }
    }
    
    return null;
}

function loadProfile(domain) {
    const paths = [
        path.join(CLIENTS_DIR, domain, 'profile.md'),
        path.join(CLIENTS_DIR, domain + '_profile.md'),
    ];
    
    for (const p of paths) {
        if (fs.existsSync(p)) {
            return fs.readFileSync(p, 'utf8');
        }
    }
    
    return null;
}

function loadGoals(domain) {
    const paths = [
        path.join(CLIENTS_DIR, domain, 'goals.md'),
        path.join(CLIENTS_DIR, domain + '_goals.md'),
    ];
    
    for (const p of paths) {
        if (fs.existsSync(p)) {
            return fs.readFileSync(p, 'utf8');
        }
    }
    
    return null;
}

function loadFromDB(domain) {
    try {
        const Database = require('better-sqlite3');
        const db = new Database(DB_PATH);
        
        const client = db.prepare('SELECT * FROM clients WHERE domain = ?').get(domain);
        db.close();
        
        return client || null;
    } catch {
        return null;
    }
}

// ============================================
// PARSE: Extract structured data from markdown
// ============================================

function parseBusinessType(content) {
    if (!content) return null;
    
    // Match "**Type**: Something" or "Type: Something"
    const match = content.match(/\*\*Type\*\*:\s*(.+?)(?:\n|$)/i) || 
                  content.match(/Type:\s*(.+?)(?:\n|$)/i);
    
    return match ? match[1].trim() : null;
}

function parseTargetAudience(content) {
    if (!content) return null;
    
    const match = content.match(/\*\*Target Audience\*\*:\s*(.+?)(?:\n|$)/i) ||
                  content.match(/Target Audience[^:]*:\s*(.+?)(?:\n|$)/i);
    
    return match ? match[1].trim() : null;
}

function parseRevenueModel(content) {
    if (!content) return null;
    
    const match = content.match(/\*\*Revenue Model\*\*:\s*(.+?)(?:\n|$)/i) ||
                  content.match(/Revenue Model[^:]*:\s*(.+?)(?:\n|$)/i);
    
    return match ? match[1].trim() : null;
}

function parseKeywords(content) {
    if (!content) return { primary: [], negative: [] };
    
    const primary = [];
    const negative = [];
    
    let inPrimary = false;
    let inNegative = false;
    let inSection = false;
    
    const lines = content.split('\n');
    
    for (const line of lines) {
        // Track section
        if (line.includes('Primary Keywords') || line.includes('## Primary')) {
            inPrimary = true;
            inNegative = false;
            inSection = true;
        }
        if (line.includes('Negative Keywords') || line.includes('## Negative')) {
            inNegative = true;
            inPrimary = false;
            inSection = true;
        }
        if (line.startsWith('## ') && inSection) {
            inSection = false;
            inPrimary = false;
            inNegative = false;
        }
        
        // Extract keywords
        if (inSection && (inPrimary || inNegative)) {
            const kwMatch = line.match(/^\s*-\s+(.+)/);
            if (kwMatch) {
                const kw = kwMatch[1].trim();
                if (kw.startsWith('[') || kw.includes('(needs')) continue; // Skip template placeholders
                
                if (inPrimary) primary.push(kw);
                if (inNegative) negative.push(kw);
            }
        }
    }
    
    return { primary, negative };
}

function parseLocations(content) {
    if (!content) return [];
    
    const locations = [];
    
    // Look for locations section
    const match = content.match(/Locations[^:]*:\s*(.+?)(?:\n|$)/i);
    if (match) {
        const locs = match[1].split(',').map(l => l.trim()).filter(l => l.length > 1);
        locations.push(...locs);
    }
    
    // Also check if profile has locations
    return [...new Set(locations)];
}

function parseValidationStatus(content) {
    if (!content) return 'UNKNOWN';
    
    if (content.includes('VALIDATED') || content.includes('validated')) return 'VALIDATED';
    if (content.includes('DRAFT') || content.includes('draft')) return 'DRAFT';
    
    // Check for "Unknown" business type
    if (content.includes('**Type**: Unknown') || content.includes('Type: Unknown')) {
        return 'INVALID';
    }
    
    return 'UNKNOWN';
}

// ============================================
// VALIDATION: Check if client is ready
// ============================================

function validateClient(domain, options = {}) {
    const strict = options.strict || false;
    
    const bc = loadBusinessContext(domain);
    const profile = loadProfile(domain);
    const dbClient = loadFromDB(domain);
    
    const issues = [];
    const warnings = [];
    const info = {};
    
    // Check if client exists in DB
    if (!dbClient) {
        issues.push('Client not found in database');
    } else {
        info.client_id = dbClient.client_id;
        info.customer_id = dbClient.google_ads_customer_id;
        info.nama = dbClient.nama;
    }
    
    // Check business context
    if (!bc) {
        issues.push('business_context.md not found - run onboarding');
    } else {
        info.business_type = parseBusinessType(bc);
        info.revenue_model = parseRevenueModel(bc);
        info.validation_status = parseValidationStatus(bc);
        
        if (info.business_type === null) {
            issues.push('Business type not specified in business_context.md');
        }
        
        if (info.business_type === 'Unknown' || info.validation_status === 'INVALID') {
            issues.push('Business type is "Unknown" - needs manual verification');
        }
    }
    
    // Check profile
    if (!profile) {
        warnings.push('profile.md not found');
    }
    
    // Parse keywords if available
    if (bc) {
        const { primary, negative } = parseKeywords(bc);
        info.primary_keywords = primary;
        info.negative_keywords = negative;
        info.locations = parseLocations(bc);
        
        if (primary.length === 0 && strict) {
            warnings.push('No primary keywords defined');
        }
    }
    
    const valid = issues.length === 0;
    
    return {
        domain,
        valid,
        issues,
        warnings,
        info,
        sources: {
            business_context: !!bc,
            profile: !!profile,
            database: !!dbClient
        }
    };
}

// ============================================
// MAIN: Get complete client context
// ============================================

function getClientContext(domain, options = {}) {
    const validation = validateClient(domain, options);
    
    const context = {
        domain,
        validated: validation.valid,
        timestamp: new Date().toISOString(),
        
        // Validation result
        validation_result: {
            valid: validation.valid,
            issues: validation.issues,
            warnings: validation.warnings
        },
        
        // From DB
        database: validation.sources.database ? loadFromDB(domain) : null,
        
        // From memory
        business_context: validation.sources.business_context ? loadBusinessContext(domain) : null,
        profile: validation.sources.profile ? loadProfile(domain) : null,
        goals: loadGoals(domain),
        
        // Parsed structured data
        parsed: {
            business_type: parseBusinessType(validation.sources.business_context ? loadBusinessContext(domain) : null),
            target_audience: parseTargetAudience(validation.sources.business_context ? loadBusinessContext(domain) : null),
            revenue_model: parseRevenueModel(validation.sources.business_context ? loadBusinessContext(domain) : null),
            primary_keywords: validation.info.primary_keywords || [],
            negative_keywords: validation.info.negative_keywords || [],
            locations: validation.info.locations || [],
            validation_status: validation.info.validation_status || 'UNKNOWN'
        },
        
        // Source info
        sources_found: Object.entries(validation.sources).filter(([, v]) => v).map(([k]) => k)
    };
    
    return context;
}

// ============================================
// CLI: Quick validation check
// ============================================

function main() {
    const args = process.argv.slice(2);
    const domain = args[0];
    
    if (!domain) {
        console.log('Usage: node client-business-context.js <domain> [--strict]');
        console.log('       node client-business-context.js --all');
        process.exit(1);
    }
    
    if (domain === '--all') {
        // Load all active clients from DB
        const Database = require('better-sqlite3');
        const db = new Database(DB_PATH);
        const clients = db.prepare('SELECT domain FROM clients WHERE status = ?').all('active');
        db.close();
        
        console.log('\n📋 CLIENT CONTEXT SUMMARY');
        console.log('='.repeat(50));
        
        let allValid = true;
        
        for (const client of clients) {
            const ctx = getClientContext(client.domain);
            const icon = ctx.validated ? '✅' : '❌';
            
            console.log(`\n${icon} ${client.domain}`);
            
            if (ctx.parsed.business_type) {
                console.log(`   Type: ${ctx.parsed.business_type}`);
            }
            
            if (ctx.parsed.primary_keywords.length > 0) {
                console.log(`   Keywords: ${ctx.parsed.primary_keywords.slice(0, 3).join(', ')}...`);
            }
            
            if (ctx.validation_result.issues.length > 0) {
                allValid = false;
                ctx.validation_result.issues.forEach(i => console.log(`   ❌ ${i}`));
            }
            
            if (ctx.validation_result.warnings.length > 0) {
                ctx.validation_result.warnings.forEach(w => console.log(`   ⚠️ ${w}`));
            }
        }
        
        console.log('\n' + '='.repeat(50));
        console.log(allValid ? '✅ ALL CLIENTS READY' : '⚠️ SOME CLIENTS NEED ATTENTION');
        
        return;
    }
    
    // Single client
    const ctx = getClientContext(domain, { strict: args.includes('--strict') });
    
    console.log(`\n📊 Client Context: ${domain}`);
    console.log('='.repeat(50));
    
    console.log(`\n🔍 Validation:`);
    if (ctx.validated) {
        console.log('   ✅ VALIDATED');
    } else {
        console.log('   ❌ NOT VALID');
        ctx.validation_result.issues.forEach(i => console.log(`   - ${i}`));
    }
    
    console.log(`\n📁 Sources Found:`);
    ctx.sources_found.forEach(s => console.log(`   ✅ ${s}`));
    
    console.log(`\n🏢 Business Info:`);
    console.log(`   Type: ${ctx.parsed.business_type || 'N/A'}`);
    console.log(`   Revenue: ${ctx.parsed.revenue_model || 'N/A'}`);
    console.log(`   Audience: ${ctx.parsed.target_audience || 'N/A'}`);
    
    console.log(`\n🔑 Keywords:`);
    if (ctx.parsed.primary_keywords.length > 0) {
        console.log('   Primary:');
        ctx.parsed.primary_keywords.slice(0, 5).forEach(k => console.log(`     - ${k}`));
    } else {
        console.log('   Primary: (none)');
    }
    
    console.log(`\n📍 Locations:`);
    console.log(`   ${ctx.parsed.locations.join(', ') || 'N/A'}`);
    
    console.log(`\n⚠️ Warnings:`);
    if (ctx.validation_result.warnings.length > 0) {
        ctx.validation_result.warnings.forEach(w => console.log(`   - ${w}`));
    } else {
        console.log('   (none)');
    }
    
    process.exit(ctx.validated ? 0 : 1);
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
    // Core functions
    getClientContext,
    validateClient,
    
    // Individual loaders
    loadBusinessContext,
    loadProfile,
    loadGoals,
    loadFromDB,
    
    // Parsers
    parseBusinessType,
    parseTargetAudience,
    parseRevenueModel,
    parseKeywords,
    parseLocations,
    parseValidationStatus
};

// Run if called directly
if (require.main === module) {
    main();
}
