#!/usr/bin/env node
/**
 * Fix ADS Campaign Mapping
 * Maps campaigns to correct clients based on campaign name patterns
 */

require('dotenv').config();
const BetterSqlite = require('better-sqlite3');
const path = require('path');
const { resolveCampaignMapping } = require('./utils/domain-resolver');

const DB_PATH = path.join(__dirname, '../agency.db');
const db = new BetterSqlite(DB_PATH);

console.log('=== FIX ADS CAMPAIGN MAPPING ===\n');

function getClientIdForCampaign(campaignName) {
    const mapping = resolveCampaignMapping(campaignName);
    return mapping.matched ? mapping.clientId : null;
}

// Get all unique campaigns and their current client assignments
const campaigns = db.prepare(`
    SELECT DISTINCT campaign_name, client_id, SUM(spend) as total_spend, SUM(conversions) as total_conv
    FROM ads_snapshots
    GROUP BY campaign_name, client_id
    ORDER BY total_spend DESC
`).all();

console.log('BEFORE FIX:');
let needsFix = 0;
let totalMovedSpend = 0;
let unmapped = 0;

for (const c of campaigns) {
    const mapping = resolveCampaignMapping(c.campaign_name);
    const correctClient = mapping.matched ? mapping.clientId : null;
    if (!correctClient) {
        unmapped++;
        continue;
    }
    const isCorrect = correctClient === c.client_id;
    
    if (!isCorrect) {
        needsFix++;
        totalMovedSpend += c.total_spend;
        console.log(`  ❌ ${c.campaign_name}`);
        console.log(`     Current: ${c.client_id} → Should be: ${correctClient}`);
        if (mapping.prefix) {
            console.log(`     Canonical Prefix: ${mapping.prefix}`);
        }
        console.log(`     Spend: Rp ${c.total_spend.toLocaleString('id-ID')}, Conv: ${c.total_conv}`);
    }
}

if (needsFix === 0) {
    console.log('  ✅ All campaigns correctly mapped!\n');
} else {
    console.log(`\n⚠️  ${needsFix} campaigns need fixing`);
    console.log(`Total spend to move: Rp ${totalMovedSpend.toLocaleString('id-ID')}\n`);
    
    // Execute the fix
    console.log('EXECUTING FIX...\n');
    
    const fixStmt = db.prepare(`
        UPDATE ads_snapshots 
        SET client_id = ?
        WHERE campaign_name = ?
    `);
    
    let fixed = 0;
    for (const c of campaigns) {
        const correctClient = getClientIdForCampaign(c.campaign_name);
        if (correctClient && correctClient !== c.client_id) {
            fixStmt.run(correctClient, c.campaign_name);
            
            // Get client names
            const currentName = db.prepare('SELECT nama FROM clients WHERE client_id = ?').get(c.client_id);
            const correctName = db.prepare('SELECT nama FROM clients WHERE client_id = ?').get(correctClient);
            
            console.log(`  ✅ Fixed: ${c.campaign_name}`);
            console.log(`     ${currentName?.nama || c.client_id} → ${correctName?.nama || correctClient}`);
            fixed++;
        }
    }
    
    console.log(`\n✅ Fixed ${fixed} campaign mappings\n`);
}

if (unmapped > 0) {
    console.log(`ℹ️  Skipped ${unmapped} unmapped campaign group(s); update config/domain-mapping.json if they should be canonical.`);
}

db.close();
