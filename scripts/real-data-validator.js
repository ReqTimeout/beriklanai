/**
 * real-data-validator.js
 * 
 * REAL DATA VALIDATION SYSTEM untuk Agency OS
 * 
 * FATAL: Semua report (daily, weekly, monthly) WAJIB validasi data REAL
 * sebelum generate report. Jika data tidak ada, report tidak boleh di-send.
 * 
 * Divisions:
 * - google-ads: ads_snapshots, ads_daily_health
 * - analytics: daily_funnel_audit, conversions
 * - seo: keywords, article_publications, gsc_data
 * - backlink: backlink_submissions, backlink_discovery_log
 * - outbound: outbound_campaigns, outbound_daily_reports
 * - meta-ads: meta_campaign_mapping_audit
 */

'use strict';

const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
    return db;
}

function all(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function get(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row || null);
        });
    });
}

function safeNum(v) { return Number(v || 0); }

// ─── Data Freshness Thresholds (in days) ─────────────────────────────────────
const FRESHNESS_THRESHOLDS = {
    google_ads: 1,    // Must have data from yesterday
    analytics: 1,     // Must have GA4 data from yesterday
    seo: 3,           // SEO data can be 3 days old
    backlink: 7,      // Backlinks can be weekly
    outbound: 1,      // Must have outbound data from yesterday
    meta_ads: 1,      // Must have meta data from yesterday
    gsc: 3,           // GSC data can be 3 days old
};

// ─── Division Services Mapping ─────────────────────────────────────────────────
const DIVISION_SERVICES = {
    'google-ads': ['google-ads'],
    'analytics': ['analytics', 'ga4'],
    'seo': ['seo', 'gsc'],
    'backlink': ['backlink'],
    'outbound': ['outbound'],
    'meta-ads': ['meta-ads', 'meta ads'],
};

// ─── Data Sources Per Division ─────────────────────────────────────────────────
const DATA_SOURCES = {
    'google-ads': {
        tables: ['ads_snapshots', 'ads_daily_health'],
        keyColumns: {
            'ads_snapshots': 'timestamp',
            'ads_daily_health': 'date_key'
        },
        metrics: ['spend', 'clicks', 'impressions', 'conversions'],
        requiredMetrics: ['spend'] // At minimum must have spend
    },
    'analytics': {
        tables: ['daily_funnel_audit'],
        keyColumns: { 'daily_funnel_audit': 'audit_date' },
        metrics: ['users', 'sessions', 'conversions'],
        requiredMetrics: ['users']
    },
    'seo': {
        tables: ['keywords', 'article_publications'],
        keyColumns: {
            'keywords': 'created_at',
            'article_publications': 'published_at'
        },
        metrics: ['keyword_count', 'published_articles', 'avg_position'],
        requiredMetrics: ['keyword_count']
    },
    'backlink': {
        tables: ['backlink_submissions', 'backlink_discovery_log'],
        keyColumns: {
            'backlink_submissions': 'created_at',
            'backlink_discovery_log': 'discovered_at'
        },
        metrics: ['total_backlinks', 'new_backlinks', 'domain_authority'],
        requiredMetrics: ['total_backlinks']
    },
    'outbound': {
        tables: ['outbound_campaigns', 'outbound_daily_reports'],
        keyColumns: {
            'outbound_campaigns': 'created_at',
            'outbound_daily_reports': 'report_date'
        },
        metrics: ['emails_sent', 'replies', 'opens', 'campaigns_active'],
        requiredMetrics: ['campaigns_active']
    },
    'meta-ads': {
        tables: ['meta_campaign_mapping_audit'],
        keyColumns: { 'meta_campaign_mapping_audit': 'audit_date' },
        metrics: ['impressions', 'clicks', 'spend', 'conversions'],
        requiredMetrics: ['spend']
    }
};

// ─── Check if Division is Active for Client ────────────────────────────────────
function isDivisionActive(clientServices, division) {
    const divisionServices = DIVISION_SERVICES[division] || [];
    return clientServices.some(s => divisionServices.includes(s.toLowerCase()));
}

// ─── Validate Google Ads Data ─────────────────────────────────────────────────
async function validateGoogleAds(db, clientId, dateYmd) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    // Check ads_snapshots
    const snapshot = await get(db, `
        SELECT 
            COUNT(*) as total_rows,
            SUM(spend) as total_spend,
            SUM(clicks) as total_clicks,
            SUM(impressions) as total_impressions,
            SUM(conversions) as total_conversions,
            MAX(date(timestamp)) as last_date
        FROM ads_snapshots
        WHERE client_id = ? AND date(timestamp) = ?
    `, [clientId, dateYmd]);
    
    // Check ads_daily_health
    const health = await get(db, `
        SELECT 
            COUNT(*) as total_rows,
            MAX(date_key) as last_date
        FROM ads_daily_health
        WHERE client_id = ? AND date_key = ?
    `, [clientId, dateYmd]);
    
    if (snapshot && snapshot.total_rows > 0) {
        result.available = true;
        result.data = {
            spend: safeNum(snapshot.total_spend),
            clicks: safeNum(snapshot.total_clicks),
            impressions: safeNum(snapshot.total_impressions),
            conversions: safeNum(snapshot.total_conversions),
            last_date: snapshot.last_date,
            cpa: snapshot.total_conversions > 0 
                ? safeNum(snapshot.total_spend) / snapshot.total_conversions 
                : null,
            ctr: snapshot.total_impressions > 0 
                ? (snapshot.total_clicks / snapshot.total_impressions) * 100 
                : null
        };
        result.fresh = snapshot.last_date === dateYmd;
    }
    
    if (!result.available) {
        result.issues.push('No Google Ads data for this date');
    } else if (!result.fresh) {
        result.issues.push(`Data is from ${snapshot.last_date}, not ${dateYmd}`);
    }
    
    return result;
}

// ─── Validate GA4/Analytics Data ───────────────────────────────────────────────
async function validateAnalytics(db, clientId, dateYmd) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    const funnel = await get(db, `
        SELECT 
            users, sessions, conversions, bounce_rate,
            avg_duration_seconds, organic_users, paid_users,
            MAX(audit_date) as last_date
        FROM daily_funnel_audit
        WHERE client_id = ? AND audit_date = ?
    `, [clientId, dateYmd]);
    
    if (funnel && funnel.users > 0) {
        result.available = true;
        result.fresh = funnel.last_date === dateYmd;
        result.data = {
            users: safeNum(funnel.users),
            sessions: safeNum(funnel.sessions),
            conversions: safeNum(funnel.conversions),
            bounce_rate: safeNum(funnel.bounce_rate),
            avg_duration: safeNum(funnel.avg_duration_seconds),
            organic_users: safeNum(funnel.organic_users),
            paid_users: safeNum(funnel.paid_users),
            last_date: funnel.last_date
        };
    } else {
        result.issues.push('No GA4/funnel data for this date');
    }
    
    return result;
}

// ─── Validate SEO Data ─────────────────────────────────────────────────────────
async function validateSEO(db, clientId, dateYmd) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    // Check keywords
    const keywords = await get(db, `
        SELECT 
            COUNT(*) as total_keywords,
            SUM(CASE WHEN status IN ('published', 'indexed') THEN 1 ELSE 0 END) as indexed_keywords,
            MIN(CAST(gsc_position AS REAL)) as best_position,
            AVG(CAST(gsc_position AS REAL)) as avg_position,
            SUM(gsc_clicks_30d) as organic_clicks,
            SUM(gsc_impressions_30d) as organic_impressions
        FROM keywords
        WHERE client_id = ?
    `, [clientId]);
    
    // Check articles published
    const articles = await get(db, `
        SELECT COUNT(*) as published_this_week
        FROM article_publications
        WHERE client_id = ? 
        AND published_at >= date('now', '-7 days')
    `, [clientId]);
    
    if (keywords && keywords.total_keywords > 0) {
        result.available = true;
        result.data = {
            total_keywords: safeNum(keywords.total_keywords),
            indexed_keywords: safeNum(keywords.indexed_keywords),
            best_position: keywords.best_position ? Math.round(keywords.best_position) : null,
            avg_position: keywords.avg_position ? Math.round(keywords.avg_position) : null,
            organic_clicks: safeNum(keywords.organic_clicks),
            organic_impressions: safeNum(keywords.organic_impressions),
            published_this_week: safeNum(articles?.published_this_week || 0)
        };
        result.fresh = true; // SEO data is cumulative
    } else {
        result.issues.push('No SEO/keyword data');
    }
    
    return result;
}

// ─── Validate Backlink Data ────────────────────────────────────────────────────
async function validateBacklink(db, clientId) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    const backlinks = await get(db, `
        SELECT 
            COUNT(*) as total_backlinks,
            SUM(CASE WHEN verification_status = 'approved' THEN 1 ELSE 0 END) as approved_backlinks,
            SUM(CASE WHEN verification_status = 'pending' THEN 1 ELSE 0 END) as pending_backlinks,
            MAX(submitted_at) as last_submitted
        FROM backlink_submissions
        WHERE client_id = ?
    `, [clientId]);
    
    if (backlinks && backlinks.total_backlinks > 0) {
        result.available = true;
        result.data = {
            total_backlinks: safeNum(backlinks.total_backlinks),
            approved_backlinks: safeNum(backlinks.approved_backlinks),
            pending_backlinks: safeNum(backlinks.pending_backlinks),
            last_submitted: backlinks.last_submitted
        };
    } else {
        result.issues.push('No backlink data');
    }
    
    return result;
}

// ─── Validate Outbound Data ───────────────────────────────────────────────────
async function validateOutbound(db, clientId, dateYmd) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    const campaigns = await get(db, `
        SELECT COUNT(*) as active_campaigns
        FROM outbound_campaigns
        WHERE client_id = ? AND status = 'active'
    `, [clientId]);
    
    const dailyReport = await get(db, `
        SELECT 
            emails_sent, replies, opens, clicks,
            unsubscribes, bounces
        FROM outbound_daily_reports
        WHERE client_id = ? AND report_date = ?
    `, [clientId, dateYmd]);
    
    if (campaigns && safeNum(campaigns.active_campaigns) > 0) {
        result.available = true;
        result.data = {
            active_campaigns: safeNum(campaigns.active_campaigns),
            emails_sent: safeNum(dailyReport?.emails_sent || 0),
            replies: safeNum(dailyReport?.replies || 0),
            opens: safeNum(dailyReport?.opens || 0),
            clicks: safeNum(dailyReport?.clicks || 0),
            reply_rate: dailyReport?.emails_sent > 0 
                ? (dailyReport.replies / dailyReport.emails_sent) * 100 
                : null
        };
        result.fresh = dailyReport !== null;
    } else {
        result.issues.push('No active outbound campaigns');
    }
    
    return result;
}

// ─── Validate Meta Ads Data ───────────────────────────────────────────────────
async function validateMetaAds(db, clientId, dateYmd) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    const metaData = await get(db, `
        SELECT 
            SUM(impressions) as impressions,
            SUM(clicks) as clicks,
            SUM(spend) as spend,
            MAX(audit_date) as last_date
        FROM meta_campaign_mapping_audit
        WHERE mapped_client_id = ? AND audit_date = ?
    `, [clientId, dateYmd]);
    
    if (metaData && safeNum(metaData.spend) > 0) {
        result.available = true;
        result.fresh = metaData.last_date === dateYmd;
        result.data = {
            impressions: safeNum(metaData.impressions),
            clicks: safeNum(metaData.clicks),
            spend: safeNum(metaData.spend),
            last_date: metaData.last_date
        };
    } else {
        result.issues.push('No Meta Ads data for this date');
    }
    
    return result;
}

// ─── Validate GSC Data ───────────────────────────────────────────────────────
async function validateGSC(db, clientId) {
    const result = {
        available: false,
        fresh: false,
        data: null,
        issues: []
    };
    
    const gscData = await get(db, `
        SELECT 
            SUM(gsc_impressions_30d) as impressions,
            SUM(gsc_clicks_30d) as clicks,
            AVG(CAST(gsc_position AS REAL)) as avg_position,
            COUNT(CASE WHEN CAST(gsc_position AS REAL) <= 10 THEN 1 END) as top10_keywords,
            COUNT(CASE WHEN CAST(gsc_position AS REAL) <= 3 THEN 1 END) as top3_keywords
        FROM keywords
        WHERE client_id = ? AND gsc_impressions_30d > 0
    `, [clientId]);
    
    if (gscData && safeNum(gscData.impressions) > 0) {
        result.available = true;
        result.data = {
            impressions_30d: safeNum(gscData.impressions),
            clicks_30d: safeNum(gscData.clicks),
            avg_position: gscData.avg_position ? Math.round(gscData.avg_position) : null,
            top10_keywords: safeNum(gscData.top10_keywords),
            top3_keywords: safeNum(gscData.top3_keywords),
            ctr: gscData.impressions > 0 
                ? (gscData.clicks / gscData.impressions) * 100 
                : null
        };
    } else {
        result.issues.push('No GSC data');
    }
    
    return result;
}

// ─── Get Division Score ───────────────────────────────────────────────────────
async function getDivisionScores(db, clientId) {
    const scores = await get(db, `
        SELECT 
            google_ads_score, seo_score, meta_ads_score, overall_score,
            created_at
        FROM division_scores
        WHERE client_id = ?
        ORDER BY datetime(created_at) DESC
        LIMIT 1
    `, [clientId]);
    
    if (!scores) return null;
    
    const scoreEmoji = (s) => {
        if (s >= 80) return '🟢';
        if (s >= 60) return '🟡';
        return '🔴';
    };
    
    return {
        google_ads: { score: scores.google_ads_score || 0, emoji: scoreEmoji(scores.google_ads_score) },
        seo: { score: scores.seo_score || 0, emoji: scoreEmoji(scores.seo_score) },
        meta_ads: { score: scores.meta_ads_score || 0, emoji: scoreEmoji(scores.meta_ads_score) },
        overall: { score: scores.overall_score || 0, emoji: scoreEmoji(scores.overall_score) },
        last_updated: scores.created_at
    };
}

// ─── Get KPI Targets ──────────────────────────────────────────────────────────
async function getKPITargets(db, clientId) {
    const profile = await get(db, `
        SELECT 
            target_cpa, daily_budget, phase, tujuan_konversi,
            target_kota, industri
        FROM client_ads_profile
        WHERE client_id = ?
    `, [clientId]);
    
    return {
        target_cpa: profile?.target_cpa || 150000,
        daily_budget: profile?.daily_budget || 0,
        phase: profile?.phase || 'learning',
        tujuan_konversi: profile?.tujuan_konversi || 'conversions',
        target_kota: profile?.target_kota || '',
        industri: profile?.industri || ''
    };
}

// ─── Get Strategy Patterns ────────────────────────────────────────────────────
async function getStrategyPatterns(db, clientId) {
    const patterns = await all(db, `
        SELECT 
            pattern_text, success_count, failure_count, evidence_count,
            pattern_status, confidence
        FROM strategy_patterns
        WHERE client_id = ?
        ORDER BY evidence_count DESC
        LIMIT 5
    `, [clientId]);
    
    return patterns.map(p => ({
        pattern: p.pattern_text || 'Discovered pattern',
        success_rate: p.evidence_count > 0 
            ? Math.round((p.success_count / p.evidence_count) * 100) 
            : 0,
        evidence_count: p.evidence_count || 0,
        status: p.pattern_status || 'learning',
        confidence: p.confidence || 0
    }));
}

// ─── Get Work Plan Progress ───────────────────────────────────────────────────
async function getWorkPlanProgress(db, clientId, dateYmd) {
    const plan = await all(db, `
        SELECT 
            division, task, status, priority
        FROM work_plan_queue
        WHERE client_id = ? AND date_ymd = ?
        ORDER BY CASE priority 
            WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
    `, [clientId, dateYmd]);
    
    const completion = await all(db, `
        SELECT 
            division, task, status, evidence
        FROM work_completion_log
        WHERE client_id = ? AND date_ymd = ?
    `, [clientId, dateYmd]);
    
    return { plan, completion };
}

// ─── COMPREHENSIVE CLIENT VALIDATION ─────────────────────────────────────────
async function validateClientFull(clientId, dateYmd) {
    const db = openDb();
    
    try {
        // Get client info
        const client = await get(db, `
            SELECT client_id, nama, layanan, ga4_property_id, 
                   gsc_site_url, google_ads_customer_id
            FROM clients WHERE client_id = ?
        `, [clientId]);
        
        if (!client) {
            return { error: 'Client not found' };
        }
        
        const services = JSON.parse(client.layanan || '[]');
        const validation = {
            client_id: clientId,
            client_name: client.nama,
            services,
            date: dateYmd,
            divisions: {},
            canGenerateReport: true,
            reportBlockers: []
        };
        
        // Validate each division based on services
        const divisions = ['google-ads', 'analytics', 'seo', 'backlink', 'outbound', 'meta-ads'];
        
        for (const division of divisions) {
            if (!isDivisionActive(services, division)) continue;
            
            let result;
            switch (division) {
                case 'google-ads':
                    result = await validateGoogleAds(db, clientId, dateYmd);
                    break;
                case 'analytics':
                    result = await validateAnalytics(db, clientId, dateYmd);
                    break;
                case 'seo':
                    result = await validateSEO(db, clientId, dateYmd);
                    break;
                case 'backlink':
                    result = await validateBacklink(db, clientId);
                    break;
                case 'outbound':
                    result = await validateOutbound(db, clientId, dateYmd);
                    break;
                case 'meta-ads':
                    result = await validateMetaAds(db, clientId, dateYmd);
                    break;
            }
            
            validation.divisions[division] = result;
            
            // Check if this division blocks report generation
            if (!result.available) {
                validation.canGenerateReport = false;
                validation.reportBlockers.push(`${division}: ${result.issues.join(', ')}`);
            }
        }
        
        // Get GSC if service includes gsc
        if (services.some(s => s.toLowerCase().includes('gsc'))) {
            validation.divisions.gsc = await validateGSC(db, clientId);
        }
        
        // Get additional data
        validation.division_scores = await getDivisionScores(db, clientId);
        validation.kpi_targets = await getKPITargets(db, clientId);
        validation.patterns = await getStrategyPatterns(db, clientId);
        validation.work_progress = await getWorkPlanProgress(db, clientId, dateYmd);
        
        return validation;
        
    } finally {
        db.close();
    }
}

// ─── VALIDATE ALL CLIENTS ─────────────────────────────────────────────────────
async function validateAllClients(dateYmd) {
    const db = openDb();
    
    try {
        const clients = await all(db, `
            SELECT client_id, nama, layanan FROM clients WHERE status = 'active'
        `);
        
        const results = [];
        for (const client of clients) {
            const validation = await validateClientFull(client.client_id, dateYmd);
            results.push(validation);
        }
        
        return results;
        
    } finally {
        db.close();
    }
}

// ─── CLI ──────────────────────────────────────────────────────────────────────
if (require.main === module) {
    const dateYmd = process.argv[2] || new Date().toISOString().split('T')[0];
    
    console.log(`\n=== REAL DATA VALIDATION ===`);
    console.log(`Date: ${dateYmd}\n`);
    
    validateAllClients(dateYmd)
        .then(results => {
            for (const r of results) {
                console.log(`\n${'='.repeat(50)}`);
                console.log(`Client: ${r.client_name} (${r.client_id})`);
                console.log(`Services: ${r.services.join(', ')}`);
                console.log(`\nDivisions:`);
                
                for (const [div, data] of Object.entries(r.divisions || {})) {
                    const status = data.available ? '✅' : '❌';
                    console.log(`  ${status} ${div}: ${data.available ? 'Available' : 'NO DATA'}`);
                    if (data.issues?.length) {
                        console.log(`     Issues: ${data.issues.join(', ')}`);
                    }
                    if (data.data) {
                        console.log(`     Data: ${JSON.stringify(data.data).slice(0, 100)}`);
                    }
                }
                
                console.log(`\nScores: ${r.division_scores ? JSON.stringify(r.division_scores) : 'N/A'}`);
                console.log(`\nReport: ${r.canGenerateReport ? '✅ CAN GENERATE' : '❌ BLOCKED'}`);
                if (r.reportBlockers?.length) {
                    console.log(`Blockers: ${r.reportBlockers.join('; ')}`);
                }
            }
            
            console.log(`\n${'='.repeat(50)}`);
            const canReport = results.filter(r => r.canGenerateReport).length;
            console.log(`\nSummary: ${canReport}/${results.length} clients can generate report`);
            process.exit(0);
        })
        .catch(e => {
            console.error('Error:', e.message);
            process.exit(1);
        });
}

module.exports = {
    validateClientFull,
    validateAllClients,
    validateGoogleAds,
    validateAnalytics,
    validateSEO,
    validateBacklink,
    validateOutbound,
    validateMetaAds,
    validateGSC,
    getDivisionScores,
    getKPITargets,
    getStrategyPatterns,
    getWorkPlanProgress,
    isDivisionActive,
    DATA_SOURCES,
    FRESHNESS_THRESHOLDS
};
