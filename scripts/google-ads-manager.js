/**
 * google-ads-manager.js - Google Ads Management with Domain-Campaign Mapping
 * 
 * Usage:
 *   node scripts/google-ads-manager.js <command> [args]
 * 
 * Commands:
 *   campaigns          - List all campaigns with domain mapping
 *   keywords <campaignId> - List keywords for a campaign
 *   quality-score      - Audit quality scores for all keywords
 *   winning            - Find winning campaigns
 *   negative <campaignId> <terms...> - Add negative keywords
 */

require('dotenv').config({ override: true });
const path = require('path');
const {
  getSharedAdsCustomerId,
  resolveCampaignMapping,
} = require('./utils/domain-resolver');

// Google Ads API client
let adsApi = null;
try {
  const { GoogleAdsApi } = require('./middleware/skill-bridge');
  adsApi = new GoogleAdsApi();
} catch (e) {
  console.error('Error loading GoogleAdsApi:', e.message);
}

// Database
const dbPath = path.join(__dirname, '..', 'agency.db');
let db = null;

function getDb() {
  if (!db) {
    const Database = require('better-sqlite3');
    db = new Database(dbPath);
  }
  return db;
}

let targetCpaMapCache = null;

function parseJsonSafe(raw, fallback = {}) {
  if (raw == null) return fallback;
  if (typeof raw === 'object') return raw;
  const text = String(raw || '').trim();
  if (!text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function getDefaultSharedAdsCustomerId() {
  return String(getSharedAdsCustomerId() || '').trim();
}

function getTargetCpaMap() {
  if (targetCpaMapCache) return targetCpaMapCache;

  const map = new Map();
  try {
    const rows = getDb().prepare(`SELECT client_id, kpi_targets FROM clients WHERE status = 'active'`).all();
    for (const row of rows || []) {
      const targets = parseJsonSafe(row?.kpi_targets, {});
      const targetCpa = Number(targets?.target_cpa || targets?.cpa || 0);
      if (row?.client_id && Number.isFinite(targetCpa) && targetCpa > 0) {
        map.set(String(row.client_id), targetCpa);
      }
    }
  } catch (e) {
    console.warn('[google-ads-manager] Failed to load target CPA map:', e.message);
  }

  targetCpaMapCache = map;
  return targetCpaMapCache;
}

/**
 * Map campaign name to client domain
 */
function mapCampaignToClient(campaignName) {
  const resolved = resolveCampaignMapping(campaignName);
  if (resolved?.matched) {
    return {
      domain: resolved.domain || 'unknown',
      clientId: resolved.clientId || null,
    };
  }
  return { domain: 'unknown', clientId: null };
}

/**
 * Get all campaigns with domain mapping
 */
async function getMappedCampaigns(mccId = getDefaultSharedAdsCustomerId()) {
  console.log('=== CAMPAIGNS WITH DOMAIN MAPPING ===\n');
  if (!mccId) throw new Error('Shared Ads customer_id not configured in config/domain-mapping.json');
  
  const query = `
    SELECT campaign.id, campaign.name, campaign.status,
           metrics.cost_micros, metrics.impressions, metrics.clicks,
           metrics.ctr, metrics.conversions
    FROM campaign
    WHERE segments.date DURING LAST_7_DAYS
    ORDER BY metrics.cost_micros DESC
  `;
  
  const result = await adsApi.query(mccId, query);
  const campaigns = result.results || [];
  
  console.log(`Total campaigns found: ${campaigns.length}\n`);
  
  const mapped = campaigns.map(c => {
    const mapping = mapCampaignToClient(c.campaign.name);
    const spend = (c.metrics.costMicros || 0) / 1000000;
    const conv = parseInt(c.metrics.conversions) || 0;
    const cpa = conv > 0 ? spend / conv : 0;
    
    return {
      campaignId: c.campaign.id,
      campaignName: c.campaign.name,
      status: c.campaign.status,
      domain: mapping.domain,
      clientId: mapping.clientId,
      spend: spend.toFixed(0),
      clicks: parseInt(c.metrics.clicks) || 0,
      impr: parseInt(c.metrics.impressions) || 0,
      conv: conv,
      cpa: Math.round(cpa)
    };
  });
  
  // Group by domain
  const byDomain = {};
  mapped.forEach(c => {
    if (!byDomain[c.domain]) byDomain[c.domain] = [];
    byDomain[c.domain].push(c);
  });
  
  for (const [domain, camps] of Object.entries(byDomain)) {
    console.log(`\n🌐 ${domain} (${camps.length} campaigns)`);
    console.log('-'.repeat(80));
    camps.forEach(c => {
      const cpaDisplay = c.cpa > 0 ? `Rp ${c.cpa.toLocaleString()}` : '∞';
      console.log(`  ${c.campaignName}`);
      console.log(`    ID: ${c.campaignId} | Spend: Rp ${c.spend} | Clicks: ${c.clicks} | Conv: ${c.conv} | CPA: ${cpaDisplay}`);
    });
  }
  
  return mapped;
}

/**
 * Get keywords for a specific campaign
 */
async function getCampaignKeywords(customerId, campaignId) {
  console.log(`\n=== KEYWORDS FOR CAMPAIGN ${campaignId} ===\n`);
  
  const query = `
    SELECT 
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.quality_info.quality_score,
      ad_group_criterion.status,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.conversions,
      metrics.cost_micros
    FROM keyword_view
    WHERE campaign.id = ${campaignId}
    AND ad_group_criterion.status = 'ENABLED'
    ORDER BY metrics.cost_micros DESC
    LIMIT 50
  `;
  
  try {
    const result = await adsApi.query(customerId, query);
    const keywords = result.results || [];
    
    console.log(`Keywords found: ${keywords.length}\n`);
    
    keywords.forEach(kw => {
      const qs = kw.adGroupCriterion?.qualityInfo?.qualityScore || 'N/A';
      const text = kw.adGroupCriterion?.keyword?.text || 'N/A';
      const match = kw.adGroupCriterion?.keyword?.matchType || 'N/A';
      const spend = ((kw.metrics?.costMicros || 0) / 1000000).toFixed(0);
      const clicks = parseInt(kw.metrics?.clicks) || 0;
      const conv = parseInt(kw.metrics?.conversions) || 0;
      
      const qsIcon = qs === 'N/A' ? '❓' : qs >= 7 ? '✅' : qs >= 4 ? '⚠️' : '❌';
      
      console.log(`${qsIcon} ${text} [${match}]`);
      console.log(`   QS: ${qs} | Clicks: ${clicks} | Conv: ${conv} | Spend: Rp ${spend}`);
    });
    
    return keywords;
  } catch (e) {
    console.error('Error:', e.message);
    return [];
  }
}

/**
 * Audit quality scores for all campaigns
 */
async function auditQualityScore() {
  console.log('=== QUALITY SCORE AUDIT ===\n');
  
  const query = `
    SELECT campaign.id, campaign.name, ad_group.id, ad_group_criterion.keyword.text,
           ad_group_criterion.keyword.match_type, ad_group_criterion.status,
           ad_group_criterion.quality_info.quality_score,
           ad_group_criterion.quality_info.creative_quality_score,
           ad_group_criterion.quality_info.post_click_quality_score,
           ad_group_criterion.quality_info.search_predicted_ctr,
           metrics.impressions, metrics.clicks, metrics.ctr,
           metrics.conversions, metrics.cost_micros
    FROM keyword_view
    WHERE ad_group_criterion.status = 'ENABLED'
    AND segments.date DURING LAST_30_DAYS
    ORDER BY metrics.cost_micros DESC
    LIMIT 100
  `;
  
  try {
    const sharedCustomerId = getDefaultSharedAdsCustomerId();
    if (!sharedCustomerId) throw new Error('Shared Ads customer_id not configured in config/domain-mapping.json');

    const result = await adsApi.query(sharedCustomerId, query);
    const keywords = result.results || [];
    
    // Group by campaign
    const byCampaign = {};
    keywords.forEach(kw => {
      const name = kw.campaign?.name || 'Unknown';
      if (!byCampaign[name]) byCampaign[name] = [];
      byCampaign[name].push(kw);
    });
    
    for (const [campaignName, kws] of Object.entries(byCampaign)) {
      const mapping = mapCampaignToClient(campaignName);
      console.log(`\n🌐 ${campaignName} (${mapping.domain})`);
      console.log('-'.repeat(60));
      
      kws.forEach(kw => {
        const qs = kw.adGroupCriterion?.qualityInfo?.qualityScore || 'N/A';
        const text = kw.adGroupCriterion?.keyword?.text || 'N/A';
        const spend = ((kw.metrics?.costMicros || 0) / 1000000).toFixed(0);
        const conv = parseInt(kw.metrics?.conversions) || 0;
        
        const qsIcon = qs === 'N/A' ? '❓' : qs >= 7 ? '✅' : qs >= 4 ? '⚠️' : '❌';
        console.log(`  ${qsIcon} ${text} | QS: ${qs} | Conv: ${conv} | Spend: Rp ${spend}`);
      });
    }
    
    return keywords;
  } catch (e) {
    console.error('Error:', e.message);
    return [];
  }
}

/**
 * Find winning campaigns
 */
async function findWinningCampaigns(mccId = getDefaultSharedAdsCustomerId()) {
  console.log('=== WINNING CAMPAIGN ANALYSIS ===\n');
  if (!mccId) throw new Error('Shared Ads customer_id not configured in config/domain-mapping.json');
  
  const query = `
    SELECT campaign.id, campaign.name, campaign.status,
           metrics.cost_micros, metrics.impressions, metrics.clicks,
           metrics.ctr, metrics.conversions
    FROM campaign
    WHERE campaign.status = 'ENABLED'
    AND segments.date DURING LAST_7_DAYS
  `;
  
  try {
    const result = await adsApi.query(mccId, query);
    const campaigns = result.results || [];
    const targetCpaMap = getTargetCpaMap();
    
    const scored = campaigns.map(c => {
      const spend = (c.metrics.costMicros || 0) / 1000000;
      const conv = parseInt(c.metrics.conversions) || 0;
      const clicks = parseInt(c.metrics.clicks) || 0;
      const impr = parseInt(c.metrics.impressions) || 0;
      const ctr = parseFloat(c.metrics.ctr) || 0;
      const cpa = conv > 0 ? spend / conv : 0;
      
      const mapping = mapCampaignToClient(c.campaign.name);
      const targetCpa = targetCpaMap.get(mapping.clientId) || 50000;
      
      let score = 0;
      
      // CPA scoring (40%)
      if (cpa > 0 && cpa <= targetCpa * 0.8) score += 40;
      else if (cpa > 0 && cpa <= targetCpa) score += 30;
      else if (cpa > 0 && cpa <= targetCpa * 1.5) score += 15;
      
      // CTR scoring (30%)
      if (ctr > 0.05) score += 30;
      else if (ctr > 0.03) score += 20;
      else if (ctr > 0.01) score += 10;
      
      // Volume scoring (30%)
      if (conv >= 10) score += 30;
      else if (conv >= 5) score += 20;
      else if (conv >= 1) score += 10;
      
      const status = score >= 70 ? '🔥 WINNING' :
                     score >= 50 ? '✅ PROMISING' :
                     score >= 30 ? '⚠️ DEVELOPING' : '❌ POOR';
      
      return {
        ...mapping,
        campaignId: c.campaign.id,
        campaignName: c.campaign.name,
        spend: spend.toFixed(0),
        clicks, impr, conv,
        cpa: Math.round(cpa),
        ctr: (ctr * 100).toFixed(2),
        targetCpa,
        score,
        status
      };
    });
    
    scored.sort((a, b) => b.score - a.score);
    
    console.log('🏆 TOP CAMPAIGNS:\n');
    scored.forEach((c, i) => {
      const cpaDisplay = c.cpa > 0 ? `Rp ${c.cpa.toLocaleString()}` : '∞';
      const cpaVs = c.cpa > 0 ? `${(((c.cpa - c.targetCpa) / c.targetCpa) * 100).toFixed(0)}%` : 'N/A';
      console.log(`${i+1}. ${c.status} ${c.campaignName} (${c.domain})`);
      console.log(`   Spend: Rp ${c.spend} | Clicks: ${c.clicks} | Conv: ${c.conv}`);
      console.log(`   CPA: ${cpaDisplay} (target: Rp ${c.targetCpa.toLocaleString()}, ${cpaVs})`);
      console.log(`   CTR: ${c.ctr}% | Score: ${c.score}/100`);
      console.log('');
    });
    
    return scored;
  } catch (e) {
    console.error('Error:', e.message);
    return [];
  }
}

/**
 * Add negative keywords
 */
async function addNegativeKeywords(customerId, campaignId, terms, matchType = 'BROAD') {
  console.log(`\n=== ADD NEGATIVE KEYWORDS TO CAMPAIGN ${campaignId} ===\n`);
  console.log('Terms:', terms.join(', '));
  console.log('Match type:', matchType);
  
  // Note: Full implementation would use adsApi.mutate()
  // This is a placeholder showing intent
  console.log('\n⚠️  Implementation requires adsApi.mutate() call');
  console.log('This is a RED LINE action - requires Bos confirmation for budget changes');
  
  return { success: false, reason: 'Requires Bos confirmation for negative keywords that could affect performance' };
}

// CLI Handler
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  
  if (!adsApi) {
    console.error('❌ Google Ads API not available');
    process.exit(1);
  }
  
  switch (command) {
    case 'campaigns':
      await getMappedCampaigns();
      break;
      
    case 'keywords':
      const campaignId = args[1];
      if (!campaignId) {
        console.error('Usage: node google-ads-manager.js keywords <campaignId>');
        process.exit(1);
      }
      await getCampaignKeywords(getDefaultSharedAdsCustomerId(), campaignId);
      break;
      
    case 'quality-score':
    case 'qs':
      await auditQualityScore();
      break;
      
    case 'winning':
      await findWinningCampaigns();
      break;
      
    case 'negative':
      const negCampaignId = args[1];
      const negTerms = args.slice(2);
      if (!negCampaignId || negTerms.length === 0) {
        console.error('Usage: node google-ads-manager.js negative <campaignId> <term1> [term2]...');
        process.exit(1);
      }
      await addNegativeKeywords(getDefaultSharedAdsCustomerId(), negCampaignId, negTerms);
      break;
      
    default:
      console.log(`
Google Ads Manager CLI
======================

Usage: node google-ads-manager.js <command> [args]

Commands:
  campaigns              - List all campaigns with domain mapping
  keywords <campaignId>  - List keywords for a campaign
  quality-score, qs      - Audit quality scores
  winning                - Find winning campaigns
  negative <id> <terms>  - Add negative keywords (requires confirmation)

Examples:
  node google-ads-manager.js campaigns
  node google-ads-manager.js keywords 23738788515
  node google-ads-manager.js quality-score
  node google-ads-manager.js winning
      `);
  }
  
  process.exit(0);
}

main().catch(e => {
  console.error('Fatal error:', e.message);
  process.exit(1);
});
