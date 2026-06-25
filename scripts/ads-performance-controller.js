'use strict';

/**
 * ads-performance-controller.js — Per-client Google Ads maintenance controller.
 * Runs hourly per client to:
 * 1. Record all campaign data to database
 * 2. Detect performance issues (paused campaigns spending, stale campaigns, etc.)
 * 3. Detect/apply low-risk negative keywords and execute approved high-risk queue items
 * 4. Save pattern insights for strategist analysis
 *
 * Usage:
 *   node ads-performance-controller.js --client=client_1774638038094
 *   node ads-performance-controller.js --all
 *   node ads-performance-controller.js --client=client_1774638038094 --dry-run
 */

require('dotenv').config({ 
  override: true,
  path: '/root/.openclaw/workspace/.env'
});

const path = require('path');
const sqlite3 = require('sqlite3').verbose();

// Database
const DB_PATH = '/root/.openclaw/workspace/agency.db';
let db = null;

function getDb() {
  if (!db) {
    db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
  }
  return db;
}

function dbRun(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function dbExec(database, sql) {
  return new Promise((resolve, reject) => {
    database.exec(sql, (err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

// Google Ads API
let adsApi = null;
try {
  const { GoogleAdsApi } = require('./middleware/skill-bridge');
  adsApi = new GoogleAdsApi();
} catch (e) {
  console.error('[AdsController] Failed to init GoogleAdsApi:', e.message);
}

const { processNegativeKeywordControlForClient } = require('./negative-keyword-controller');

function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {
    clientId: null,      // Specific client or null for all
    dryRun: false,
    skipExecution: false,
  };
  
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('--client=')) {
      options.clientId = token.slice('--client='.length) || null;
    } else if (token === '--client' && args[i + 1]) {
      options.clientId = args[i + 1];
      i++;
    } else if (token === '--all') {
      options.clientId = null; // All clients
    } else if (token === '--dry-run') {
      options.dryRun = true;
    } else if (token === '--skip-execution') {
      options.skipExecution = true;
    }
  }
  
  return options;
}

function asGoogleAdsRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.results)) return payload.results;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

// ==================== DATA COLLECTION ====================

async function fetchCampaignDataForClient(customerId, clientId, clientDomain) {
  if (!adsApi) {
    console.log('[AdsController] GoogleAdsApi not available, using DB data only');
    return getCampaignDataFromDB(clientId);
  }
  
  const results = [];
  
  try {
    // Query campaigns
    const campaignQuery = `
      SELECT 
        campaign.id,
        campaign.name,
        campaign.status,
        campaign.advertising_channel_type,
        metrics.cost_micros,
        metrics.clicks,
        metrics.impressions,
        metrics.conversions,
        metrics.ctr,
        metrics.average_cpc
      FROM campaign
      WHERE campaign.status != 'REMOVED'
      ORDER BY metrics.cost_micros DESC
    `;
    
    const campaignResult = asGoogleAdsRows(await adsApi.query(customerId, campaignQuery));
    
    for (const row of campaignResult) {
      const campaignId = row.campaign?.id?.value || row.campaignId;
      const campaignName = row.campaign?.name?.value || row.campaignName;
      const status = row.campaign?.status?.value || row.campaignStatus;
      const spend = (row.metrics?.cost_micros?.value || 0) / 1000000;
      const clicks = row.metrics?.clicks?.value || 0;
      const impressions = row.metrics?.impressions?.value || 0;
      const conversions = row.metrics?.conversions?.value || 0;
      const ctr = row.metrics?.ctr?.value || 0;
      const avgCpc = row.metrics?.average_cpc?.value || 0;
      
      // Save to ads_snapshots
      await saveCampaignSnapshot(clientId, campaignId, campaignName, status, spend, clicks, impressions, conversions, ctr, avgCpc);
      
      // Save to campaign_performance_history
      await saveCampaignPerformance(clientId, campaignId, campaignName, status, spend, clicks, impressions, conversions);
      
      results.push({
        campaignId,
        campaignName,
        status,
        spend,
        clicks,
        impressions,
        conversions,
        ctr,
        avgCpc
      });
    }
    
    // Fetch search terms for each campaign
    for (const campaign of results) {
      await fetchAndSaveSearchTerms(customerId, campaign.campaignId, clientId);
    }
    
    // Fetch keyword performance
    for (const campaign of results) {
      await fetchAndSaveKeywords(customerId, campaign.campaignId, clientId);
    }
    
  } catch (e) {
    console.error(`[AdsController] Error fetching data for ${clientDomain}:`, e.message);
  }
  
  return results;
}

function getCampaignDataFromDB(clientId) {
  return new Promise((resolve, reject) => {
    const db = getDb();
    db.all(
      `SELECT campaign_id as campaignId, campaign_name as campaignName, 
              campaign_status as status, spend, clicks, impressions, 
              conversions, cpa
       FROM ads_snapshots 
       WHERE client_id = ? AND timestamp >= datetime('now', '-7 days')
       ORDER BY spend DESC`,
      [clientId],
      (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      }
    );
  });
}

async function saveCampaignSnapshot(clientId, campaignId, campaignName, status, spend, clicks, impressions, conversions, ctr, avgCpc) {
  return new Promise((resolve, reject) => {
    const db = getDb();
    db.run(
      `INSERT INTO ads_snapshots 
        (client_id, platform, campaign_id, campaign_name, campaign_status, spend, clicks, impressions, conversions, cpa, timestamp)
       VALUES (?, 'google_ads', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [clientId, campaignId, campaignName, status, spend, clicks, impressions, conversions, 
       conversions > 0 ? spend / conversions : 0],
      function(err) {
        if (err && !err.message.includes('UNIQUE')) {
          console.error('[AdsController] Error saving snapshot:', err.message);
        }
        resolve();
      }
    );
  });
}

async function saveCampaignPerformance(clientId, campaignId, campaignName, status, spend, clicks, impressions, conversions) {
  return new Promise((resolve, reject) => {
    const db = getDb();
    db.run(
      `INSERT INTO campaign_performance_history 
        (client_id, campaign_id, campaign_name, status, spend, clicks, impressions, conversions, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [clientId, campaignId, campaignName, status, spend, clicks, impressions, conversions],
      function(err) {
        if (err && !err.message.includes('UNIQUE')) {
          console.error('[AdsController] Error saving campaign performance:', err.message);
        }
        resolve();
      }
    );
  });
}

async function fetchAndSaveSearchTerms(customerId, campaignId, clientId) {
  if (!adsApi) return;
  
  try {
    const query = `
      SELECT 
        search_term_view.search_term,
        campaign.id,
        campaign.name,
        metrics.clicks,
        metrics.impressions,
        metrics.cost_micros,
        metrics.conversions
      FROM search_term_view
      WHERE campaign.id = '${campaignId}'
      AND metrics.clicks > 0
      ORDER BY metrics.cost_micros DESC
      LIMIT 100
    `;
    
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    const db = getDb();
    for (const row of result) {
      const searchTerm = row.searchTerm?.value || row.search_term;
      const clicks = row.metrics?.clicks?.value || 0;
      const impressions = row.metrics?.impressions?.value || 0;
      const cost = (row.metrics?.cost_micros?.value || 0) / 1000000;
      const conversions = row.metrics?.conversions?.value || 0;
      
      db.run(
        `INSERT OR REPLACE INTO ads_search_terms 
          (client_id, campaign_id, search_term, clicks, impressions, cost, conversions, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [clientId, campaignId, searchTerm, clicks, impressions, cost, conversions]
      );
    }
  } catch (e) {
    // Search terms might not be available
  }
}

async function fetchAndSaveKeywords(customerId, campaignId, clientId) {
  if (!adsApi) return;
  
  try {
    const query = `
      SELECT 
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type,
        metrics.clicks,
        metrics.impressions,
        metrics.cost_micros,
        metrics.conversions,
        criteria.detected_grade
      FROM keyword
      WHERE ad_group.campaign.id = '${campaignId}'
    `;
    
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    const db = getDb();
    for (const row of result) {
      const keyword = row.keyword?.text?.value || row.keyword?.text;
      const matchType = row.keyword?.match_type?.value || row.matchType;
      const clicks = row.metrics?.clicks?.value || 0;
      const impressions = row.metrics?.impressions?.value || 0;
      const cost = (row.metrics?.cost_micros?.value || 0) / 1000000;
      const conversions = row.metrics?.conversions?.value || 0;
      
      db.run(
        `INSERT OR REPLACE INTO ads_keyword_performance 
          (client_id, campaign_id, keyword, match_type, clicks, impressions, cost, conversions, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [clientId, campaignId, keyword, matchType, clicks, impressions, cost, conversions]
      );
    }
  } catch (e) {
    // Keywords might not be available
  }
}

// ==================== ISSUE DETECTION ====================

async function detectIssuesForClient(clientId, clientName, customerId) {
  const issues = [];
  
  try {
    // Check for paused campaigns still spending
    const pausedSpending = await checkPausedCampaignsSpending(clientId, customerId);
    if (pausedSpending.length > 0) {
      issues.push(...pausedSpending);
    }
    
    // Check for high CPA campaigns
    const highCpaCampaigns = await checkHighCPACampaigns(clientId, customerId);
    if (highCpaCampaigns.length > 0) {
      issues.push(...highCpaCampaigns);
    }
    
    // Check for stale campaigns (no data in 7+ days)
    const staleCampaigns = await checkStaleCampaigns(clientId);
    if (staleCampaigns.length > 0) {
      issues.push(...staleCampaigns);
    }
    
    // Check for low CTR campaigns
    const lowCTRCampaigns = await checkLowCTRCampaigns(clientId, customerId);
    if (lowCTRCampaigns.length > 0) {
      issues.push(...lowCTRCampaigns);
    }
    
  } catch (e) {
    console.error(`[AdsController] Error detecting issues for ${clientName}:`, e.message);
  }
  
  return issues;
}

async function checkPausedCampaignsSpending(clientId, customerId) {
  if (!adsApi) return [];
  
  const issues = [];
  
  try {
    const query = `
      SELECT campaign.id, campaign.name, campaign.status, metrics.cost_micros
      FROM campaign
      WHERE campaign.status = 'PAUSED'
      AND metrics.cost_micros > 0
    `;
    
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    for (const row of result) {
      const spend = (row.metrics?.cost_micros?.value || 0) / 1000000;
      if (spend > 0) {
        issues.push({
          type: 'PAUSED_CAMPAIGN_SPENDING',
          severity: 'CRITICAL',
          clientId,
          campaignId: row.campaign?.id?.value,
          campaignName: row.campaign?.name?.value,
          spend,
          message: `PAUSED campaign "${row.campaign?.name?.value}" still spending Rp ${spend.toLocaleString()}`,
          autoAction: 'PAUSE',
          recommendedAction: 'Investigate why paused campaign is still spending. Likely budget not properly exhausted or bid strategy still active.'
        });
      }
    }
  } catch (e) {
    // Ignore
  }
  
  return issues;
}

async function checkWastefulKeywords(clientId, customerId) {
  if (!adsApi) return [];
  
  const issues = [];
  
  try {
    const query = `
      SELECT 
        campaign.id,
        campaign.name as campaign_name,
        ad_group.name as ad_group_name,
        keyword.text as keyword_text,
        keyword.match_type,
        metrics.clicks,
        metrics.conversions,
        metrics.cost_micros
      FROM keyword
      WHERE metrics.clicks > 20
      AND metrics.conversions = 0
      AND metrics.cost_micros > 10000000
      ORDER BY metrics.cost_micros DESC
      LIMIT 20
    `;
    
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    for (const row of result) {
      const spend = (row.metrics?.cost_micros?.value || 0) / 1000000;
      const campaignId = row.campaign?.id?.value || row.campaignId || row.campaign_id || null;
      const campaignName = row.campaign?.name?.value || row.campaignName || row.campaign_name || 'Unknown Campaign';
      const keywordText = row.keyword?.text?.value || row.keywordText || row.keyword_text || '';
      const matchType = row.keyword?.matchType?.value || row.keyword?.match_type?.value || row.keyword?.match_type || row.matchType || 'UNSPECIFIED';
      const clicks = row.metrics?.clicks?.value || 0;
      const conversions = row.metrics?.conversions?.value || 0;
      issues.push({
        type: 'WASTEFUL_KEYWORD',
        severity: spend > 500000 ? 'HIGH' : 'MEDIUM',
        clientId,
        campaignId,
        campaignName,
        keyword: keywordText,
        matchType,
        clicks,
        conversions,
        spend,
        message: `Keyword "${keywordText}" (${matchType}) — ${clicks} clicks, 0 conv, spend Rp ${spend.toLocaleString()}`,
        autoAction: 'NEGATIVE_KEYWORD',
        recommendedAction: `Add "${keywordText}" as negative keyword`
      });
    }
  } catch (e) {
    // Ignore
  }
  
  return issues;
}

async function checkHighCPACampaigns(clientId, customerId) {
  if (!adsApi) return [];
  
  const issues = [];
  
  try {
    const query = `
      SELECT campaign.id, campaign.name, metrics.conversions, metrics.cost_micros
      FROM campaign
      WHERE metrics.conversions > 0
      AND metrics.conversions < 5
      AND (metrics.cost_micros / metrics.conversions) > 100000000
      ORDER BY (metrics.cost_micros / metrics.conversions) DESC
    `;
    
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    for (const row of result) {
      const spend = (row.metrics?.cost_micros?.value || 0) / 1000000;
      const conversions = row.metrics?.conversions?.value || 1;
      const cpa = spend / conversions;
      
      issues.push({
        type: 'HIGH_CPA',
        severity: cpa > 200000 ? 'HIGH' : 'MEDIUM',
        clientId,
        campaignId: row.campaign?.id?.value,
        campaignName: row.campaign?.name?.value,
        spend,
        conversions,
        cpa,
        message: `Campaign "${row.campaign?.name?.value}" CPA Rp ${cpa.toLocaleString()} (${conversions} conv, spend Rp ${spend.toLocaleString()})`,
        autoAction: 'REVIEW_BIDDING',
        recommendedAction: 'Review bidding strategy and keyword targeting. Consider lowering bids or narrowing audience.'
      });
    }
  } catch (e) {
    // Ignore
  }
  
  return issues;
}

async function checkStaleCampaigns(clientId) {
  return new Promise((resolve) => {
    const db = getDb();
    db.all(
      `SELECT campaign_name, campaign_status, MAX(timestamp) as last_data
       FROM ads_snapshots
       WHERE client_id = ?
       GROUP BY campaign_id
       HAVING last_data < datetime('now', '-7 days')`,
      [clientId],
      (err, rows) => {
        if (err || !rows) {
          resolve([]);
          return;
        }
        
        const issues = rows.map(row => ({
          type: 'STALE_CAMPAIGN',
          severity: 'MEDIUM',
          clientId,
          campaignName: row.campaign_name,
          lastData: row.last_data,
          message: `Campaign "${row.campaign_name}" no data since ${row.last_data}`,
          autoAction: 'REVIEW',
          recommendedAction: 'Check if campaign is still active. Consider pausing if no data for 7+ days.'
        }));
        
        resolve(issues);
      }
    );
  });
}

async function checkLowCTRCampaigns(clientId, customerId) {
  if (!adsApi) return [];
  
  const issues = [];
  
  try {
    const query = `
      SELECT campaign.id, campaign.name, metrics.ctr, metrics.impressions, metrics.clicks
      FROM campaign
      WHERE metrics.impressions > 100
      AND metrics.ctr < 0.02
      ORDER BY metrics.impressions DESC
    `;
    
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    for (const row of result) {
      const impressions = row.metrics?.impressions?.value || 0;
      const clicks = row.metrics?.clicks?.value || 0;
      const ctr = row.metrics?.ctr?.value || 0;
      
      issues.push({
        type: 'LOW_CTR',
        severity: impressions > 1000 ? 'HIGH' : 'MEDIUM',
        clientId,
        campaignId: row.campaign?.id?.value,
        campaignName: row.campaign?.name?.value,
        impressions,
        clicks,
        ctr: (ctr * 100).toFixed(2),
        message: `Campaign "${row.campaign?.name?.value}" CTR ${(ctr * 100).toFixed(2)}% (${impressions} impressions, ${clicks} clicks)`,
        autoAction: 'REVIEW_ADS',
        recommendedAction: 'Review ad copy and targeting. Low CTR may indicate irrelevant keywords or poor ad relevance.'
      });
    }
  } catch (e) {
    // Ignore
  }
  
  return issues;
}

// ==================== AUTO-EXECUTION ====================

async function executeAutoFixes(issues, dryRun = false) {
  const executed = [];
  const failed = [];
  
  for (const issue of issues) {
    if (dryRun) {
      console.log(`[DryRun] Would execute: ${issue.type} - ${issue.message}`);
      continue;
    }
    
    try {
      const result = await executeFix(issue);
      if (result.success) {
        executed.push(result);
        await saveExecutedAction(issue, result);
      } else {
        failed.push({ issue, error: result.error });
      }
    } catch (e) {
      failed.push({ issue, error: e.message });
    }
  }
  
  return { executed, failed };
}

async function executeFix(issue) {
  if (!adsApi) {
    return { success: false, error: 'GoogleAdsApi not available' };
  }
  
  switch (issue.type) {
    case 'PAUSED_CAMPAIGN_SPENDING':
      // Try to pause campaign fully
      try {
        const mutator = adsApi.getMutator();
        await mutator.pauseCampaign(issue.campaignId);
        return { success: true, action: 'PAUSED_CAMPAIGN', details: issue.campaignName };
      } catch (e) {
        return { success: false, error: e.message };
      }
      
    case 'WASTEFUL_KEYWORD':
      // Add as negative keyword to campaign
      try {
        const campaignId = issue.campaignId || await getCampaignIdByName(issue.campaignName);
        if (campaignId) {
          const mutator = adsApi.getMutator();
          await mutator.addNegativeKeywords(campaignId, [issue.keyword]);
          return { success: true, action: 'ADDED_NEGATIVE_KEYWORD', details: issue.keyword };
        }
        return { success: false, error: `Campaign ID not found for ${issue.campaignName || 'unknown campaign'}` };
      } catch (e) {
        return { success: false, error: e.message };
      }
      
    default:
      return { success: false, error: 'Unknown issue type' };
  }
}

async function getCampaignIdByName(campaignName) {
  if (!adsApi) return null;
  
  try {
    const mapping = require('../config/domain-mapping.json');
    const customerId = mapping.ads_shared_account?.customer_id || '8321978664';
    
    const query = `SELECT campaign.id FROM campaign WHERE campaign.name = '${campaignName}' LIMIT 1`;
    const result = asGoogleAdsRows(await adsApi.query(customerId, query));
    
    return result[0]?.campaign?.id?.value || null;
  } catch (e) {
    return null;
  }
}

async function saveExecutedAction(issue, result) {
  return new Promise((resolve) => {
    const db = getDb();
    db.run(
      `INSERT INTO ads_auto_actions 
        (client_id, issue_type, campaign_name, action_taken, details, executed_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      [issue.clientId, issue.type, issue.campaignName || issue.keyword, result.action, JSON.stringify(result.details)],
      function(err) {
        if (err) {
          console.error('[AdsController] Error saving action:', err.message);
        }
        resolve();
      }
    );
  });
}

// ==================== PATTERN LEARNING ====================

async function learnPatternsForClient(clientId) {
  // Analyze recent performance to identify patterns
  const patterns = [];
  
  try {
    const db = getDb();
    
    // Pattern: Keywords that consistently convert
    const convertingKeywords = await new Promise((resolve, reject) => {
      db.all(
        `SELECT keyword, SUM(clicks) as total_clicks, SUM(conversions) as total_conv
         FROM ads_keyword_performance
         WHERE client_id = ? AND recorded_at > datetime('now', '-30 days')
         GROUP BY keyword
         HAVING total_conv > 3
         ORDER BY total_conv DESC
         LIMIT 10`,
        [clientId],
        (err, rows) => resolve(rows || [])
      );
    });
    
    if (convertingKeywords.length > 0) {
      patterns.push({
        type: 'WINNING_KEYWORDS',
        clientId,
        data: convertingKeywords,
        recommendation: 'Scale bids on these keywords'
      });
    }
    
    // Pattern: Negative keywords that stopped waste
    const negativeKeywords = await new Promise((resolve, reject) => {
      db.all(
        `SELECT keyword, SUM(clicks) as prevented_clicks, SUM(cost) as prevented_cost
         FROM ads_negative_keyword_log
         WHERE client_id = ? AND recorded_at > datetime('now', '-30 days')
         ORDER BY prevented_cost DESC
         LIMIT 10`,
        [clientId],
        (err, rows) => resolve(rows || [])
      );
    });
    
    if (negativeKeywords.length > 0) {
      patterns.push({
        type: 'NEGATIVE_KEYWORDS_WORK',
        clientId,
        data: negativeKeywords,
        recommendation: 'Continue blocking these terms'
      });
    }
    
    // Save patterns to playbook
    await savePatternsToPlaybook(clientId, patterns);
    
  } catch (e) {
    console.error(`[AdsController] Error learning patterns for ${clientId}:`, e.message);
  }
  
  return patterns;
}

async function savePatternsToPlaybook(clientId, patterns) {
  if (patterns.length === 0) return;
  
  return new Promise((resolve) => {
    const db = getDb();
    
    for (const pattern of patterns) {
      db.run(
        `INSERT INTO playbook_bank 
          (client_id, pattern_type, pattern_data, recommendation, created_at, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(client_id, pattern_type) DO UPDATE SET
           pattern_data = excluded.pattern_data,
           recommendation = excluded.recommendation,
           updated_at = datetime('now')`,
        [clientId, pattern.type, JSON.stringify(pattern.data), pattern.recommendation]
      );
    }
    
    resolve();
  });
}

// ==================== MAIN ====================

async function initDatabase() {
  const db = getDb();
  
  // Create tables if not exist
  await dbExec(db, `
      CREATE TABLE IF NOT EXISTS campaign_performance_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        campaign_id TEXT,
        campaign_name TEXT,
        status TEXT,
        spend REAL,
        clicks INTEGER,
        impressions INTEGER,
        conversions REAL,
        recorded_at DATETIME
      );
      CREATE INDEX IF NOT EXISTS idx_campaign_performance_history_client_date
        ON campaign_performance_history (client_id, recorded_at DESC);
      
      CREATE TABLE IF NOT EXISTS ads_search_terms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        campaign_id TEXT,
        search_term TEXT,
        clicks INTEGER,
        impressions INTEGER,
        cost REAL,
        conversions REAL,
        recorded_at DATETIME,
        UNIQUE(client_id, campaign_id, search_term, recorded_at)
      );
      
      CREATE TABLE IF NOT EXISTS ads_keyword_performance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        campaign_id TEXT,
        keyword TEXT,
        match_type TEXT,
        clicks INTEGER,
        impressions INTEGER,
        cost REAL,
        conversions REAL,
        recorded_at DATETIME,
        UNIQUE(client_id, campaign_id, keyword, recorded_at)
      );
      
      CREATE TABLE IF NOT EXISTS ads_negative_keyword_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        campaign_id TEXT,
        keyword TEXT,
        prevented_clicks INTEGER,
        prevented_cost REAL,
        recorded_at DATETIME
      );
      
      CREATE TABLE IF NOT EXISTS ads_auto_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        issue_type TEXT,
        campaign_name TEXT,
        action_taken TEXT,
        details TEXT,
        executed_at DATETIME
      );
      
      CREATE TABLE IF NOT EXISTS campaign_issues (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        issue_type TEXT,
        severity TEXT,
        campaign_name TEXT,
        details TEXT,
        detected_at DATETIME,
        resolved_at DATETIME,
        resolution TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_ads_auto_actions_client_executed
        ON ads_auto_actions (client_id, executed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_campaign_issues_client_detected
        ON campaign_issues (client_id, detected_at DESC);
    `);
  
  console.log('[AdsController] Database initialized');
}

async function getGoogleAdsClients() {
  return new Promise((resolve, reject) => {
    const db = getDb();
    db.all(
      `SELECT client_id, nama, domain, google_ads_customer_id 
       FROM clients 
       WHERE status = 'active' 
       AND layanan LIKE '%google-ads%'`,
      (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      }
    );
  });
}

async function runAdsPerformanceController(options = {}) {
  const normalizedOptions = {
    clientId: options.clientId || null,
    dryRun: Boolean(options.dryRun),
    skipExecution: Boolean(options.skipExecution),
  };
  
  console.log('[AdsController] Starting ads-performance-controller...');
  console.log(`[AdsController] Options: clientId=${normalizedOptions.clientId || 'ALL'}, dryRun=${normalizedOptions.dryRun}`);
  
  // Initialize database
  await initDatabase();
  
  // Get clients to process
  let clients = [];
  if (normalizedOptions.clientId) {
    const db = getDb();
    clients = await new Promise((resolve, reject) => {
      db.all(
        `SELECT client_id, nama, domain, google_ads_customer_id 
         FROM clients WHERE client_id = ?`,
        [normalizedOptions.clientId],
        (err, rows) => resolve(rows || [])
      );
    });
  } else {
    clients = await getGoogleAdsClients();
  }
  
  console.log(`[AdsController] Processing ${clients.length} clients`);
  
  const allIssues = [];
  const negativeKeywordTotals = {
    detected: 0,
    autoApplyCandidates: 0,
    highRiskQueued: 0,
    monitorOnly: 0,
    applied: 0,
    skipped: 0,
    failed: 0,
    approvedProcessed: 0,
    approvedApplied: 0,
    approvedSkipped: 0,
    approvedFailed: 0,
  };
  
  for (const client of clients) {
    console.log(`\n[AdsController] Processing ${client.nama} (${client.domain})...`);
    
    const customerId = client.google_ads_customer_id || '8321978664';
    
    // Step 1: Collect and record data
    console.log(`[AdsController]   - Collecting campaign data...`);
    const campaignData = await fetchCampaignDataForClient(customerId, client.client_id, client.domain);
    console.log(`[AdsController]   - Found ${campaignData.length} campaigns`);

    console.log(`[AdsController]   - Running negative keyword control...`);
    const negativeKeywordResult = await processNegativeKeywordControlForClient(client, {
      customerId,
      dryRun: normalizedOptions.dryRun,
      skipExecution: normalizedOptions.skipExecution,
    });
    console.log(
      `[AdsController]   - Negative keywords:` +
      ` detected=${negativeKeywordResult.detected},` +
      ` queued=${negativeKeywordResult.highRiskQueued},` +
      ` autoApplied=${negativeKeywordResult.applied},` +
      ` approvedApplied=${negativeKeywordResult.approvedApplied},` +
      ` monitorOnly=${negativeKeywordResult.monitorOnly}`
    );

    for (const key of Object.keys(negativeKeywordTotals)) {
      negativeKeywordTotals[key] += Number(negativeKeywordResult[key] || 0);
    }
    
    // Step 2: Detect issues
    console.log(`[AdsController]   - Detecting issues...`);
    const issues = await detectIssuesForClient(client.client_id, client.nama, customerId);
    console.log(`[AdsController]   - Found ${issues.length} issues`);
    
    for (const issue of issues) {
      console.log(`[AdsController]   ⚠️  [${issue.severity}] ${issue.type}: ${issue.message}`);
      await saveIssueToDB(issue);
    }
    
    allIssues.push(...issues);
    
    // Step 3: Auto-execute fixes (if not dry-run and not skipping)
    if (!normalizedOptions.dryRun && !normalizedOptions.skipExecution && issues.length > 0) {
      console.log(`[AdsController]   - Executing auto-fixes...`);
      const { executed, failed } = await executeAutoFixes(issues, normalizedOptions.dryRun);
      console.log(`[AdsController]   - Executed: ${executed.length}, Failed: ${failed.length}`);
    }
    
    // Step 4: Learn patterns
    console.log(`[AdsController]   - Learning patterns...`);
    await learnPatternsForClient(client.client_id);
  }
  
  // Summary
  console.log('\n[AdsController] ===== SUMMARY =====');
  console.log(`Clients processed: ${clients.length}`);
  console.log(`Total issues found: ${allIssues.length}`);
  console.log('Negative keyword control:', negativeKeywordTotals);
  
  const bySeverity = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  const byType = {};
  
  for (const issue of allIssues) {
    bySeverity[issue.severity] = (bySeverity[issue.severity] || 0) + 1;
    byType[issue.type] = (byType[issue.type] || 0) + 1;
  }
  
  console.log('By severity:', bySeverity);
  console.log('By type:', byType);
  
  console.log('[AdsController] Done.');

  return {
    ok: true,
    clientsProcessed: clients.length,
    totalIssues: allIssues.length,
    bySeverity,
    byType,
    negativeKeywordTotals,
    dryRun: normalizedOptions.dryRun,
    skipExecution: normalizedOptions.skipExecution,
    clientId: normalizedOptions.clientId,
  };
}

async function saveIssueToDB(issue) {
  return new Promise((resolve) => {
    const db = getDb();
    db.run(
      `INSERT INTO campaign_issues 
        (client_id, issue_type, severity, campaign_name, details, detected_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      [issue.clientId, issue.type, issue.severity, issue.campaignName || null, JSON.stringify(issue)],
      function(err) {
        resolve();
      }
    );
  });
}

async function main() {
  const options = parseArgs(process.argv);
  const result = await runAdsPerformanceController(options);
  console.log(JSON.stringify(result, null, 2));
}

// Export for use by other modules
module.exports = {
  fetchCampaignDataForClient,
  detectIssuesForClient,
  executeAutoFixes,
  learnPatternsForClient,
  runAdsPerformanceController,
};

// Run if called directly
if (require.main === module) {
  main().catch(e => {
    console.error('[AdsController] Fatal error:', e);
    process.exit(1);
  });
}
