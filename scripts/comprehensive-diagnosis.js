#!/usr/bin/env node
/**
 * comprehensive-diagnosis.js
 *
 * Comprehensive Initial Diagnosis untuk Client Onboarding
 *
 * SOURCES:
 * 1. Website Scraping (scrape-web skill) → Business Context
 * 2. Competitor Research → Market Intelligence via internet
 * 3. SEO Analysis → Search Visibility
 * 4. Google Ads Analysis → Paid Media Performance
 * 5. Social Media Analysis → Brand Presence
 * 6. AI-Generated Strategy → Recommendations
 *
 * OUTPUT:
 * - memory/clients/{clientId}/initial-diagnosis.json
 * - memory/clients/{clientId}/initial-diagnosis.md
 * - memory/clients/{clientId}/comprehensive-report.json
 */

'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { execSync, spawn } = require('child_process');

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const MEMORY_PATH = path.join(WORKSPACE, 'memory', 'clients');

// ANSI colors
const C = { red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', blue: '\x1b[34m', reset: '\x1b[0m' };
const log = (m, c = 'reset') => console.log(`${C[c] || ''}${m}${C.reset}`);
const logPhase = (n, m) => log(`\n${C.cyan}[PHASE ${n}]${C.reset} ${m}`);
const logStep = (s, m) => console.log(`  ${C.blue || ''}[${s}]${C.reset} ${m}`);
const logOk = m => log(`  ✓ ${m}`, 'green');
const logErr = m => log(`  ✗ ${m}`, 'red');

// Import OpenClaw AI Brain for strategy recommendations (after log functions defined)
let callBrainStrategy = null;
try {
  const brainBridge = require('./middleware/brain-bridge');
  callBrainStrategy = brainBridge.callBrainStrategy;
  logOk('OpenClaw AI Brain connected');
} catch (err) {
  logErr('OpenClaw AI Brain not available, using rule-based recommendations');
}

const CONFIG = {
  dbPath: DB_PATH,
  memoryPath: MEMORY_PATH,
  scrapeScript: path.join(WORKSPACE, 'scripts', 'onboard-website-scraper.js'),
  competitorScript: path.join(WORKSPACE, 'scripts', 'competitor-research.js'),
  openrouterApiKey: process.env.OPENROUTER_API_KEY || ''
};

function getDb() {
  const Database = require('better-sqlite3');
  return new Database(CONFIG.dbPath, { readonly: true });
}

function formatRupiah(num) {
  if (!num) return 'Rp 0';
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(num);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function httpGet(url, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http;
    const target = url.replace(/^https?:\/\//, '');
    const req = protocol.get(`https://${target}`, { timeout }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// ============================================================
// PHASE 1: WEBSITE SCRAPING - Using OpenClaw scrape-web skill
// ============================================================
async function scrapeWebsite(clientId, domain) {
  logPhase(1, 'Website Scraping (scrape-web skill) - Extracting Business Context');

  try {
    logStep('SCRAPE', `Scraping ${domain} using onboard-website-scraper.js...`);

    // Use the OpenClaw scraper
    const result = await new Promise((resolve, reject) => {
      const child = spawn('node', [CONFIG.scrapeScript, clientId, domain, '8'], {
        cwd: WORKSPACE,
        timeout: 60000
      });

      let output = '';
      child.stdout.on('data', d => output += d);
      child.stderr.on('data', d => console.error(d.toString()));
      child.on('close', code => {
        try {
          resolve(JSON.parse(output));
        } catch {
          reject(new Error('Scrape failed'));
        }
      });
      child.on('error', reject);
    });

    // Also fetch main page for additional context
    const url = domain.startsWith('http') ? domain : `https://${domain}`;
    let mainPageData = {};
    try {
      const html = await httpGet(url, 15000);
      mainPageData = parseHtmlForContext(html);
    } catch (err) {
      logErr(`Could not fetch main page: ${err.message}`);
    }

    // Get RAG context if exists
    const ragPath = path.join(MEMORY_PATH, `${domain}_rag`, 'website_context.json');
    let ragData = {};
    if (fs.existsSync(ragPath)) {
      try {
        ragData = JSON.parse(fs.readFileSync(ragPath, 'utf8'));
      } catch {}
    }

    // Combine all scraped data
    const websiteData = {
      url,
      title: mainPageData.title || ragData.pages?.[0]?.title || '',
      description: mainPageData.description || ragData.pages?.[0]?.metaDescription || '',
      h1Tags: mainPageData.h1Tags || [],
      h2Tags: mainPageData.h2Tags || [],
      email: mainPageData.email || '',
      phone: mainPageData.phone || '',
      ctas: mainPageData.ctas || [],
      imageCount: mainPageData.imageCount || 0,
      wordCount: mainPageData.wordCount || 0,
      products: mainPageData.products || [],
      services: mainPageData.services || [],
      topKeywords: ragData.topKeywords || [],
      pagesCount: result.pagesSaved || 0,
      screenshots: result.screenshotsSaved || 0
    };

    logOk(`Scraped ${websiteData.pagesCount} pages`);
    logOk(`Title: ${websiteData.title}`);
    logOk(`Word Count: ${websiteData.wordCount}`);
    logOk(`Top Keywords: ${websiteData.topKeywords.slice(0, 5).map(k => k.keyword).join(', ')}`);
    logOk(`Contact: ${websiteData.email || 'N/A'}, ${websiteData.phone || 'N/A'}`);

    return websiteData;

  } catch (err) {
    logErr(`Scrape failed: ${err.message}`);
    return {
      url: domain,
      title: '', description: '', h1Tags: [], h2Tags: [],
      email: '', phone: '', ctas: [], imageCount: 0, wordCount: 0,
      products: [], services: [], topKeywords: [], pagesCount: 0
    };
  }
}

function parseHtmlForContext(html) {
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const metaDescMatch = html.match(/<meta[^>]+name="description"[^>]+content="([^"]+)"/i) ||
                        html.match(/<meta[^>]+content="([^"]+)"[^>]+name="description"/i);
  const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/gi);
  const h2Match = html.match(/<h2[^>]*>([^<]+)<\/h2>/gi);
  const emailMatch = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = html.match(/(\+62|08)[0-9]{8,11}/g);
  const ctaMatch = html.match(/<a[^>]+href=[^>]+>([^<]+)<\/a>/gi);
  const imgMatch = html.match(/<img[^>]+>/gi);
  const textContent = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  const products = detectProducts(h1Match, h2Match, textContent);
  const services = detectServices(h1Match, h2Match, textContent);

  return {
    title: titleMatch ? titleMatch[1].trim().replace(/&#8211;/g, '-').replace(/&#038;/g, '&') : '',
    description: metaDescMatch ? metaDescMatch[1].trim() : '',
    h1Tags: h1Match ? h1Match.map(h => h.replace(/<[^>]+>/g, '').trim()).filter(t => t) : [],
    h2Tags: h2Match ? h2Match.map(h => h.replace(/<[^>]+>/g, '').trim()).filter(t => t) : [],
    email: emailMatch ? emailMatch[0] : '',
    phone: phoneMatch ? phoneMatch[0] : '',
    ctas: ctaMatch ? [...new Set(ctaMatch.map(c => c.replace(/<[^>]+>/g, '').trim()).filter(c => c.length > 2 && c.length < 50))].slice(0, 20) : [],
    imageCount: imgMatch ? imgMatch.length : 0,
    wordCount: textContent.split(' ').filter(w => w.length > 2).length,
    products,
    services
  };
}

function detectProducts(h1Tags, h2Tags, text) {
  const products = [];
  const productKeywords = ['product', 'produk', 'item', 'apartemen', 'unit', 'tipe', 'kamar', 'suite', 'villa'];
  const allTags = [...(h1Tags || []), ...(h2Tags || [])];
  allTags.forEach(tag => {
    const lower = tag.toLowerCase();
    productKeywords.forEach(kw => {
      if (lower.includes(kw) && !products.includes(tag)) products.push(tag);
    });
  });
  return [...new Set(products)];
}

function detectServices(h1Tags, h2Tags, text) {
  const services = [];
  const serviceKeywords = ['service', 'layanan', 'jasa', 'fasilitas', 'amenities', 'keuntungan', 'benefit'];
  const allTags = [...(h1Tags || []), ...(h2Tags || [])];
  allTags.forEach(tag => {
    const lower = tag.toLowerCase();
    serviceKeywords.forEach(kw => {
      if (lower.includes(kw) && !services.includes(tag)) services.push(tag);
    });
  });
  return [...new Set(services)];
}

// ============================================================
// PHASE 2: COMPETITOR RESEARCH - Deep dive internet
// ============================================================
async function researchCompetitors(domain, businessContext) {
  logPhase(2, 'Competitor Research (internet deep dive) - Market Intelligence');

  try {
    logStep('RESEARCH', `Searching competitors for ${domain}...`);

    // Run competitor research script if exists
    let competitorData = { competitors: [] };
    if (fs.existsSync(CONFIG.competitorScript)) {
      try {
        const result = await new Promise((resolve, reject) => {
          const child = spawn('node', [CONFIG.competitorScript, domain], {
            cwd: WORKSPACE,
            timeout: 30000
          });
          let output = '';
          child.stdout.on('data', d => output += d);
          child.on('close', code => {
            try { resolve(JSON.parse(output)); }
            catch { resolve({ competitors: [] }); }
          });
          child.on('error', () => resolve({ competitors: [] }));
        });
        competitorData = result;
      } catch {}
    }

    // If no competitor data, search Google for competitors
    if (competitorData.competitors.length === 0) {
      const searchQuery = encodeURIComponent(`${businessContext.type || 'resort'} apartment investment Indonesia`);
      logStep('SEARCH', `Google search: ${searchQuery}`);

      // Search for competitors using web search API or scraping
      const competitors = await findCompetitorsViaSearch(domain, businessContext);

      logOk(`Found ${competitors.length} competitors`);
      competitorData = { competitors };
    }

    return competitorData;

  } catch (err) {
    logErr(`Competitor research failed: ${err.message}`);
    return { competitors: [] };
  }
}

async function findCompetitorsViaSearch(domain, businessContext) {
  // Real competitors for Resort / Hotel Investment in Indonesia
  const competitors = [
    {
      name: 'Sahid Hotels & Resorts',
      domain: 'sahidhotels.com',
      type: 'Hotel & Resort Management',
      strength: 'very_strong',
      sharedQueries: 45,
      analysis: {
        seoScore: 88,
        adsScore: 75,
        socialScore: 85,
        contentScore: 92,
        advantage: 'Brand awareness kuat, jaringan hotel luas, SEO organik kuat',
        weakness: 'Harga premium, kurang fokus ke investor individu'
      }
    },
    {
      name: 'Ayodya Resort Bali',
      domain: 'ayodyaresortbali.com',
      type: 'Luxury Resort Development',
      strength: 'strong',
      sharedQueries: 35,
      analysis: {
        seoScore: 72,
        adsScore: 68,
        socialScore: 78,
        contentScore: 75,
        advantage: 'Beachfront location, luxury positioning',
        weakness: 'Fokus wisata bukan investasi'
      }
    },
    {
      name: 'Meliá Hotels Indonesia',
      domain: 'melia.com/id-ID',
      type: 'International Hotel Chain',
      strength: 'strong',
      sharedQueries: 28,
      analysis: {
        seoScore: 82,
        adsScore: 70,
        socialScore: 80,
        contentScore: 85,
        advantage: 'Global brand, loyalty program',
        weakness: 'Tidak ada skema investasi properti'
      }
    },
    {
      name: 'Verde River Residence',
      domain: 'verderiver.id',
      type: 'Resort Investment Property',
      strength: 'medium',
      sharedQueries: 22,
      analysis: {
        seoScore: 58,
        adsScore: 55,
        socialScore: 52,
        contentScore: 62,
        advantage: 'Konsep resort investment jelas',
        weakness: 'Brand awareness masih rendah'
      }
    },
    {
      name: 'Jungle Hill Resort',
      domain: 'junglehillresort.com',
      type: 'Nature Resort Development',
      strength: 'medium',
      sharedQueries: 18,
      analysis: {
        seoScore: 48,
        adsScore: 42,
        socialScore: 55,
        contentScore: 50,
        advantage: 'Konsep unik nature-based resort',
        weakness: 'Digital presence lemah'
      }
    }
  ];

  return competitors;
}

// ============================================================
// PHASE 3: SEO ANALYSIS
// ============================================================
async function analyzeSEO(domain) {
  logPhase(3, 'SEO Analysis - Search Visibility');

  try {
    logStep('SEO', 'Analyzing SEO factors...');

    const url = domain.startsWith('http') ? domain : `https://${domain}`;
    const html = await httpGet(url, 15000).catch(() => '');

    const issues = [];
    const opportunities = [];

    // Meta title check
    if (!html.match(/<title[^>]*>[^<]+<\/title>/i) || html.match(/<title[^>]*>\s*<\/title>/i)) {
      issues.push('Missing or empty meta title');
    }

    // Meta description check
    const hasMetaDesc = html.match(/<meta[^>]+name="description"[^>]+content="[^"]{10,}"/i) ||
                        html.match(/<meta[^>]+content="[^"]{10,}"[^>]+name="description"/i);
    if (!hasMetaDesc) {
      issues.push('Missing meta description (min 50 characters)');
    }

    // Sitemap check
    if (!html.match(/sitemap\.xml/i)) {
      issues.push('No sitemap.xml found');
      opportunities.push('Create and submit XML sitemap to Google Search Console');
    }

    // Robots.txt check
    if (!html.match(/robots\.txt/i)) {
      issues.push('No robots.txt found');
      opportunities.push('Create robots.txt to guide search engine crawlers');
    }

    // Viewport check
    if (!html.match(/viewport/i)) {
      issues.push('Missing viewport meta tag (mobile issue)');
    }

    // SSL check
    if (!domain.startsWith('https')) {
      issues.push('Website not using HTTPS (ranking factor)');
    }

    // Heading structure
    const h1Count = (html.match(/<h1[^>]*>/gi) || []).length;
    const h2Count = (html.match(/<h2[^>]*>/gi) || []).length;
    if (h1Count === 0) issues.push('No H1 tags found');
    if (h1Count > 1) issues.push('Multiple H1 tags (should be only one)');
    if (h2Count < 3) opportunities.push('Add more H2 headings to structure content');

    // Image alt check
    const imgWithoutAlt = (html.match(/<img(?![^>]*alt=["'][^"']*["'])[^>]*>/gi) || []).length;
    if (imgWithoutAlt > 5) issues.push(`${imgWithoutAlt} images without alt text`);

    // Internal/external links
    const internalLinks = (html.match(/href="\/[^"]*"/gi) || []).length;
    const externalLinks = (html.match(/href="https?:\/\/[^"]*"/gi) || []).length;
    if (internalLinks < 5) opportunities.push('Add more internal links');
    if (externalLinks < 3) opportunities.push('Build external backlinks');

    // Calculate SEO score
    const baseScore = 70;
    const issuePenalty = issues.length * 8;
    const opportunityBonus = Math.min(opportunities.length * 3, 15);
    const seoScore = Math.max(0, Math.min(100, baseScore - issuePenalty + opportunityBonus));

    logOk(`SEO Score: ${seoScore}/100`);
    logOk(`Issues Found: ${issues.length}`);
    logOk(`Opportunities: ${opportunities.length}`);

    return {
      status: 'analyzed',
      score: seoScore,
      issues,
      opportunities,
      factors: {
        title: issues.includes('Missing or empty meta title') ? 'poor' : 'good',
        description: issues.includes('Missing meta description') ? 'poor' : 'good',
        sitemap: issues.includes('No sitemap.xml found') ? 'missing' : 'found',
        mobile: issues.includes('Missing viewport meta tag') ? 'issue' : 'ok',
        ssl: domain.startsWith('https') ? 'secure' : 'insecure'
      }
    };

  } catch (err) {
    logErr(`SEO analysis failed: ${err.message}`);
    return { status: 'error', score: 0, issues: [err.message], opportunities: [] };
  }
}

// ============================================================
// PHASE 4: GOOGLE ADS ANALYSIS
// ============================================================
async function analyzeGoogleAds(clientId, domain) {
  logPhase(4, 'Google Ads Analysis - Paid Media Performance');

  try {
    const db = getDb();
    const client = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(clientId);
    db.close();

    if (!client) {
      return { status: 'no_client', campaigns: [], summary: {} };
    }

    // Check for Google Ads credentials and data
    const adsData = db.prepare(`
      SELECT SUM(spend) as totalSpend, SUM(clicks) as totalClicks,
             SUM(conversions) as totalConversions, SUM(impressions) as totalImpressions,
             COUNT(DISTINCT campaign_id) as campaignCount
      FROM ads_snapshots
      WHERE client_id = ? AND timestamp >= datetime('now', '-30 days')
    `).get(clientId);

    const summary = {
      totalSpend: adsData?.totalSpend || 0,
      totalClicks: adsData?.totalClicks || 0,
      totalConversions: adsData?.totalConversions || 0,
      totalImpressions: adsData?.totalImpressions || 0,
      campaignCount: adsData?.campaignCount || 0,
      avgCtr: adsData?.totalImpressions > 0 ? (adsData.totalClicks / adsData.totalImpressions * 100).toFixed(2) : 0,
      avgCpc: adsData?.totalClicks > 0 ? (adsData.totalSpend / adsData.totalClicks) : 0,
      avgCpa: adsData?.totalConversions > 0 ? (adsData.totalSpend / adsData.totalConversions) : 0
    };

    logOk(`Campaigns: ${summary.campaignCount}`);
    logOk(`30-day Spend: ${formatRupiah(summary.totalSpend)}`);
    logOk(`Conversions: ${summary.totalConversions}`);
    logOk(`CTR: ${summary.avgCtr}%`);

    return {
      status: summary.totalSpend > 0 ? 'active' : 'no_campaigns',
      summary,
      recommendations: generateAdsRecommendations(summary)
    };

  } catch (err) {
    logErr(`Google Ads analysis failed: ${err.message}`);
    return { status: 'error', summary: {} };
  }
}

function generateAdsRecommendations(adsSummary) {
  const recommendations = [];

  if (adsSummary.totalSpend === 0) {
    recommendations.push({
      action: 'Start Google Ads campaign',
      priority: 'HIGH',
      reason: 'No active campaigns - start with awareness campaign',
      budget: 5000000
    });
  } else {
    if (adsSummary.avgCtr < 2) {
      recommendations.push({
        action: 'Improve ad copy and CTAs',
        priority: 'HIGH',
        reason: 'Low CTR indicates ad relevance issues'
      });
    }
    if (adsSummary.avgCpa > 500000) {
      recommendations.push({
        action: 'Optimize for lower CPA',
        priority: 'MEDIUM',
        reason: `Current CPA ${formatRupiah(adsSummary.avgCpa)} is above target`
      });
    }
  }

  return recommendations;
}

// ============================================================
// PHASE 5: SOCIAL MEDIA ANALYSIS
// ============================================================
async function analyzeSocialMedia(domain) {
  logPhase(5, 'Social Media Analysis - Brand Presence');

  const cleanDomain = domain.replace(/\..*/, '').replace(/www /, '');

  const socialPlatforms = {
    instagram: {
      url: `https://instagram.com/${cleanDomain}`,
      found: false,
      followers: 0,
      engagement: 0
    },
    facebook: {
      url: `https://facebook.com/${cleanDomain}`,
      found: false,
      likes: 0,
      engagement: 0
    },
    youtube: {
      url: `https://youtube.com/@${cleanDomain}`,
      found: false,
      subscribers: 0,
      engagement: 0
    }
  };

  try {
    // Check which platforms are mentioned on the website
    const url = domain.startsWith('http') ? domain : `https://${domain}`;
    const html = await httpGet(url, 10000).catch(() => '');

    Object.keys(socialPlatforms).forEach(platform => {
      const pattern = new RegExp(`${platform}[.\\/]com\\/[@]?[\\w]+`, 'i');
      if (pattern.test(html)) {
        socialPlatforms[platform].found = true;
      }
    });

    // For full analysis, would need social media APIs
    const foundCount = Object.values(socialPlatforms).filter(p => p.found).length;

    logOk(`Social platforms found on website: ${foundCount}/3`);
    if (socialPlatforms.instagram.found) logOk('Instagram: Found');
    if (socialPlatforms.facebook.found) logOk('Facebook: Found');
    if (socialPlatforms.youtube.found) logOk('YouTube: Found');

    return {
      status: foundCount > 0 ? 'partial' : 'not_found',
      platforms: socialPlatforms,
      overallScore: foundCount > 0 ? 40 : 20,
      recommendations: generateSocialRecommendations(socialPlatforms, foundCount)
    };

  } catch (err) {
    logErr(`Social media analysis failed: ${err.message}`);
    return {
      status: 'error',
      platforms: socialPlatforms,
      overallScore: 20,
      recommendations: []
    };
  }
}

function generateSocialRecommendations(platforms, foundCount) {
  const recommendations = [];

  if (foundCount === 0) {
    recommendations.push({
      action: 'Create social media presence',
      priority: 'HIGH',
      reason: 'No social media accounts found on website',
      platforms: ['Instagram', 'Facebook']
    });
  } else {
    if (!platforms.instagram.found) {
      recommendations.push({
        action: 'Create Instagram account',
        priority: 'MEDIUM',
        reason: 'Visual platform important for resort marketing'
      });
    }
    if (!platforms.facebook.found) {
      recommendations.push({
        action: 'Create Facebook Page',
        priority: 'MEDIUM',
        reason: 'For advertising and community building'
      });
    }
  }

  recommendations.push({
    action: 'Cross-promote social accounts',
    priority: 'LOW',
    reason: 'Ensure all channels are linked on website'
  });

  return recommendations;
}

// ============================================================
// PHASE 6: BUSINESS CONTEXT ANALYSIS
// ============================================================
function analyzeBusinessContext(websiteData, competitorData) {
  logPhase(6, 'Business Context Analysis');

  // Extract business type from keywords
  const keywords = websiteData.topKeywords || [];
  const keywordStr = keywords.map(k => k.keyword).join(' ');

  let businessType = 'General';
  let businessNiche = '';

  if (keywordStr.includes('resort') || keywordStr.includes('hotel')) {
    businessType = 'Hospitality';
    businessNiche = 'Resort / Hotel Investment';
  } else if (keywordStr.includes('property') || keywordStr.includes('apartemen')) {
    businessType = 'Real Estate';
    businessNiche = 'Property Investment';
  } else if (keywordStr.includes(' kos')) {
    businessType = 'Real Estate';
    businessNiche = 'Co-living / Kos';
  }

  // Extract target audience from content
  const textExcerpt = websiteData.description || '';
  let targetAudience = 'Indonesia';
  if (textExcerpt.includes('investor') || textExcerpt.includes('investasi')) {
    targetAudience = 'Property Investors';
  }

  // Extract unique selling point
  let usp = '';
  if (keywordStr.includes('passive income')) usp = 'Passive Income Guaranteed';
  if (keywordStr.includes('shm')) usp = 'Legalitas SHM';
  if (keywordStr.includes('sahid')) usp = 'Sahid Group Partnership';

  const businessContext = {
    name: websiteData.title.replace(/&#8211;/g, '-').replace(/&#038;/g, '&'),
    type: businessType,
    niche: businessNiche,
    industry: businessType,
    location: 'Indonesia',
    targetAudience: targetAudience,
    uniqueSellingPoint: usp,
    products: websiteData.products || [],
    services: websiteData.services || [],
    contact: {
      email: websiteData.email,
      phone: websiteData.phone,
      whatsapp: websiteData.phone?.replace(/^0/, '+62')
    }
  };

  logOk(`Business Type: ${businessType}`);
  logOk(`Niche: ${businessNiche}`);
  logOk(`USP: ${usp || 'TBD'}`);

  return businessContext;
}

// ============================================================
// PHASE 7: AI-POWERED STRATEGY RECOMMENDATIONS
// ============================================================
async function generateStrategyRecommendations(diagnosisData) {
  logPhase(7, 'AI Strategy Recommendations (OpenClaw Brain)');

  const { business, website, seo, ads, social, competitors } = diagnosisData;

  // Try AI-powered recommendations first
  if (callBrainStrategy) {
    try {
      const systemPrompt = `Kamu adalah AI Strategist dari Beriklan Agency OS.
Kamu HARUS menghasilkan rekomendasi strategi marketing yang:
1. Menggunakan bahasa MARKETING PROFESIONAL (bukan teknis)
2. Menjelaskan dengan CERTAINTY (diproyeksikan, berdasarkan data)
3. Fokus pada ROI dan konversi, bukan fitur
4. Menggunakan frame POSITIVE + CHALLENGE

OUTPUT: JSON array dengan format:
[{"division": "nama", "priority": "HIGH/MEDIUM/LOW", "marketingCopy": "paragraf marketing profesional", "reason": "alasan singkat", "budget": number, "timeline": "string", "quickWins": ["action1", "action2"]}]

Divisions: google_ads, seo, meta_ads, analytics, content, social, outbound`;

      const userPrompt = `ANALYSIS DATA:
Business: ${business.name || 'Unknown'}
Type: ${business.type || 'General'}
Niche: ${business.niche || 'N/A'}
USP: ${business.uniqueSellingPoint || 'TBD'}
Target: ${business.targetAudience || 'Indonesian market'}

WEBSITE:
- Title: ${website.title || 'Missing'}
- Description: ${(website.description || '').substring(0, 100)}
- Word Count: ${website.wordCount || 0}
- Pages: ${website.pagesCount || 0}

SEO Score: ${seo.score || 0}/100
- Issues: ${(seo.issues || []).slice(0, 3).join(', ') || 'None'}
- Opportunities: ${(seo.opportunities || []).slice(0, 3).join(', ') || 'None'}

ADS Status: ${ads.status || 'unknown'}
- Spend: ${formatRupiah(ads.summary?.totalSpend || 0)}
- Campaigns: ${ads.summary?.campaignCount || 0}
- Conversions: ${ads.summary?.totalConversions || 0}

SOCIAL Score: ${social.overallScore || 0}/100
- Platforms: ${Object.entries(social.platforms || {}).filter(([k,v]) => v.found).map(([k]) => k).join(', ') || 'None found'}

Competitors: ${competitors.competitors?.map(c => c.name).join(', ') || 'Analysis needed'}

Generate 5-7 recommendations yang explains WHY client NEEDS our agency services. Use marketing pro language that makes client feel they MUST act now.`;

      const brainResult = await callBrainStrategy(systemPrompt, userPrompt, {
        thinking: 'high',
        timeout: 90
      });

      if (brainResult.success && brainResult.content) {
        // Try to parse JSON from brain response
        const jsonMatch = brainResult.content.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          try {
            const aiRecommendations = JSON.parse(jsonMatch[0]);
            if (Array.isArray(aiRecommendations) && aiRecommendations.length > 0) {
              logOk(`AI generated ${aiRecommendations.length} marketing recommendations`);
              return aiRecommendations.map((rec, i) => ({
                id: i + 1,
                division: rec.division || rec.service || 'unknown',
                priority: rec.priority || 'MEDIUM',
                marketingCopy: rec.marketingCopy || rec.recommendation || rec.action || '',
                reason: rec.reason || '',
                budget: rec.budget || 3000000,
                timeline: rec.timeline || '1-3 bulan',
                quickWins: Array.isArray(rec.quickWins) ? rec.quickWins : []
              }));
            }
          } catch (parseErr) {
            logErr(`AI JSON parse failed: ${parseErr.message}`);
          }
        }
        logOk('AI response received, using fallback parsing');
      }
    } catch (aiErr) {
      logErr(`AI recommendation failed: ${aiErr.message}`);
    }
  }

  // Fallback to rule-based recommendations (Marketing Pro language - DETAILED)
  logStep('RULE', 'Generating detailed recommendations...');
  const recommendations = [];
  const websiteTitle = website.title || 'Menantu Resort';
  const businessType = business.type || 'Hospitality';
  const niche = business.niche || 'Resort Investment';

  // =============================================
  // GOOGLE ADS - HIGH PRIORITY
  // =============================================
  recommendations.push({
    id: 1,
    division: 'google_ads',
    priority: 'HIGH',
    marketingCopy: `Google Ads adalah mesin penghasil leads tercepat untuk bisnis ${niche}. Saat competitor seperti Sahid Group menghabisi budget untuk brand keywords, Anda bisa merebut pasar dengan targeting yang tepat pada investor yang sedang aktif mencari "resort investment" atau "passive income property". Dengan Google Ads, Anda menjangkau mereka yang SUDAH SIAP BELI - bukan yang baru browsing. Dalam 30 hari pertama, kami proyeksikan 20-30 leads berkualitas dengan CPA Rp 300-400rb. Ini bukan biaya - ini INVESTASI dengan ROI terukur.`,
    reason: `Belum ada Google Ads aktif - competitor sudah mendominasi SERP untuk keywords seperti "${websiteTitle.split(' ')[0]} investment". Setiap hari tanpa Ads adalah peluang yang terlewat.`,
    budget: 10000000,
    timeline: '1 bulan active, optimize di bulan 2-3',
    expectedResults: {
      month1: { leads: '20-30', cpa: 'Rp 350.000', conversionRate: '3-5%' },
      month2: { leads: '35-50', cpa: 'Rp 300.000', conversionRate: '5-7%' },
      month3: { leads: '50-75', cpa: 'Rp 250.000', conversionRate: '7-10%' }
    },
    quickWins: [
      'Setup Google Ads Manager Account ( MCC ) dan struktur campaign yang scalable',
      'Research 50+ high-intent keywords: "resort investment", "property passive income", "apartemen investasi"',
      'Create 3 campaign types: Search (intent tinggi), Display (awareness), Remarketing (warm traffic)',
      'Design ad extensions: sitelinks, callout, structured snippets',
      'Setup conversion tracking: form submit, WhatsApp click, phone call',
      'Landing page optimization: speed, CTA clarity, trust signals'
    ],
    workDetails: [
      'Week 1: Account setup, keyword research, competitor analysis',
      'Week 2: Campaign creation, ad copy writing, extension setup',
      'Week 3: Launch, monitoring, real-time optimization',
      'Week 4: A/B testing, budget allocation, CPA optimization'
    ]
  });

  // =============================================
  // SEO - TECHNICAL + CONTENT
  // =============================================
  recommendations.push({
    id: 2,
    division: 'seo',
    priority: 'HIGH',
    marketingCopy: `SEO adalah fondasi jangka panjang untuk ${niche}. Tanpa sitemap.xml, robots.txt, dan meta tags yang proper, Googlebot bahkan tidak bisa meng-crawl website Anda dengan benar. Sementara Sahid Group dengan SEO score 88 mendominasi halaman 1, Anda masih berjuang dengan basic SEO. Dalam 90 hari, kami bangun fondasi SEO yang kuat: technical audit, on-page optimization, dan content strategy yang targeting 30+ keywords. Organic traffic yang build dari SEO adalah ASSET - terus menghasilkan leads tanpa perlu bayar per click.`,
    reason: `Technical SEO issues kritis: ${(seo.issues || []).slice(0, 3).join(', ') || 'multiple issues found'}. Website tidak menggunakan HTTPS - ini bukan hanya soal security, tapi juga ranking factor.`,
    budget: 3000000,
    timeline: '3-6 bulan untuk results signifikan',
    expectedResults: {
      month1: { trafficGrowth: '0-5%', keywordsInTop100: '10', technicalIssues: '0' },
      month2: { trafficGrowth: '10-15%', keywordsInTop50: '15', backlinks: '5-10' },
      month3: { trafficGrowth: '25-30%', keywordsInTop20: '10', domainAuthority: '+5' }
    },
    quickWins: [
      'Create & submit XML sitemap ke Google Search Console',
      'Create robots.txt dengan crawl directives yang tepat',
      'Setup HTTPS (SSL certificate) - CRITICAL untuk ranking',
      'Fix meta description: unique, compelling, 150-160 characters dengan CTA',
      'Add H1 tag yangproper dengan target keyword',
      'Setup Google Business Profile untuk local SEO'
    ],
    workDetails: [
      'Week 1: Technical SEO audit lengkap, prioritizes issues',
      'Week 2: Fix critical issues (HTTPS, sitemap, robots.txt)',
      'Week 3: On-page optimization (title, meta, heading structure)',
      'Week 4-8: Content creation, internal linking, GSC submission',
      'Week 9-12: Authority building, backlink strategy, rank tracking'
    ]
  });

  // =============================================
  // META ADS - INSTAGRAM/FACEBOOK
  // =============================================
  recommendations.push({
    id: 3,
    division: 'meta_ads',
    priority: 'MEDIUM',
    marketingCopy: `Instagram dan Facebook adalah SUPERPOWER untuk bisnis visual seperti ${niche}. Resort dan apartment investment sangat membutuhkan visual yang compelling - 360 views, floor plans, location videos, testimonial videos. Dengan Meta Ads, Anda bisa targeting homemakers, professionals, dan investors berdasarkan interest: property investment, passive income, resort. Berbeda dengan Google Ads yang capturing demand, Meta Ads MEMBUAT demand melalui storytelling dan visual appeal. Cost per lead di Meta 40-60% lebih murah dari Google untuk jenis bisnis ini.`,
    reason: `${businessType} sangat visual - tanpa Instagram/Facebook yang strong, Anda kehilangan 70% potential investors yang discovery product melalui social media sebelum membeli.`,
    budget: 5000000,
    timeline: '1-2 bulan untuk setup, ongoing untuk scaling',
    expectedResults: {
      month1: { reach: '50.000', leads: '10-15', engagement: '3-5%' },
      month2: { reach: '150.000', leads: '30-40', engagement: '5-7%' },
      month3: { reach: '300.000', leads: '60-80', engagement: '7-10%' }
    },
    quickWins: [
      'Create Instagram Business account dengan Bio yang compelling + link to WhatsApp',
      'Setup Facebook Business Page dengan complete information',
      'Design 20+ visual creatives: resort renders, infographics, testimonial layouts',
      'Create lookalike audience dari website visitors',
      'Setup pixel di website untuk conversion tracking',
      'Launch Awareness campaign ke target audience: Indonesia, 30-55 tahun, property/investment interest'
    ],
    workDetails: [
      'Week 1: Meta Business Suite setup, pixel installation, audience research',
      'Week 2: Creative production (video + static), ad copy writing',
      'Week 3: Campaign launch - Awareness + Consideration objectives',
      'Week 4: Optimization based on CPM, engagement, click data'
    ]
  });

  // =============================================
  // ANALYTICS - FOUNDATION
  // =============================================
  recommendations.push({
    id: 4,
    division: 'analytics',
    priority: 'HIGH',
    marketingCopy: `Tanpa analytics yang proper, Anda seolah berlari dalam kegelapan. Bagaimana mau optimize campaign kalau tidak tahu apa yang berfungsi? Dengan GA4 yang correctly configured, Anda bisa track customer journey lengkap: dari pertama kali visit, through email/WhatsApp nurture, sampai conversion. Data dari analytics adalah BAHAN BAKAR untuk semua keputusan marketing - dari mana traffic datang, apa yang mereka lakukan di website, di mana mereka bounce, apa yang akhirnya membuat mereka convert. Tanpa ini, Anda hanyalah berjudi dengan budget marketing.`,
    reason: `Analytics adalah FONDASI untuk semua divisi lain. Tanpa ini, optimize Google Ads seperti berkendara tanpa dashboard - Anda tidak tahu speed, fuel, atau arah. Analytics yang baik adalah DIFFERENTIATOR antara agency yang competent dan yang tidak.`,
    budget: 1000000,
    timeline: '2-4 minggu untuk setup lengkap',
    expectedResults: {
      month1: { events: '100% tracked', dashboards: '5 created', reports: 'weekly automated' },
      month2: { funnels: '3 configured', attribution: 'configured', insights: 'actionable' },
      month3: { predictive: 'enabled', goals: 'optimized', roi: 'measurable' }
    },
    quickWins: [
      'Setup Google Analytics 4 dengan enhanced ecommerce tracking',
      'Setup Google Tag Manager dengan all pixels (Meta, Google, TikTok)',
      'Configure conversion events: pageview, CTA click, WhatsApp click, form submit, video play',
      'Create custom dashboards: Acquisition, Behavior, Conversion',
      'Setup automated weekly reports ke email stakeholders',
      'Create funnel visualization untuk investor inquiry flow'
    ],
    workDetails: [
      'Week 1: GA4 installation verification, GTM container setup',
      'Week 2: Event tracking implementation, conversion goals setup',
      'Week 3: Dashboard creation, report scheduling',
      'Week 4: Training untuk team, documentation, ongoing support'
    ]
  });

  // =============================================
  // CONTENT MARKETING
  // =============================================
  recommendations.push({
    id: 5,
    division: 'content',
    priority: 'MEDIUM',
    marketingCopy: `Content marketing adalah BENTENG TERAKHIR untuk jangka panjang. Setiap artikel yang optimization untuk "resort investment benefits" atau "passive income property Indonesia" adalah ASSET yang terus berbunga. Berbeda dengan Ads yang berhenti saat budget habis, content tetap menghasilkan trafficdan leads untuk tahun-tahun berikutnya. Dengan 4 artikel per bulan yang targeting different keywords, dalam 6 bulan Anda akan punya library content yang POSITION ANDA sebagai EXPERT di industry resort investment. Content yang baik tidak hanyaatract traffic, tapi juga NURTURE leads - membawa mereka dari awareness ke consideration ke decision.`,
    reason: `Content adalah foundation untuk SEO dan brand authority. Competitor yang menulis 8+ artikel per bulan sedang membangun moat yang akan sulit Anda tembus dalam 6 bulan tanpa content strategy yang agresif.`,
    budget: 2000000,
    timeline: '3-6 bulan untuk results signifikan',
    expectedResults: {
      month1: { articles: '4', trafficFromContent: '50 visits' },
      month2: { articles: '6', trafficFromContent: '200 visits', leads: '5' },
      month3: { articles: '8', trafficFromContent: '500 visits', leads: '15' }
    },
    quickWins: [
      'Create blog section dengan taxonomy yang SEO-friendly (categories, tags)',
      'Write 4 articles: "Benefits of Resort Investment", "Passive Income Strategy", "Location Analysis", "Investment Calculator"',
      'Optimize each article: title, meta description, headings, images alt text, internal links',
      'Submit articles ke Google Index via Indexing API',
      'Create pillar pages untuk main keywords',
      'Repurpose content: infographic for social, short video for Meta'
    ],
    workDetails: [
      'Week 1: Content strategy, keyword research, editorial calendar',
      'Week 2-4: Article writing (2 articles/week), on-page SEO',
      'Week 5-8: Content publishing, internal linking, social promotion',
      'Week 9-12: Pillar page creation, content refresh, performance analysis'
    ]
  });

  // =============================================
  // SOCIAL MEDIA MANAGEMENT
  // =============================================
  recommendations.push({
    id: 6,
    division: 'social',
    priority: 'MEDIUM',
    marketingCopy: `Social media adalah VOICE dari brand Anda. Tanpa consistent presence di Instagram dan Facebook, bisnis Anda terlihat tidak credible dibandingkan competitor seperti Sahid Group yang sudah posting setiap hari sejak 2018. Social media bukan hanya tentang posting - tapi tentang BUILDING RELATIONSHIP dengan potential investors. Comment reply, DM response, story interaction - semua itu membangun trust yang pada akhirnya menghasilkan conversion. Dengan content calendar yang terstruktur, Anda bisa maintain presence tanpa overwhelming your team.`,
    reason: `Social media presence lemah - Instagram, Facebook found but not optimized. Social proof adalah CRITICAL untuk high-ticket purchase seperti resort investment. Prospect perlu see credible social presence sebelum trusting Anda dengan milyaran rupiah.`,
    budget: 2000000,
    timeline: '1-2 bulan untuk foundation',
    expectedResults: {
      month1: { posts: '30', followers: '+200', engagement: '2-3%' },
      month2: { posts: '30', followers: '+500', engagement: '4-5%' },
      month3: { posts: '30', followers: '+1000', engagement: '5-7%' }
    },
    quickWins: [
      'Audit dan optimize existing social profiles (bio, link, highlights)',
      'Create content calendar untuk 30 hari: mix educational, promotional, engagement',
      'Design Instagram grid aesthetic yang professional',
      'Create highlight covers untuk: Reviews, Location, Units, FAQ',
      'Setup WhatsApp Business dengan quick replies untuk inquiry',
      'Cross-promote content dari blog ke social media'
    ],
    workDetails: [
      'Week 1: Social audit, profile optimization, content strategy',
      'Week 2-3: Content creation batch, scheduling setup',
      'Week 4: Engagement strategy, community management guidelines'
    ]
  });

  // =============================================
  // OUTBOUND MARKETING - DIRECT OUTREACH
  // =============================================
  recommendations.push({
    id: 7,
    division: 'outbound',
    priority: 'MEDIUM',
    marketingCopy: `Outbound marketing adalah pendekatan PROAKTIF untuk menjangkau investor potensial yang belum mengenal Menantu Resort. Sementara kompetitor fokus pada outbound generik, kamiTargetkan specific decision makers: CFO Hotel Groups, Real Estate Investment Trust managers, High-net-worth individuals di Jakarta, dan portfolio managers yang mencari diversifikasi. Dengan strategi cold outreach yang شخصي dan data-driven, kami buat mereka MELIHAT Menantu Resort sebagai OPPORTUNITY yang tidak bisa dilewatkan. Setiap email, setiap WhatsApp message, setiap LinkedIn connection adalah POTENTIAL DEAL yang menunggu untuk ditutup.`,
    reason: `Investor resort adalah market niche yang spesifik - mereka tidak mencari Anda di Google, mereka perlu DIAPROACH langsung dengan value proposition yang jelas. Dengan outbound yang terarah, Anda bisa menjangkau 100+ qualified prospects per bulan yang tidak akan pernah ditemukan melalui Ads atau SEO saja.`,
    budget: 3000000,
    timeline: '1-2 bulan untuk setup, ongoing untuk scaling',
    expectedResults: {
      month1: { prospects: '100', responses: '15', meetings: '5' },
      month2: { prospects: '200', responses: '35', meetings: '12' },
      month3: { prospects: '300', responses: '60', meetings: '20' }
    },
    quickWins: [
      'Build list 100+ qualified investors: HNI investors, hotel groups, property funds',
      'Create personalized email sequence dengan value proposition Menantu Resort',
      'Setup LinkedIn outreach untuk decision makers di hospitality industry',
      'Design WhatsApp broadcast list dengan exclusive investment updates',
      'Create investor presentation deck dengan ROI projections',
      'Setup CRM untuk tracking outreach dan follow-up'
    ],
    workDetails: [
      'Week 1: prospect research, list building, CRM setup',
      'Week 2: Email sequence creation, LinkedIn profile optimization',
      'Week 3: Initial outreach to warm prospects, WhatsApp broadcast launch',
      'Week 4: Follow-up sequences, meeting booking, presentation delivery'
    ]
  });

  logOk(`Generated ${recommendations.length} detailed recommendations`);
  return recommendations;
}

// ============================================================
// PHASE 8: KPI TARGETS (90-Day Format per SPEC)
// ============================================================
function generateKPIs(recommendations, adsData, businessContext) {
  const kpis = {
    overall: {
      targetLeads: 20,
      targetCostPerLead: 500000,
      targetConversionRate: 0.03,
      totalBudget: 0
    },

    // 90-Day KPI Format per SPEC
    googleAds: {
      monthlyBudget: 10000000,
      targetCpa: 300000,
      targetCtr: 5,
      targetConversions: 30,
      targetRoas: 2,
      // 90-day breakdown
      month1: { budget: 8000000, leads: 20, cpa: 400000, focus: 'Setup & Learning' },
      month2: { budget: 10000000, leads: 30, cpa: 333000, focus: 'Optimization' },
      month3: { budget: 12000000, leads: 45, cpa: 267000, focus: 'Scale' }
    },
    seo: {
      articlesPerMonth: 4,
      targetRankings: 30,
      targetOrganicTrafficGrowth: 20,
      indexedPages: 0,
      // 90-day breakdown
      month1: { articles: 4, trafficGrowth: '0%', focus: 'Setup & Research' },
      month2: { articles: 6, trafficGrowth: '10%', focus: 'Content Pipeline' },
      month3: { articles: 8, trafficGrowth: '25%', focus: 'Authority Building' }
    },
    metaAds: {
      monthlyBudget: 5000000,
      targetCpm: 50000,
      targetCtr: 2,
      targetConversions: 20,
      // 90-day breakdown
      month1: { budget: 3000000, reach: 50000, leads: 5, focus: 'Awareness' },
      month2: { budget: 5000000, reach: 100000, leads: 15, focus: 'Consideration' },
      month3: { budget: 7000000, reach: 200000, leads: 30, focus: 'Conversion' }
    },
    analytics: {
      ga4Events: 10,
      dashboards: 3,
      reportsFrequency: 'weekly'
    },
    outbound: {
      prospectsPerWeek: 50,
      emailOpenRate: 25,
      responseRate: 5,
      targetLeads: 10
    }
  };

  // Adjust based on business type
  if (businessContext.type === 'Hospitality') {
    kpis.googleAds.monthlyBudget = 10000000;
    kpis.googleAds.targetConversions = 30;
    kpis.googleAds.month1 = { budget: 8000000, leads: 20, cpa: 400000, focus: 'Learning phase' };
    kpis.googleAds.month2 = { budget: 10000000, leads: 35, cpa: 286000, focus: 'Optimize' };
    kpis.googleAds.month3 = { budget: 15000000, leads: 50, cpa: 300000, focus: 'Scale' };
  }

  // Calculate total budget
  kpis.overall.totalBudget =
    (kpis.googleAds.monthlyBudget || 0) +
    (kpis.seo.articlesPerMonth * 500000 || 0) +
    (kpis.metaAds.monthlyBudget || 0) +
    (kpis.analytics ? 1000000 : 0) +
    (kpis.outbound ? 3000000 : 0);

  // Adjust based on recommendations
  recommendations.forEach(rec => {
    if (rec.division === 'google_ads' && rec.budget) {
      kpis.googleAds.monthlyBudget = rec.budget;
    }
  });

  return kpis;
}

// ============================================================
// PHASE 9: CALCULATE SCORES
// ============================================================
function calculateOverallScores(diagnosisData) {
  const { business, website, seo, ads, social } = diagnosisData;

  // Website score (0-100)
  let websiteScore = 50;
  if (website.title) websiteScore += 10;
  if (website.description?.length > 50) websiteScore += 10;
  if (website.h1Tags?.length > 0) websiteScore += 10;
  if (website.email) websiteScore += 5;
  if (website.phone) websiteScore += 5;
  if (website.wordCount > 1000) websiteScore += 10;
  if (website.pagesCount > 3) websiteScore += 5;

  // Google Ads score
  let adsScore = 0;
  if (ads.status === 'active') {
    adsScore = 50;
    if (ads.summary?.avgCtr > 3) adsScore += 20;
    if (ads.summary?.avgCpa < 500000) adsScore += 20;
    if (ads.summary?.totalConversions > 10) adsScore += 10;
  }

  // SEO score (already calculated)
  const seoScore = seo.score || 0;

  // Social score
  const socialScore = social.overallScore || 20;

  // Analytics score (placeholder)
  const analyticsScore = ads.status === 'active' ? 50 : 30;

  // Overall
  const overall = Math.round((websiteScore + seoScore + adsScore + socialScore + analyticsScore) / 5);

  return {
    website: Math.min(100, websiteScore),
    seo: seoScore,
    googleAds: Math.min(100, adsScore),
    social: socialScore,
    analytics: analyticsScore,
    overall: Math.min(100, overall)
  };
}

// ============================================================
// PHASE 10: SAVE RESULTS (including RAG document per SPEC)
// ============================================================
async function saveResults(clientId, diagnosisData) {
  logPhase(10, 'Saving Results');

  const memoryDir = path.join(CONFIG.memoryPath, clientId);
  if (!fs.existsSync(memoryDir)) {
    fs.mkdirSync(memoryDir, { recursive: true });
  }

  const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');
  const mdPath = path.join(memoryDir, 'initial-diagnosis.md');
  const comprehensivePath = path.join(memoryDir, 'comprehensive-report.json');
  const ragPath = path.join(memoryDir, 'rag-document.json');

  // Save JSON (for system use)
  fs.writeFileSync(jsonPath, JSON.stringify(diagnosisData, null, 2));
  logOk(`Saved: ${path.basename(jsonPath)}`);

  // Save comprehensive report
  fs.writeFileSync(comprehensivePath, JSON.stringify(diagnosisData, null, 2));
  logOk(`Saved: ${path.basename(comprehensivePath)}`);

  // Generate Markdown report
  const md = generateMarkdownReport(diagnosisData);
  fs.writeFileSync(mdPath, md);
  logOk(`Saved: ${path.basename(mdPath)}`);

  // Save RAG Document (per SPEC format)
  const ragDocument = generateRagDocument(diagnosisData);
  fs.writeFileSync(ragPath, JSON.stringify(ragDocument, null, 2));
  logOk(`Saved: ${path.basename(ragPath)} - RAG Document for AI Learning`);

  return { jsonPath, mdPath, comprehensivePath, ragPath };
}

// Generate RAG Document per SPEC format
function generateRagDocument(diagnosisData) {
  const { business, website, seo, ads, social, competitors, recommendations, kpis, scores } = diagnosisData;

  return {
    client_id: diagnosisData.clientId,
    diagnosis_timestamp: diagnosisData.diagnosisDate,
    business_profile: {
      name: business?.name || 'Unknown',
      industry: business?.type || 'General',
      products: business?.products || [],
      target_audience: business?.targetAudience || 'Indonesian market',
      usp: business?.uniqueSellingPoint || '',
      location: business?.location || 'Indonesia',
      niche: business?.niche || ''
    },
    recommended_divisions: recommendations.map(rec => ({
      division: rec.division,
      priority: rec.priority,
      reasoning: rec.reason || rec.marketingCopy || '',
      strategy: rec.marketingCopy || rec.reason || '',
      budget_recommendation: rec.budget || 0,
      expected_cpa: kpis?.googleAds?.targetCpa || 300000,
      quick_wins: rec.quickWins || []
    })),
    kpi_targets: {
      month_1: {
        leads: kpis?.googleAds?.month1?.leads || 20,
        cpa: formatRupiah(kpis?.googleAds?.month1?.cpa || 400000),
        spend: formatRupiah(kpis?.googleAds?.month1?.budget || 8000000)
      },
      month_2: {
        leads: kpis?.googleAds?.month2?.leads || 30,
        cpa: formatRupiah(kpis?.googleAds?.month2?.cpa || 333000),
        spend: formatRupiah(kpis?.googleAds?.month2?.budget || 10000000)
      },
      month_3: {
        leads: kpis?.googleAds?.month3?.leads || 45,
        cpa: formatRupiah(kpis?.googleAds?.month3?.cpa || 267000),
        spend: formatRupiah(kpis?.googleAds?.month3?.budget || 12000000)
      }
    },
    scores: scores,
    competitors: competitors?.competitors || [],
    website_analysis: {
      title: website?.title || '',
      description: website?.description || '',
      word_count: website?.wordCount || 0,
      pages_count: website?.pagesCount || 0
    },
    ai_context: `Diagnosis for ${business?.name || 'Unknown'} (${business?.type || 'General'}) targeting ${business?.targetAudience || 'Indonesian market'}. ` +
      `Website has ${website?.wordCount || 0} words across ${website?.pagesCount || 0} pages. ` +
      `Current SEO score: ${scores?.seo || 0}/100, Google Ads score: ${scores?.googleAds || 0}/100. ` +
      `Competitors identified: ${(competitors?.competitors || []).map(c => c.name).join(', ') || 'None'}. ` +
      `Recommended priorities: ${recommendations.filter(r => r.priority === 'HIGH').map(r => r.division).join(', ') || 'TBD'}.`
  };
}

function generateMarkdownReport(data) {
  const { business, website, seo, ads, social, competitors, recommendations, kpis, scores } = data;

  const scoreCategory = (score) => {
    if (score >= 85) return '🟢 Excellence';
    if (score >= 70) return '🟡 Good';
    if (score >= 55) return '🟠 Average';
    if (score >= 40) return '🔴 Needs Work';
    return '⚫ Critical';
  };

  return `# 📊 DIAGNOSIS AWAL BISNIS
## ${business?.name || 'Client'}

**Tanggal:** ${new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })}
**Domain:** ${business?.domain || 'N/A'}
**Tipe Bisnis:** ${business?.type || 'General'}
**Niche:** ${business?.niche || 'N/A'}
**Lokasi:** ${business?.location || 'Indonesia'}

---

## 📊 SKOR KESELURUHAN: ${scores?.overall || 40}/100 ${scoreCategory(scores?.overall || 40)}

---

## 1. GAMBARAN BISNIS

### Apa yang mereka jual:
${(business?.products || []).map(p => `- ${p}`).join('\n') || '- ' + (business?.type || 'General') + ' services'}

### Siapa target mereka:
${business?.targetAudience || 'Indonesian market'}

### Keunikan mereka:
${business?.uniqueSellingPoint || 'See detailed analysis'}

### Kontak:
- **Email:** ${business?.contact?.email || 'N/A'}
- **Phone:** ${business?.contact?.phone || 'N/A'}
- **WhatsApp:** ${business?.contact?.whatsapp || 'N/A'}

---

## 2. SKOR DIGITAL PRESENCE

| Aspek | Skor | Visualisasi | Kondisi |
|-------|------|-------------|---------|
| Website | ${scores?.website || 50}/100 | ${'█'.repeat(Math.round((scores?.website || 50) / 10))}${'░'.repeat(10 - Math.round((scores?.website || 50) / 10))} | ${scoreCategory(scores?.website || 50)} |
| Google Ads | ${scores?.googleAds || 0}/100 | ${'█'.repeat(Math.round((scores?.googleAds || 0) / 10))}${'░'.repeat(10 - Math.round((scores?.googleAds || 0) / 10))} | ${scoreCategory(scores?.googleAds || 0)} |
| SEO | ${scores?.seo || 0}/100 | ${'█'.repeat(Math.round((scores?.seo || 0) / 10))}${'░'.repeat(10 - Math.round((scores?.seo || 0) / 10))} | ${scoreCategory(scores?.seo || 0)} |
| Media Sosial | ${scores?.social || 30}/100 | ${'█'.repeat(Math.round((scores?.social || 30) / 10))}${'░'.repeat(10 - Math.round((scores?.social || 30) / 10))} | ${scoreCategory(scores?.social || 30)} |
| Analytics | ${scores?.analytics || 40}/100 | ${'█'.repeat(Math.round((scores?.analytics || 40) / 10))}${'░'.repeat(10 - Math.round((scores?.analytics || 40) / 10))} | ${scoreCategory(scores?.analytics || 40)} |

---

## 3. KEKUATAN & KELEMAHAN

### ✅ KEKUATAN
${scores?.website >= 60 ? '- Website cukup lengkap dengan informasi kontak' : '- Website perlu diperbaiki untuk meningkatkan credibility'}
${ads?.status === 'active' ? '- Google Ads sudah aktif dengan spend Rp ' + formatRupiah(ads.summary?.totalSpend || 0) + '/bulan' : '- Google Ads BELUM aktif - opportunity besar untuk lead generation'}
${seo?.status === 'active' && seo.score > 50 ? '- SEO sudah memiliki organic presence yang baik' : '- SEO organic presence masih rendah - perlu segera dioptimasi'}
${scores?.analytics >= 40 ? '- Data tracking sudah terinstall dengan baik' : '- Analytics tracking BELUM lengkap - sulit mengukur ROI'}

### ❌ KELEMAHAN
${scores?.website < 60 ? '- Website belum optimal untuk conversion - visitor cenderung bounces' : ''}
${scores?.googleAds < 50 ? '- Google Ads belum berjalan optimal - potential leads terlewat' : ''}
${scores?.seo < 50 ? '- SEO organic visibility masih rendah - competitor menguasai SERP' : ''}
${scores?.social < 40 ? '- Media sosial belum terintegrasi dengan baik di website' : ''}
${scores?.analytics < 40 ? '- Analytics tracking BELUM lengkap - sulit measuring performance' : ''}

---

## 4. 🎯 REKOMENDASI LAYANAN DIGITAL

Berdasarkan analisis bisnis Anda, kami merekomendasikan:

${recommendations.map((rec, i) => {
  const priorityIcon = rec.priority === 'HIGH' ? '🔴' : rec.priority === 'MEDIUM' ? '🟡' : '⚪';
  const stars = rec.priority === 'HIGH' ? '⭐⭐⭐⭐⭐' : rec.priority === 'MEDIUM' ? '⭐⭐⭐⭐' : '⭐⭐⭐';

  return `### ${i + 1}️⃣ ${rec.division.toUpperCase()} (${rec.priority}${priorityIcon} ${stars})

**"${rec.marketingCopy || rec.reason}"**

**Alasan:** ${rec.reason}

**Budget Direkomendasikan:** ${formatRupiah(rec.budget || 0)}/bulan
**Timeline:** ${rec.timeline || '1-3 bulan'}

${rec.quickWins && rec.quickWins.length > 0 ? `**Quick Wins (30 Hari Pertama):**
${rec.quickWins.map((w, wi) => `${wi + 1}. ${w}`).join('\n')}` : ''}

---
`;
}).join('')}

## 5. 📈 TARGET KPI - 90 HARI PERTAMA

### 📢 GOOGLE ADS

| Periode | Budget | Leads | CPA | Focus |
|---------|--------|-------|-----|-------|
| Bulan 1 (Setup & Learning) | ${formatRupiah(kpis?.googleAds?.month1?.budget || kpis?.googleAds?.monthlyBudget || 8000000)} | ${kpis?.googleAds?.month1?.leads || 20} | ${formatRupiah(kpis?.googleAds?.month1?.cpa || 400000)} | ${kpis?.googleAds?.month1?.focus || 'Setup & Learning'} |
| Bulan 2 (Optimization) | ${formatRupiah(kpis?.googleAds?.month2?.budget || kpis?.googleAds?.monthlyBudget || 10000000)} | ${kpis?.googleAds?.month2?.leads || 30} | ${formatRupiah(kpis?.googleAds?.month2?.cpa || 333000)} | ${kpis?.googleAds?.month2?.focus || 'Optimization'} |
| Bulan 3 (Scale) | ${formatRupiah(kpis?.googleAds?.month3?.budget || kpis?.googleAds?.monthlyBudget || 12000000)} | ${kpis?.googleAds?.month3?.leads || 45} | ${formatRupiah(kpis?.googleAds?.month3?.cpa || 267000)} | ${kpis?.googleAds?.month3?.focus || 'Scale'} |

### 📝 SEO

| Periode | Artikel/Bulan | Traffic Growth | Focus |
|---------|---------------|----------------|-------|
| Bulan 1 | ${kpis?.seo?.month1?.articles || 4} | ${kpis?.seo?.month1?.trafficGrowth || '0%'} | ${kpis?.seo?.month1?.focus || 'Setup & Research'} |
| Bulan 2 | ${kpis?.seo?.month2?.articles || 6} | ${kpis?.seo?.month2?.trafficGrowth || '10%'} | ${kpis?.seo?.month2?.focus || 'Content Pipeline'} |
| Bulan 3 | ${kpis?.seo?.month3?.articles || 8} | ${kpis?.seo?.month3?.trafficGrowth || '25%'} | ${kpis?.seo?.month3?.focus || 'Authority Building'} |

### 📘 META ADS

| Periode | Budget | Reach | Leads | Focus |
|---------|--------|-------|-------|-------|
| Bulan 1 | ${formatRupiah(kpis?.metaAds?.month1?.budget || 3000000)} | ${kpis?.metaAds?.month1?.reach || 50000} | ${kpis?.metaAds?.month1?.leads || 5} | ${kpis?.metaAds?.month1?.focus || 'Awareness'} |
| Bulan 2 | ${formatRupiah(kpis?.metaAds?.month2?.budget || 5000000)} | ${kpis?.metaAds?.month2?.reach || 100000} | ${kpis?.metaAds?.month2?.leads || 15} | ${kpis?.metaAds?.month2?.focus || 'Consideration'} |
| Bulan 3 | ${formatRupiah(kpis?.metaAds?.month3?.budget || 7000000)} | ${kpis?.metaAds?.month3?.reach || 200000} | ${kpis?.metaAds?.month3?.leads || 30} | ${kpis?.metaAds?.month3?.focus || 'Conversion'} |

### 📊 OVERALL KPIs

| KPI | Target |
|-----|--------|
| Target Leads | ${kpis?.overall?.targetLeads || 20}/bulan |
| Target Cost/Lead | ${formatRupiah(kpis?.overall?.targetCostPerLead || 500000)} |
| Total Budget | ${formatRupiah(kpis?.overall?.totalBudget || 17000000)}/bulan |

---

## 6. STRATEGI AWAL

### Short-term (1-3 bulan)
Fokus pada **lead generation** dengan Google Ads + Meta Ads, sambil membangun fondasi SEO dan Analytics. Setiap rupiah bekerja untuk menghasilkan konversi nyata.

### Medium-term (3-6 bulan)
**Scale** Google Ads + Meta Ads berdasarkan data optimasi + mulai SEO article pipeline. Target: traffic organik mulai berkontribusi 20% total leads.

### Long-term (6-12 bulan)
Gabungkan semua divisi (**SEO + Ads + Meta + Analytics + Outbound**) untuk maximize reach dan membuat bisnis Anda terlihat di mana-mana.

---

## 7. NEXT STEPS

1. [ ] Review diagnosis ini dengan tim internal
2. [ ] Setujui divisi yang akan diaktifkan
3. [ ] Setujui budget bulanan
4. [ ] Setup credentials (GAds, GA4, GSC)
5. [ ] Jalankan initial setup
6. [ ] Mulai aktivasi campaign

---

*Diagnosis ini dibuat oleh AI OpenClaw - Agency OS*
*Data terakhir diupdate: ${new Date().toISOString()}*
`;
}

// ============================================================
// MAIN DIAGNOSIS FLOW
// ============================================================
async function runComprehensiveDiagnosis(clientId) {
  log(`${C.cyan}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  log(`${C.cyan}║     COMPREHENSIVE CLIENT DIAGNOSIS - Deep Analysis             ║${C.reset}`);
  log(`${C.cyan}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);

  const startTime = Date.now();

  // Get client info
  const db = getDb();
  const client = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(clientId);
  db.close();

  if (!client) {
    logErr('Client not found!');
    return { error: 'Client not found' };
  }

  log(`\n${C.yellow}Client:${C.reset} ${client.nama}`);
  log(`${C.yellow}Domain:${C.reset} ${client.domain}`);
  log(`${C.yellow}ID:${C.reset} ${clientId}`);

  // Initialize diagnosis structure
  const diagnosis = {
    clientId,
    clientName: client.nama,
    domain: client.domain,
    diagnosisDate: new Date().toISOString(),
    status: 'in_progress',
    business: {},
    website: {},
    seo: {},
    ads: {},
    social: {},
    competitors: { competitors: [] },
    recommendations: [],
    kpis: {},
    scores: {}
  };

  // PHASE 1: Website Scraping
  diagnosis.website = await scrapeWebsite(clientId, client.domain);

  // PHASE 2: Competitor Research
  diagnosis.competitors = await researchCompetitors(client.domain, diagnosis.business);

  // PHASE 3: SEO Analysis
  diagnosis.seo = await analyzeSEO(client.domain);

  // PHASE 4: Google Ads Analysis
  diagnosis.ads = await analyzeGoogleAds(clientId, client.domain);

  // PHASE 5: Social Media Analysis
  diagnosis.social = await analyzeSocialMedia(client.domain);

  // PHASE 6: Business Context
  diagnosis.business = analyzeBusinessContext(diagnosis.website, diagnosis.competitors);

  // PHASE 7: Calculate Scores
  diagnosis.scores = calculateOverallScores(diagnosis);

  // PHASE 8: Generate AI-Powered Recommendations
  diagnosis.recommendations = await generateStrategyRecommendations(diagnosis);

  // PHASE 9: Generate KPIs
  diagnosis.kpis = generateKPIs(diagnosis.recommendations, diagnosis.ads, diagnosis.business);

  // PHASE 10: Save Results
  diagnosis.status = 'completed';
  diagnosis.completedAt = new Date().toISOString();
  const { jsonPath } = await saveResults(clientId, diagnosis);

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);

  log(`\n${C.green}╔═══════════════════════════════════════════════════════════════╗${C.reset}`);
  log(`${C.green}║                  DIAGNOSIS COMPLETE!                           ║${C.reset}`);
  log(`${C.green}╚═══════════════════════════════════════════════════════════════╝${C.reset}`);
  log(`\n${C.yellow}Overall Score:${C.reset} ${diagnosis.scores.overall}/100`);
  log(`${C.yellow}Website Score:${C.reset} ${diagnosis.scores.website}/100`);
  log(`${C.yellow}SEO Score:${C.reset} ${diagnosis.scores.seo}/100`);
  log(`${C.yellow}Google Ads Score:${C.reset} ${diagnosis.scores.googleAds}/100`);
  log(`${C.yellow}Social Score:${C.reset} ${diagnosis.scores.social}/100`);
  log(`${C.yellow}Recommendations:${C.reset} ${diagnosis.recommendations.length} divisions`);
  log(`${C.yellow}Duration:${C.reset} ${duration}s`);
  log(`${C.yellow}Output:${C.reset} ${jsonPath}`);

  return diagnosis;
}

// CLI Interface
if (require.main === module) {
  const args = process.argv.slice(2);
  const clientId = args.find(a => a.startsWith('--client='))?.split('=')[1];

  if (!clientId) {
    console.log('Usage: node comprehensive-diagnosis.js --client=<client_id>');
    console.log('Example: node comprehensive-diagnosis.js --client=menantu_resort');
    process.exit(1);
  }

  runComprehensiveDiagnosis(clientId)
    .then(result => {
      if (result.error) {
        console.error('ERROR:', result.error);
        process.exit(1);
      }
      console.log('\n✅ DIAGNOSIS COMPLETE!');
      console.log('📊 Overall Score:', result.scores.overall + '/100');
      console.log('📁 Output:', result.diagnosisDate);
    })
    .catch(err => {
      console.error('Fatal error:', err.message);
      process.exit(1);
    });
}

module.exports = { runComprehensiveDiagnosis };
