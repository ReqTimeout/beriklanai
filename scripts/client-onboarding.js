#!/usr/bin/env node
/**
 * client-onboarding.js
 * 
 * Main orchestration script untuk client onboarding.
 * Menyatukan semua step: DB entry, Drive provisioning, Website scrape,
 * Business context extraction, validation, dan backfill.
 * 
 * Usage:
 *   node scripts/client-onboarding.js <nama> <domain> <services> [email]
 *   node scripts/client-onboarding.js --reverify <domain>
 *   node scripts/client-onboarding.js --status <domain>
 * 
 * Services: comma-separated, contoh: "google-ads,seo,analytics"
 * 
 * Example:
 *   node scripts/client-onboarding.js "PT Lisaboy" "lisaboygayacantika.com" "google-ads,seo,analytics"
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');

// ANSI colors
const colors = {
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    reset: '\x1b[0m'
};

function log(msg, color = 'reset') {
    console.log(`${colors[color]}${msg}${colors.reset}`);
}

function logStep(step, msg) {
    console.log(`\n${colors.blue}[STEP ${step}]${colors.reset} ${msg}`);
}

function logSuccess(msg) {
    log(`✅ ${msg}`, 'green');
}

function logError(msg) {
    log(`❌ ${msg}`, 'red');
}

function logWarning(msg) {
    log(`⚠️ ${msg}`, 'yellow');
}

// Run a script and return result
function runScript(scriptPath, args = [], options = {}) {
    const cmd = `node ${scriptPath} ${args.join(' ')}`;
    log(`Running: ${cmd}`, 'yellow');
    
    try {
        const output = execSync(cmd, {
            cwd: WORKSPACE,
            encoding: 'utf8',
            maxBuffer: 50 * 1024 * 1024,
            ...options
        });
        return { success: true, output };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            output: error.stdout || ''
        };
    }
}

// Run script with spawn (for long-running scripts)
function runScriptAsync(scriptPath, args = []) {
    return new Promise((resolve, reject) => {
        const cmd = `node ${scriptPath} ${args.join(' ')}`;
        log(`Running: ${cmd}`, 'yellow');
        
        const child = spawn('node', [scriptPath, ...args], {
            cwd: WORKSPACE,
            stdio: 'inherit'
        });
        
        child.on('close', (code) => {
            if (code === 0) {
                resolve({ success: true, code });
            } else {
                reject(new Error(`Script exited with code ${code}`));
            }
        });
        
        child.on('error', reject);
    });
}

// Load database
function getDb() {
    const Database = require('better-sqlite3');
    return new Database(DB_PATH);
}

// Generate client ID
function generateClientId() {
    return 'client_' + Date.now();
}

// Get client by domain
function getClientByDomain(domain) {
    const db = getDb();
    const client = db.prepare('SELECT * FROM clients WHERE domain = ?').get(domain);
    db.close();
    return client;
}

// Insert client to database
function insertClient(clientId, nama, domain, layanan, email = null) {
    const db = getDb();
    
    // Check if exists
    const existing = db.prepare('SELECT client_id FROM clients WHERE domain = ?').get(domain);
    if (existing) {
        logWarning(`Client with domain ${domain} already exists: ${existing.client_id}`);
        db.close();
        return existing.client_id;
    }
    
    const stmt = db.prepare(`
        INSERT INTO clients (client_id, nama, domain, layanan, email, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', datetime('now'))
    `);
    
    const layananJson = JSON.stringify(layanan.split(',').map(s => s.trim()));
    
    try {
        stmt.run(clientId, nama, domain, layananJson, email);
        logSuccess(`Client inserted: ${clientId}`);
    } catch (error) {
        logError(`Failed to insert client: ${error.message}`);
        throw error;
    } finally {
        db.close();
    }
    
    return clientId;
}

// Provision Drive folders
async function provisionDrive(clientId, clientName) {
    logStep(2, 'Provisioning Google Drive folders...');
    
    const result = runScript(
        path.join(WORKSPACE, 'scripts', 'drive-provisioner.js'),
        [clientId, clientName]
    );
    
    if (result.success) {
        logSuccess('Drive folders provisioned');
        return true;
    } else {
        logError(`Drive provisioning failed: ${result.error}`);
        return false;
    }
}

// Scrape website
async function scrapeWebsite(clientId, domain) {
    logStep(3, `Scraping website: ${domain}...`);
    
    const result = runScript(
        path.join(WORKSPACE, 'scripts', 'onboard-website-scraper.js'),
        [clientId, domain]
    );
    
    if (result.success) {
        logSuccess('Website scraped');
        return true;
    } else {
        logWarning(`Website scrape had issues: ${result.error}`);
        return false;
    }
}

// Extract business context
async function extractBusinessContext(clientId, domain) {
    logStep(4, 'Extracting business context...');
    
    const result = runScript(
        path.join(WORKSPACE, 'scripts', 'client-business-context.js'),
        [clientId, domain]
    );
    
    if (result.success) {
        logSuccess('Business context extracted');
        return true;
    } else {
        logWarning(`Business context extraction had issues: ${result.error}`);
        return false;
    }
}

// Backfill historical data
async function backfillData(clientId, days = 90) {
    logStep(5, `Backfilling ${days} days of historical data...`);
    
    const result = runScript(
        path.join(WORKSPACE, 'scripts', 'onboarding-backfill.js'),
        [clientId, '--days', days.toString()]
    );
    
    if (result.success) {
        logSuccess('Historical data backfilled');
        return true;
    } else {
        logWarning(`Backfill had issues: ${result.error}`);
        return false;
    }
}

// Run validation
function runValidation(domain) {
    logStep(6, 'Running validation...');
    
    const result = runScript(
        path.join(WORKSPACE, 'scripts', 'onboarding-validation.js'),
        [domain, '--strict']
    );
    
    if (result.success) {
        logSuccess('Validation passed');
        return true;
    } else {
        logError('Validation FAILED');
        console.log(result.output);
        return false;
    }
}

// Main onboarding flow
async function onboardClient(nama, domain, services, email = null) {
    log(`\n${colors.green}${'='.repeat(60)}${colors.reset}`);
    log(`${colors.green}NEW CLIENT ONBOARDING${colors.reset}`);
    log(`${colors.green}${'='.repeat(60)}${colors.reset}`);
    log(`Client: ${nama}`);
    log(`Domain: ${domain}`);
    log(`Services: ${services}`);
    log('');
    
    const clientId = generateClientId();
    const results = {
        client_id: clientId,
        domain,
        steps: {}
    };
    
    try {
        // Step 1: Insert to database
        logStep(1, 'Creating database entry...');
        insertClient(clientId, nama, domain, services, email);
        results.steps.db_insert = true;
        
        // Step 2: Provision Drive
        results.steps.drive = await provisionDrive(clientId, nama);
        
        // Step 3: Scrape website
        results.steps.scrape = await scrapeWebsite(clientId, domain);
        
        // Step 4: Extract business context
        results.steps.context = await extractBusinessContext(clientId, domain);
        
        // Step 5: Backfill data
        results.steps.backfill = await backfillData(clientId);
        
        // Step 6: Validation
        results.steps.validation = runValidation(domain);

        // Step 7: Run Client Diagnosis
        logStep(7, 'Running client diagnosis...');
        try {
            const diagnosisResult = runScript(
                path.join(WORKSPACE, 'scripts', 'client-diagnosis-worker.js'),
                [clientId]
            );
            if (diagnosisResult.success) {
                logSuccess('Client diagnosis completed');
                results.steps.diagnosis = true;
            } else {
                logWarning('Diagnosis had issues: ' + diagnosisResult.error);
                results.steps.diagnosis = false;
            }
        } catch (error) {
            logWarning('Diagnosis failed: ' + error.message);
            results.steps.diagnosis = false;
        }

        // Summary
        log(`\n${colors.green}${'='.repeat(60)}${colors.reset}`);
        log(`${colors.green}ONBOARDING SUMMARY${colors.reset}`);
        log(`${colors.green}${'='.repeat(60)}${colors.reset}`);
        
        const passed = Object.entries(results.steps).filter(([_, v]) => v).length;
        const total = Object.keys(results.steps).length;
        
        log(`Steps passed: ${passed}/${total}`);
        
        if (results.steps.validation) {
            logSuccess('Client ready for activation!');
            log(`\nNext steps:`);
            log(`1. Verify Google Ads customer_id from dashboard`);
            log(`2. Run: node scripts/onboarding-validation.js ${domain}`);
            log(`3. Set client status to 'active' when ready`);
        } else {
            logWarning('Client has validation issues - fix before activating');
        }
        
        return results;
        
    } catch (error) {
        logError(`Onboarding failed: ${error.message}`);
        results.error = error.message;
        return results;
    }
}

// Re-verify existing client
async function reverifyClient(domain) {
    log(`\n${colors.yellow}${'='.repeat(60)}${colors.reset}`);
    log(`${colors.yellow}RE-VERIFYING CLIENT: ${domain}${colors.reset}`);
    log(`${colors.yellow}${'='.repeat(60)}${colors.reset}\n`);
    
    const client = getClientByDomain(domain);
    if (!client) {
        logError(`Client not found: ${domain}`);
        return null;
    }
    
    log(`Client ID: ${client.client_id}`);
    log(`Nama: ${client.nama}`);
    log(`Services: ${client.layanan}`);
    
    const steps = {};
    
    // Re-scrape
    steps.scrape = await scrapeWebsite(client.client_id, domain);
    
    // Re-extract context
    steps.context = await extractBusinessContext(client.client_id, domain);
    
    // Re-validate
    steps.validation = runValidation(domain);
    
    // Summary
    log(`\n${colors.yellow}${'='.repeat(60)}${colors.reset}`);
    log(`${colors.yellow}RE-VERIFY SUMMARY${colors.reset}`);
    log(`${colors.yellow}${'='.repeat(60)}${colors.reset}`);
    
    if (steps.validation) {
        logSuccess('Client data verified!');
    } else {
        logWarning('Client has issues - review validation output above');
    }
    
    return steps;
}

// Show status
function showStatus(domain) {
    const client = getClientByDomain(domain);
    if (!client) {
        logError(`Client not found: ${domain}`);
        return;
    }
    
    log(`\n${colors.blue}CLIENT STATUS: ${domain}${colors.reset}`);
    log(`${'='.repeat(50)}`);
    log(`Client ID: ${client.client_id}`);
    log(`Nama: ${client.nama}`);
    log(`Domain: ${client.domain}`);
    log(`Services: ${client.layanan}`);
    log(`Status: ${client.status}`);
    log(`Created: ${client.created_at}`);
    
    // Check memory files
    const clientDir = path.join(CLIENTS_DIR, domain);
    log(`\n${colors.blue}Memory Files:${colors.reset}`);
    
    const files = [
        'profile.md',
        'goals.md',
        'business_context.md',
        'scraped_raw.txt',
        'ads_strategy.md'
    ];
    
    for (const file of files) {
        const filePath = path.join(clientDir, file);
        if (fs.existsSync(filePath)) {
            log(`  ✅ ${file}`);
        } else {
            log(`  ❌ ${file}`, 'red');
        }
    }
    
    // Run validation
    log(`\n${colors.blue}Validation:${colors.reset}`);
    runValidation(domain);
}

// Main CLI
function main() {
    const args = process.argv.slice(2);
    
    if (args.length === 0) {
        console.log(`
${colors.green}Client Onboarding Script${colors.reset}

Usage:
  ${colors.yellow}Onboard new client:${colors.reset}
    node scripts/client-onboarding.js <nama> <domain> <services> [email]
    Example: node scripts/client-onboarding.js "PT Lisaboy" "lisaboy.com" "google-ads,seo"

  ${colors.yellow}Re-verify existing client:${colors.reset}
    node scripts/client-onboarding.js --reverify <domain>

  ${colors.yellow}Show client status:${colors.reset}
    node scripts/client-onboarding.js --status <domain>

Services: google-ads, seo, analytics, gsc, backlink, meta-ads
`);
        process.exit(1);
    }
    
    if (args[0] === '--reverify') {
        const domain = args[1];
        if (!domain) {
            logError('Domain required: --reverify <domain>');
            process.exit(1);
        }
        reverifyClient(domain)
            .then(() => process.exit(0))
            .catch(e => {
                logError(e.message);
                process.exit(1);
            });
        return;
    }
    
    if (args[0] === '--status') {
        const domain = args[1];
        if (!domain) {
            logError('Domain required: --status <domain>');
            process.exit(1);
        }
        showStatus(domain);
        process.exit(0);
        return;
    }
    
    // Onboard new client
    const nama = args[0];
    const domain = args[1];
    const services = args[2];
    const email = args[3] || null;
    
    if (!nama || !domain || !services) {
        logError('Missing required arguments');
        log('Usage: node scripts/client-onboarding.js <nama> <domain> <services> [email]');
        process.exit(1);
    }
    
    onboardClient(nama, domain, services, email)
        .then(results => {
            // Add success flag based on whether there was an error
            results.success = !results.error;
            // Normalize client_id -> clientId for chat-server.js compatibility
            if (results.client_id && !results.clientId) {
                results.clientId = results.client_id;
            }
            // Print JSON result marker for extractOnboardingCliResult()
            console.log(`__ONBOARDING_RESULT__=${JSON.stringify(results)}`);
            if (results.error) {
                process.exit(1);
            }
            process.exit(0);
        })
        .catch(error => {
            logError(`Fatal error: ${error.message}`);
            console.log(`__ONBOARDING_RESULT__=${JSON.stringify({ error: error.message, success: false })}`);
            process.exit(1);
        });
}

// Only run main() when executed directly, not when imported as module
if (require.main === module) {
    main();
}
