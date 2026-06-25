#!/usr/bin/env node
/**
 * sync-domain-mapping.js
 * Sync domain-mapping.json from database
 * 
 * Run: node scripts/sync-domain-mapping.js
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const {
  normalizeClientDomain,
  normalizeGoogleAdsCustomerId,
  normalizeGa4PropertyId,
  normalizeGscSiteUrl,
  normalizeMetaAdAccountId,
} = require('./utils/client-awareness');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MAPPING_PATH = '/root/.openclaw/workspace/config/domain-mapping.json';
const DEFAULT_MCC_LOGIN_CUSTOMER_ID = '9678844213';

function normalizeCampaignPrefix(prefix) {
  const value = String(prefix || '').trim();
  if (!value) return '';
  return value.endsWith('*') ? value : `${value}*`;
}

function buildCampaignMappings(domains, existingMappings = {}) {
  const generated = {};
  const activeClientIds = new Set();

  for (const client of Object.values(domains || {})) {
    if (!client?.client_id) continue;
    activeClientIds.add(String(client.client_id));

    for (const prefix of client.ads?.campaign_prefixes || []) {
      const normalizedPrefix = normalizeCampaignPrefix(prefix);
      if (!normalizedPrefix) continue;
      generated[normalizedPrefix] = String(client.client_id);
    }
  }

  for (const [prefix, clientId] of Object.entries(existingMappings || {})) {
    if (generated[prefix]) continue;
    if (!activeClientIds.has(String(clientId || ''))) continue;
    generated[prefix] = String(clientId);
  }

  return generated;
}

async function syncDomainMapping() {
  console.log('🔄 Syncing domain mapping from database...\n');

  const mccLoginCustomerId = String(
    process.env.OPENCLAW_MCC_CUSTOMER_ID
        || DEFAULT_MCC_LOGIN_CUSTOMER_ID
      ).replace(/[^0-9]/g, '');
  
  const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
  
  // Get all active clients
  const clients = await new Promise((resolve, reject) => {
    db.all(`
      SELECT 
        c.client_id, 
        c.nama, 
        c.domain,
        c.status,
        c.layanan,
        c.google_ads_customer_id,
        c.ga4_property_id,
        c.gsc_site_url,
        c.meta_ad_account_id
      FROM clients c 
      WHERE c.status IN ('active', 'pending-data', 'scrape-blocked')
    `, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
  
  console.log(`Found ${clients.length} active clients\n`);

  const adsCredentialRows = await new Promise((resolve, reject) => {
    db.all(
      `SELECT client_id, account_id
       FROM client_credentials
       WHERE platform = 'google_ads' AND is_active = 1`,
      (err, rows) => (err ? reject(err) : resolve(rows || []))
    );
  });
  const adsCredentialByClient = new Map();
  for (const row of adsCredentialRows) {
    if (!row.client_id || !row.account_id) continue;
    adsCredentialByClient.set(String(row.client_id), String(row.account_id).replace(/[^0-9]/g, ''));
  }
  
  // Load existing mapping for preserved data
  let existingMapping = { ads_shared_account: {} };
  try {
    existingMapping = JSON.parse(fs.readFileSync(MAPPING_PATH, 'utf8'));
  } catch (e) {}
  
  // Build new domains object
  const domains = {};

  const activeAdsCustomerIds = clients
    .map((c) => normalizeGoogleAdsCustomerId(c.google_ads_customer_id))
    .filter(Boolean);
  const fallbackSharedCustomerId =
    activeAdsCustomerIds.find((id) => id !== mccLoginCustomerId)
    || normalizeGoogleAdsCustomerId(existingMapping.ads_shared_account?.customer_id)
    || null;
  
  for (const client of clients) {
    const layanan = Array.isArray(client.layanan)
      ? client.layanan
      : (() => {
          try {
            return JSON.parse(client.layanan || '[]');
          } catch {
            return String(client.layanan || '').split(',').map((s) => s.trim()).filter(Boolean);
          }
        })();
    const normDomain = normalizeClientDomain(client.domain);
    if (!normDomain) {
      console.warn(`  ⚠️ Skip invalid domain for client ${client.client_id}: ${client.domain}`);
      continue;
    }
    const existingDomainMapping = existingMapping.domains?.[normDomain] || {};
    const existingAdsConfig = existingDomainMapping.ads || {};
    const existingGa4Config = existingDomainMapping.ga4 || {};
    const existingGscConfig = existingDomainMapping.gsc || null;
    const existingMetaConfig = existingDomainMapping.meta || {};

    const mappedCustomerId = String(
      normalizeGoogleAdsCustomerId(client.google_ads_customer_id)
      || adsCredentialByClient.get(String(client.client_id))
      || normalizeGoogleAdsCustomerId(existingAdsConfig.customer_id)
      || fallbackSharedCustomerId
      || ''
    ).replace(/[^0-9]/g, '');
    
    // Determine ads config
    let adsConfig = { customer_id: null, campaign_prefixes: [], connected: false, note: 'No google-ads service' };
    if (layanan.includes('google-ads')) {
      adsConfig = {
        customer_id: mappedCustomerId || null,
        campaign_prefixes: existingAdsConfig.campaign_prefixes || [],
        login_customer_id: mccLoginCustomerId,
        connected: Boolean(mappedCustomerId),
      };
    }
    
    // Determine GA4 config
    const ga4PropertyId = normalizeGa4PropertyId(client.ga4_property_id);
    const resolvedGa4PropertyId = ga4PropertyId || normalizeGa4PropertyId(existingGa4Config.property_id);
    const ga4Config = {
      ...existingGa4Config,
      property_id: resolvedGa4PropertyId,
      connected: Boolean(resolvedGa4PropertyId),
    };
    
    // Determine GSC config
    const normalizedGscSiteUrl = normalizeGscSiteUrl(client.gsc_site_url);
    const existingGscSiteUrl = normalizeGscSiteUrl(existingGscConfig?.site_url);
    const resolvedGscSiteUrl = normalizedGscSiteUrl || existingGscSiteUrl;
    let gscConfig = null;
    if (layanan.includes('gsc') || resolvedGscSiteUrl || existingGscConfig) {
      gscConfig = {
        ...(existingGscConfig || {}),
        site_url: resolvedGscSiteUrl,
        expected_site_url: `sc-domain:${normDomain}`,
        connected: Boolean(resolvedGscSiteUrl),
      };
    }

    let metaConfig = { account_id: null, connected: false, note: 'No meta-ads service' };
    const metaAccountId = normalizeMetaAdAccountId(client.meta_ad_account_id)
      || normalizeMetaAdAccountId(existingMetaConfig.account_id);
    if (layanan.includes('meta-ads') || metaAccountId || existingMetaConfig.account_id) {
      const metaNote = layanan.includes('meta-ads')
        ? (existingMetaConfig.note || null)
        : (metaAccountId ? 'Credential tersedia, layanan meta-ads belum aktif' : 'No meta-ads service');
      metaConfig = {
        ...existingMetaConfig,
        account_id: metaAccountId,
        connected: Boolean(metaAccountId),
        note: metaNote,
      };
    }
    
    domains[normDomain] = {
      client_id: client.client_id,
      nama: client.nama,
      status: client.status,
      normalized_domain: normDomain,
      services: layanan,
      ads: adsConfig,
      ga4: ga4Config,
      gsc: gscConfig,
      meta: metaConfig,
    };
    
    console.log(`  ✅ ${client.nama}`);
    console.log(`     Domain: ${normDomain}`);
    console.log(`     Services: ${layanan.join(', ')}`);
  }
  
  // Preserve ads_shared_account mappings
  const adsShared = existingMapping.ads_shared_account || {};
  const campaignMappings = buildCampaignMappings(domains, adsShared.campaign_mappings);
  
  const newMapping = {
    _comment: 'Source of truth for client domain mapping. Auto-generated from database.',
    _instructions: 'All workers should use this file for client/domain resolution. Update via sync-domain-mapping.js or manually.',
    domains,
    ads_shared_account: {
      customer_id: fallbackSharedCustomerId,
      login_customer_id: mccLoginCustomerId,
      campaign_mappings: campaignMappings
    },
    version: '1.0',
    last_updated: new Date().toISOString()
  };
  
  // Save
  fs.writeFileSync(MAPPING_PATH, JSON.stringify(newMapping, null, 2));
  
  console.log(`\n✅ Synced ${Object.keys(domains).length} clients to ${MAPPING_PATH}`);
  console.log(`   MCC Login Customer ID: ${mccLoginCustomerId}`);
  
  db.close();
  return newMapping;
}

if (require.main === module) {
  syncDomainMapping().catch(console.error);
}

module.exports = { syncDomainMapping };
