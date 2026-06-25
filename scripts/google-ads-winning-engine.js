#!/usr/bin/env node
const { addHeartbeat } = require('./system-heartbeat-monitor.js');
/**
 * google-ads-winning-engine.js
 * Winning Campaign Engine - Full Google Ads Optimization
 * 
 * Integrates: Device + Location + Dayparting + Keyword + Bidding Strategy
 * Validated dengan GA4 data untuk keputusan yang tepat
 * 
 * Usage: node google-ads-winning-engine.js [--client-id X] [--dry-run]
 * 
 * NOTE: Domain mapping is now DYNAMIC - loaded from database + business_context.md
 * DO NOT add hardcoded mappings. Use client-context-loader.js for client data.
 */

'use strict';
const { sendSuccessNotification } = require('./system-notification-standard');

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { updateWorkerStatus } = require('./shared/worker-status');

// Database
const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');

let db = null;

function getDb() {
    if (!db) {
        const Database = require('better-sqlite3');
        db = new Database(DB_PATH);
    }
    return db;
}

// Domain mapping is now DYNAMIC - loaded from database + business_context.md
// This is kept only for backward compatibility fallback

// ─── Skill Imports (Google Ads Division - Formula #3, #6, #8) ────────────────
// zero-cpa-strategy: Zero-competition keywords for Rp50-200 CPC
// competitor-undercut: Target competitor keywords to steal audience
// longtail-dominator: Long-tail keyword clusters

let _zeroCpaSkill = null;
let _competitorSkill = null;

function loadSkill(name) {
    try {
        const skillPath = path.join(__dirname, '..', 'skills', name);
        if (fs.existsSync(skillPath)) {
            return require(skillPath);
        }
    } catch (_) {}
    return null;
}

function getZeroCpaSkill() {
    if (!_zeroCpaSkill) _zeroCpaSkill = loadSkill('zero-cpa-strategy');
    return _zeroCpaSkill;
}

function getCompetitorSkill() {
    if (!_competitorSkill) _competitorSkill = loadSkill('competitor-undercut');
    return _competitorSkill;
}
const DOMAIN_MAPPING = {
    'bestproperty.biz': {
        client_id: 'client_1774638038094',
        nama: 'Best Property Listing',
        customer_id: '8321978664',
        target_market: 'Malaysia',
        target_cities: ['Kuala Lumpur', 'Penang', 'Johor Bahru', 'Selangor'],
        exclude_locations: ['Indonesia', 'Jakarta', 'Jawa', 'Sulawesi', 'Kalimantan'],
        primary_keywords: ['property agent Malaysia', 'real estate agent KL', 'luxury property penang'],
        secondary_keywords: ['property for sale', 'apartment for rent', 'land for sale'],
        ga4_property_id: '508975977'
    },
    'foryourtrip.id': {
        client_id: 'client_1774674254550',
        nama: 'ForYourTrip Pariwisata',
        customer_id: '8321978664',
        target_market: 'Indonesia-domestic',
        target_cities: ['Bandung', 'Jakarta', 'Yogyakarta', 'Bali', 'Surabaya'],
        exclude_locations: ['Malaysia', 'Singapore', 'Thailand'],
        primary_keywords: ['sewa bus pariwisata', 'tour bandung', 'rental mobil bandung'],
        secondary_keywords: ['paket wisata', 'travel bandung', ' Sewa mobil bandung'],
        ga4_property_id: '408210107'
    },
    'foryoutour.co.id': {
        client_id: 'client_1775882428042',
        nama: 'For You Tour',
        customer_id: '8321978664',
        target_market: 'Inbound-Tourism',
        target_cities: ['Bali', 'Jakarta', 'Yogyakarta', 'Lombok', 'Labuan Bajo'],
        exclude_locations: [],
        primary_keywords: ['tour bali', 'bali tour package', 'private tour bali'],
        secondary_keywords: ['travel bali', 'paket tour bali', 'bali trip'],
        ga4_property_id: '451312652'
    },
    'lisaboygayacantika.com': {
        client_id: 'client_1776762113649',
        nama: 'PT Lisaboy Gaya Cantika',
        customer_id: '3759100368',
        target_market: 'B2B-Packaging-Indonesia',
        target_cities: ['Jakarta', 'Bandung', 'Surabaya', 'Bali', 'Makassar'],
        exclude_locations: [],
        primary_keywords: ['kemasan kosmetik', 'supplier kemasan kosmetik', 'jar kosmetik', 'botol skincare'],
        secondary_keywords: ['airless bottle', 'plastic jar', 'pump dispenser', 'packaging supplier'],
        ga4_property_id: '508975977'
    }
};

// Helper functions
function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function safeDivide(num, den, fallback = 0) {
    if (den <= 0) return fallback;
    return num / den;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, toNumber(value, min)));
}

// Load business context from memory file
function loadBusinessContext(domain) {
    const bcPath = path.join(CLIENTS_DIR, domain, 'business_context.md');
    if (fs.existsSync(bcPath)) {
        try {
            return fs.readFileSync(bcPath, 'utf8');
        } catch (e) {
            console.log(`⚠️  Failed to load business_context.md for ${domain}: ${e.message}`);
        }
    }
    return null;
}

// Extract keywords from business_context.md
function extractKeywordsFromBusinessContext(bcContent) {
    if (!bcContent) return { primary: [], negative: [] };
    
    const primary = [];
    const negative = [];
    
    // Find Keywords section - look for both ## Keywords and ## Recommended Keywords
    let keywordsStart = bcContent.indexOf('## Keywords\n');
    if (keywordsStart === -1) {
        keywordsStart = bcContent.indexOf('## Recommended Keywords\n');
    }
    if (keywordsStart === -1) return { primary: [], negative: [] };
    
    // Find the end of Keywords section (either --- or another ## heading with space after ##)
    // Use regex to find \n## (not ###)
    const sectionAfterStart = bcContent.substring(keywordsStart);
    const endMatch = sectionAfterStart.match(/\n## [A-Z]/); // Look for \n##  (space after, then capital letter)
    let keywordsEnd = endMatch ? keywordsStart + sectionAfterStart.indexOf(endMatch[0]) + 1 : bcContent.length;
    
    const keywordsSection = bcContent.substring(keywordsStart, keywordsEnd);
    
    // Extract all bullet points from Keywords section
    const allBullets = keywordsSection.match(/(?:- |\d+\.)([^\n]+)/g) || [];
    for (const match of allBullets) {
        const kw = match.replace(/^[- \d.]+/, '').trim();
        // Skip removed keywords (contain ❌) and section headers
        if (kw && kw.length > 3 && !kw.includes('❌') && !kw.startsWith('###')) {
            primary.push(kw);
        }
    }
    
    // Clean up
    const cleanPrimary = primary
        .map(k => k.replace(/[`*#❌]/g, '').trim())
        .filter(k => k && k.length > 3)
        .slice(0, 10);
    
    return {
        primary: [...new Set(cleanPrimary)],
        negative: []
    };
}

// Extract target market/cities from business_context.md
function extractTargetFromBusinessContext(bcContent) {
    if (!bcContent) return { target_market: 'Unknown', target_cities: [], exclude_locations: [] };
    
    let target_market = 'Unknown';
    const target_cities = [];
    const exclude_locations = [];
    
    // Extract business type from Business Information section
    const typeMatch = bcContent.match(/\*\*Type\*\*:?\s*([^\n*]+)/i);
    if (typeMatch) target_market = typeMatch[1].trim();
    
    // Also check for "Business Overview" section
    const overviewMatch = bcContent.match(/## Business Overview.*?\*\*Type\*\*:?\s*([^\n*]+)/i);
    if (overviewMatch) target_market = overviewMatch[1].trim();
    
    // Extract geography from Target Audience section
    const geoMatch = bcContent.match(/(?:Geography|target.*?area).*?([^\n]+)/i);
    if (geoMatch) {
        const geoText = geoMatch[1];
        const cities = geoText.split(/[,\n]/).map(c => c.trim()).filter(c => c && c.length > 2);
        target_cities.push(...cities);
    }
    
    // Extract from Target Audience section specifically
    const targetAudienceMatch = bcContent.match(/## Target Audience.*?(?:##|$)[\s\S]*?(?:Primary|Geography).*?:\s*([^\n#]+)/i);
    if (targetAudienceMatch) {
        const text = targetAudienceMatch[1];
        const cities = text.split(/[,\n]/).map(c => c.trim()).filter(c => c && c.length > 2);
        if (cities.length > 0) target_cities.push(...cities);
    }
    
    return { target_market, target_cities, exclude_locations };
}

// Get client config from domain - DYNAMIC LOOKUP
function getClientConfig(domain) {
    const db = getDb();
    
    // First, get client from database
    const client = db.prepare(`
        SELECT client_id, nama, domain, google_ads_customer_id, ga4_property_id, layanan, kpi_targets
        FROM clients
        WHERE domain = ? AND status = 'active'
    `).get(domain);
    
    // NOTE: Do NOT close db here - caller needs it open
    // db.close();
    
    if (!client) {
        console.log(`⚠️  No client found in DB for ${domain}`);
        return null;
    }
    
    // Load business context from memory
    const bcContent = loadBusinessContext(domain);
    const { primary: primaryKeywords, negative: negativeKeywords } = extractKeywordsFromBusinessContext(bcContent);
    const { target_market, target_cities, exclude_locations } = extractTargetFromBusinessContext(bcContent);
    
    // Build config from database + business context
    const config = {
        client_id: client.client_id,
        nama: client.nama,
        domain: client.domain,
        customer_id: client.google_ads_customer_id,
        ga4_property_id: client.ga4_property_id,
        layanan: JSON.parse(client.layanan || '[]'),
        kpi_targets: JSON.parse(client.kpi_targets || '{}'),
        target_market: target_market !== 'Unknown' ? target_market : undefined,
        target_cities: target_cities.length > 0 ? target_cities : undefined,
        exclude_locations: exclude_locations.length > 0 ? exclude_locations : undefined,
        primary_keywords: primaryKeywords.length > 0 ? primaryKeywords : undefined,
        negative_keywords: negativeKeywords.length > 0 ? negativeKeywords : undefined,
        _matched: 'dynamic',
        _bc_source: bcContent ? 'business_context.md' : 'fallback'
    };
    
    // If we don't have keywords from business_context, try hardcoded fallback
    if (!config.primary_keywords && DOMAIN_MAPPING[domain]) {
        const fallback = DOMAIN_MAPPING[domain];
        config.primary_keywords = fallback.primary_keywords;
        config.secondary_keywords = fallback.secondary_keywords;
        config.target_market = config.target_market || fallback.target_market;
        config.target_cities = config.target_cities || fallback.target_cities;
        config.exclude_locations = fallback.exclude_locations;
        config._matched = 'fallback';
        console.log(`⚠️  Using fallback keywords for ${domain} (business_context.md missing or invalid)`);
    }
    
    return config;
}

// Get campaigns from Google Ads via Python (since Node.js bridge is broken)
async function getGoogleAdsCampaigns(customerId) {
    console.log(`\n🔍 Fetching campaigns from Google Ads API for customer: ${customerId}`);
    
    const scriptPath = path.join(__dirname, '..', 'skills', 'openclaw-google-ads', 'scripts', 'get_campaigns.py');
    
    try {
        const cmd = `python3 "${scriptPath}" --account ${customerId.replace(/-/g, '')} 2>&1`;
        const output = execSync(cmd, { maxBuffer: 10 * 1024 * 1024, timeout: 60000 });
        return output.toString();
    } catch (error) {
        console.error(`❌ Error fetching campaigns: ${error.message}`);
        return null;
    }
}

// Get GA4 data for device breakdown
async function getGA4DeviceData(propertyId, days = 7) {
    console.log(`\n📊 Fetching GA4 device data for property: ${propertyId}`);
    
    if (!propertyId) return null;
    
    try {
        const { google } = require('googleapis');
        const saPath = path.join(__dirname, '..', 'config', 'service_account.json');
        
        const auth = new google.auth.GoogleAuth({
            keyFile: saPath,
            scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
        });
        
        const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
        
        const endDate = new Date();
        endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);
        
        const fmt = (date) => date.toISOString().split('T')[0];
        
        const resp = await analyticsdata.properties.runReport({
            property: `properties/${propertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                metrics: [
                    { name: 'sessions' },
                    { name: 'totalUsers' },
                    { name: 'conversions' },
                    { name: 'bounceRate' },
                    { name: 'averageSessionDuration' },
                ],
                dimensions: [{ name: 'deviceCategory' }],
            },
        });
        
        const rows = resp.data.rows || [];
        const deviceData = {};
        
        for (const row of rows) {
            const device = row.dimensionValues?.[0]?.value || 'Unknown';
            const [sessions, users, conversions, bounceRate, avgDuration] = row.metricValues.map(m => Number(m.value || 0));
            
            deviceData[device] = {
                sessions,
                users,
                conversions,
                bounceRate: bounceRate / 100,
                avgDuration,
                cvr: safeDivide(conversions, sessions),
            };
        }
        
        return deviceData;
    } catch (error) {
        console.error(`❌ GA4 fetch error: ${error.message}`);
        return null;
    }
}

// Get GA4 data for location
async function getGA4LocationData(propertyId, days = 7) {
    if (!propertyId) return null;
    
    try {
        const { google } = require('googleapis');
        const saPath = path.join(__dirname, '..', 'config', 'service_account.json');
        
        const auth = new google.auth.GoogleAuth({
            keyFile: saPath,
            scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
        });
        
        const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
        
        const endDate = new Date();
        endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);
        
        const fmt = (date) => date.toISOString().split('T')[0];
        
        const resp = await analyticsdata.properties.runReport({
            property: `properties/${propertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                metrics: [
                    { name: 'sessions' },
                    { name: 'conversions' },
                ],
                dimensions: [
                    { name: 'country' },
                    { name: 'city' },
                ],
            },
        });
        
        return resp.data.rows || [];
    } catch (error) {
        console.error(`❌ GA4 location fetch error: ${error.message}`);
        return null;
    }
}

// Get GA4 data for peak hours (dayparting)
async function getGA4PeakHours(propertyId, days = 7) {
    if (!propertyId) return null;
    
    try {
        const { google } = require('googleapis');
        const saPath = path.join(__dirname, '..', 'config', 'service_account.json');
        
        const auth = new google.auth.GoogleAuth({
            keyFile: saPath,
            scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
        });
        
        const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
        
        const endDate = new Date();
        endDate.setDate(endDate.getDate() - 1);
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);
        
        const fmt = (date) => date.toISOString().split('T')[0];
        
        const resp = await analyticsdata.properties.runReport({
            property: `properties/${propertyId}`,
            requestBody: {
                dateRanges: [{ startDate: fmt(startDate), endDate: fmt(endDate) }],
                metrics: [
                    { name: 'sessions' },
                    { name: 'conversions' },
                ],
                dimensions: [{ name: 'hour' }],
            },
        });
        
        return resp.data.rows || [];
    } catch (error) {
        console.error(`❌ GA4 peak hours fetch error: ${error.message}`);
        return null;
    }
}

// Analyze GA4 device data and generate bid recommendations
function analyzeDeviceBidRecommendation(ga4DeviceData, campaignDeviceMetrics = null) {
    const recommendations = [];
    
    if (!ga4DeviceData) {
        console.log('⚠️  No GA4 device data, using campaign metrics only');
    }
    
    const mobile = ga4DeviceData?.mobile || { sessions: 0, cvr: 0.02 };
    const desktop = ga4DeviceData?.desktop || { sessions: 0, cvr: 0.05 };
    const tablet = ga4DeviceData?.tablet || { sessions: 0, cvr: 0.03 };
    
    // Mobile analysis
    if (mobile.sessions > 0) {
        if (mobile.cvr < 0.02) {
            recommendations.push({
                device: 'mobile',
                action: 'BID_MODIFIER:-30%',
                reason: `Mobile CVR ${(mobile.cvr * 100).toFixed(1)}% rendah, bounce tinggi`,
                priority: 'high',
                expected_impact: 'Mengurangi spend waste di mobile'
            });
        } else if (mobile.cvr > 0.04) {
            recommendations.push({
                device: 'mobile',
                action: 'BID_MODIFIER:+20%',
                reason: `Mobile CVR ${(mobile.cvr * 100).toFixed(1)}% bagus, optimalkan`,
                priority: 'medium',
                expected_impact: 'Meningkatkan konversi dari mobile'
            });
        }
    }
    
    // Desktop analysis
    if (desktop.sessions > 0) {
        if (desktop.cvr > 0.05) {
            recommendations.push({
                device: 'desktop',
                action: 'BID_MODIFIER:+30%',
                reason: `Desktop CVR ${(desktop.cvr * 100).toFixed(1)}% jauh lebih baik dari mobile`,
                priority: 'high',
                expected_impact: 'Fokus spend di device dengan CVR tinggi'
            });
        } else if (desktop.cvr < 0.03) {
            recommendations.push({
                device: 'desktop',
                action: 'BID_MODIFIER:-20%',
                reason: `Desktop CVR ${(desktop.cvr * 100).toFixed(1)}% di bawah target`,
                priority: 'medium',
                expected_impact: 'Reduce spend di desktop'
            });
        }
    }
    
    return recommendations;
}

// Analyze GA4 location data
function analyzeLocationRecommendations(ga4LocationData, clientConfig) {
    const recommendations = [];
    
    if (!ga4LocationData || !clientConfig) return recommendations;
    
    const topLocations = ga4LocationData.slice(0, 20).map(row => ({
        country: row.dimensionValues?.[0]?.value || 'Unknown',
        city: row.dimensionValues?.[1]?.value || 'Unknown',
        sessions: Number(row.metricValues?.[0]?.value || 0),
        conversions: Number(row.metricValues?.[1]?.value || 0),
    }));
    
    // Check if target market matches actual traffic
    const targetMarket = clientConfig.target_market || '';
    
    if (targetMarket.includes('Malaysia')) {
        const malaysiaTraffic = topLocations.filter(l => 
            l.country === 'Malaysia' || l.city.includes('Kuala Lumpur') || l.city.includes('Penang')
        );
        const idnTraffic = topLocations.filter(l => l.country === 'Indonesia');
        
        if (idnTraffic.length > 0 && idnTraffic[0].sessions > 50) {
            recommendations.push({
                type: 'location',
                action: 'EXCLUDE_LOCATION:Indonesia',
                reason: `Traffic Indonesia ${idnTraffic[0].sessions} sesi tapi target Malaysia`,
                priority: 'critical',
                expected_impact: 'Hemat spend, fokus ke market yang tepat'
            });
        }
        
        if (malaysiaTraffic.length === 0) {
            recommendations.push({
                type: 'location',
                action: 'ADD_LOCATION:Malaysia',
                reason: 'Tidak ada traffic Malaysia dalam data, perlu audit targeting',
                priority: 'critical',
                expected_impact: 'Sesuaikan targeting dengan business goal'
            });
        }
    }
    
    // Add focus locations from config
    if (clientConfig.target_cities && clientConfig.target_cities.length > 0) {
        recommendations.push({
            type: 'location',
            action: `FOCUS_CITIES:${clientConfig.target_cities.join(', ')}`,
            reason: 'Target cities berdasarkan client config',
            priority: 'high',
            expected_impact: 'Fokus spend di kota target'
        });
    }
    
    return recommendations;
}

// Analyze peak hours for dayparting
function analyzeDaypartingRecommendations(ga4PeakHours) {
    const recommendations = [];
    
    if (!ga4PeakHours || ga4PeakHours.length === 0) return recommendations;
    
    const hourlyData = {};
    
    for (const row of ga4PeakHours) {
        const hour = Number(row.dimensionValues?.[0]?.value || 0);
        const sessions = Number(row.metricValues?.[0]?.value || 0);
        const conversions = Number(row.metricValues?.[1]?.value || 0);
        
        if (!hourlyData[hour]) {
            hourlyData[hour] = { sessions: 0, conversions: 0 };
        }
        hourlyData[hour].sessions += sessions;
        hourlyData[hour].conversions += conversions;
    }
    
    // Calculate average conversions per hour
    const hours = Object.keys(hourlyData);
    const totalConversions = hours.reduce((sum, h) => sum + hourlyData[h].conversions, 0);
    const avgConversionsPerHour = totalConversions / (hours.length || 1);
    
    // Peak hours (above average)
    const peakHours = hours.filter(h => hourlyData[h].conversions >= avgConversionsPerHour * 1.5);
    const offHours = hours.filter(h => hourlyData[h].conversions < avgConversionsPerHour * 0.3);
    
    if (peakHours.length > 0) {
        recommendations.push({
            type: 'dayparting',
            action: `BOOST_HOURS:${peakHours.join(',')}`,
            reason: `Peak conversion hours berdasarkan GA4: ${peakHours.join(',')}`,
            priority: 'high',
            expected_impact: 'Meningkatkan bid di jam-jam terbaik'
        });
    }
    
    // Late night / early morning reduction
    const lateNightHours = [0, 1, 2, 3, 4, 5];
    const hasLateNightTraffic = lateNightHours.some(h => hourlyData[h]?.sessions > 0);
    
    if (hasLateNightTraffic) {
        recommendations.push({
            type: 'dayparting',
            action: 'REDUCE_HOURS:0-5:-50%',
            reason: 'Late night (00:00-05:00) conversion rate rendah',
            priority: 'medium',
            expected_impact: 'Hemat spend di jam tidak efisien'
        });
    }
    
    return recommendations;
}

// Generate bidding strategy recommendation based on campaign maturity
function getBiddingStrategyRecommendation(conversions, spend, targetCpa) {
    const recommendations = [];
    const cpa = conversions > 0 ? spend / conversions : 0;
    
    if (conversions < 10) {
        recommendations.push({
            type: 'bidding_strategy',
            action: 'MAXIMIZE_CONVERSIONS',
            reason: 'Learning phase (< 10 konversi), fokus pada volume konversi',
            priority: 'high',
            expected_impact: 'Google AI belajar dari konversi untuk optimize bid'
        });
    } else if (conversions >= 10 && conversions < 50) {
        recommendations.push({
            type: 'bidding_strategy',
            action: 'TARGET_CPA:' + Math.round(targetCpa),
            reason: `Growth phase (${conversions} konversi), CPA target Rp ${Math.round(targetCpa).toLocaleString()}`,
            priority: 'high',
            expected_impact: 'Kontrol biaya per konversi dengan target spesifik'
        });
    } else if (conversions >= 50) {
        recommendations.push({
            type: 'bidding_strategy',
            action: 'TARGET_ROAS:3.0',
            reason: `Mature phase (${conversions} konversi), optimalkan ROAS 3x`,
            priority: 'medium',
            expected_impact: 'Maksimum ROI dari spend advertising'
        });
    }
    
    // CPA analysis
    if (conversions > 0 && cpa > targetCpa * 1.3) {
        recommendations.push({
            type: 'bidding_strategy',
            action: 'ENHANCED_CPC:+20%',
            reason: `CPA Rp ${Math.round(cpa).toLocaleString()} di atas target Rp ${Math.round(targetCpa).toLocaleString()}`,
            priority: 'high',
            expected_impact: 'Tingkatkan probabilitas konversi dengan ECPC'
        });
    }
    
    return recommendations;
}

// Generate keyword optimization recommendations
function getKeywordRecommendations(clientConfig) {
    const recommendations = [];
    
    if (!clientConfig || !clientConfig.primary_keywords) return recommendations;
    
    // Primary keywords - high intent, commercial
    recommendations.push({
        type: 'keywords',
        action: 'FOCUS_KEYWORDS',
        keywords: clientConfig.primary_keywords.slice(0, 5),
        reason: 'High intent commercial keywords',
        priority: 'high',
        expected_impact: 'Traffic berkualitas tinggi dengan intent beli'
    });
    
    // Negative keywords suggestion
    if (clientConfig.target_market?.includes('Malaysia')) {
        recommendations.push({
            type: 'negative_keywords',
            action: 'ADD_NEGATIVE',
            keywords: ['free', 'cheap', 'discount', 'jobs', 'career', 'news'],
            reason: 'Exclude low-intent search terms',
            priority: 'medium',
            expected_impact: 'Reduce waste spend'
        });
    }
    
    return recommendations;
}

// Main winning engine
async function runWinningEngine(clientId = null, dryRun = false) {
    await jobStarted('ADS', 'google-ads-winning-engine');
    console.log('\n🏆 GOOGLE ADS WINNING ENGINE v1.0');
    console.log('================================\n');
    
    const results = {
        generated_at: new Date().toISOString(),
        dry_run: dryRun,
        clients_processed: 0,
        recommendations: []
    };
    
    // Get clients with Google Ads service
    const db = getDb();
    let clients;
    
    if (clientId) {
        clients = db.prepare(`
            SELECT client_id, nama, domain, google_ads_customer_id, ga4_property_id, layanan, kpi_targets
            FROM clients
            WHERE client_id = ? AND status = 'active'
        `).all(clientId);
    } else {
        clients = db.prepare(`
            SELECT client_id, nama, domain, google_ads_customer_id, ga4_property_id, layanan, kpi_targets
            FROM clients
            WHERE status = 'active' AND (layanan LIKE '%google-ads%' OR layanan LIKE '%google_ads%')
        `).all();
    }
    
    for (const client of clients) {
        console.log(`\n${'='.repeat(60)}`);
        console.log(`📊 PROCESSING: ${client.nama} (${client.domain})`);
        console.log(`${'='.repeat(60)}`);
        
        const clientConfig = getClientConfig(client.domain);
        if (!clientConfig) {
            console.log(`⚠️  No mapping found for ${client.domain}, skipping`);
            continue;
        }
        
        const clientRecommendations = {
            client_id: client.client_id,
            client_name: client.nama,
            domain: client.domain,
            customer_id: client.google_ads_customer_id,
            recommendations: []
        };
        
        // 1. Get GA4 Device Data
        console.log('\n📱 Step 1: Analyzing Device Performance...');
        const ga4DeviceData = await getGA4DeviceData(client.ga4_property_id, 7);
        if (ga4DeviceData) {
            console.log('   Device breakdown:');
            for (const [device, data] of Object.entries(ga4DeviceData)) {
                console.log(`     ${device}: ${data.sessions} sessions, CVR ${(data.cvr * 100).toFixed(1)}%`);
            }
            
            const deviceRecs = analyzeDeviceBidRecommendation(ga4DeviceData);
            clientRecommendations.recommendations.push(...deviceRecs);
        }
        
        // 2. Get GA4 Location Data
        console.log('\n📍 Step 2: Analyzing Location Performance...');
        const ga4LocationData = await getGA4LocationData(client.ga4_property_id, 7);
        if (ga4LocationData && ga4LocationData.length > 0) {
            const locationRecs = analyzeLocationRecommendations(ga4LocationData, clientConfig);
            clientRecommendations.recommendations.push(...locationRecs);
        }
        
        // 3. Get GA4 Peak Hours
        console.log('\n⏰ Step 3: Analyzing Peak Hours...');
        const ga4PeakHours = await getGA4PeakHours(client.ga4_property_id, 7);
        if (ga4PeakHours && ga4PeakHours.length > 0) {
            const daypartingRecs = analyzeDaypartingRecommendations(ga4PeakHours);
            clientRecommendations.recommendations.push(...daypartingRecs);
        }
        
        // 4. Bidding Strategy
        console.log('\n💰 Step 4: Bidding Strategy Analysis...');
        // Get campaign performance from DB
        const campaignStats = db.prepare(`
            SELECT SUM(conversions) as total_conv, SUM(spend) as total_spend, COUNT(*) as days
            FROM ads_snapshots
            WHERE client_id = ? AND platform = 'google_ads'
            AND timestamp >= datetime('now', '-30 day')
        `).get(client.client_id);
        
        const kpiTargets = JSON.parse(client.kpi_targets || '{}');
        const targetCpa = kpiTargets.target_cpa || kpiTargets.cpa || 50000;
        
        if (campaignStats) {
            const biddingRecs = getBiddingStrategyRecommendation(
                campaignStats.total_conv || 0,
                campaignStats.total_spend || 0,
                targetCpa
            );
            clientRecommendations.recommendations.push(...biddingRecs);
        }
        
        // 5. Keyword Recommendations (existing)
        console.log('\n🔑 Step 5: Keyword Optimization...');
        const keywordRecs = getKeywordRecommendations(clientConfig);
        clientRecommendations.recommendations.push(...keywordRecs);

        // 6. Zero-CPC Keywords (Formula #3 - NEW)
        console.log('\n💎 Step 6: Zero-CPC Keyword Mining...');
        try {
            const zeroCpa = getZeroCpaSkill();
            if (zeroCpa && typeof zeroCpa.analyzeZeroCpcCandidate === 'function') {
                // Get top search terms from DB
                const searchTerms = db.prepare(`
                    SELECT search_term, SUM(impressions) as impressions, SUM(clicks) as clicks
                    FROM ads_search_terms
                    WHERE client_id = ?
                    GROUP BY search_term
                    ORDER BY impressions DESC
                    LIMIT 30
                `).all(client.client_id);

                for (const term of searchTerms.slice(0, 10)) {
                    const analysis = zeroCpa.analyzeZeroCpcCandidate(term.search_term, term.impressions, term.clicks);
                    if (analysis.competition === 'very-low' || analysis.competition === 'low') {
                        clientRecommendations.recommendations.push({
                            type: 'zero_cpc_keyword',
                            action: `ADD_KEYWORD:${analysis.searchTerm}`,
                            keywords: [analysis.searchTerm],
                            reason: `Zero-CPC candidate: ${analysis.competition} competition (~Rp${analysis.cpcEstimate} est CPC, ${analysis.ctr}% CTR)`,
                            priority: 'high',
                            expected_impact: `CPA potential ~Rp${analysis.cpcEstimate} (vs Rp5000+ competitive)`,
                            evidence: {
                                competition: analysis.competition,
                                cpc_estimate: analysis.cpcEstimate,
                                ctr: analysis.ctr,
                                impressions: analysis.impressions,
                            }
                        });
                    }
                }
            }
        } catch (err) {
            console.warn(`[winning-engine] zero-cpa skill error: ${err.message}`);
        }

        // 7. Competitor Keywords (Formula #8 - NEW)
        console.log('\n🎯 Step 7: Competitor Keywords...');
        try {
            const competitor = getCompetitorSkill();
            if (competitor && typeof competitor.generateCompetitorKeywords === 'function') {
                const compKeywords = competitor.generateCompetitorKeywords(client.client_id, client.nama);
                for (const kw of compKeywords.slice(0, 5)) {
                    clientRecommendations.recommendations.push({
                        type: 'competitor_keyword',
                        action: `TARGET_COMPETITOR:${kw.keyword}`,
                        keywords: [kw.keyword],
                        reason: kw.message,
                        priority: kw.strategy === 'UNDERCUT' ? 'high' : 'medium',
                        expected_impact: `Bid ~Rp${kw.cpcEstimate} to target competitor "${kw.keyword}"`,
                        evidence: {
                            competitor_keyword: kw.keyword,
                            strategy: kw.strategy,
                            competition: kw.competition,
                            cpc_estimate: kw.cpcEstimate,
                        }
                    });
                }
            }
        } catch (err) {
            console.warn(`[winning-engine] competitor skill error: ${err.message}`);
        }

        // Save recommendations
        results.recommendations.push(clientRecommendations);
        results.clients_processed++;
        
        // Print summary
        console.log(`\n📋 SUMMARY for ${client.nama}:`);
        console.log(`   Total recommendations: ${clientRecommendations.recommendations.length}`);
        
        const byType = {};
        for (const rec of clientRecommendations.recommendations) {
            const type = rec.type || rec.action.split(':')[0];
            if (!byType[type]) byType[type] = [];
            byType[type].push(rec);
        }
        
        for (const [type, recs] of Object.entries(byType)) {
            console.log(`   ${type}: ${recs.length} recommendations`);
            for (const rec of recs) {
                console.log(`     - [${rec.priority?.toUpperCase()}] ${rec.action}: ${rec.reason}`);
            }
        }
    }
    
    // Save to database
    if (results.recommendations.length > 0) {
        const stmt = db.prepare(`
            INSERT OR REPLACE INTO winning_strategy_recommendations
            (client_id, generated_at, recommendations_json, status)
            VALUES (?, ?, ?, 'pending')
        `);

        for (const rec of results.recommendations) {
            stmt.run(rec.client_id, results.generated_at, JSON.stringify(rec.recommendations));

            // Log strategy notification for AI learning
            const totalRecs = rec.recommendations.length;
            const highPriority = rec.recommendations.filter(r => r.priority === 'high' || r.priority === 'critical').length;

            logNotification({
                clientId: rec.client_id,
                clientName: null, // will be resolved from client data
                notificationType: NOTIF_TYPES.STRATEGY_PROPOSED,
                level: highPriority > 0 ? LEVELS.HIGH : LEVELS.MEDIUM,
                title: `Winning Strategy Generated - ${totalRecs} recommendations`,
                message: `Generated ${totalRecs} winning strategy recommendations`,
                data: {
                    totalRecommendations: totalRecs,
                    highPriorityCount: highPriority,
                    generatedAt: results.generated_at
                },
                sourceScript: 'google-ads-winning-engine'
            }).catch(() => {});
        }
    }

    console.log('\n✅ WINNING ENGINE COMPLETE');
    console.log(`   Clients processed: ${results.clients_processed}`);
    console.log(`   Total recommendations: ${results.recommendations.reduce((sum, r) => sum + r.recommendations.length, 0)}`);

    await jobCompleted('ADS', 'google-ads-winning-engine', `Processed ${results.clients_processed} clients with ${results.recommendations.reduce((sum, r) => sum + r.recommendations.length, 0)} recommendations`);
    return results;
}

// CLI
function main() {
    const args = process.argv.slice(2);
    const options = {
        clientId: null,
        dryRun: false,
    };
    
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--client-id' && args[i + 1]) {
            options.clientId = args[i + 1];
            i++;
        } else if (args[i] === '--dry-run') {
            options.dryRun = true;
        }
    }
    
    runWinningEngine(options.clientId, options.dryRun)
        .then(async (results) => {
            console.log('\n' + JSON.stringify({ ok: true, results }, null, 2));
            await updateWorkerStatus('google-ads-winning-engine', 'success').catch(() => {});
            const clientCount = results && results.length ? results.length : 0;
            const weDetails = [
                `Clients analyzed: ${clientCount}`,
                results && results.length > 0 ? results.slice(0, 5).map(r => {
                    const name = r.clientName || r.clientId || 'Unknown';
                    const recs = r.recommendations ? r.recommendations.length : 0;
                    const status = r.status || 'unknown';
                    return `• ${name}: ${recs} recommendations [${status}]`;
                }).join('\n') : 'No client results'
            ].join('\n');
            await sendSuccessNotification('System', 'Google Ads Winning Engine', 'Winning Engine Complete', weDetails).catch(() => {});
            addHeartbeat('google-ads-winning-engine'); process.exit(0);
        })
        .catch(async (err) => {
            console.error('Fatal error:', err);
            await updateWorkerStatus('google-ads-winning-engine', 'error', err.message).catch(() => {});
            process.exit(1);
        });
}

if (require.main === module) {
    main();
}

module.exports = { runWinningEngine, getClientConfig };
