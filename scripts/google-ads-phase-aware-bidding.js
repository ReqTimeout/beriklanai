#!/usr/bin/env node
'use strict';
require('dotenv').config({ override: true, path: '/root/.openclaw/workspace/.env' });
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const resolver = require('./utils/domain-resolver');
const DB = '/root/.openclaw/workspace/agency.db';
const api = new GoogleAdsApi();

const log = (m) => console.log('[' + new Date().toISOString() + '] [PhaseBid] ' + m);
const db = (sql, params) => new Promise((res, rej) => {
  const sqlite3 = require('sqlite3').verbose();
  const d = new sqlite3.Database(DB);
  d.configure('busyTimeout', 5000);
  d.run(sql, params, function(e) { d.close(); if(e) rej(e); else res({ ch: this.changes }); });
});

async function main() {
  await db('CREATE TABLE IF NOT EXISTS campaign_phase_tracking(id INTEGER PRIMARY KEY,client_id TEXT,campaign_id TEXT,campaign_name TEXT,current_phase TEXT DEFAULT LEARNING,readiness INTEGER DEFAULT 0,next_phase TEXT DEFAULT OPTIMIZE,conversions INTEGER DEFAULT 0,cost REAL DEFAULT 0,clicks INTEGER DEFAULT 0,updated_at DATETIME,UNIQUE(client_id,campaign_id))');
  
  const allClients = resolver.getAllClients().filter(c => c.status === 'active' && c.services && c.services.includes('google-ads'));
  
  if(allClients.length === 0) { log('No clients'); return; }
  
  const customerIds = new Set();
  for(const c of allClients) { if(c.ads && c.ads.customer_id) customerIds.add(c.ads.customer_id); }
  
  log('Tracking phase for ' + allClients.length + ' clients');
  
  for(const customerId of customerIds) {
    const loginCustomerId = resolver.getSharedAdsLoginCustomerId(customerId);
    
    try {
      const res = await api.query(customerId,
        'SELECT campaign.id, campaign.name, metrics.conversions, metrics.cost_micros, metrics.clicks FROM campaign WHERE campaign.status IN (ENABLED,PAUSED)',
        loginCustomerId ? {loginCustomerId} : {}
      );
      
      if(!res.results) continue;
      log('Customer ' + customerId + ': ' + res.results.length + ' campaigns');
      
      for(const r of res.results) {
        const cid = r.campaign?.id?.value ?? r.campaign?.id ?? null;
        const cname = r.campaign?.name?.value ?? r.campaign?.name ?? '';
        const conv = parseInt(r.metrics?.conversions?.value ?? r.metrics?.conversions ?? 0);
        const cost = (r.metrics?.cost_micros?.value ?? r.metrics?.cost_micros ?? 0) / 1000000;
        const clicks = parseInt(r.metrics?.clicks?.value ?? r.metrics?.clicks ?? 0);
        
        if(!cid) continue;
        
        const mapping = resolver.resolveCampaignMapping(cname);
        if(!mapping.client) continue;
        
        let phase = 'LEARNING';
        let readiness = Math.min(100, Math.round(conv / 30 * 100));
        let nextPhase = 'OPTIMIZE';
        
        if(conv >= 50) { phase = 'SCALE'; readiness = 100; nextPhase = 'MAINTAIN'; }
        else if(conv >= 30) { phase = 'OPTIMIZE'; readiness = Math.min(100, Math.round(conv / 50 * 100)); nextPhase = 'SCALE'; }
        
        await db('INSERT INTO campaign_phase_tracking(client_id,campaign_id,campaign_name,current_phase,readiness,next_phase,conversions,cost,clicks,updated_at) VALUES(?,?,?,?,?,?,?,?,?,datetime(?)) ON CONFLICT(client_id,campaign_id) DO UPDATE SET current_phase=excluded.current_phase,readiness=excluded.readiness,next_phase=excluded.next_phase,conversions=excluded.conversions,cost=excluded.cost,clicks=excluded.clicks,updated_at=datetime(?)',
          [mapping.clientId, cid, cname, phase, readiness, nextPhase, conv, cost, clicks, 'now', 'now']);
        
        log(mapping.client.nama + ' / ' + cname + ': ' + phase + ' (' + readiness + '% to ' + nextPhase + ') - ' + conv + ' conv');
      }
    } catch(e) { log('Error: ' + e.message); }
  }
  
  log('Phase tracking complete');
  process.exit(0);
}
main().catch(e => { log('Fatal: ' + e.message); process.exit(1); });
module.exports = { run: main };