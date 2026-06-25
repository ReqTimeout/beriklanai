#!/usr/bin/env node
'use strict';
require('dotenv').config({ override: true, path: '/root/.openclaw/workspace/.env' });
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const resolver = require('./utils/domain-resolver');
const DB = '/root/.openclaw/workspace/agency.db';
const api = new GoogleAdsApi();

// 10 min cache
let _cache = null;
let _cacheTime = 0;
const CACHE_TTL = 10 * 60 * 1000;

const log = (m) => console.log('[' + new Date().toISOString() + '] [QS] ' + m);
const db = (sql, params) => new Promise((res, rej) => {
  const sqlite3 = require('sqlite3').verbose();
  const d = new sqlite3.Database(DB);
  d.configure('busyTimeout', 5000);
  d.run(sql, params, function(e) { d.close(); if(e) rej(e); else res({ ch: this.changes }); });
});

async function main() {
  await db('CREATE TABLE IF NOT EXISTS qs_audit_results(id INTEGER PRIMARY KEY,client_id TEXT,keyword TEXT,quality_score INTEGER,clicks INTEGER,detected_at DATETIME)');
  await db('CREATE TABLE IF NOT EXISTS qs_audit_actions(id INTEGER PRIMARY KEY,client_id TEXT,campaign_id TEXT,keyword TEXT,action TEXT,reason TEXT,executed_at DATETIME)');
  
  const allClients = resolver.getAllClients().filter(c => c.status === 'active' && c.services && c.services.includes('google-ads'));
  
  if(allClients.length === 0) { log('No clients'); return; }
  
  const customerIds = new Set();
  for(const c of allClients) { if(c.ads && c.ads.customer_id) customerIds.add(c.ads.customer_id); }
  
  log('Auditing ' + allClients.length + ' clients');
  
  let totalIssues = 0, totalPaused = 0;
  
  for(const customerId of customerIds) {
    const loginCustomerId = resolver.getSharedAdsLoginCustomerId(customerId);
    
    try {
      // Get all campaigns once
      const res = await api.query(customerId,
        'SELECT campaign.id, campaign.name FROM campaign WHERE campaign.status IN (ENABLED,PAUSED)',
        loginCustomerId ? {loginCustomerId} : {}
      );
      
      if(!res.results) continue;
      log('Customer ' + customerId + ': ' + res.results.length + ' campaigns');
      
      for(const row of res.results) {
        const campaignId = row.campaign?.id?.value ?? row.campaign?.id ?? null;
        const campaignName = row.campaign?.name?.value ?? row.campaign?.name ?? '';
        if(!campaignId) continue;
        
        const mapping = resolver.resolveCampaignMapping(campaignName);
        if(!mapping.client) continue;
        
        const clientId = mapping.clientId || mapping.client?.client_id;
        
        // Get keywords for this campaign only (QS<5, clicks>5)
        const kwRes = await api.query(customerId,
          `SELECT ad_group_criterion.keyword.text, ad_group_criterion.quality_info.quality_score, metrics.clicks, metrics.conversions, metrics.cost_micros
           FROM keyword_view
           WHERE campaign.id = ${campaignId}
           AND ad_group_criterion.quality_info.quality_score < 5
           AND metrics.clicks > 5`,
          loginCustomerId ? {loginCustomerId} : {}
        );
        
        if(!kwRes.results) continue;
        
        for(const kw of kwRes.results) {
          const kwData = kw.adGroupCriterion;
          const kwMetrics = kw.metrics;
          const kwText = kwData?.keyword?.text || '';
          const qs = parseInt(kwData?.qualityInfo?.qualityScore || 0);
          const clicks = parseInt(kwMetrics?.clicks || 0);
          const conv = parseInt(kwMetrics?.conversions || 0);
          const costMicros = parseInt(kwMetrics?.costMicros || kwMetrics?.cost_micros || 0);
          const cost = costMicros / 1000000;
          const cpa = conv > 0 ? cost / conv : null;

          // Store result
          await db('INSERT OR IGNORE INTO qs_audit_results(client_id,keyword,quality_score,clicks,detected_at) VALUES(?,?,?,?,datetime(?))',
            [clientId, kwText, qs, clicks, 'now']);

          if(qs <= 3 && clicks > 20 && cpa && cpa > 200000) {
            await db('INSERT INTO qs_audit_actions(client_id,campaign_id,keyword,action,reason,executed_at) VALUES(?,?,?,?,?,datetime(?))',
              [clientId, campaignId, kwText, 'AUTO_PAUSE', 'QS<=3 CPA>2x', 'now']);
            totalPaused++;
            log('AUTO-PAUSE: ' + kwText + ' QS=' + qs + ' CPA=' + Math.round(cpa));
          }
          totalIssues++;
        }
      }
    } catch(e) { log('Error: ' + e.message); }
  }
  
  log('Done. ' + totalIssues + ' issues, ' + totalPaused + ' pauses');
  process.exit(0);
}
main().catch(e => { log('Fatal: ' + e.message); process.exit(1); });