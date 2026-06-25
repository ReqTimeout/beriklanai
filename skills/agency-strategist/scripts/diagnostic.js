#!/usr/bin/env node
/**
 * agency-strategist/diagnostic.js
 * Cross-Divisional Diagnostic Engine
 * 
 * Usage:
 *   node diagnostic.js --client <client_id> --question <question>
 *   node diagnostic.js --client client_1774638038094 --question "kenapa-tidak-ada-klik"
 *   node diagnostic.js --client all --question "diagnostic-penuh"
 */

const https = require('https');
const http = require('http');

// Configuration
const CONFIG = {
  gateway: 'http://localhost:18789',
  token: '2bac08bef8a13dcd2c6c030d51d81a3b6767266845fcf10a',
  timeout: 30000
};

// Parse arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const config = {
    client: null,
    question: null,
    output: 'markdown',
    verbose: false
  };
  
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--client') config.client = args[++i];
    if (args[i] === '--question') config.question = args[++i];
    if (args[i] === '--output') config.output = args[++i];
    if (args[i] === '--verbose' || args[i] === '-v') config.verbose = true;
  }
  
  return config;
}

// API Request helper
async function apiRequest(endpoint, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint, CONFIG.gateway);
    const protocol = url.protocol === 'https:' ? https : http;
    
    const reqOptions = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || 'GET',
      headers: {
        'Authorization': `Bearer ${CONFIG.token}`,
        'Content-Type': 'application/json',
        ...options.headers
      },
      timeout: CONFIG.timeout
    };
    
    const req = protocol.request(reqOptions, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          resolve({ raw: data, status: res.statusCode });
        }
      });
    });
    
    req.on('error', reject);
    req.on('timeout', () => reject(new Error('Request timeout')));
    
    if (options.body) {
      req.write(JSON.stringify(options.body));
    }
    req.end();
  });
}

// Query Google Ads data
async function queryGoogleAds(clientId) {
  try {
    // Try gateway endpoint
    const data = await apiRequest(`/api/google-ads/client/${clientId}/diagnostic`);
    return {
      success: true,
      data,
      source: 'google-ads-api'
    };
  } catch (e) {
    // Fallback: return empty structure
    return {
      success: false,
      error: e.message,
      source: 'google-ads-api'
    };
  }
}

// Query GA4 data
async function queryGA4(clientId) {
  try {
    const data = await apiRequest(`/api/ga4/client/${clientId}/summary`);
    return {
      success: true,
      data,
      source: 'ga4-api'
    };
  } catch (e) {
    return {
      success: false,
      error: e.message,
      source: 'ga4-api'
    };
  }
}

// Query GSC data
async function queryGSC(clientId) {
  try {
    const data = await apiRequest(`/api/gsc/client/${clientId}/analytics`);
    return {
      success: true,
      data,
      source: 'gsc-api'
    };
  } catch (e) {
    return {
      success: false,
      error: e.message,
      source: 'gsc-api'
    };
  }
}

// Query SEO/Keywords from DB
async function querySEO(clientId) {
  try {
    const data = await apiRequest(`/api/seo/client/${clientId}/keywords`);
    return {
      success: true,
      data,
      source: 'seo-db'
    };
  } catch (e) {
    return {
      success: false,
      error: e.message,
      source: 'seo-db'
    };
  }
}

// Query Meta Ads
async function queryMetaAds(clientId) {
  try {
    const data = await apiRequest(`/api/meta-ads/client/${clientId}/summary`);
    return {
      success: true,
      data,
      source: 'meta-ads-api'
    };
  } catch (e) {
    return {
      success: false,
      error: e.message,
      source: 'meta-ads-api'
    };
  }
}

// Query Outbound data
async function queryOutbound(clientId) {
  try {
    const data = await apiRequest(`/api/outbound/client/${clientId}/status`);
    return {
      success: true,
      data,
      source: 'outbound-db'
    };
  } catch (e) {
    return {
      success: false,
      error: e.message,
      source: 'outbound-db'
    };
  }
}

// Get client config
async function getClientConfig(clientId) {
  try {
    const clients = await apiRequest('/api/clients');
    if (clientId === 'all') return clients;
    
    const client = clients.find(c => 
      c.client_id === clientId || 
      c.domain?.includes(clientId)
    );
    return client;
  } catch (e) {
    return null;
  }
}

// Root cause synthesizer
function synthesizeDiagnosis(question, dataSources) {
  const issues = [];
  
  // Analyze Google Ads
  if (dataSources.googleAds.success) {
    const ads = dataSources.googleAds.data;
    
    if (ads.campaigns) {
      ads.campaigns.forEach(c => {
        if (c.impressions === 0 && c.status === 'ENABLED') {
          issues.push({
            category: 'BUDGET',
            severity: 'CRITICAL',
            source: 'google-ads',
            campaign: c.name,
            detail: 'Campaign aktif tapi 0 impressions',
            likely_cause: c.budget <= 0 ? 'Budget Rp0' : 
                         c.bid <= 0 ? 'Bid terlalu rendah' : 'Campaign baru perlu waktu'
          });
        }
        
        if (c.impressions > 0 && c.clicks === 0) {
          issues.push({
            category: 'CREATIVE',
            severity: 'HIGH',
            source: 'google-ads',
            campaign: c.name,
            detail: `Impressions tapi 0 clicks (CTR ${c.ctr}%)`,
            likely_cause: 'Ad disapproved atau bid terlalu rendah'
          });
        }
        
        if (c.ctr > 0 && c.ctr < 2) {
          issues.push({
            category: 'COPY',
            severity: 'MEDIUM',
            source: 'google-ads',
            campaign: c.name,
            detail: `CTR rendah: ${c.ctr}%`,
            likely_cause: 'Ad copy kurang compelling'
          });
        }
        
        if (c.cpa > 0 && c.cpa_target > 0 && c.cpa > c.cpa_target * 1.5) {
          issues.push({
            category: 'BIDDING',
            severity: 'HIGH',
            source: 'google-ads',
            campaign: c.name,
            detail: `CPA Rp${c.cpa.toLocaleString()} vs target Rp${c.cpa_target.toLocaleString()}`,
            likely_cause: 'Bid terlalu tinggi atau LP tidak konversi'
          });
        }
      });
    }
    
    // Check location targeting
    if (ads.location && ads.location.includes('Indonesia')) {
      issues.push({
        category: 'GEO',
        severity: 'HIGH',
        source: 'google-ads',
        detail: 'Location targeting Indonesia (seharusnya Malaysia)',
        likely_cause: 'Audience mismatch - target pasar salah'
      });
    }
  }
  
  // Analyze GA4
  if (dataSources.ga4.success) {
    const ga4 = dataSources.ga4.data;
    
    if (ga4.bounce_rate > 70) {
      issues.push({
        category: 'LANDING_PAGE',
        severity: 'MEDIUM',
        source: 'ga4',
        detail: `Bounce rate tinggi: ${ga4.bounce_rate}%`,
        likely_cause: 'LP tidak match intent atau lambat loading'
      });
    }
    
    if (ga4.sessions > 10 && ga4.conversions === 0) {
      issues.push({
        category: 'FUNNEL',
        severity: 'HIGH',
        source: 'ga4',
        detail: 'Traffic ada tapi 0 konversi',
        likely_cause: 'CTA tidak visible atau form broken'
      });
    }
  }
  
  // Analyze GSC
  if (dataSources.gsc.success) {
    const gsc = dataSources.gsc.data;
    
    if (gsc.queries) {
      const noClickQueries = gsc.queries.filter(q => q.impressions > 100 && q.clicks < 5);
      if (noClickQueries.length > 0) {
        issues.push({
          category: 'SEO_CONTENT',
          severity: 'LOW',
          source: 'gsc',
          detail: `${noClickQueries.length} keywords dengan impresi tapi jarang diklik`,
          likely_cause: 'Title/description tidak compelling'
        });
      }
    }
  }
  
  // Analyze SEO
  if (dataSources.seo.success) {
    const seo = dataSources.seo.data;
    
    if (seo.pending_keywords > 0) {
      issues.push({
        category: 'SEO_QUEUE',
        severity: 'LOW',
        source: 'seo-db',
        detail: `${seo.pending_keywords} keywords pending publish`,
        likely_cause: 'SEO worker queue stuck'
      });
    }
  }
  
  return issues;
}

// Generate technical recommendations
function generateRecommendations(issues, clientConfig) {
  const recommendations = {
    geo: [],
    device: [],
    bidding: [],
    keywords: [],
    copy: [],
    landingPage: [],
    schedule: [],
    priority: []
  };
  
  issues.forEach(issue => {
    switch (issue.category) {
      case 'GEO':
        recommendations.geo.push({
          action: 'Exclude Indonesia / Target Malaysia',
          detail: issue.detail,
          urgency: 'HIGH'
        });
        recommendations.priority.push({
          priority: 1,
          category: 'GEO',
          action: 'Change location dari Indonesia → Malaysia (KL, Penang, Johor, Selangor)',
          reason: issue.likely_cause
        });
        break;
        
      case 'BUDGET':
        recommendations.priority.push({
          priority: 2,
          category: 'BUDGET',
          action: `Cek budget campaign ${issue.campaign}`,
          reason: issue.likely_cause
        });
        break;
        
      case 'CREATIVE':
        recommendations.copy.push({
          action: 'Check ad status + bid amount',
          detail: issue.detail,
          urgency: 'HIGH'
        });
        recommendations.priority.push({
          priority: 3,
          category: 'COPY',
          action: 'A/B test new ad copy dengan headlines berbeda',
          reason: 'CTR rendah = copy perlu improvement'
        });
        break;
        
      case 'LANDING_PAGE':
        recommendations.landingPage.push({
          action: 'LP audit - check CTA visibility + load speed',
          detail: issue.detail,
          urgency: 'MEDIUM'
        });
        recommendations.priority.push({
          priority: 4,
          category: 'LANDING_PAGE',
          action: 'WhatsApp CTA visible above-fold, minimize form',
          reason: 'Bounce rate tinggi'
        });
        break;
        
      case 'FUNNEL':
        recommendations.priority.push({
          priority: 2,
          category: 'FUNNEL',
          action: 'Verify conversion tracking + LP CTA',
          reason: '0 konversi dari traffic'
        });
        break;
    }
  });
  
  // Sort by priority
  recommendations.priority.sort((a, b) => a.priority - b.priority);
  
  return recommendations;
}

// Format markdown report
function formatMarkdownReport(clientName, question, issues, recommendations, dataSources) {
  const now = new Date().toLocaleString('id-ID', { 
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
  
  let markdown = `# 🔍 DIAGNOSTIC REPORT\n\n`;
  markdown += `**Klien:** ${clientName}\n`;
  markdown += `**Pertanyaan:** ${question.replace(/-/g, ' ')}\n`;
  markdown += `**Waktu:** ${now} WIB\n\n`;
  
  markdown += `---\n\n`;
  
  // Quick Answer
  markdown += `## 📋 QUICK ANSWER\n\n`;
  if (issues.length === 0) {
    markdown += `✅ **Status:** Data terlihat normal. Tidak ada issue kritis terdeteksi.\n`;
  } else {
    const topIssue = issues[0];
    markdown += `**Root Cause:** ${topIssue.likely_cause}\n\n`;
  }
  
  // Data Evidence
  markdown += `## 📊 DATA EVIDENCE\n\n`;
  
  markdown += `### Google Ads\n`;
  if (dataSources.googleAds.success) {
    const ads = dataSources.googleAds.data;
    if (ads.campaigns && ads.campaigns.length > 0) {
      ads.campaigns.forEach(c => {
        markdown += `- **${c.name}**\n`;
        markdown += `  - Status: ${c.status}\n`;
        markdown += `  - Budget: Rp${(c.budget || 0).toLocaleString()}/hari\n`;
        markdown += `  - Impr: ${c.impressions || 0} | Klik: ${c.clicks || 0} | CTR: ${c.ctr || 0}%\n`;
        if (c.location) {
          markdown += `  - Location: ${c.location}\n`;
        }
        markdown += `\n`;
      });
    } else {
      markdown += `- ⚠️ No campaign data (check API access)\n\n`;
    }
  } else {
    markdown += `- ❌ API query failed: ${dataSources.googleAds.error}\n\n`;
  }
  
  markdown += `### Analytics (GA4)\n`;
  if (dataSources.ga4.success) {
    const ga4 = dataSources.ga4.data;
    markdown += `- Sessions: ${ga4.sessions || 0}\n`;
    markdown += `- Bounce Rate: ${ga4.bounce_rate || 0}%\n`;
    markdown += `- Konversi: ${ga4.conversions || 0}\n\n`;
  } else {
    markdown += `- ❌ API query failed\n\n`;
  }
  
  markdown += `### Search Console (GSC)\n`;
  if (dataSources.gsc.success) {
    const gsc = dataSources.gsc.data;
    markdown += `- Top Query: ${gsc.top_query || 'N/A'}\n`;
    markdown += `- Position: #${gsc.position || 'N/A'}\n`;
    markdown += `- Clicks: ${gsc.clicks || 0} | Impr: ${gsc.impressions || 0}\n\n`;
  } else {
    markdown += `- ❌ API query failed\n\n`;
  }
  
  // Issues Found
  if (issues.length > 0) {
    markdown += `## 🚨 ISSUES FOUND\n\n`;
    issues.forEach((issue, i) => {
      markdown += `${i + 1}. **[${issue.category}]** ${issue.source.toUpperCase()}\n`;
      markdown += `   - ${issue.detail}\n`;
      markdown += `   - Likely cause: ${issue.likely_cause}\n\n`;
    });
  }
  
  // Priority Actions
  if (recommendations.priority.length > 0) {
    markdown += `## ✅ PRIORITY ACTIONS\n\n`;
    recommendations.priority.forEach((rec, i) => {
      const emoji = rec.priority === 1 ? '🔴' : rec.priority === 2 ? '🟠' : '🟡';
      markdown += `${emoji} **P${rec.priority}. ${rec.category}**\n`;
      markdown += `   - ${rec.action}\n`;
      markdown += `   - Reason: ${rec.reason}\n\n`;
    });
  }
  
  // Technical Details
  if (recommendations.geo.length > 0) {
    markdown += `### 🗺️ LOKASI\n`;
    recommendations.geo.forEach(r => {
      markdown += `- [ ] ${r.action}\n`;
    });
    markdown += `\n`;
  }
  
  if (recommendations.copy.length > 0) {
    markdown += `### ✍️ COPYWRITING\n`;
    recommendations.copy.forEach(r => {
      markdown += `- [ ] ${r.action}\n`;
    });
    markdown += `\n`;
  }
  
  if (recommendations.landingPage.length > 0) {
    markdown += `### 📄 LANDING PAGE\n`;
    recommendations.landingPage.forEach(r => {
      markdown += `- [ ] ${r.action}\n`;
    });
    markdown += `\n`;
  }
  
  // Action Timeline
  markdown += `## 📅 ACTION TIMELINE\n\n`;
  markdown += `| Waktu | Action |\n`;
  markdown += `|-------|--------|\n`;
  markdown += `| SEKARANG | Cek budget & status campaign |\n`;
  markdown += `| HARI INI | Refine location/device targeting |\n`;
  markdown += `| BESOK | A/B test new ad copy |\n`;
  markdown += `| 3 HARI | LP optimization + re-test |\n`;
  markdown += `| 7 HARI | Review hasil, adjust strategy |\n\n`;
  
  markdown += `---\n\n`;
  markdown += `*Generated by Agency Strategist v1.0*\n`;
  
  return markdown;
}

// Main diagnostic flow
async function runDiagnostic(config) {
  console.error('🎯 Agency Strategist - Cross-Divisional Diagnostic');
  console.error('='.repeat(50));
  
  if (!config.client || !config.question) {
    console.error('Usage: node diagnostic.js --client <client_id> --question <question>');
    process.exit(1);
  }
  
  console.error(`\n📋 Client: ${config.client}`);
  console.error(`📋 Question: ${config.question}`);
  
  // Get client config
  const clientConfig = await getClientConfig(config.client);
  const clientName = clientConfig?.name || config.client;
  
  console.error('\n🔍 Querying all data sources...\n');
  
  // Query all data sources in parallel
  const [googleAds, ga4, gsc, seo, metaAds, outbound] = await Promise.all([
    queryGoogleAds(config.client),
    queryGA4(config.client),
    queryGSC(config.client),
    querySEO(config.client),
    queryMetaAds(config.client),
    queryOutbound(config.client)
  ]);
  
  const dataSources = { googleAds, ga4, gsc, seo, metaAds, outbound };
  
  if (config.verbose) {
    console.error('\n📊 Data Source Status:');
    Object.entries(dataSources).forEach(([name, result]) => {
      const status = result.success ? '✅' : '❌';
      console.error(`   ${status} ${name}: ${result.success ? 'OK' : result.error}`);
    });
  }
  
  // Synthesize diagnosis
  console.error('\n🧠 Synthesizing diagnosis...\n');
  const issues = synthesizeDiagnosis(config.question, dataSources);
  
  console.error(`🚨 Found ${issues.length} issues`);
  issues.forEach((issue, i) => {
    console.error(`   ${i + 1}. [${issue.category}] ${issue.detail}`);
  });
  
  // Generate recommendations
  const recommendations = generateRecommendations(issues, clientConfig);
  
  // Format output
  if (config.output === 'markdown') {
    const report = formatMarkdownReport(clientName, config.question, issues, recommendations, dataSources);
    console.log(report);
  } else if (config.output === 'json') {
    console.log(JSON.stringify({
      client: clientName,
      question: config.question,
      timestamp: new Date().toISOString(),
      issues,
      recommendations,
      dataSources: Object.fromEntries(
        Object.entries(dataSources).map(([k, v]) => [k, v.success ? v.data : { error: v.error }])
      )
    }, null, 2));
  }
}

// Run
async function main() {
  const config = parseArgs();
  try {
    await runDiagnostic(config);
  } catch (e) {
    console.error('Error:', e.message);
    process.exit(1);
  }
}

main();
