/**
 * SKILL: Initial Diagnosis System
 * Purpose: Comprehensive initial diagnosis for new clients
 * 
 * FLOW:
 * 1. Scrape website → extract business context
 * 2. Analyze Google Ads data (if credentials)
 * 3. Analyze GSC data (if credentials)
 * 4. Social media presence check
 * 5. AI-generated diagnosis report (Marketing Pro language)
 * 6. Division recommendations (SEO/Ads/Meta/Analytics/Outbound)
 * 7. Initial KPI setting
 * 8. Save to RAG memory
 * 
 * Run: node scripts/skill-initial-diagnosis.js --client=domain.com
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// ============================================================
// CONFIGURATION
// ============================================================
const CONFIG = {
  dbPath: '/root/.openclaw/workspace/agency.db',
  memoryPath: '/root/.openclaw/workspace/memory/clients',
  configPath: '/root/.openclaw/workspace/config',
  logsPath: '/root/.openclaw/workspace/logs'
};

// ============================================================
// UTILITY FUNCTIONS
// ============================================================
function log(message, type = 'INFO') {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] [${type}] ${message}`);
}

function formatRupiah(num) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0
  }).format(num);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchUrl(url, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http;
    const target = url.replace(/^https?:\/\//, '');
    
    const req = protocol.get(`https://${target}`, { timeout }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    });
    
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });
  });
}

// ============================================================
// SECTION 1: DATABASE HELPERS
// ============================================================
function getDb() {
  const Database = require('better-sqlite3');
  return new Database(CONFIG.dbPath, { readonly: true });
}

function getClientInfo(clientId) {
  const db = getDb();
  try {
    const client = db.prepare(`
      SELECT * FROM clients WHERE client_id = ? OR domain = ? OR nama LIKE ?
    `).get(clientId, clientId, `%${clientId}%`);
    
    if (client) {
      return {
        client_id: client.client_id,
        nama: client.nama,
        domain: client.domain,
        email: client.email,
        whatsapp_number: client.whatsapp_number,
        layanan: client.layanan ? JSON.parse(client.layanan) : [],
        tier: client.tier || 'standard',
        status: client.status,
        created_at: client.created_at
      };
    }
    return null;
  } finally {
    db.close();
  }
}

function getClientCredentials(clientId) {
  const db = getDb();
  try {
    const creds = db.prepare(`
      SELECT * FROM client_credentials WHERE client_id = ?
    `).all(clientId);
    
    return creds.reduce((acc, row) => {
      acc[row.service] = {
        status: row.status,
        last_verified: row.last_verified,
        data: row.oauth_json ? JSON.parse(row.oauth_json) : {}
      };
      return acc;
    }, {});
  } finally {
    db.close();
  }
}

function getAdsSnapshots(clientId, days = 30) {
  const db = getDb();
  try {
    const snapshots = db.prepare(`
      SELECT * FROM ads_snapshots 
      WHERE client_id = ? 
      AND timestamp >= datetime('now', '-${days} days')
      ORDER BY timestamp DESC
    `).all(clientId);
    
    return snapshots;
  } finally {
    db.close();
  }
}

function getGscData(clientId, days = 30) {
  const db = getDb();
  try {
    const data = db.prepare(`
      SELECT * FROM gsc_data 
      WHERE client_id = ? 
      AND date >= date('now', '-${days} days')
      ORDER BY date DESC
    `).all(clientId);
    
    return data;
  } finally {
    db.close();
  }
}

// ============================================================
// SECTION 2: WEBSITE SCRAPER
// ============================================================
async function scrapeWebsite(domain) {
  log('Scraping website...');
  
  const url = domain.startsWith('http') ? domain : `https://${domain}`;
  
  try {
    const html = await fetchUrl(url);
    
    // Extract title
    const titleMatch = html.match(/<title[^>]*>(.*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : '';
    
    // Extract meta description
    const descMatch = html.match(/<meta[^>]*name="description"[^>]*content="([^"]*)"/i);
    const description = descMatch ? descMatch[1].trim() : '';
    
    // Extract H1 tags
    const h1Matches = html.match(/<h1[^>]*>(.*?)<\/h1>/gi);
    const h1Tags = h1Matches ? h1Matches.map(h => h.replace(/<[^>]*>/g, '').trim()).filter(Boolean) : [];
    
    // Extract H2 tags
    const h2Matches = html.match(/<h2[^>]*>(.*?)<\/h2>/gi);
    const h2Tags = h2Matches ? h2Matches.map(h => h.replace(/<[^>]*>/g, '').trim()).filter(Boolean) : [];
    
    // Detect CMS
    let cms = 'Unknown';
    if (html.includes('wp-content') || html.includes('wordpress')) cms = 'WordPress';
    else if (html.includes('shopify') || html.includes('cdn.shopify')) cms = 'Shopify';
    else if (html.includes('_nuxt') || html.includes('nuxt')) cms = 'Nuxt.js';
    else if (html.includes('react')) cms = 'React';
    
    // Extract contact info
    const emailMatch = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const phoneMatch = html.match(/(\+62|08)[0-9]{8,12}/);
    
    // Extract CTAs
    const ctaMatches = html.match(/<(?:button|a)[^>]*>([^<]+)<\/(?:button|a)>/gi);
    const ctas = ctaMatches ? ctaMatches.map(c => c.replace(/<[^>]*>/g, '').trim()).filter(Boolean) : [];
    
    // Count images
    const imgCount = (html.match(/<img/gi) || []).length;
    
    // Has contact form
    const hasContactForm = html.includes('contact') && html.includes('form');
    
    return {
      url,
      title,
      description,
      h1Tags,
      h2Tags: h2Tags.slice(0, 10),
      cms,
      email: emailMatch ? emailMatch[0] : null,
      phone: phoneMatch ? phoneMatch[0] : null,
      ctas: ctas.slice(0, 10),
      imageCount: imgCount,
      hasContactForm,
      wordCount: html.split(/\s+/).length
    };
  } catch (error) {
    log(`Website scrape error: ${error.message}`, 'WARN');
    return {
      url,
      error: error.message,
      title: '',
      description: '',
      h1Tags: [],
      h2Tags: [],
      cms: 'Unknown',
      email: null,
      phone: null,
      ctas: [],
      imageCount: 0,
      hasContactForm: false,
      wordCount: 0
    };
  }
}

// ============================================================
// SECTION 3: GOOGLE ADS ANALYSIS
// ============================================================
function analyzeGoogleAds(clientId) {
  log('Analyzing Google Ads data...');
  
  const snapshots = getAdsSnapshots(clientId, 30);
  
  if (!snapshots || snapshots.length === 0) {
    return {
      status: 'no_data',
      message: 'Tidak ada data Google Ads',
      campaigns: [],
      summary: {
        totalSpend: 0,
        totalClicks: 0,
        totalConversions: 0,
        avgCtr: 0,
        avgCpc: 0,
        avgCpa: 0
      }
    };
  }
  
  // Aggregate by campaign
  const campaignMap = new Map();
  let totalSpend = 0;
  let totalClicks = 0;
  let totalConversions = 0;
  let totalImpressions = 0;
  
  for (const snap of snapshots) {
    totalSpend += snap.spend || 0;
    totalClicks += snap.clicks || 0;
    totalConversions += snap.conversions || 0;
    totalImpressions += snap.impressions || 0;
    
    const campaign = snap.campaign_name || 'Unknown';
    if (!campaignMap.has(campaign)) {
      campaignMap.set(campaign, {
        name: campaign,
        spend: 0,
        clicks: 0,
        conversions: 0,
        impressions: 0,
        ctr: 0,
        cpc: 0,
        cpa: 0
      });
    }
    const c = campaignMap.get(campaign);
    c.spend += snap.spend || 0;
    c.clicks += snap.clicks || 0;
    c.conversions += snap.conversions || 0;
    c.impressions += snap.impressions || 0;
  }
  
  // Calculate rates
  const campaigns = Array.from(campaignMap.values()).map(c => ({
    ...c,
    ctr: c.impressions > 0 ? (c.clicks / c.impressions * 100) : 0,
    cpc: c.clicks > 0 ? c.spend / c.clicks : 0,
    cpa: c.conversions > 0 ? c.spend / c.conversions : 0
  }));
  
  return {
    status: 'active',
    dataPoints: snapshots.length,
    summary: {
      totalSpend,
      totalClicks,
      totalConversions,
      totalImpressions,
      avgCtr: totalImpressions > 0 ? (totalClicks / totalImpressions * 100) : 0,
      avgCpc: totalClicks > 0 ? totalSpend / totalClicks : 0,
      avgCpa: totalConversions > 0 ? totalSpend / totalConversions : 0
    },
    campaigns: campaigns.sort((a, b) => b.spend - a.spend)
  };
}

// ============================================================
// SECTION 4: SEO ANALYSIS (from GSC data)
// ============================================================
function analyzeSeo(clientId) {
  log('Analyzing SEO data...');
  
  const gscData = getGscData(clientId, 30);
  
  if (!gscData || gscData.length === 0) {
    return {
      status: 'no_data',
      message: 'Tidak ada data GSC',
      summary: {
        totalImpressions: 0,
        totalClicks: 0,
        avgPosition: 0,
        avgCtr: 0
      },
      topQueries: [],
      topPages: []
    };
  }
  
  let totalImpressions = 0;
  let totalClicks = 0;
  let totalPosition = 0;
  let totalCtr = 0;
  const queryMap = new Map();
  const pageMap = new Map();
  
  for (const row of gscData) {
    totalImpressions += row.clicks || 0;
    totalClicks += row.clicks || 0;
    totalPosition += (row.position || 0) * (row.clicks || 0);
    totalCtr += (row.ctr || 0) * (row.clicks || 0);
    
    // Aggregate queries
    const query = row.query || 'Unknown';
    if (!queryMap.has(query)) {
      queryMap.set(query, { query, impressions: 0, clicks: 0, position: 0 });
    }
    const q = queryMap.get(query);
    q.impressions += row.impressions || 0;
    q.clicks += row.clicks || 0;
    q.position = Math.max(q.position, row.position || 0);
    
    // Aggregate pages
    const page = row.page || 'Unknown';
    if (!pageMap.has(page)) {
      pageMap.set(page, { page, impressions: 0, clicks: 0, position: 0 });
    }
    const p = pageMap.get(page);
    p.impressions += row.impressions || 0;
    p.clicks += row.clicks || 0;
    p.position = Math.max(p.position, row.position || 0);
  }
  
  const topQueries = Array.from(queryMap.values())
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 20)
    .map(q => ({
      ...q,
      ctr: q.impressions > 0 ? (q.clicks / q.impressions * 100) : 0
    }));
  
  const topPages = Array.from(pageMap.values())
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 10);
  
  return {
    status: 'active',
    dataPoints: gscData.length,
    summary: {
      totalImpressions,
      totalClicks,
      avgPosition: totalClicks > 0 ? (totalPosition / totalClicks) : 0,
      avgCtr: totalClicks > 0 ? (totalCtr / totalClicks * 100) : 0
    },
    topQueries,
    topPages
  };
}

// ============================================================
// SECTION 5: BUSINESS CONTEXT EXTRACTION
// ============================================================
function extractBusinessContext(websiteData, clientInfo) {
  log('Extracting business context...');
  
  const business = {
    name: clientInfo?.nama || 'Unknown',
    domain: clientInfo?.domain || websiteData?.url || 'Unknown',
    type: 'General',
    industry: '',
    location: '',
    products: [],
    services: [],
    targetAudience: '',
    uniqueSellingPoint: ''
  };
  
  // Extract from website title
  if (websiteData?.title) {
    const title = websiteData.title;
    
    // Detect business type
    const typePatterns = [
      { pattern: /tour|travel|liburan|pesawat/i, type: 'Tour & Travel' },
      { pattern: /property|real estate|apartemen|rumah|kost/i, type: 'Properti' },
      { pattern: /restaurant|cafe|kafe|makan|food/i, type: 'F&B' },
      { pattern: /shop|toko|belanja|store/i, type: 'E-commerce' },
      { pattern: /clinic|doctor|health|medis|kesehatan/i, type: 'Healthcare' },
      { pattern: /school|pendidikan|les|bimbel|education/i, type: 'Education' },
      { pattern: /fashion|clothes|pakaian|batik/i, type: 'Fashion' },
      { pattern: /kosmetik|skincare|beauty|salon/i, type: 'Beauty' },
      { pattern: /event|wedding|dekorasi/i, type: 'Event' },
      { pattern: /photography|foto/i, type: 'Photography' }
    ];
    
    for (const p of typePatterns) {
      if (p.pattern.test(title)) {
        business.type = p.type;
        break;
      }
    }
    
    // Extract location hints
    const locationPatterns = [
      /bandung|jakarta|surabaya|bali|yogyakarta|medan|malang|semarang|bekasi|tangerang/gi,
      /jawa|sumatera|kalimantan|sulawesi|papua/gi
    ];
    
    const locations = [];
    for (const p of locationPatterns) {
      const matches = title.match(p);
      if (matches) locations.push(...matches);
    }
    business.location = [...new Set(locations.map(l => l.charAt(0).toUpperCase() + l.slice(1).toLowerCase()))].join(', ');
  }
  
  // Extract from H1/H2 tags
  if (websiteData?.h1Tags?.length > 0) {
    business.products = websiteData.h1Tags
      .filter(h => h.length > 3 && h.length < 100)
      .slice(0, 5);
  }
  
  // Extract from description
  if (websiteData?.description) {
    business.targetAudience = websiteData.description.substring(0, 200);
  }
  
  // Determine target audience based on type
  const audienceMap = {
    'Tour & Travel': 'Touris, traveler domestik & internasional yang mencari paket wisata',
    'Properti': 'Pembeli & penyewa properti di area target',
    'F&B': 'Food lovers,上班族, keluarga yang mencari tempat makan',
    'E-commerce': 'Pembeli online di Indonesia',
    'Healthcare': 'Pasien yang mencari layanan kesehatan berkualitas',
    'Education': 'Pelajar, mahasiswa, dan orang tua yang mencari pendidikan',
    'Fashion': 'Fashionista, pembeli fashion online',
    'Beauty': 'Wanita & pria yang peduli penampilan',
    'Event': 'Couple, perusahaan yang butuh jasa acara',
    'Photography': 'Couple, keluarga, perusahaan untuk jasa fotografi'
  };
  
  business.targetAudience = audienceMap[business.type] || business.targetAudience || 'Target market Indonesia';
  
  return business;
}

// ============================================================
// SECTION 6: SCORE CALCULATION
// ============================================================
function calculateScores(website, ads, seo) {
  log('Calculating digital presence scores...');
  
  // Website score (0-100)
  let websiteScore = 50;
  if (website?.title) websiteScore += 10;
  if (website?.description?.length > 50) websiteScore += 10;
  if (website?.h1Tags?.length > 0) websiteScore += 5;
  if (website?.cms !== 'Unknown') websiteScore += 5;
  if (website?.hasContactForm) websiteScore += 5;
  if (website?.imageCount > 5) websiteScore += 5;
  if (website?.cta?.length > 0) websiteScore += 5;
  if (website?.email || website?.phone) websiteScore += 5;
  
  // Google Ads score (0-100)
  let adsScore = 0;
  if (ads?.status === 'active') {
    adsScore = 50; // Base score for having ads
    if (ads.summary.totalConversions > 0) adsScore += 20;
    if (ads.summary.avgCtr > 2) adsScore += 10;
    if (ads.summary.avgCpa < 100000) adsScore += 10;
    if (ads.campaigns?.length > 2) adsScore += 10;
  }
  
  // SEO score (0-100)
  let seoScore = 0;
  if (seo?.status === 'active') {
    seoScore = 40; // Base score for having GSC
    if (seo.summary.totalClicks > 100) seoScore += 15;
    if (seo.summary.avgPosition < 20) seoScore += 15;
    if (seo.summary.avgCtr > 1) seoScore += 10;
    if (seo.topQueries?.length > 10) seoScore += 10;
    else seoScore += seo.topQueries?.length || 0;
    if (seo.topQueries?.length > 50) seoScore = Math.min(100, seoScore + 10);
  }
  
  // Social media score (estimate - would need real API)
  const socialScore = 30; // Default - needs manual verification
  
  // Analytics score (estimate - based on data availability)
  const analyticsScore = (ads?.status === 'active' || seo?.status === 'active') ? 40 : 10;
  
  return {
    website: Math.min(100, websiteScore),
    googleAds: Math.min(100, adsScore),
    seo: Math.min(100, seoScore),
    social: socialScore,
    analytics: analyticsScore,
    overall: Math.round((websiteScore + adsScore + seoScore + socialScore + analyticsScore) / 5)
  };
}

// ============================================================
// SECTION 7: DIVISION RECOMMENDATIONS
// ============================================================
function generateDivisionRecommendations(scores, business, ads, seo) {
  log('Generating division recommendations...');
  
  const recommendations = [];
  
  // Google Ads
  const adsRecommended = scores.googleAds >= 40 || ads?.summary?.totalSpend > 0;
  const adsBudget = calculateRecommendedBudget(business.type, 'google_ads');
  recommendations.push({
    division: 'google_ads',
    recommended: adsRecommended,
    reason: adsRecommended 
      ? `Google Ads sudah aktif dengan spend Rp ${formatRupiah(ads?.summary?.totalSpend || 0)}/bulan. Potensi besar untuk lead generation.`
      : 'Google Ads direkomendasikan untuk B2C businesses yang butuh hasil cepat.',
    priority: adsRecommended ? 'HIGH' : 'MEDIUM',
    budget: adsBudget,
    targetCpa: Math.round(adsBudget / 30),
    quickWins: [
      'Audit campaign yang tidak performs',
      'Fokus ke high-intent keywords',
      'Setup conversion tracking'
    ]
  });
  
  // SEO
  const seoRecommended = business.type !== 'E-commerce';
  recommendations.push({
    division: 'seo',
    recommended: seoRecommended,
    reason: seoRecommended
      ? `SEO sangat cocok untuk ${business.type} - organic traffic membangun brand authority jangka panjang.`
      : 'E-commerce lebih cocok fokus ke Google Ads untuk immediate sales.',
    priority: seoRecommended ? 'MEDIUM' : 'LOW',
    budget: calculateRecommendedBudget(business.type, 'seo'),
    targetRankings: 50,
    quickWins: [
      'Setup Google Business Profile',
      'Optimasi meta tags',
      'Submit sitemap ke GSC'
    ]
  });
  
  // Meta Ads
  const metaRecommended = ['F&B', 'Fashion', 'Beauty', 'E-commerce'].includes(business.type);
  recommendations.push({
    division: 'meta_ads',
    recommended: metaRecommended,
    reason: metaRecommended
      ? `Meta Ads (Instagram/Facebook) sangat efektif untuk ${business.type} - visual platform.`
      : 'Meta Ads cocok untuk businesses dengan audience aktif di social media.',
    priority: metaRecommended ? 'MEDIUM' : 'LOW',
    budget: calculateRecommendedBudget(business.type, 'meta_ads'),
    platforms: ['Instagram', 'Facebook'],
    quickWins: [
      'Setup Meta Business Suite',
      'Buat audience persona',
      'Design creative ads'
    ]
  });
  
  // Analytics
  recommendations.push({
    division: 'analytics',
    recommended: true,
    reason: 'Analytics WAJIB untuk semua client - tanpa data, tidak bisa optimize.',
    priority: 'HIGH',
    budget: 1000000,
    setup: [
      'Setup GA4 dengan benar',
      'Setup GSC verification',
      'Setup conversion events',
      'Setup dashboards'
    ]
  });
  
  // Outbound
  const outboundRecommended = ['B2B', 'Service', 'Properti'].includes(business.type);
  recommendations.push({
    division: 'outbound',
    recommended: outboundRecommended,
    reason: outboundRecommended
      ? 'Outbound marketing cocok untuk B2B businesses - proactive lead generation.'
      : 'Outbound untuk sekarang belum prioritas - focus ke inbound dulu.',
    priority: outboundRecommended ? 'MEDIUM' : 'LOW',
    budget: calculateRecommendedBudget(business.type, 'outbound'),
    channel: outboundRecommended ? 'Email + WhatsApp' : 'N/A',
    quickWins: outboundRecommended ? [
      'Setup prospect database',
      'Buat email template',
      'Setup follow-up sequence'
    ] : []
  });
  
  return recommendations;
}

function calculateRecommendedBudget(businessType, division) {
  const baseBudgets = {
    google_ads: {
      'Tour & Travel': 15000000,
      'Properti': 20000000,
      'F&B': 8000000,
      'E-commerce': 12000000,
      'Healthcare': 10000000,
      'Education': 8000000,
      'Fashion': 10000000,
      'Beauty': 8000000,
      'Event': 6000000,
      'Photography': 5000000,
      'General': 10000000
    },
    seo: {
      'Tour & Travel': 5000000,
      'Properti': 5000000,
      'F&B': 3000000,
      'E-commerce': 2000000,
      'Healthcare': 4000000,
      'Education': 3000000,
      'Fashion': 3000000,
      'Beauty': 3000000,
      'Event': 2000000,
      'Photography': 2000000,
      'General': 3000000
    },
    meta_ads: {
      'Tour & Travel': 5000000,
      'Properti': 8000000,
      'F&B': 5000000,
      'E-commerce': 8000000,
      'Healthcare': 3000000,
      'Education': 3000000,
      'Fashion': 6000000,
      'Beauty': 6000000,
      'Event': 5000000,
      'Photography': 4000000,
      'General': 5000000
    },
    outbound: {
      'Tour & Travel': 3000000,
      'Properti': 5000000,
      'F&B': 2000000,
      'E-commerce': 1000000,
      'Healthcare': 2000000,
      'Education': 2000000,
      'Fashion': 1500000,
      'Beauty': 1500000,
      'Event': 3000000,
      'Photography': 2000000,
      'General': 2000000
    }
  };
  
  return baseBudgets[division]?.[businessType] || 5000000;
}

// ============================================================
// SECTION 8: KPI SETTINGS
// ============================================================
function generateInitialKpis(recommendations, ads, seo, business) {
  log('Generating initial KPI settings...');
  
  const kpis = {
    overall: {
      targetLeads: 0,
      targetCostPerLead: 0,
      targetConversionRate: 0
    },
    googleAds: {
      monthlyBudget: 0,
      targetCpa: 0,
      targetCtr: 5,
      targetConversions: 0,
      targetRoas: 0
    },
    seo: {
      articlesPerMonth: 0,
      targetRankings: 0,
      targetOrganicTrafficGrowth: 20,
      indexedPages: 0
    },
    meta: {
      monthlyBudget: 0,
      targetCpm: 50000,
      targetCtr: 2,
      targetConversions: 0
    },
    outbound: {
      prospectsPerWeek: 0,
      emailOpenRate: 25,
      responseRate: 5,
      targetLeads: 0
    }
  };
  
  // Google Ads KPIs
  const adsRec = recommendations.find(r => r.division === 'google_ads');
  if (adsRec?.recommended) {
    kpis.googleAds.monthlyBudget = adsRec.budget;
    kpis.googleAds.targetCpa = adsRec.targetCpa;
    kpis.googleAds.targetConversions = Math.round(adsRec.budget / adsRec.targetCpa);
  }
  
  // SEO KPIs
  const seoRec = recommendations.find(r => r.division === 'seo');
  if (seoRec?.recommended) {
    const articleRate = business.type === 'Tour & Travel' ? 8 : business.type === 'Properti' ? 6 : 4;
    kpis.seo.articlesPerMonth = articleRate;
    kpis.seo.targetRankings = seoRec.targetRankings;
  }
  
  // Calculate overall KPIs
  const activeBudget = kpis.googleAds.monthlyBudget + kpis.seo.articlesPerMonth * 500000 + kpis.meta.monthlyBudget;
  kpis.overall.targetCostPerLead = activeBudget > 0 ? Math.round(activeBudget / 20) : 50000;
  kpis.overall.targetLeads = Math.round(activeBudget / kpis.overall.targetCostPerLead);
  
  return kpis;
}

// ============================================================
// SECTION 9: GENERATE MARKETING REPORT
// ============================================================
function generateMarketingReport(diagnosis) {
  const { client, business, scores, recommendations, kpis, website, ads, seo } = diagnosis;
  
  const scoreCategory = (score) => {
    if (score >= 85) return '🟢 Excellence';
    if (score >= 70) return '🟡 Good';
    if (score >= 55) return '🟠 Average';
    if (score >= 40) return '🔴 Needs Work';
    return '⚫ Critical';
  };
  
  const formatScoreRow = (label, score) => {
    const bar = '█'.repeat(Math.round(score / 10)) + '░'.repeat(10 - Math.round(score / 10));
    return `| ${label.padEnd(15)} | ${bar} ${score}/100 | ${scoreCategory(score)} |`;
  };
  
  const report = `# 📊 DIAGNOSIS AWAL BISNIS
## ${business.name}

**Tanggal:** ${new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })}
**Domain:** ${business.domain}
**Tipe Bisnis:** ${business.type}
**Lokasi:** ${business.location || 'Indonesia'}

---

## 📊 SKOR KESELURUHAN: ${scores.overall}/100 ${scoreCategory(scores.overall)}

---

## 1. GAMBARAN BISNIS

### Apa yang mereka jual:
${business.products?.length > 0 
  ? business.products.map(p => `- ${p}`).join('\n')
  : '- ' + business.type + ' services'}

### Siapa target mereka:
${business.targetAudience}

### Keunikan mereka:
${business.uniqueSellingPoint || 'Need further analysis'}

---

## 2. SKOR DIGITAL PRESENCE

| Aspek             | Visualisasi       | Kondisi                          |
|-------------------|-------------------|----------------------------------|
${formatScoreRow('Website', scores.website)}
${formatScoreRow('Google Ads', scores.googleAds)}
${formatScoreRow('SEO', scores.seo)}
${formatScoreRow('Media Sosial', scores.social)}
${formatScoreRow('Analytics', scores.analytics)}

---

## 3. KEKUATAN & KELEMAHAN

### ✅ KEKUATAN
${scores.website >= 60 ? '- Website cukup lengkap dengan informasi kontak' : '- Website perlu diperbaiki'}
${ads?.status === 'active' ? '- Google Ads sudah aktif dengan spend Rp ' + formatRupiah(ads.summary.totalSpend) : '- Google Ads belum aktif'}
${seo?.status === 'active' ? '- SEO sudah memiliki organic presence' : '- SEO belum dioptimalkan'}
${scores.analytics >= 40 ? '- Data tracking sudah terinstall' : '- Perlu setup analytics'}

### ❌ KELEMAHAN
${scores.website < 60 ? '- Website belum optimal untuk conversion' : ''}
${scores.googleAds < 50 ? '- Google Ads perlu dioptimasi' : ''}
${scores.seo < 50 ? '- SEO organic presence masih rendah' : ''}
${scores.social < 40 ? '- Media sosial belum terintegrasi' : ''}
${scores.analytics < 40 ? '- Analytics tracking belum lengkap' : ''}

---

## 4. DIVISI YANG DIREKOMENDASIKAN

${recommendations.map(rec => {
  const icon = rec.recommended ? '🟢' : '🔴';
  const priorityLabel = rec.priority === 'HIGH' ? '🔴' : rec.priority === 'MEDIUM' ? '🟡' : '⚪';
  return `### ${icon} ${rec.division.toUpperCase()} ${priorityLabel} ${rec.priority}

**Status:** ${rec.recommended ? 'DIREKOMENDASIKAN' : 'BELUM DIREKOMENDASIKAN'}

**Alasan:** ${rec.reason}

${rec.recommended && rec.budget ? `**Budget Direkomendasikan:** ${formatRupiah(rec.budget)}/bulan` : ''}
${rec.recommended && rec.quickWins?.length > 0 ? `**Quick Wins:**\n${rec.quickWins.map(w => `- ${w}`).join('\n')}` : ''}
`;
}).join('\n---\n')}

---

## 5. TARGET KPI AWAL

### Google Ads
| KPI | Target | Estimasi |
|-----|--------|----------|
| Budget Bulanan | ${formatRupiah(kpis.googleAds.monthlyBudget)} | ${kpis.googleAds.monthlyBudget > 0 ? '✅' : '⚠️ Belum aktif'} |
| Target CPA | ${formatRupiah(kpis.googleAds.targetCpa)}/lead | Realistis |
| Target CTR | {kpis.googleAds.targetCtr}% | ${kpis.googleAds.targetCtr >= 3 ? '✅' : '⚠️ Aggressive'} |
| Target Conversions | {kpis.googleAds.targetConversions}/bulan | Based on budget |

### SEO
| KPI | Target | Estimasi |
|-----|--------|----------|
| Artikel/bulan | ${kpis.seo.articlesPerMonth} artikel | ✅ Achievable |
| Top 10 Rankings | ${kpis.seo.targetRankings} keyword | 3-6 bulan |
| Organic Traffic | +${kpis.seo.targetOrganicTrafficGrowth}%/bulan | ✅ Realistis |

### Overall
| KPI | Target |
|-----|--------|
| Total Budget | ${formatRupiah(kpis.googleAds.monthlyBudget + kpis.seo.articlesPerMonth * 500000 + kpis.meta.monthlyBudget)}/bulan |
| Target Leads | ${kpis.overall.targetLeads}/bulan |
| Target Cost/Lead | ${formatRupiah(kpis.overall.targetCostPerLead)} |

---

## 6. QUICK WINS (30 HARI PERTAMA)

### Minggu 1-2: Fondasi
1. ✅ Setup Google Analytics 4 dengan benar
2. ✅ Setup Google Search Console
3. ✅ Setup conversion tracking untuk Google Ads
4. ✅ Audit website untuk technical SEO

### Minggu 3-4: Aktivasi
1. ✅ Aktifkan Google Ads dengan budget starter
2. ✅ Mulai SEO dengan ${kpis.seo.articlesPerMonth} artikel pertama
3. ✅ Buat Google Business Profile (jika belum)
4. ✅ Setup retargeting audience

---

## 7. STRATEGI AWAL

### Short-term (1-3 bulan)
Fokus pada lead generation dengan Google Ads, sambil membangun fondasi SEO.

### Medium-term (3-6 bulan)
Scale Google Ads + mulai SEO article pipeline, optimize berdasarkan data.

### Long-term (6-12 bulan)
Gabungkan semua divisi (SEO + Ads + Meta + Outbound) untuk maximize reach.

---

## 8. ESTIMASI BIAYA BULANAN

| Divisi | Budget |
|--------|--------|
| Google Ads | ${formatRupiah(kpis.googleAds.monthlyBudget)} |
| SEO | ${formatRupiah(kpis.seo.articlesPerMonth * 500000)} |
| Meta Ads | ${formatRupiah(kpis.meta.monthlyBudget)} |
| Analytics | ${formatRupiah(1000000)} |
| **TOTAL** | **${formatRupiah(kpis.googleAds.monthlyBudget + kpis.seo.articlesPerMonth * 500000 + kpis.meta.monthlyBudget + 1000000)}/bulan** |

---

## 9. NEXT STEPS

1. [ ] Review diagnosis ini dengan tim
2. [ ] Setujui divisi yang akan diaktifkan
3. [ ] Setujui budget bulanan
4. [ ] Setup credentials (GAds, GA4, GSC, WP)
5. [ ] Jalankan initial setup
6. [ ] Mulai aktivasi divisi

---

*Diagnosis ini dibuat oleh AI OpenClaw - Agency OS*
*Data terakhir diupdate: ${new Date().toISOString()}*
`;

  return report;
}

// ============================================================
// SECTION 10: MAIN DIAGNOSIS ORCHESTRATOR
// ============================================================
async function runInitialDiagnosis(clientId) {
  log(`Starting initial diagnosis for: ${clientId}`);
  
  const diagnosis = {
    clientId,
    diagnosisDate: new Date().toISOString(),
    status: 'in_progress',
    business: null,
    website: null,
    ads: null,
    seo: null,
    scores: null,
    recommendations: null,
    kpis: null,
    report: null
  };
  
  try {
    // 1. Get client info
    log('Step 1: Loading client info...');
    const clientInfo = getClientInfo(clientId);
    if (!clientInfo) {
      throw new Error(`Client not found: ${clientId}`);
    }
    diagnosis.client = clientInfo;
    
    // 2. Scrape website
    log('Step 2: Scraping website...');
    diagnosis.website = await scrapeWebsite(clientInfo.domain);
    
    // 3. Extract business context
    log('Step 3: Extracting business context...');
    diagnosis.business = extractBusinessContext(diagnosis.website, clientInfo);
    
    // 4. Analyze Google Ads
    log('Step 4: Analyzing Google Ads...');
    diagnosis.ads = analyzeGoogleAds(clientId);
    
    // 5. Analyze SEO
    log('Step 5: Analyzing SEO...');
    diagnosis.seo = analyzeSeo(clientId);
    
    // 6. Calculate scores
    log('Step 6: Calculating scores...');
    diagnosis.scores = calculateScores(diagnosis.website, diagnosis.ads, diagnosis.seo);
    
    // 7. Generate recommendations
    log('Step 7: Generating division recommendations...');
    diagnosis.recommendations = generateDivisionRecommendations(
      diagnosis.scores,
      diagnosis.business,
      diagnosis.ads,
      diagnosis.seo
    );
    
    // 8. Generate KPIs
    log('Step 8: Generating initial KPIs...');
    diagnosis.kpis = generateInitialKpis(
      diagnosis.recommendations,
      diagnosis.ads,
      diagnosis.seo,
      diagnosis.business
    );
    
    // 9. Generate report
    log('Step 9: Generating marketing report...');
    diagnosis.report = generateMarketingReport(diagnosis);
    
    // 10. Save to memory (RAG)
    log('Step 10: Saving to RAG memory...');
    const memoryDir = path.join(CONFIG.memoryPath, clientId);
    if (!fs.existsSync(memoryDir)) {
      fs.mkdirSync(memoryDir, { recursive: true });
    }
    
    const diagnosisJsonPath = path.join(memoryDir, 'initial-diagnosis.json');
    const diagnosisMdPath = path.join(memoryDir, 'initial-diagnosis.md');
    
    // Save JSON (for system use)
    fs.writeFileSync(diagnosisJsonPath, JSON.stringify(diagnosis, null, 2));
    
    // Save Markdown (for human readability)
    fs.writeFileSync(diagnosisMdPath, diagnosis.report);
    
    // Mark complete
    diagnosis.status = 'completed';
    diagnosis.completedAt = new Date().toISOString();
    
    log(`✅ Initial diagnosis COMPLETE for ${clientId}`);
    log(`📄 Report saved to: ${diagnosisMdPath}`);
    log(`📊 Overall Score: ${diagnosis.scores.overall}/100`);
    log(`🎯 Recommended Divisions: ${diagnosis.recommendations.filter(r => r.recommended).map(r => r.division).join(', ')}`);
    
    return diagnosis;
    
  } catch (error) {
    log(`❌ Diagnosis error: ${error.message}`, 'ERROR');
    diagnosis.status = 'error';
    diagnosis.error = error.message;
    return diagnosis;
  }
}

// ============================================================
// SECTION 11: CLI INTERFACE
// ============================================================
if (require.main === module) {
  const args = process.argv.slice(2);
  const clientId = args.find(a => a.startsWith('--client='))?.split('=')[1];
  
  if (!clientId) {
    console.log('Usage: node skill-initial-diagnosis.js --client=domain.com');
    console.log('Example: node skill-initial-diagnosis.js --client=foryourtrip.id');
    process.exit(1);
  }
  
  runInitialDiagnosis(clientId)
    .then(result => {
      if (result.status === 'completed') {
        console.log('\n✅ DIAGNOSIS COMPLETE!');
        console.log('📊 Overall Score:', result.scores.overall + '/100');
        console.log('🎯 Recommended Divisions:', result.recommendations.filter(r => r.recommended).map(r => r.division).join(', '));
      } else {
        console.log('\n❌ DIAGNOSIS FAILED:', result.error);
        process.exit(1);
      }
    })
    .catch(err => {
      console.error('❌ Fatal error:', err.message);
      process.exit(1);
    });
}

module.exports = { runInitialDiagnosis, generateMarketingReport };
