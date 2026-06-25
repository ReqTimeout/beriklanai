/**
 * domain-resolver.js
 * Centralized domain-to-client resolution for all workers
 * 
 * Usage:
 *   const resolver = require('./scripts/utils/domain-resolver');
 *   
 *   // Get client by domain
 *   const client = resolver.getClientByDomain('bestproperty.biz');
 *   
 *   // Get client by client_id
 *   const client = resolver.getClientById('client_1774638038094');
 *   
 *   // Get all active clients
 *   const all = resolver.getAllClients();
 *   
 *   // Resolve campaign name to client (for shared MCC)
 *   const owner = resolver.resolveCampaignToClient('Best_Property Bandung');
 *   
 *   // Check if domain has specific service
 *   const hasAds = resolver.clientHasService('bestproperty.biz', 'google-ads');
 */

const fs = require('fs');
const path = require('path');
const { normalizeClientDomain, normalizeGoogleAdsCustomerId } = require('./client-awareness');

const MAPPING_PATH = path.join(__dirname, '../../config/domain-mapping.json');

let _cache = null;
let _cacheTime = 0;
const CACHE_TTL = 60000; // 1 minute

function loadMapping() {
  const now = Date.now();
  if (_cache && (now - _cacheTime) < CACHE_TTL) {
    return _cache;
  }
  
  try {
    const data = fs.readFileSync(MAPPING_PATH, 'utf8');
    _cache = JSON.parse(data);
    _cacheTime = now;
    return _cache;
  } catch (e) {
    console.error('[domain-resolver] Failed to load mapping:', e.message);
    return { domains: {}, ads_shared_account: {} };
  }
}

/**
 * Normalize domain (remove www, protocol, trailing slash)
 */
function normalizeDomain(domain) {
  return normalizeClientDomain(domain) || null;
}

/**
 * Get client data by domain
 */
function getClientByDomain(domain) {
  const mapping = loadMapping();
  const norm = normalizeDomain(domain);
  if (!norm) return null;
  
  // Direct match
  if (mapping.domains?.[norm]) {
    return mapping.domains[norm];
  }
  
  // Search in alternative_domains
  for (const [key, data] of Object.entries(mapping.domains || {})) {
    if (data.alternative_domains?.includes(norm)) {
      return data;
    }
  }
  
  // Partial match (contains)
  for (const [key, data] of Object.entries(mapping.domains || {})) {
    if (norm.includes(key) || key.includes(norm)) {
      return data;
    }
  }
  
  return null;
}

/**
 * Get client data by client_id
 */
function getClientById(clientId) {
  const mapping = loadMapping();
  
  for (const [domain, data] of Object.entries(mapping.domains || {})) {
    if (data.client_id === clientId) {
      return data;
    }
  }
  return null;
}

/**
 * Get all active clients
 */
function getAllClients() {
  const mapping = loadMapping();
  return Object.values(mapping.domains || {});
}

/**
 * Get all domains for a client_id
 */
function getDomainsForClient(clientId) {
  const mapping = loadMapping();
  const domains = [];
  
  for (const [domain, data] of Object.entries(mapping.domains || {})) {
    if (data.client_id === clientId) {
      domains.push(domain);
      if (data.alternative_domains) {
        domains.push(...data.alternative_domains);
      }
    }
  }
  return domains;
}

function getSharedAdsConfig() {
  const mapping = loadMapping();
  return mapping.ads_shared_account || {};
}

function getSharedAdsCustomerId() {
  return normalizeGoogleAdsCustomerId(getSharedAdsConfig().customer_id);
}

function getSharedAdsLoginCustomerId() {
  return normalizeGoogleAdsCustomerId(getSharedAdsConfig().login_customer_id);
}

function resolveCampaignMapping(campaignName) {
  const name = String(campaignName || '').trim();
  const { campaign_mappings: campaignMappings } = getSharedAdsConfig();
  if (!name || !campaignMappings) {
    return { matched: false, prefix: null, clientId: null, client: null, domain: null, ads: null };
  }

  for (const [prefix, clientId] of Object.entries(campaignMappings)) {
    const pattern = String(prefix || '').replace(/[-/\\^$+?.()|[\]{}]/g, '\\$&').replace(/\*/g, '.*');
    const regex = new RegExp(`^${pattern}`, 'i');

    if (!regex.test(name)) continue;

    const client = getClientById(clientId);
    return {
      matched: Boolean(client),
      prefix,
      clientId: clientId || null,
      client,
      domain: client?.normalized_domain || null,
      ads: client?.ads || null,
    };
  }

  return { matched: false, prefix: null, clientId: null, client: null, domain: null, ads: null };
}

/**
 * Resolve campaign name to client (for shared MCC)
 * Campaign name prefixes defined in ads_shared_account.campaign_mappings
 */
function resolveCampaignToClient(campaignName) {
  return resolveCampaignMapping(campaignName).client || null;
}

/**
 * Check if client has specific service
 */
function clientHasService(domain, service) {
  const client = typeof domain === 'string' ? getClientByDomain(domain) : domain;
  if (!client) return false;
  return client.services?.includes(service) || false;
}

/**
 * Get Google Ads config for domain/client
 */
function getAdsConfig(domain) {
  const client = typeof domain === 'string' ? getClientByDomain(domain) : domain;
  if (!client) return null;
  return client.ads || null;
}

/**
 * Get GA4 config for domain/client
 */
function getGa4Config(domain) {
  const client = typeof domain === 'string' ? getClientByDomain(domain) : domain;
  if (!client) return null;
  return client.ga4 || null;
}

/**
 * Get GSC config for domain/client
 */
function getGscConfig(domain) {
  const client = typeof domain === 'string' ? getClientByDomain(domain) : domain;
  if (!client) return null;
  return client.gsc || null;
}

/**
 * Get Meta Ads config for domain/client
 */
function getMetaConfig(domain) {
  const client = typeof domain === 'string' ? getClientByDomain(domain) : domain;
  if (!client) return null;
  return client.meta || null;
}

/**
 * Refresh cache (force reload)
 */
function refreshCache() {
  _cache = null;
  _cacheTime = 0;
  return loadMapping();
}

module.exports = {
  normalizeDomain,
  getClientByDomain,
  getClientById,
  getAllClients,
  getDomainsForClient,
  getSharedAdsConfig,
  getSharedAdsCustomerId,
  getSharedAdsLoginCustomerId,
  resolveCampaignMapping,
  resolveCampaignToClient,
  clientHasService,
  getAdsConfig,
  getGa4Config,
  getGscConfig,
  getMetaConfig,
  refreshCache
};
