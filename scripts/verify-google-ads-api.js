/**
 * scripts/verify-google-ads-api.js
 * Verify Google Ads API connection and data for all clients
 */

require('dotenv').config({ override: true });
const { GoogleAdsApi } = require('./middleware/skill-bridge');

const CLIENTS = [
    { id: 'client_1774638038094', name: 'Best Property', customerId: '8321978664', domain: 'bestproperty.biz' },
    { id: 'client_1774674254550', name: 'ForYourTrip', customerId: '8321978664', domain: 'foryourtrip.id' },
    { id: 'client_1775882428042', name: 'ForYouTour', customerId: '8321978664', domain: 'foryoutour.co.id' },
    { id: 'client_1776762113649', name: 'Lisaboy', customerId: '3759100368', domain: 'lisaboygayacantika.com' }
];

async function verifyGoogleAdsApi() {
    console.log('='.repeat(60));
    console.log('GOOGLE ADS API VERIFICATION');
    console.log('='.repeat(60));
    
    const adsApi = new GoogleAdsApi();
    
    for (const client of CLIENTS) {
        console.log(`\n[${client.name}]`);
        console.log('-'.repeat(40));
        
        try {
            // Test query for last 7 days
            const query = `
                SELECT 
                    campaign.id,
                    campaign.name,
                    campaign.status,
                    metrics.clicks,
                    metrics.impressions,
                    metrics.cost_micros,
                    metrics.conversions
                FROM campaign
                WHERE segments.date DURING LAST_7_DAYS
                ORDER BY metrics.cost_micros DESC
                LIMIT 5
            `;
            
            const result = await adsApi.query(client.customerId, query);
            
            if (result && result.length > 0) {
                console.log(`✅ API Connection: OK`);
                console.log(`📊 Campaigns found: ${result.length}`);
                
                let totalSpend = 0;
                let totalClicks = 0;
                let totalImpressions = 0;
                let totalConversions = 0;
                
                result.forEach(row => {
                    const spend = (row.metrics?.cost_micros || 0) / 1000000;
                    totalSpend += spend;
                    totalClicks += row.metrics?.clicks || 0;
                    totalImpressions += row.metrics?.impressions || 0;
                    totalConversions += row.metrics?.conversions || 0;
                    
                    console.log(`  - ${row.campaign?.name || 'Unknown'}: Rp${Math.round(spend).toLocaleString()} | ${row.metrics?.clicks || 0} clicks`);
                });
                
                console.log(`\n📈 7-Day Summary:`);
                console.log(`   Spend: Rp${Math.round(totalSpend).toLocaleString()}`);
                console.log(`   Clicks: ${totalClicks}`);
                console.log(`   Impressions: ${totalImpressions}`);
                console.log(`   Conversions: ${totalConversions}`);
            } else {
                console.log(`⚠️ API Connection: OK but NO DATA`);
                console.log(`   Last 7 days: No campaigns found`);
            }
            
        } catch (e) {
            console.log(`❌ API Error: ${e.message}`);
            if (e.message.includes('401')) {
                console.log('   → OAuth token expired or invalid');
            } else if (e.message.includes('403')) {
                console.log('   → Permission denied - check MCC access');
            } else if (e.message.includes('404')) {
                console.log('   → Customer ID not found');
            }
        }
        
        // Check snapshot data
        const db = require('sqlite3').verbose();
        const database = new db.Database('/root/.openclaw/workspace/agency.db');
        
        const snapshotData = await new Promise((resolve) => {
            database.get(`
                SELECT 
                    COUNT(*) as rows,
                    MIN(timestamp) as first,
                    MAX(timestamp) as last,
                    SUM(spend) as total_spend
                FROM ads_snapshots 
                WHERE client_id = ?
            `, [client.id], (err, row) => resolve(row));
        });
        
        console.log(`\n📦 Snapshot Data:`);
        console.log(`   Rows in DB: ${snapshotData.rows}`);
        console.log(`   First: ${snapshotData.first || 'N/A'}`);
        console.log(`   Last: ${snapshotData.last || 'N/A'}`);
        console.log(`   Total Spend: Rp${Math.round(snapshotData.total_spend || 0).toLocaleString()}`);
        
        // Check for gaps
        if (snapshotData.last) {
            const lastDate = new Date(snapshotData.last);
            const now = new Date();
            const daysDiff = Math.floor((now - lastDate) / (1000 * 60 * 60 * 24));
            console.log(`   Days since last update: ${daysDiff}`);
            
            if (daysDiff > 1) {
                console.log(`   ⚠️ WARNING: Data may be stale!`);
            }
        }
        
        database.close();
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('VERIFICATION COMPLETE');
    console.log('='.repeat(60));
}

verifyGoogleAdsApi().catch(console.error);
