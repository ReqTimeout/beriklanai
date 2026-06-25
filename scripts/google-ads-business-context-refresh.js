#!/usr/bin/env node
/**
 * google-ads-business-context-refresh.js
 * 
 * Business Context Refresh Cron - Weekly Sunday 06:00 WIB
 * 
 * Fungsi:
 * 1. Refresh business context untuk semua active clients
 * 2. Validasi keywords dan structured data
 * 3. Update memory dengan hasil validasi
 * 4. Generate refresh report
 * 
 * Usage: node google-ads-business-context-refresh.js [--dry-run]
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const { jobStarted, jobCompleted } = require('./middleware/notify');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');
const LOG_DIR = path.join(WORKSPACE, 'logs');

// ============================================
// HELPERS
// ============================================

function log(msg) {
    const ts = new Date().toISOString();
    console.log(`[${ts}] ${msg}`);
}

function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

// ============================================
// BUSINESS CONTEXT LOADERS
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

function parseBusinessType(content) {
    if (!content) return null;
    const match = content.match(/\*\*Type\*\*:\s*(.+?)(?:\n|$)/i) || 
                  content.match(/Type:\s*(.+?)(?:\n|$)/i);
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
        
        if (inSection && (inPrimary || inNegative)) {
            const kwMatch = line.match(/^\s*-\s+(.+)/);
            if (kwMatch) {
                const kw = kwMatch[1].trim();
                if (kw.startsWith('[') || kw.includes('(needs')) continue;
                if (inPrimary) primary.push(kw);
                if (inNegative) negative.push(kw);
            }
        }
    }
    return { primary, negative };
}

function parseTargetAudience(content) {
    if (!content) return null;
    const match = content.match(/\*\*Target Audience\*\*:\s*(.+?)(?:\n|$)/i) ||
                  content.match(/Target Audience[^:]*:\s*(.+?)(?:\n|$)/i);
    return match ? match[1].trim() : null;
}

function parseLocations(content) {
    if (!content) return [];
    const match = content.match(/Locations[^:]*:\s*(.+?)(?:\n|$)/i);
    if (match) {
        return match[1].split(',').map(l => l.trim()).filter(l => l.length > 1);
    }
    return [];
}

// ============================================
// VALIDATION
// ============================================

function validateBusinessContext(domain, content) {
    const issues = [];
    const warnings = [];
    
    if (!content) {
        issues.push('business_context.md not found');
        return { valid: false, issues, warnings };
    }
    
    const businessType = parseBusinessType(content);
    if (!businessType) {
        issues.push('Business type not specified');
    } else if (businessType === 'Unknown') {
        issues.push('Business type is "Unknown"');
    }
    
    const { primary, negative } = parseKeywords(content);
    if (primary.length === 0) {
        warnings.push('No primary keywords defined');
    }
    if (primary.length > 0 && primary.length < 3) {
        warnings.push('Only ' + primary.length + ' primary keywords (recommended: 5+)');
    }
    
    const locations = parseLocations(content);
    if (locations.length === 0) {
        warnings.push('No target locations defined');
    }
    
    // Check for common mistakes
    if (content.includes('Fashion') || content.includes('fashion retail')) {
        warnings.push('Possible Fashion vs B2B packaging confusion (check Lisaboy case)');
    }
    
    return {
        valid: issues.length === 0,
        issues,
        warnings,
        parsed: {
            business_type: businessType,
            target_audience: parseTargetAudience(content),
            primary_keywords: primary,
            negative_keywords: negative,
            locations: locations,
            keywords_count: primary.length
        }
    };
}

// ============================================
// MAIN REFRESH
// ============================================

async function refreshAllClients(dryRun = false) {
    log('Starting business context refresh...' + (dryRun ? ' [DRY RUN]' : ''));
    
    const db = new Database(DB_PATH);
    
    // Get all active clients
    const clients = db.prepare(`
        SELECT * FROM clients WHERE status = 'active' ORDER BY domain
    `).all();
    
    db.close();
    
    const results = {
        total: clients.length,
        refreshed: 0,
        issues: 0,
        warnings: 0,
        details: []
    };
    
    for (const client of clients) {
        const domain = client.domain;
        const content = loadBusinessContext(domain);
        const validation = validateBusinessContext(domain, content);
        
        const entry = {
            domain,
            nama: client.nama,
            ...validation
        };
        
        if (validation.valid) {
            results.refreshed++;
        }
        results.issues += validation.issues.length;
        results.warnings += validation.warnings.length;
        
        results.details.push(entry);
        
        // Console output
        const icon = validation.valid ? '✅' : '❌';
        console.log(`\n${icon} ${domain}`);
        
        if (validation.parsed.business_type) {
            console.log(`   Type: ${validation.parsed.business_type}`);
        }
        if (validation.parsed.primary_keywords.length > 0) {
            console.log(`   Keywords: ${validation.parsed.keywords_count} found`);
        }
        
        if (validation.issues.length > 0) {
            validation.issues.forEach(i => console.log(`   ❌ ${i}`));
        }
        if (validation.warnings.length > 0) {
            validation.warnings.forEach(w => console.log(`   ⚠️ ${w}`));
        }
    }
    
    // Summary
    console.log('\n' + '='.repeat(60));
    console.log('📊 BUSINESS CONTEXT REFRESH SUMMARY');
    console.log('='.repeat(60));
    console.log(`Total Clients: ${results.total}`);
    console.log(`✅ Valid: ${results.refreshed}`);
    console.log(`❌ Issues: ${results.issues}`);
    console.log(`⚠️ Warnings: ${results.warnings}`);
    
    // Save report
    const report = {
        timestamp: new Date().toISOString(),
        schedule: 'weekly Sunday 06:00 WIB',
        ...results
    };
    
    const reportPath = path.join(LOG_DIR, 'business-context-refresh-latest.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    
    let mdReport = "";
    mdReport += "# Business Context Refresh Report\n";
    mdReport += "Generated: " + report.timestamp + "\n";
    mdReport += "Schedule: " + report.schedule + "\n\n";
    mdReport += "## Summary\n";
    mdReport += "- Total Clients: " + results.total + "\n";
    mdReport += "- Valid: " + results.refreshed + "\n";
    mdReport += "- Issues: " + results.issues + "\n";
    mdReport += "- Warnings: " + results.warnings + "\n\n";
    mdReport += "## Details\n";
    
    for (const d of results.details) {
        mdReport += `\n### ${d.domain} (${d.nama || 'N/A'})
`;
        if (d.parsed.business_type) mdReport += `- Type: ${d.parsed.business_type}\n`;
        mdReport += `- Keywords: ${d.parsed.keywords_count}\n`;
        mdReport += `- Valid: ${d.valid ? 'Yes' : 'No'}\n`;
        
        if (d.issues.length > 0) {
            mdReport += `\nIssues:\n`;
            d.issues.forEach(i => mdReport += `- ${i}\n`);
        }
        if (d.warnings.length > 0) {
            mdReport += `\nWarnings:\n`;
            d.warnings.forEach(w => mdReport += `- ${w}\n`);
        }
    }
    
    const mdPath = path.join(LOG_DIR, 'business-context-refresh-latest.md');
    fs.writeFileSync(mdPath, mdReport);
    
    log('Report saved to: ' + reportPath);
    
    return results;
}

// ============================================
// CLI
// ============================================

async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    
    try {
        await jobStarted('ADS', 'System');
        const results = await refreshAllClients(dryRun);
        await jobCompleted('ADS', 'System', `Refreshed ${results.refreshed}/${results.total} clients`);
        process.exit(results.issues > 0 ? 1 : 0);
    } catch (err) {
        log('ERROR: ' + err.message);
        console.error(err);
        await jobCompleted('ADS', 'System', `Failed: ${err.message}`);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { refreshAllClients, validateBusinessContext };
