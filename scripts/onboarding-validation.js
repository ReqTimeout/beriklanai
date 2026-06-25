#!/usr/bin/env node
/**
 * onboarding-validation.js
 * 
 * Validasi client onboarding untuk memastikan client siap diproses.
 * Blocking validation - client tidak boleh diaktifkan jika tidak pass.
 * 
 * Usage:
 *   node scripts/onboarding-validation.js <domain> [--strict]
 *   node scripts/onboarding-validation.js --all
 * 
 * --strict = blocking (exit 1 if fail)
 * tanpa --strict = warning only (exit 0 always)
 */

'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const STRICT_MODE = process.argv.includes('--strict');
const DOMAIN = args.find(arg => arg.includes('.') && !arg.startsWith('/'));

const COMMON_MISTAKES = [
    {
        pattern: /lisaboy/i,
        wrongType: /fashion|muslimah|gamis|atasan wanita/i,
        correctType: 'B2B Cosmetic/Skincare Packaging Distributor',
        correctKeywords: ['kemasan kosmetik', 'supplier kemasan kosmetik', 'jar kosmetik']
    },
    {
        pattern: /bestproperty/i,
        wrongType: /buy property|apartment for sale|jual rumah/i,
        correctType: 'Property Agent Platform',
        correctKeywords: ['property agent', 'real estate agent']
    },
    {
        pattern: /foryourtrip/i,
        wrongType: /tour package|travel agent|liburan/i,
        correctType: 'Tourism Vehicle Rental',
        correctKeywords: ['sewa bus', 'rental mobil', 'pariwisata']
    }
];

function loadFile(filePath) {
    try {
        if (fs.existsSync(filePath)) {
            return fs.readFileSync(filePath, 'utf8');
        }
    } catch (e) {}
    return null;
}

function checkFreshness(domain) {
    const clientDir = path.join(CLIENTS_DIR, domain);
    if (!fs.existsSync(clientDir)) {
        return { status: 'not_found', days_old: null };
    }
    
    const files = fs.readdirSync(clientDir).filter(f => !f.startsWith('.') && !f.startsWith('_'));
    if (files.length === 0) {
        return { status: 'empty', days_old: null };
    }
    
    const latestFile = files
        .map(f => {
            const stats = fs.statSync(path.join(clientDir, f));
            return { file: f, mtime: stats.mtime };
        })
        .sort((a, b) => b.mtime - a.mtime)[0];
    
    const now = new Date();
    const lastUpdate = latestFile?.mtime || new Date(0);
    const daysOld = Math.round((now - lastUpdate) / (1000 * 60 * 60 * 24));
    
    return {
        status: 'found',
        days_old: daysOld,
        latest_file: latestFile?.file
    };
}

function validateBusinessContext(domain, businessContext) {
    const issues = [];
    const warnings = [];
    
    if (!businessContext) {
        issues.push('MISSING: business_context.md');
        return { issues, warnings };
    }
    
    // Check for Unknown type
    if (/\*\*type\*\*:?\s*unknown/i.test(businessContext) || 
        /^type:?\s*unknown/im.test(businessContext)) {
        issues.push('CRITICAL: Business type is "Unknown"');
    }
    
    // Check for Unknown revenue
    if (/revenue\s*model\*\*:?\s*unknown/i.test(businessContext)) {
        issues.push('CRITICAL: Revenue model is "Unknown"');
    }
    
    // Check for Unknown target
    if (/target\s*audience\*\*:?\s*unknown/i.test(businessContext)) {
        issues.push('CRITICAL: Target audience is "Unknown"');
    }
    
    // Check common mistakes for this domain
    // Only flag if wrong keywords are in PRIMARY keywords section, not in REMOVED section
    for (const mistake of COMMON_MISTAKES) {
        if (mistake.pattern.test(domain)) {
            // Extract keywords section only (not REMOVED section)
            const keywordsMatch = businessContext.match(/## Keywords\n([\s\S]*?)(?:\n##|\n---)/i);
            if (keywordsMatch) {
                const primaryKeywords = keywordsMatch[1];
                if (mistake.wrongType.test(primaryKeywords)) {
                    issues.push(`CRITICAL: Wrong business type detected. Expected: ${mistake.correctType}`);
                }
                
                // Check keywords
                const hasCorrectKeyword = mistake.correctKeywords.some(kw => 
                    businessContext.toLowerCase().includes(kw.toLowerCase())
                );
                if (!hasCorrectKeyword && primaryKeywords.includes('keyword')) {
                    warnings.push(`⚠️ Keywords might not match ${mistake.correctType} business`);
                }
            }
        }
    }
    
    return { issues, warnings };
}

function validateKeywords(businessContext) {
    const issues = [];
    const warnings = [];
    
    if (!businessContext) {
        issues.push('Cannot validate keywords - no business_context.md');
        return { issues, warnings };
    }
    
    // Extract keywords section
    const keywordMatch = businessContext.match(/## Keywords\n([\s\S]*?)(?:\n##|\n---)/i);
    if (!keywordMatch) {
        warnings.push('No Keywords section found in business_context.md');
        return { issues, warnings };
    }
    
    const keywordSection = keywordMatch[1];
    
    // Count primary keywords (look for bullet points or comma-separated)
    const primaryMatch = keywordSection.match(/primary[:\s]*([\s\S]*?)(?:negative|$)/i);
    if (primaryMatch) {
        const primaryKeywords = primaryMatch[1]
            .split(/[,\n]/)
            .map(k => k.trim())
            .filter(k => k && !k.toLowerCase().includes('primary'));
        
        if (primaryKeywords.length < 3) {
            issues.push(`Need at least 3 primary keywords, found: ${primaryKeywords.length}`);
        }
    }
    
    // Check for wrong keywords
    const wrongKeywords = [
        { pattern: /cetak packaging makanan/i, reason: 'This is food packaging, not cosmetics' },
        { pattern: /percetakan packaging jakarta/i, reason: 'This is printing service, not cosmetics packaging' },
        { pattern: /maklon kosmetik/i, reason: 'This is manufacturing, not packaging supplier' },
        { pattern: /buy property|apartment for sale/i, reason: 'Buyer keywords - wrong audience' },
        { pattern: /jual rumah|jual apartemen/i, reason: 'Indonesian property buyer keywords - wrong market' }
    ];
    
    for (const wrong of wrongKeywords) {
        if (wrong.pattern.test(keywordSection)) {
            warnings.push(`⚠️ Suspicious keyword: "${wrong.pattern.source}" - ${wrong.reason}`);
        }
    }
    
    return { issues, warnings };
}

function validateFiles(domain) {
    const files = {
        'profile.md': null,
        'goals.md': null,
        'business_context.md': null,
        'scraped_raw.txt': null
    };
    
    const clientDir = path.join(CLIENTS_DIR, domain);
    
    for (const file of Object.keys(files)) {
        const filePath = path.join(clientDir, file);
        const oldPath = path.join(CLIENTS_DIR, `${domain}_${file}`);
        
        if (fs.existsSync(filePath)) {
            files[file] = filePath;
        } else if (fs.existsSync(oldPath)) {
            files[file] = oldPath; // backward compat
        }
    }
    
    return files;
}

function validateClient(domain) {
    console.log(`\n🔍 VALIDATING: ${domain}`);
    console.log('='.repeat(60));
    
    const result = {
        domain,
        timestamp: new Date().toISOString(),
        pass: true,
        issues: [],
        warnings: [],
        files: {},
        freshness: null
    };
    
    // 1. Check files exist
    console.log('\n📁 File Check:');
    result.files = validateFiles(domain);
    
    const missingFiles = Object.entries(result.files)
        .filter(([_, v]) => v === null)
        .map(([k]) => k);
    
    if (missingFiles.length > 0) {
        result.issues.push(`MISSING files: ${missingFiles.join(', ')}`);
        console.log(`   ❌ Missing: ${missingFiles.join(', ')}`);
    } else {
        console.log('   ✅ All required files exist');
    }
    
    // 2. Check freshness
    console.log('\n⏰ Freshness Check:');
    result.freshness = checkFreshness(domain);
    
    if (result.freshness.status === 'not_found') {
        result.issues.push('Client directory not found');
        console.log('   ❌ Client directory not found');
    } else if (result.freshness.status === 'empty') {
        result.issues.push('Client directory is empty');
        console.log('   ❌ Client directory is empty');
    } else {
        console.log(`   ✅ Last update: ${result.freshness.days_old} days ago (${result.freshness.latest_file})`);
        if (result.freshness.days_old > 30) {
            result.warnings.push(`Data is very stale: ${result.freshness.days_old} days old`);
            console.log(`   ⚠️ Data very stale: ${result.freshness.days_old} days old`);
        } else if (result.freshness.days_old > 7) {
            result.warnings.push(`Data is stale: ${result.freshness.days_old} days old`);
            console.log(`   ⚠️ Data stale: ${result.freshness.days_old} days old`);
        }
    }
    
    // 3. Validate business context
    console.log('\n🏢 Business Context Check:');
    const businessContext = loadFile(result.files['business_context.md'] || path.join(CLIENTS_DIR, domain, 'business_context.md'));
    const bcValidation = validateBusinessContext(domain, businessContext);
    result.issues.push(...bcValidation.issues);
    result.warnings.push(...bcValidation.warnings);
    
    if (bcValidation.issues.some(i => i.includes('CRITICAL'))) {
        console.log('   ❌ Business context has CRITICAL issues');
        bcValidation.issues.filter(i => i.includes('CRITICAL')).forEach(i => console.log(`      - ${i}`));
    } else if (bcValidation.issues.length > 0) {
        console.log('   ❌ Business context has issues');
        bcValidation.issues.forEach(i => console.log(`      - ${i}`));
    } else {
        console.log('   ✅ Business context valid');
    }
    
    if (bcValidation.warnings.length > 0) {
        bcValidation.warnings.forEach(w => {
            result.warnings.push(w);
            console.log(`      ⚠️ ${w}`);
        });
    }
    
    // 4. Validate keywords
    console.log('\n🔑 Keywords Check:');
    const kwValidation = validateKeywords(businessContext);
    result.issues.push(...kwValidation.issues);
    result.warnings.push(...kwValidation.warnings);
    
    if (kwValidation.issues.length > 0) {
        kwValidation.issues.forEach(i => console.log(`   ❌ ${i}`));
    } else {
        console.log('   ✅ Keywords section valid');
    }
    
    if (kwValidation.warnings.length > 0) {
        kwValidation.warnings.forEach(w => console.log(`      ⚠️ ${w}`));
    }
    
    // 5. Overall result
    console.log('\n' + '='.repeat(60));
    if (result.issues.length > 0) {
        result.pass = false;
        console.log(`❌ VALIDATION FAILED: ${result.issues.length} issues, ${result.warnings.length} warnings`);
    } else if (result.warnings.length > 0) {
        console.log(`⚠️ VALIDATION PASSED WITH WARNINGS: ${result.warnings.length} warnings`);
    } else {
        console.log('✅ VALIDATION PASSED');
    }
    
    return result;
}

function printSummary(results) {
    console.log('\n' + '='.repeat(60));
    console.log('📊 VALIDATION SUMMARY');
    console.log('='.repeat(60));
    
    const passed = results.filter(r => r.pass).length;
    const failed = results.filter(r => !r.pass).length;
    
    console.log(`Total: ${results.length} | ✅ Passed: ${passed} | ❌ Failed: ${failed}`);
    
    if (failed > 0) {
        console.log('\n❌ Failed clients:');
        results.filter(r => !r.pass).forEach(r => {
            console.log(`   - ${r.domain}: ${r.issues.length} issues`);
            r.issues.slice(0, 3).forEach(i => console.log(`      • ${i.substring(0, 80)}`));
        });
    }
    
    if (results.some(r => r.warnings.length > 0)) {
        console.log('\n⚠️ Clients with warnings:');
        results.filter(r => r.warnings.length > 0).forEach(r => {
            console.log(`   - ${r.domain}: ${r.warnings.length} warnings`);
        });
    }
}

async function main() {
    let domains = [];
    
    if (DOMAIN) {
        domains = [DOMAIN];
    } else if (process.argv.includes('--all')) {
        // Get all client directories - filter out _rag, _legacy, etc
        const entries = fs.readdirSync(CLIENTS_DIR);
        domains = entries.filter(e => {
            const fullPath = path.join(CLIENTS_DIR, e);
            const stat = fs.statSync(fullPath);
            if (!stat.isDirectory()) return false;
            // Exclude _rag, _legacy, test directories, etc
            if (e.includes('_rag') || e.includes('_legacy') || e.includes('example')) return false;
            if (e.startsWith('_') || e.startsWith('.')) return false;
            // Must look like a domain (contain .)
            return e.includes('.');
        });
    } else {
        console.log('Usage:');
        console.log('  node scripts/onboarding-validation.js <domain> [--strict]');
        console.log('  node scripts/onboarding-validation.js --all');
        console.log('');
        console.log('  --strict = blocking mode (exit 1 if fail)');
        process.exit(1);
    }
    
    console.log(`\n📋 Found ${domains.length} clients to validate\n`);
    
    const results = domains.map(validateClient);
    printSummary(results);
    
    if (STRICT_MODE) {
        const failed = results.filter(r => !r.pass).length;
        if (failed > 0) {
            console.log('\n🚫 STRICT MODE: Exiting with error code 1');
            process.exit(1);
        }
    }
    
    process.exit(0);
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
