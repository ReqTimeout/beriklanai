#!/usr/bin/env node
/**
 * google-ads-strategist-agent.js
 * 
 * OpenClaw Google Ads Strategist Agent
 * Full integration dengan AI + Memory + Strategy + Keyword Analysis
 * 
 * Usage:
 *   node scripts/google-ads-strategist-agent.js --client-id <id> --strategy
 *   node scripts/google-ads-strategist-agent.js --client-id <id> --search-terms
 *   node scripts/google-ads-strategist-agent.js --client-id <id> --keyword-audit
 *   node scripts/google-ads-strategist-agent.js --client-id <id> --winning
 *   node scripts/google-ads-strategist-agent.js --client-id <id> --full
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const path = require('path');
const https = require('https');
const https2 = require('follow-redirects').https || https;
const { URL } = require('url');

// Database
const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';

// Domain mapping (VERIFIED)
const DOMAIN_CONFIG = {
    'bestproperty.biz': {
        client_id: 'client_1774638038094',
        nama: 'Best Property Listing',
        customer_id: '8321978664',
        target_market: 'Malaysia',
        target_cities: ['Kuala Lumpur', 'Penang', 'Johor Bahru', 'Selangor'],
        business_model: 'B2B - Property Agent Directory',
        primary_keywords: ['property agent Malaysia', 'real estate agent KL', 'luxury property penang', 'buy property malaysia', 'sell property malaysia'],
        negative_keywords: ['free', 'cheap', 'rental', 'apartment rent', 'job', 'career', 'news'],
        cpa_target: 50000,
        roas_target: 3.0,
        winning_hook: 'Largest Property Agent Network in Malaysia'
    },
    'foryourtrip.id': {
        client_id: 'client_1774674254550',
        nama: 'ForYourTrip Pariwisata',
        customer_id: '8321978664',
        target_market: 'Indonesia-Domestic',
        target_cities: ['Bandung', 'Jakarta', 'Yogyakarta', 'Bali', 'Surabaya'],
        business_model: 'B2C - tourism & vehicle rental',
        primary_keywords: ['sewa bus pariwisata', 'rental mobil bandung', 'tour bandung', 'paket wisata bandung', 'sewa mobil wisata'],
        negative_keywords: ['free', 'beli', 'jual', 'gajian', 'lowongan', 'tutorial', 'course'],
        cpa_target: 50000,
        roas_target: 2.5,
        winning_hook: 'Complete Tourism Solutions - Bus, Car, Tour Package'
    },
    'foryoutour.co.id': {
        client_id: 'client_1775882428042',
        nama: 'For You Tour',
        customer_id: '8321978664',
        target_market: 'Inbound-Tourism',
        target_cities: ['Bali', 'Jakarta', 'Yogyakarta', 'Lombok', 'Labuan Bajo'],
        business_model: 'B2C - Bali Tour Packages',
        primary_keywords: ['bali tour package', 'private tour bali', 'bali day trip', 'bali airport transfer', 'bali custom tour'],
        negative_keywords: ['free', 'cheap', 'budget', 'hostel', 'homestay', 'backpacker'],
        cpa_target: 75000,
        roas_target: 3.0,
        winning_hook: 'Premium Bali Tours with Local Expertise'
    },
    'lisaboygayacantika.com': {
        client_id: 'client_1776762113649',
        nama: 'PT Lisaboy Gaya Cantika',
        customer_id: '3759100368',
        target_market: 'Indonesia-Fashion',
        target_cities: ['Jakarta', 'Bandung', 'Surabaya', 'Bali'],
        business_model: 'B2C - Fashion Muslimah',
        primary_keywords: ['gamis modern', 'atasan wanita', 'fashion muslimah jakarta', 'baju wanita terbaru', 'dress couple'],
        negative_keywords: ['free', 'konveksi', 'grosir', 'murah', 'tutorial', 'jahit'],
        cpa_target: 40000,
        roas_target: 2.0,
        winning_hook: 'Premium Fashion Muslimah - Quality Materials'
    }
};

function getDb() {
    const Database = require('better-sqlite3');
    return new Database(DB_PATH);
}

function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function safeDivide(num, den, fallback = 0) {
    if (den <= 0) return fallback;
    return num / den;
}

// ============================================================
// SECTION 1: WEBSITE KEYWORD AUDIT
// ============================================================
async function auditWebsiteKeywords(domain, clientConfig) {
    console.log('\n🔍 WEBSITE KEYWORD AUDIT: ' + domain);
    console.log('='.repeat(60));
    
    const results = {
        domain: domain,
        primary_keywords_from_site: [],
        secondary_keywords_from_site: [],
        missing_in_ads: [],
        recommendations: []
    };
    
    try {
        // Fetch homepage content
        const websiteUrl = 'https://' + domain;
        console.log('Fetching: ' + websiteUrl);
        
        const content = await fetchWebsiteContent(websiteUrl);
        
        if (content) {
            // Extract keywords from title, h1, h2, meta
            const titleMatch = content.match(/<title[^>]*>([^<]+)<\/title>/i);
            const h1Matches = content.match(/<h1[^>]*>([^<]+)<\/h1>/gi) || [];
            const h2Matches = content.match(/<h2[^>]*>([^<]+)<\/h2>/gi) || [];
            const metaDescMatch = content.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
            
            const siteKeywords = [];
            
            // Extract from title
            if (titleMatch) {
                siteKeywords.push(...titleMatch[1].split(/[|\-–]/).map(k => k.trim()).filter(k => k.length > 3));
            }
            
            // Extract from H1
            for (const h1 of h1Matches) {
                const text = h1.replace(/<[^>]+>/g, '').trim();
                siteKeywords.push(...text.split(/\s+/).filter(k => k.length > 3));
            }
            
            // Extract from H2
            for (const h2 of h2Matches) {
                const text = h2.replace(/<[^>]+>/g, '').trim();
                siteKeywords.push(...text.split(/\s+/).filter(k => k.length > 3));
            }
            
            console.log('\n📋 Keywords found on site:');
            const uniqueKeywords = [...new Set(siteKeywords)];
            for (const kw of uniqueKeywords.slice(0, 20)) {
                console.log('   - ' + kw);
                results.primary_keywords_from_site.push(kw);
            }
            
            // Compare with client config keywords
            const configKeywords = clientConfig.primary_keywords || [];
            const siteKeywordSet = new Set(uniqueKeywords.map(k => k.toLowerCase()));
            
            results.missing_in_ads = configKeywords.filter(kw => 
                !siteKeywordSet.has(kw.toLowerCase()) && 
                !siteKeywordSet.has(kw.split(' ')[0].toLowerCase())
            );
            
            if (results.missing_in_ads.length > 0) {
                console.log('\n⚠️  Keywords in ads but NOT on site:');
                for (const kw of results.missing_in_ads) {
                    console.log('   - ' + kw);
                    results.recommendations.push({
                        type: 'keyword_audit',
                        action: 'ADD_TO_WEBSITE: ' + kw,
                        reason: 'Keyword ini di-bid tapi tidak ada di website - akan turunin Quality Score',
                        priority: 'high'
                    });
                }
            }
        }
        
        // Cross reference with Google Search data
        const gscData = await getGSCKeywords(domain);
        if (gscData && gscData.length > 0) {
            console.log('\n📊 Top queries dari GSC (organic):');
            for (const row of gscData.slice(0, 10)) {
                console.log('   ' + row.query + ': ' + row.clicks + ' clicks, ' + row.impressions + ' impressions');
            }
        }
        
    } catch (error) {
        console.error('Website audit error:', error.message);
    }
    
    return results;
}

async function fetchWebsiteContent(url) {
    return new Promise((resolve) => {
        try {
            const parsedUrl = new URL(url);
            const options = {
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || 443,
                path: parsedUrl.pathname || '/',
                method: 'GET',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Accept': 'text/html,application/xhtml+xml',
                }
            };
            
            const req = https.request(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => resolve(data));
            });
            
            req.on('error', () => resolve(null));
            req.setTimeout(10000, () => {
                req.destroy();
                resolve(null);
            });
            
            req.end();
        } catch (e) {
            resolve(null);
        }
    });
}

async function getGSCKeywords(domain) {
    const db = getDb();
    
    try {
        const rows = db.prepare(`
            SELECT query, clicks, impressions, position
            FROM gsc_snapshots
            WHERE site_url LIKE ? AND clicks > 0
            ORDER BY clicks DESC
            LIMIT 50
        `).all('%' + domain + '%');
        
        return rows;
    } catch (e) {
        return [];
    }
}

// ============================================================
// SECTION 2: SEARCH TERM REPORT ANALYSIS
// ============================================================
async function analyzeSearchTerms(domain, clientConfig) {
    console.log('\n🔎 SEARCH TERM REPORT ANALYSIS: ' + domain);
    console.log('='.repeat(60));
    
    const results = {
        domain: domain,
        relevant_terms: [],
        irrelevant_terms: [],
        opportunities: [],
        recommendations: []
    };
    
    const db = getDb();
    const clientId = clientConfig.client_id;
    
    // Get search terms from ads_snapshots or search_terms table
    const searchTerms = db.prepare(`
        SELECT search_term, campaign_name, clicks, impressions, spend, conversions
        FROM ads_search_terms
        WHERE client_id = ?
        AND datetime(timestamp) >= datetime('now', '-30 day')
        ORDER BY spend DESC
        LIMIT 200
    `).all(clientId);
    
    if (searchTerms.length === 0) {
        // Check ads_snapshots for any data
        console.log('⚠️  No search term data in DB. Checking ads_snapshots...');
        
        const snapshots = db.prepare(`
            SELECT campaign_name, impressions, clicks, spend, conversions
            FROM ads_snapshots
            WHERE client_id = ? AND platform = 'google_ads'
            AND datetime(timestamp) >= datetime('now', '-30 day')
            LIMIT 100
        `).all(clientId);
        
        if (snapshots.length > 0) {
            console.log('Found ' + snapshots.length + ' campaign snapshots');
            return {
                domain: domain,
                message: 'Search term data belum tersedia.Perlu setup Google Ads API untuk fetch STR.',
                recommendations: [{
                    type: 'setup',
                    action: 'FETCH_SEARCH_TERMS',
                    reason: 'STR diperlukan untuk optimasi negative keywords',
                    priority: 'high'
                }]
            };
        }
    }
    
    console.log('Analyzing ' + searchTerms.length + ' search terms...\n');
    
    // Keywords related to client business (positive signals)
    const businessKeywords = clientConfig.primary_keywords.join(' ').toLowerCase();
    const negativeKeywords = clientConfig.negative_keywords || [];
    
    for (const term of searchTerms) {
        const searchText = (term.search_term || '').toLowerCase();
        const campaignName = (term.campaign_name || '').toLowerCase();
        
        let relevance = 'unknown';
        let reason = '';
        
        // Check relevance based on business model
        if (clientConfig.target_market === 'Malaysia' && searchText.includes('malaysia')) {
            relevance = 'relevant';
            reason = 'Malaysia target market';
        }
        
        // Check against business keywords
        const hasBusinessKeyword = clientConfig.primary_keywords.some(kw => {
            const kwLower = kw.toLowerCase();
            return searchText.includes(kwLower.split(' ')[0]);
        });
        
        if (hasBusinessKeyword) {
            relevance = 'relevant';
            reason = 'Match dengan business keywords';
        }
        
        // Check negative keywords
        const hasNegativeKeyword = negativeKeywords.some(nw => searchText.includes(nw.toLowerCase()));
        if (hasNegativeKeyword) {
            relevance = 'irrelevant';
            reason = 'Contains negative keyword';
        }
        
        // Irrelevant patterns
        const irrelevantPatterns = [
            { pattern: /free|gratis/i, reason: 'Free intent - tidak sesuai B2B/B2C paid' },
            { pattern: /tutorial|course|belajar|learn/i, reason: 'Educational intent' },
            { pattern: /job|vacancy|lowongan|career/i, reason: 'Job seeker intent' },
            { pattern: /buy|jual|beli/i, reason: 'E-commerce intent - cek campaign' },
            { pattern: /cheap|murah|harga rendah/i, reason: 'Price-sensitive intent' },
        ];
        
        for (const ip of irrelevantPatterns) {
            if (ip.pattern.test(searchText)) {
                relevance = 'irrelevant';
                reason = ip.reason;
                break;
            }
        }
        
        if (relevance === 'relevant') {
            results.relevant_terms.push({
                term: term.search_term,
                clicks: term.clicks,
                spend: term.spend,
                conversions: term.conversions,
                ctr: safeDivide(term.clicks, term.impressions)
            });
        } else if (relevance === 'irrelevant') {
            results.irrelevant_terms.push({
                term: term.search_term,
                clicks: term.clicks,
                spend: term.spend,
                reason: reason
            });
            
            if (term.clicks > 5 || term.spend > 10000) {
                results.recommendations.push({
                    type: 'negative_keyword',
                    action: 'ADD_NEGATIVE: ' + term.search_term,
                    reason: reason + ' - Spend Rp ' + Math.round(term.spend).toLocaleString(),
                    priority: term.spend > 50000 ? 'critical' : 'high'
                });
            }
        }
    }
    
    // Print summary
    console.log('\n✅ RELEVANT TERMS (' + results.relevant_terms.length + '):');
    for (const t of results.relevant_terms.slice(0, 10)) {
        console.log('   ✓ ' + t.term + ': ' + t.clicks + ' clicks, ' + t.conversions + ' conv');
    }
    
    console.log('\n❌ IRRELEVANT TERMS (' + results.irrelevant_terms.length + '):');
    for (const t of results.irrelevant_terms.slice(0, 10)) {
        console.log('   ✗ ' + t.term + ': ' + t.clicks + ' clicks - ' + t.reason);
    }
    
    if (results.recommendations.length > 0) {
        console.log('\n📋 RECOMMENDATIONS:');
        for (const r of results.recommendations) {
            console.log('   [' + r.priority.toUpperCase() + '] ' + r.action + ': ' + r.reason);
        }
    }
    
    return results;
}

// ============================================================
// SECTION 3: COMPETITOR ANALYSIS
// ============================================================
async function analyzeCompetitors(domain, clientConfig) {
    console.log('\n🏆 COMPETITOR ANALYSIS: ' + domain);
    console.log('='.repeat(60));
    
    const results = {
        domain: domain,
        competitors_found: [],
        keywords_they_bid: [],
        gap_keywords: [],
        recommendations: []
    };
    
    const db = getDb();
    
    // Check competitor data from DB
    const competitors = db.prepare(`
        SELECT * FROM competitor_metrics
        WHERE client_id = ?
        ORDER BY metric_date DESC
        LIMIT 10
    `).all(clientConfig.client_id);
    
    if (competitors.length > 0) {
        console.log('Found ' + competitors.length + ' competitor records');
        results.competitors_found = competitors.map(c => ({
            name: c.competitor_domain,
            avg_position: c.avg_comp_position,
            keywords_win: c.keywords_we_win,
            keywords_lose: c.keywords_they_win
        }));
    }
    
    // Generic competitor research based on business model
    const businessModelCompetitors = {
        'B2B - Property Agent Directory': ['iproperty.com.my', 'propertyguru.com.my', 'edgeprop.my'],
        'B2C - tourism & vehicle rental': ['traveloka.com', 'Tiket.com', 'booking.com'],
        'B2C - Bali Tour Packages': ['klook.com', 'getyourguide.com', 'viator.com'],
        'B2C - Fashion Muslimah': ['berrywatch.id', 'hijabista.com', 'zalora.co.id']
    };
    
    const competitorsList = businessModelCompetitors[clientConfig.business_model] || [];
    
    console.log('\n📊 Known Competitors:');
    for (const comp of competitorsList) {
        console.log('   - ' + comp);
        results.competitors_found.push({ name: comp, source: 'business_model' });
    }
    
    // Gap analysis - keywords client should bid
    const gapKeywords = clientConfig.primary_keywords.filter(kw => {
        // Simple check - keywords with specific intent
        return kw.split(' ').length >= 2;
    });
    
    console.log('\n🎯 Keywords to focus (gap analysis):');
    for (const kw of gapKeywords.slice(0, 5)) {
        console.log('   → ' + kw);
        results.gap_keywords.push(kw);
    }
    
    return results;
}

// ============================================================
// SECTION 4: WINNING CAMPAIGN STRATEGY
// ============================================================
async function generateWinningStrategy(domain, clientConfig) {
    console.log('\n🏆 WINNING CAMPAIGN STRATEGY: ' + domain);
    console.log('='.repeat(60));
    
    const db = getDb();
    const clientId = clientConfig.client_id;
    
    // Get campaign performance data
    const campaignData = db.prepare(`
        SELECT campaign_id, campaign_name, impressions, clicks, spend, conversions
        FROM ads_snapshots
        WHERE client_id = ? AND platform = 'google_ads'
        AND datetime(timestamp) >= datetime('now', '-30 day')
        GROUP BY campaign_id
    `).all(clientId);
    
    const totalImpressions = campaignData.reduce((sum, c) => sum + toNumber(c.impressions, 0), 0);
    const totalClicks = campaignData.reduce((sum, c) => sum + toNumber(c.clicks, 0), 0);
    const totalSpend = campaignData.reduce((sum, c) => sum + toNumber(c.spend, 0), 0);
    const totalConversions = campaignData.reduce((sum, c) => sum + toNumber(c.conversions, 0), 0);
    
    const ctr = safeDivide(totalClicks, totalImpressions);
    const cvr = safeDivide(totalConversions, totalClicks);
    const cpa = safeDivide(totalSpend, totalConversions);
    
    // Determine campaign phase
    let phase = 'learning';
    if (totalConversions >= 50) phase = 'mature';
    else if (totalConversions >= 10) phase = 'growth';
    
    const strategy = {
        client: {
            name: clientConfig.nama,
            domain: domain,
            target_market: clientConfig.target_market
        },
        performance_summary: {
            impressions: totalImpressions,
            clicks: totalClicks,
            spend: totalSpend,
            conversions: totalConversions,
            ctr: (ctr * 100).toFixed(2) + '%',
            cvr: (cvr * 100).toFixed(2) + '%',
            cpa: Math.round(cpa),
            phase: phase
        },
        bidding_strategy: {
            current: 'Maximize Clicks or Manual',
            recommended: phase === 'learning' ? 'Maximize Conversions' :
                        phase === 'growth' ? 'Target CPA Rp ' + clientConfig.cpa_target.toLocaleString() :
                        'Target ROAS ' + clientConfig.roas_target + 'x',
            rationale: phase === 'learning' ? 'Belajar dari konversi dulu' :
                      phase === 'growth' ? 'Sudah ada data, optimize CPA' :
                      'Mature - maximize ROI',
            target_cpa: clientConfig.cpa_target,
            target_roas: clientConfig.roas_target
        },
        winning_positioning: {
            hook: clientConfig.winning_hook,
            differentiator: [
                'Data-driven optimization dengan GA4 + GSC integration',
                'Phase-aware bidding (tidak generic Max Click)',
                'Continuous STR analysis untuk relevance',
                'Device + Location + Schedule optimization'
            ]
        },
        keywords: {
            primary: clientConfig.primary_keywords.slice(0, 10),
            negative: clientConfig.negative_keywords,
            gap_analysis: 'Perlu audit website untuk validasi keyword'
        },
        action_plan: []
    };
    
    // Generate action plan based on phase
    if (phase === 'learning') {
        strategy.action_plan = [
            { priority: 'critical', action: 'VERIFY_CONVERSION_TRACKING', reason: 'Phase learning - perlu data konversi' },
            { priority: 'high', action: 'SET_MAXIMIZE_CONVERSIONS', reason: 'Smart bidding needs conversion data' },
            { priority: 'high', action: 'ADD_NEGATIVE_KEYWORDS', reason: 'Block waste spend dari awal' },
            { priority: 'medium', action: 'OPTIMIZE_LANDING_PAGE', reason: 'Quality Score foundation' }
        ];
    } else if (phase === 'growth') {
        strategy.action_plan = [
            { priority: 'critical', action: 'SET_TARGET_CPA:' + clientConfig.cpa_target, reason: 'Optimize untuk CPA target' },
            { priority: 'high', action: 'STR_ANALYSIS', reason: 'Identify relevant vs irrelevant terms' },
            { priority: 'high', action: 'DEVICE_OPTIMIZATION', reason: 'Allocate budget ke device terbaik' },
            { priority: 'medium', action: 'LOCATION_REFINEMENT', reason: 'Fokus ke location dengan konversi' }
        ];
    } else {
        strategy.action_plan = [
            { priority: 'critical', action: 'SET_TARGET_ROAS:' + clientConfig.roas_target, reason: 'Maximize ROI dari spend' },
            { priority: 'high', action: 'SCALE_WINNING_KEYWORDS', reason: 'Tambah budget ke keyword terbaik' },
            { priority: 'high', action: 'EXPAND_NEW_THEMES', reason: 'Tambah ad groups untuk new intent' },
            { priority: 'medium', action: 'COMPETITOR_CONQUEST', reason: 'Bid pada competitor keywords' }
        ];
    }
    
    // Print strategy
    console.log('\n📊 PERFORMANCE SUMMARY:');
    console.log('   Phase: ' + phase.toUpperCase());
    console.log('   Impressions: ' + totalImpressions.toLocaleString());
    console.log('   Clicks: ' + totalClicks.toLocaleString());
    console.log('   CTR: ' + strategy.performance_summary.ctr);
    console.log('   Conversions: ' + totalConversions);
    console.log('   CPA: Rp ' + Math.round(cpa).toLocaleString());
    
    console.log('\n💰 BIDDING STRATEGY:');
    console.log('   Recommended: ' + strategy.bidding_strategy.recommended);
    console.log('   Target CPA: Rp ' + clientConfig.cpa_target.toLocaleString());
    console.log('   Target ROAS: ' + clientConfig.roas_target + 'x');
    
    console.log('\n🏆 WINNING POSITIONING:');
    console.log('   Hook: ' + strategy.winning_positioning.hook);
    console.log('   Differentiators:');
    for (const d of strategy.winning_positioning.differentiator) {
        console.log('   → ' + d);
    }
    
    console.log('\n📋 ACTION PLAN:');
    for (const action of strategy.action_plan) {
        const emoji = action.priority === 'critical' ? '🔴' : action.priority === 'high' ? '🟡' : '🟢';
        console.log('   ' + emoji + ' ' + action.action + ': ' + action.reason);
    }
    
    return strategy;
}

// ============================================================
// SECTION 5: FULL INTEGRATION REPORT
// ============================================================
async function generateFullReport(domain) {
    console.log('\n' + '='.repeat(70));
    console.log('📋 FULL WINNING CAMPAIGN REPORT: ' + domain);
    console.log('='.repeat(70));
    
    const clientConfig = DOMAIN_CONFIG[domain];
    if (!clientConfig) {
        console.log('Domain not found in config');
        return null;
    }
    
    // Run all analyses
    const websiteAudit = await auditWebsiteKeywords(domain, clientConfig);
    const searchTerms = await analyzeSearchTerms(domain, clientConfig);
    const competitors = await analyzeCompetitors(domain, clientConfig);
    const strategy = await generateWinningStrategy(domain, clientConfig);
    
    // Save to memory
    const memoryPath = path.join(WORKSPACE, 'memory', 'HOT', 'client_' + clientConfig.client_id.split('_')[1], 'winning-campaign-' + new Date().toISOString().slice(0, 10) + '.md');
    
    // Compile recommendations
    const allRecommendations = [
        ...(websiteAudit.recommendations || []),
        ...(searchTerms.recommendations || []),
        ...(strategy.action_plan || [])
    ];
    
    const criticalRecs = allRecommendations.filter(r => r.priority === 'critical');
    const highRecs = allRecommendations.filter(r => r.priority === 'high');
    
    console.log('\n' + '='.repeat(70));
    console.log('📊 SUMMARY & RECOMMENDATIONS');
    console.log('='.repeat(70));
    
    console.log('\n🔴 CRITICAL PRIORITY:');
    for (const r of criticalRecs) {
        console.log('   → ' + r.action + ': ' + r.reason);
    }
    
    console.log('\n🟡 HIGH PRIORITY:');
    for (const r of highRecs) {
        console.log('   → ' + r.action + ': ' + r.reason);
    }
    
    console.log('\n✅ Total Recommendations: ' + allRecommendations.length);
    
    return {
        client: clientConfig.nama,
        domain: domain,
        website_audit: websiteAudit,
        search_terms: searchTerms,
        competitors: competitors,
        strategy: strategy,
        recommendations: allRecommendations,
        generated_at: new Date().toISOString()
    };
}

// ============================================================
// TELEGRAM ALERT
// ============================================================
async function sendTelegramReport(report) {
    if (!report) return;
    
    const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    const CHAT_ID = process.env.TELEGRAM_OWNER_ID;
    
    if (!BOT_TOKEN || !CHAT_ID) {
        console.log('Telegram not configured');
        return;
    }
    
    const criticalRecs = report.recommendations.filter(r => r.priority === 'critical');
    const highRecs = report.recommendations.filter(r => r.priority === 'high');
    
    let msg = '🏆 *WINNING CAMPAIGN REPORT*\n';
    msg += '📊 *' + report.client + '* (' + report.domain + ')\n\n';
    
    if (report.strategy) {
        msg += '📈 *Phase:* ' + report.strategy.performance_summary.phase.toUpperCase() + '\n';
        msg += '   CTR: ' + report.strategy.performance_summary.ctr + '\n';
        msg += '   CPA: Rp ' + report.strategy.performance_summary.cpa.toLocaleString() + '\n';
        msg += '   Conv: ' + report.strategy.performance_summary.conversions + '\n\n';
        
        msg += '💰 *Bidding:* ' + report.strategy.bidding_strategy.recommended + '\n';
    }
    
    if (criticalRecs.length > 0) {
        msg += '\n🔴 *CRITICAL:*\n';
        for (const r of criticalRecs) {
            msg += '→ ' + r.action + '\n';
        }
    }
    
    if (highRecs.length > 0) {
        msg += '\n🟡 *HIGH PRIORITY:*\n';
        for (const r of highRecs.slice(0, 5)) {
            msg += '→ ' + r.action + '\n';
        }
    }
    
    msg += '\n_Reply *OPT* untuk generate baru_';
    
    return new Promise((resolve, reject) => {
        const body = JSON.stringify({
            chat_id: CHAT_ID,
            text: msg,
            parse_mode: 'Markdown'
        });
        
        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: '/bot' + BOT_TOKEN + '/sendMessage',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length
            }
        };
        
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(JSON.parse(data)));
        });
        
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

// ============================================================
// CLI
// ============================================================
async function main() {
    const args = process.argv.slice(2);
    const options = {
        clientId: null,
        domain: null,
        mode: 'full'
    };
    
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--client-id' && args[i + 1]) {
            options.clientId = args[++i];
        } else if (arg === '--domain' && args[i + 1]) {
            options.domain = args[++i];
        } else if (arg === '--strategy') {
            options.mode = 'strategy';
        } else if (arg === '--search-terms') {
            options.mode = 'search-terms';
        } else if (arg === '--keyword-audit') {
            options.mode = 'keyword-audit';
        } else if (arg === '--winning') {
            options.mode = 'winning';
        } else if (arg === '--full') {
            options.mode = 'full';
        } else if (arg === '--telegram') {
            options.sendTelegram = true;
        }
    }
    
    // Find domain from client_id if not provided
    if (!options.domain && options.clientId) {
        for (const [domain, config] of Object.entries(DOMAIN_CONFIG)) {
            if (config.client_id === options.clientId) {
                options.domain = domain;
                break;
            }
        }
    }
    
    if (!options.domain) {
        console.log(`
Google Ads Strategist Agent
==========================

Usage: node google-ads-strategist-agent.js --domain <domain> [options]

Options:
  --domain <domain>      Client domain (required)
  --client-id <id>       Alternative to --domain
  --strategy             Generate winning strategy only
  --search-terms         Analyze search terms only
  --keyword-audit        Audit website keywords only
  --winning              Full winning campaign analysis
  --full                 Full integration report (default)
  --telegram             Send report via Telegram

Examples:
  node scripts/google-ads-strategist-agent.js --domain bestproperty.biz --full
  node scripts/google-ads-strategist-agent.js --domain foryourtrip.id --winning
  node scripts/google-ads-strategist-agent.js --domain bestproperty.biz --search-terms
        `);
        process.exit(1);
    }
    
    let report;
    
    switch (options.mode) {
        case 'strategy':
            report = await generateWinningStrategy(options.domain, DOMAIN_CONFIG[options.domain]);
            break;
        case 'search-terms':
            report = await analyzeSearchTerms(options.domain, DOMAIN_CONFIG[options.domain]);
            break;
        case 'keyword-audit':
            report = await auditWebsiteKeywords(options.domain, DOMAIN_CONFIG[options.domain]);
            break;
        case 'winning':
            report = await generateWinningStrategy(options.domain, DOMAIN_CONFIG[options.domain]);
            break;
        default:
            report = await generateFullReport(options.domain);
    }
    
    if (options.sendTelegram) {
        await sendTelegramReport(report);
        console.log('\n📱 Telegram report sent');
    }
    
    console.log('\n' + JSON.stringify({ ok: true, mode: options.mode, report }, null, 2));
}

if (require.main === module) {
    main().catch(err => {
        console.error('Fatal error:', err);
        process.exit(1);
    });
}

module.exports = {
    auditWebsiteKeywords,
    analyzeSearchTerms,
    analyzeCompetitors,
    generateWinningStrategy,
    generateFullReport,
    sendTelegramReport
};
