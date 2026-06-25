#!/usr/bin/env node
/**
 * domain-campaign-mapper.js
 * Auto-map domain ke Google Ads Campaign
 * 
 * Uses MCC (8321978664) to get all campaigns, then maps to domains
 * 
 * Cron: Daily untuk sync terbaru
 */

require('dotenv').config({ 
    override: true,
    path: '/root/.openclaw/workspace/.env'
});

const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'agency.db');

// Load GoogleAdsApi
let adsApi = null;
try {
    const { GoogleAdsApi } = require('./middleware/skill-bridge');
    adsApi = new GoogleAdsApi();
} catch(e) {
    console.error('Failed to load GoogleAdsApi:', e.message);
    process.exit(1);
}

// Load domain mapping
function loadDomainMapping() {
    const mappingPath = path.join(__dirname, '..', 'config', 'domain-mapping.json');
    if (fs.existsSync(mappingPath)) {
        return JSON.parse(fs.readFileSync(mappingPath, 'utf8'));
    }
    return null;
}

// Domain patterns for each client
function getDomainPatterns(domainMapping) {
    const patterns = {};
    
    if (domainMapping && domainMapping.domains) {
        for (const [domain, data] of Object.entries(domainMapping.domains)) {
            if (data.services && data.services.includes('google-ads') && data.ads) {
                patterns[data.client_id] = {
                    domain: domain,
                    nama: data.nama,
                    customer_id: data.ads.customer_id,
                    login_customer_id: data.ads.login_customer_id,
                    prefixes: data.ads.campaign_prefixes || []
                };
            }
        }
    }
    
    return patterns;
}

// Check if campaign name matches any client pattern
function matchCampaignToClient(campaignName, patterns) {
    const nameLower = campaignName.toLowerCase();
    
    for (const [clientId, config] of Object.entries(patterns)) {
        // Check prefixes
        for (const prefix of config.prefixes) {
            if (nameLower.includes(prefix.toLowerCase())) {
                return {
                    matched: true,
                    client_id: clientId,
                    nama: config.nama,
                    domain: config.domain,
                    match_type: 'prefix',
                    prefix: prefix
                };
            }
        }
        
        // Check domain in campaign name
        if (nameLower.includes(config.domain.replace('www.', '').toLowerCase())) {
            return {
                matched: true,
                client_id: clientId,
                nama: config.nama,
                domain: config.domain,
                match_type: 'domain',
                prefix: config.domain
            };
        }
    }
    
    return { matched: false };
}

// Get all campaigns from MCC
async function getAllCampaigns(customerId) {
    const query = `
        SELECT 
            campaign.id,
            campaign.name,
            campaign.status,
            campaign.advertising_channel_type
        FROM campaign
        WHERE campaign.status != 'REMOVED'
        ORDER BY campaign.name
    `;
    
    try {
        const result = await adsApi.query(customerId, query, {
            loginCustomerId: '9678844213'
        });
        return result.results || [];
    } catch(e) {
        console.error('Error fetching campaigns:', e.message);
        return [];
    }
}

// Main function
async function main() {
    console.log('='.repeat(60));
    console.log('DOMAIN-CAMPAIGN MAPPER');
    console.log('='.repeat(60));
    
    // Load domain mapping
    const domainMapping = loadDomainMapping();
    if (!domainMapping) {
        console.log('❌ domain-mapping.json not found');
        return;
    }
    
    // Get patterns
    const patterns = getDomainPatterns(domainMapping);
    console.log('\n📋 Loaded', Object.keys(patterns).length, 'client patterns');
    
    // Open database
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    
    // Get campaigns from MCC
    console.log('\n🔄 Fetching campaigns from MCC...');
    const mccCustomerId = domainMapping.ads_shared_account?.customer_id || '8321978664';
    const campaigns = await getAllCampaigns(mccCustomerId);
    console.log(`✅ Found ${campaigns.length} campaigns`);
    
    // Map each campaign
    console.log('\n📋 MAPPING CAMPAIGNS');
    console.log('-'.repeat(60));
    
    const mapped = [];
    const unmapped = [];
    
    for (const row of campaigns) {
        const campaign = row.campaign;
        const campaignName = campaign.name || '';
        const campaignId = campaign.id;
        
        const match = matchCampaignToClient(campaignName, patterns);
        
        if (match.matched) {
            console.log(`✅ ${campaignName}`);
            console.log(`   → ${match.nama} (${match.domain}) [${match.match_type}]`);
            
            mapped.push({
                campaign_id: campaignId,
                campaign_name: campaignName,
                client_id: match.client_id,
                client_nama: match.nama,
                domain: match.domain
            });
            
            // Save to database
            await new Promise((res) => {
                db.run(`
                    INSERT OR REPLACE INTO campaign_domain_mapping 
                    (client_id, campaign_id, campaign_name, customer_id, last_updated)
                    VALUES (?, ?, ?, ?, datetime('now'))
                `, [match.client_id, campaignId, campaignName, mccCustomerId], (e) => {
                    if (e) console.log('   ⚠️ DB error:', e.message);
                    res();
                });
            });
        } else {
            console.log(`⚠️  ${campaignName}`);
            console.log(`   → UNMAPPED`);
            unmapped.push({
                campaign_id: campaignId,
                campaign_name: campaignName
            });
        }
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('✅ MAPPING COMPLETE');
    console.log('='.repeat(60));
    console.log(`\n📊 Summary:`);
    console.log(`   Mapped: ${mapped.length}`);
    console.log(`   Unmapped: ${unmapped.length}`);
    
    // List unmapped campaigns
    if (unmapped.length > 0) {
        console.log(`\n📝 Unmapped Campaigns:`);
        unmapped.forEach(c => console.log(`   - ${c.campaign_name} (${c.campaign_id})`));
    }
    
    db.close();
}

main().catch(console.error);