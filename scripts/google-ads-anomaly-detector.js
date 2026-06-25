#!/usr/bin/env node
'use strict';
require('dotenv').config({ override: true, path: '/root/.openclaw/workspace/.env' });
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const resolver = require('./utils/domain-resolver');
const DB = '/root/.openclaw/workspace/agency.db';
const api = new GoogleAdsApi();

// Cache for 5 min to reduce API calls
let _cache = null;
let _cacheTime = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

const log = (m) => console.log('[' + new Date().toISOString() + '] [Anomaly] ' + m);
const db = (sql, params) => new Promise((res, rej) => {
  const sqlite3 = require('sqlite3').verbose();
  const d = new sqlite3.Database(DB);
db.configure('busyTimeout', 5000);
  d.run(sql, params, function(e) { d.close(); if(e) rej(e); else res({ ch: this.changes }); });
});

async function getCampaignData(customerId, loginCustomerId) {
  const cacheKey = customerId;
  const now = Date.now();
  
  if(_cache && (now - _cacheTime) < CACHE_TTL && _cache[cacheKey]) {
    log('Using cache for ' + customerId);
    return _cache[cacheKey];
  }
  
  try {
    const res = await api.query(customerId,
      'SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros, metrics.clicks, metrics.conversions, metrics.cost_micros FROM campaign WHERE campaign.status IN (ENABLED,PAUSED)',
      loginCustomerId ? {loginCustomerId} : {}
    );
    
    if(!_cache) _cache = {};
    _cache[cacheKey] = res.results || [];
    _cacheTime = now;
    
    return _cache[cacheKey];
  } catch(e) {
    log('API error ' + customerId + ': ' + e.message);
    return [];
  }
}

async function main() {
  await jobStarted('ADS', 'google-ads-anomaly-detector');
  await db('CREATE TABLE IF NOT EXISTS anomaly_log(id INTEGER PRIMARY KEY,client_id TEXT,campaign_id TEXT,campaign_name TEXT,type TEXT,severity TEXT,current_value TEXT,message TEXT,auto_action TEXT,detected_at DATETIME)');
  
  const allClients = resolver.getAllClients().filter(c => c.status === 'active' && c.services && c.services.includes('google-ads'));
  
  if(allClients.length === 0) {
    log('No active Google Ads clients');
    return;
  }
  
  const customerIds = new Set();
  for(const c of allClients) { if(c.ads && c.ads.customer_id) customerIds.add(c.ads.customer_id); }
  
  log('Scanning ' + allClients.length + ' clients, ' + customerIds.size + ' MCC(s)');
  
  let total = 0;
  const hour = new Date().getHours();
  
  for(const customerId of customerIds) {
    const loginCustomerId = resolver.getSharedAdsLoginCustomerId(customerId);
    const campaigns = await getCampaignData(customerId, loginCustomerId);
    
    if(campaigns.length === 0) continue;
    log('Customer ' + customerId + ': ' + campaigns.length + ' campaigns');
    
    for(const r of campaigns) {
      const cid = r.campaign?.id?.value ?? r.campaign?.id ?? null;
      const cname = r.campaign?.name?.value ?? r.campaign?.name ?? '';
      const status = r.campaign?.status?.value ?? r.campaign?.status ?? '';
      const budget = (r.campaign_budget?.amount_micros?.value ?? r.campaign_budget?.amount_micros ?? r.campaignBudget?.amountMicros ?? 0) / 1000000;
      const clicks = parseInt(r.metrics?.clicks?.value ?? r.metrics?.clicks ?? 0);
      const conv = parseInt(r.metrics?.conversions?.value ?? r.metrics?.conversions ?? 0);
      const cost = (r.metrics?.cost_micros?.value ?? r.metrics?.cost_micros ?? 0) / 1000000;
      const cpa = conv > 0 ? cost / conv : null;
      
      if(!cid) continue;
      
      const mapping = resolver.resolveCampaignMapping(cname);
      if(!mapping.client) continue;
      
      const clientId = mapping.clientId || mapping.client?.client_id;
      const clientName = mapping.client?.nama || 'Unknown';
      
      // Only check anomalies that are relevant
      if(budget > 0 && cost > budget * 0.8 && hour < 12 && status === 'ENABLED') {
        await db('INSERT INTO anomaly_log(client_id,campaign_id,campaign_name,type,severity,current_value,message,auto_action,detected_at) VALUES(?,?,?,?,?,?,?,?,datetime(?))',
          [clientId, cid, cname, 'budget_depleted_early', 'HIGH', Math.round(cost/budget*100)+'%', 'Budget almost depleted', 'reduce_bid', 'now']);
        log('[' + clientName + '] budget_depleted_early');
        total++;
      }
      if(cost === 0 && hour > 8 && status === 'ENABLED') {
        await db('INSERT INTO anomaly_log(client_id,campaign_id,campaign_name,type,severity,current_value,message,auto_action,detected_at) VALUES(?,?,?,?,?,?,?,?,datetime(?))',
          [clientId, cid, cname, 'no_spend', 'MEDIUM', 'Rp 0', 'No spend for 4+ hours', 'increase_bid', 'now']);
        log('[' + clientName + '] no_spend');
        total++;
      }
      if(cpa && cpa > 200000 && conv >= 3) {
        await db('INSERT INTO anomaly_log(client_id,campaign_id,campaign_name,type,severity,current_value,message,auto_action,detected_at) VALUES(?,?,?,?,?,?,?,?,datetime(?))',
          [clientId, cid, cname, 'cpa_spike', 'HIGH', 'CPA Rp '+Math.round(cpa), 'CPA above target', 'reduce_bid', 'now']);
        log('[' + clientName + '] cpa_spike');
        total++;
      }
      if(clicks >= 20 && conv === 0 && cost > 100000) {
        await db('INSERT INTO anomaly_log(client_id,campaign_id,campaign_name,type,severity,current_value,message,auto_action,detected_at) VALUES(?,?,?,?,?,?,?,?,datetime(?))',
          [clientId, cid, cname, 'clicks_no_conv', 'MEDIUM', clicks+' clicks', 'No conversions', 'pause_keyword', 'now']);
        log('[' + clientName + '] clicks_no_conv: ' + clicks + ' clicks');
        total++;
      }
    }
  }
  
  log('Done. ' + total + ' anomalies detected');
  await jobCompleted('ADS', 'google-ads-anomaly-detector', `Detected ${total} anomalies`);
  process.exit(0);
}
main().catch(e => { log('Fatal: ' + e.message); process.exit(1); });