#!/usr/bin/env node
/**
 * google-ads-mcc-verification.js
 * 
 * MCC Verification Script - Verifikasi domain ke customer_id mapping
 * 
 * Fungsi:
 * 1. Verifikasi domain -> customer_id mapping
 * 2. Check campaign existence via Google Ads API
 * 3. Simpan hasil ke google_ads_mcc_verification table
 * 
 * Usage: node google-ads-mcc-verification.js [--dry-run] [--client-id X]
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');

// MCC Config - Master list of all accounts
const MCC_CONFIG = {
    '8321978664': {
        name: 'MCC OpenClaw Primary',
        domains: ['bestproperty.biz', 'foryourtrip.id', 'foryoutour.co.id'],
        type: 'MCC'
    },
    '3759100368': {
        name: 'MCC Lisaboy',
        domains: ['lisaboygayacantika.com'],
        type: 'MCC'
    }
};

function log(msg) {
    const ts = new Date().toISOString();
    console.log('[' + ts + '] ' + msg);
}

// ============================================
// DATABASE HELPERS
// ============================================

function getDb() {
    return new Database(DB_PATH);
}

function ensureTable(db) {
    db.exec("\
        CREATE TABLE IF NOT EXISTS google_ads_mcc_verification (\
            id INTEGER PRIMARY KEY AUTOINCREMENT,\
            domain TEXT NOT NULL,\
            customer_id TEXT NOT NULL,\
            campaign_count INTEGER DEFAULT 0,\
            account_status TEXT,\
            verification_status TEXT,\
            last_verified_at TEXT,\
            error_message TEXT,\
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,\
            UNIQUE(domain, customer_id)\
        )\
    ");
}

// ============================================
// GOOGLE ADS API
// ============================================

async function getCampaignCount(customerId) {
    try {
        const { GoogleAdsApi } = require('google-ads-api');
        
        const client = new GoogleAdsApi({
            client_id: process.env.GOOGLE_ADS_CLIENT_ID || process.env.CLIENT_ID,
            client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.CLIENT_SECRET,
            developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN || process.env.DEVELOPER_TOKEN,
        });
        
        const customer = client.Customer(customerId);
        
        const query = "SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.status != 'REMOVED' LIMIT 100";
        
        const result = await customer.query(query);
        return {
            count: result.length,
            campaigns: result.map(r => ({ id: r.campaign.id, name: r.campaign.name, status: r.campaign.status }))
        };
    } catch (err) {
        return { count: 0, error: err.message };
    }
}

async function verifyAccount(customerId) {
    try {
        const { GoogleAdsApi } = require('google-ads-api');
        
        const client = new GoogleAdsApi({
            client_id: process.env.GOOGLE_ADS_CLIENT_ID || process.env.CLIENT_ID,
            client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET || process.env.CLIENT_SECRET,
            developer_token: process.env.GOOGLE_ADS_DEVELOPER_TOKEN || process.env.DEVELOPER_TOKEN,
        });
        
        const customer = client.Customer(customerId);
        
        const query = "SELECT customer.id, customer.descriptive_name FROM customer";
        const result = await customer.query(query);
        
        if (result.length > 0) {
            return { 
                status: 'ACTIVE', 
                name: result[0].customer.descriptive_name 
            };
        }
        return { status: 'UNKNOWN', name: null };
    } catch (err) {
        return { status: 'ERROR', error: err.message };
    }
}

// ============================================
// VERIFICATION LOGIC
// ============================================

async function verifyClient(domain, customerId, dryRun) {
    dryRun = dryRun || false;
    log('Verifying ' + domain + ' -> ' + customerId + '...');
    
    const result = {
        domain: domain,
        customer_id: customerId,
        timestamp: new Date().toISOString(),
        campaign_count: 0,
        account_status: 'PENDING',
        verification_status: 'PENDING',
        error_message: null
    };
    
    // Step 1: Verify account
    const accountCheck = await verifyAccount(customerId);
    result.account_status = accountCheck.status;
    
    if (accountCheck.error) {
        result.error_message = accountCheck.error;
        result.verification_status = 'ERROR';
        log('   X Account error: ' + accountCheck.error);
    } else {
        log('   + Account ' + accountCheck.status + ': ' + (accountCheck.name || customerId));
        
        // Step 2: Get campaign count
        const campaignCheck = await getCampaignCount(customerId);
        result.campaign_count = campaignCheck.count;
        
        if (campaignCheck.error) {
            result.error_message = campaignCheck.error;
            result.verification_status = 'WARNING';
            log('   ! Campaign check error: ' + campaignCheck.error);
        } else {
            log('   + ' + campaignCheck.count + ' campaigns found');
            result.verification_status = 'VERIFIED';
        }
    }
    
    // Save to DB
    if (!dryRun) {
        const db = getDb();
        ensureTable(db);
        
        const existing = db.prepare("SELECT id FROM google_ads_mcc_verification WHERE domain = ? AND customer_id = ?").get(domain, customerId);
        
        if (existing) {
            db.prepare("UPDATE google_ads_mcc_verification SET campaign_count = ?, account_status = ?, verification_status = ?, last_verified_at = ?, error_message = ? WHERE domain = ? AND customer_id = ?").run(
                result.campaign_count, result.account_status,
                result.verification_status, result.timestamp,
                result.error_message, domain, customerId
            );
        } else {
            db.prepare("INSERT INTO google_ads_mcc_verification (domain, customer_id, campaign_count, account_status, verification_status, last_verified_at, error_message) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
                domain, customerId, result.campaign_count, result.account_status,
                result.verification_status, result.timestamp, result.error_message
            );
        }
        
        db.close();
    }
    
    return result;
}

async function verifyAllClients(dryRun) {
    dryRun = dryRun || false;
    log('Starting MCC verification...' + (dryRun ? ' [DRY RUN]' : ''));
    
    const db = getDb();
    
    // Get all clients with Google Ads
    const clients = db.prepare("SELECT domain, nama, google_ads_customer_id as customer_id FROM clients WHERE status = 'active' AND google_ads_customer_id IS NOT NULL AND google_ads_customer_id != '' ORDER BY domain").all();
    
    db.close();
    
    const results = [];
    
    console.log('\nFound ' + clients.length + ' clients with Google Ads accounts\n');
    console.log('==============================================================');
    
    for (const client of clients) {
        const result = await verifyClient(client.domain, client.customer_id, dryRun);
        results.push(result);
        
        const icon = result.verification_status === 'VERIFIED' ? '+' :
                   result.verification_status === 'WARNING' ? '!' : 'X';
        
        console.log('\n' + icon + ' ' + client.domain);
        console.log('   Customer ID: ' + client.customer_id);
        console.log('   Account: ' + result.account_status);
        console.log('   Campaigns: ' + result.campaign_count);
        console.log('   Status: ' + result.verification_status);
        
        if (result.error_message) {
            console.log('   Error: ' + result.error_message);
        }
    }
    
    // Summary
    console.log('\n==============================================================');
    console.log('MCC VERIFICATION SUMMARY');
    console.log('==============================================================');
    
    const verified = results.filter(r => r.verification_status === 'VERIFIED').length;
    const warnings = results.filter(r => r.verification_status === 'WARNING').length;
    const errors = results.filter(r => r.verification_status === 'ERROR').length;
    
    console.log('Total: ' + results.length);
    console.log('Verified: ' + verified);
    console.log('Warnings: ' + warnings);
    console.log('Errors: ' + errors);
    
    // Save report
    const report = {
        timestamp: new Date().toISOString(),
        schedule: 'weekly Sunday 03:00 WIB',
        total: results.length,
        verified: verified,
        warnings: warnings,
        errors: errors,
        results: results
    };
    
    const reportPath = path.join(WORKSPACE, 'logs', 'mcc-verification-latest.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    
    log('Report saved to: ' + reportPath);
    
    return report;
}

// ============================================
// CLI
// ============================================

async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const domain = args.find(a => !a.startsWith('--'));
    
    try {
        if (domain) {
            // Single domain verification
            const db = getDb();
            const client = db.prepare("SELECT domain, google_ads_customer_id as customer_id FROM clients WHERE domain = ?").get(domain);
            db.close();
            
            if (!client) {
                log('ERROR: Domain ' + domain + ' not found');
                process.exit(1);
            }
            
            const result = await verifyClient(domain, client.customer_id, dryRun);
            console.log('\n' + JSON.stringify(result, null, 2));
            process.exit(result.verification_status === 'VERIFIED' ? 0 : 1);
        } else {
            // All clients
            const report = await verifyAllClients(dryRun);
            process.exit(report.errors > 0 ? 1 : 0);
        }
    } catch (err) {
        log('ERROR: ' + err.message);
        console.error(err);
        process.exit(1);
    }
}

if (require.main === module) {
    main().catch(err => {
        log('FATAL: ' + err.message);
        console.error(err);
        process.exit(1);
    });
}

module.exports = { verifyClient, verifyAllClients, verifyAccount, getCampaignCount };
