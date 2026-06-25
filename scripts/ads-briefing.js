#!/usr/bin/env node
/**
 * ADS BRIEFING - Daily Google Ads Analysis
 * Purpose: Generate brief insights from ads data for morning/evening briefing
 * Runs: Daily (integrates with briefing-orchestrator)
 * 
 * Data Flow:
 * ads_snapshots → ads_briefing → briefing_orchestrator → Bos
 */

require('dotenv').config();
const BetterSqlite = require('better-sqlite3');
const path = require('path');
const {
    GOOGLE_ADS_DAY_KEY_SQL,
    buildGoogleAdsTotalsQuery,
    buildGoogleAdsCampaignBreakdownQuery,
} = require('./utils/google-ads-aggregates');

const DB_PATH = path.join(__dirname, '../agency.db');
const db = new BetterSqlite(DB_PATH);

function log(msg) {
    console.log(`[AdsBriefing] ${new Date().toISOString()} ${msg}`);
}

function formatRp(value) {
    return 'Rp ' + Number(value || 0).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function toJakartaYmd(offsetDays = 0) {
    const date = new Date();
    date.setDate(date.getDate() + Number(offsetDays || 0));
    return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
}

function parseJsonArraySafe(raw) {
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function normalizeCampaignMetrics(row) {
    const spend = Number(row?.spend_rp ?? row?.spend ?? 0);
    const impressions = Number(row?.impressions ?? row?.impr ?? 0);
    const clicks = Number(row?.clicks ?? 0);
    const conversions = Number(row?.conversions ?? row?.conv ?? 0);
    const cpa = row?.cpa != null
        ? Number(row.cpa)
        : (conversions > 0 ? spend / conversions : null);

    return {
        campaign_id: String(row?.campaign_id || '').trim(),
        campaign_name: String(row?.campaign_name || row?.name || 'Campaign Aktif').trim() || 'Campaign Aktif',
        campaign_status: row?.campaign_status || row?.status || null,
        spend_rp: spend,
        impressions,
        clicks,
        conversions,
        cpa,
    };
}

function getAdsDailyHealthRow(clientId, dateKey) {
    return db.prepare(
        `SELECT total_spend, total_clicks, total_impressions, total_conversions, avg_cpa, campaigns_json
         FROM ads_daily_health
         WHERE client_id = ? AND date_key = ?
         LIMIT 1`
    ).get(clientId, dateKey);
}

function getGoogleAdsDayMetrics(clientId, dateKey) {
    const healthRow = getAdsDailyHealthRow(clientId, dateKey);
    if (healthRow) {
        return {
            spend: Number(healthRow.total_spend || 0),
            conversions: Number(healthRow.total_conversions || 0),
            clicks: Number(healthRow.total_clicks || 0),
            impressions: Number(healthRow.total_impressions || 0),
            avg_cpa: healthRow.avg_cpa != null ? Number(healthRow.avg_cpa) : null,
            campaigns: parseJsonArraySafe(healthRow.campaigns_json).map(normalizeCampaignMetrics),
        };
    }

    const fallbackRow = db.prepare(
        buildGoogleAdsTotalsQuery({
            whereSql: `client_id = ? AND ${GOOGLE_ADS_DAY_KEY_SQL} = ?`,
        }).replace(
            'COALESCE(SUM(conversions), 0) AS conversions,',
            `COALESCE(SUM(conversions), 0) AS conversions,\n               CASE WHEN COALESCE(SUM(conversions), 0) > 0\n                    THEN COALESCE(SUM(spend), 0) / COALESCE(SUM(conversions), 0)\n                    ELSE NULL\n               END AS avg_cpa,`
        )
    ).get(clientId, dateKey) || {};

    const fallbackCampaigns = db.prepare(
        buildGoogleAdsCampaignBreakdownQuery({
            whereSql: `client_id = ? AND ${GOOGLE_ADS_DAY_KEY_SQL} = ?`,
            limit: 50,
        })
    ).all(clientId, dateKey).map(normalizeCampaignMetrics);

    return {
        spend: Number(fallbackRow.spend || 0),
        conversions: Number(fallbackRow.conversions || 0),
        clicks: Number(fallbackRow.clicks || 0),
        impressions: Number(fallbackRow.impressions || 0),
        avg_cpa: fallbackRow.avg_cpa != null ? Number(fallbackRow.avg_cpa) : null,
        campaigns: fallbackCampaigns,
    };
}

function getGoogleAdsWeekAverage(clientId, weekStart, yesterdayDate) {
    const healthAvg = db.prepare(
        `SELECT AVG(total_spend) AS avg_spend,
                AVG(total_conversions) AS avg_conversions,
                AVG(avg_cpa) AS avg_cpa
         FROM ads_daily_health
         WHERE client_id = ?
           AND date_key >= ?
           AND date_key <= ?`
    ).get(clientId, weekStart, yesterdayDate);

    if (healthAvg && (healthAvg.avg_spend !== null || healthAvg.avg_conversions !== null || healthAvg.avg_cpa !== null)) {
        return healthAvg;
    }

    return db.prepare(`
        SELECT
            AVG(daily_spend) as avg_spend,
            AVG(daily_conversions) as avg_conversions,
            AVG(daily_cpa) as avg_cpa
        FROM (
            SELECT
                day_key,
                SUM(spend) as daily_spend,
                SUM(conversions) as daily_conversions,
                CASE WHEN SUM(conversions) > 0
                    THEN SUM(spend) / SUM(conversions)
                    ELSE NULL
                END as daily_cpa
            FROM (${buildGoogleAdsTotalsQuery({
                whereSql: `client_id = ? AND ${GOOGLE_ADS_DAY_KEY_SQL} >= ? AND ${GOOGLE_ADS_DAY_KEY_SQL} <= ?`,
                groupBy: ['day_key'],
            })})
            GROUP BY day_key
        )
    `).get(clientId, weekStart, yesterdayDate);
}

// ============================================================================
// 1. GET YESTERDAY'S PERFORMANCE
// ============================================================================
function getYesterdayPerformance() {
    const yesterdayDate = toJakartaYmd(-1);
    const clients = db.prepare(`
        SELECT DISTINCT c.client_id, c.nama, c.layanan
        FROM clients c 
        WHERE c.status = 'active'
    `).all();
    
    const performance = [];
    
    for (const client of clients) {
        const layanan = JSON.parse(client.layanan || '[]');
        if (!layanan.includes('google-ads')) continue;
        const yesterdayData = getGoogleAdsDayMetrics(client.client_id, yesterdayDate);
        const weekStart = toJakartaYmd(-8);
        const weekAvg = getGoogleAdsWeekAverage(client.client_id, weekStart, yesterdayDate);
        
        performance.push({
            client_id: client.client_id,
            client_name: client.nama,
            yesterday: yesterdayData,
            week_avg: weekAvg,
            layanan
        });
    }
    
    return { date: yesterdayDate, performance };
}

// ============================================================================
// 2. ANALYZE WINNING/LOSING CAMPAIGNS
// ============================================================================
function analyzeCampaigns(yesterday) {
    const analysis = [];
    
    for (const client of yesterday.performance) {
        const campaigns = Array.isArray(client.yesterday?.campaigns) && client.yesterday.campaigns.length > 0
            ? client.yesterday.campaigns.map(normalizeCampaignMetrics)
            : db.prepare(
                buildGoogleAdsCampaignBreakdownQuery({
                    whereSql: "client_id = ? AND datetime(timestamp) >= datetime('now', '-7 days')",
                    limit: 50,
                }).replace('COALESCE(SUM(daily.spend), 0) AS spend,', 'COALESCE(SUM(daily.spend), 0) AS spend_rp,')
                  .replace('COALESCE(SUM(daily.conversions), 0) AS conversions,', `COALESCE(SUM(daily.conversions), 0) AS conversions,\n            CASE WHEN COALESCE(SUM(daily.conversions), 0) > 0\n                THEN COALESCE(SUM(daily.spend), 0) / COALESCE(SUM(daily.conversions), 0)\n                ELSE NULL\n            END AS cpa,`)
            ).all(client.client_id).map(normalizeCampaignMetrics);
        
        if (campaigns.length === 0) continue;
        
        // Get target CPA from client goals
        // Default targets if not set
        const targets = {
            target_cpa: 50000, // Rp 50k default
            target_ctr: 0.02,  // 2% minimum
            target_conversion_rate: 0.03 // 3% minimum
        };
        
        // Analyze each campaign
        const campaignAnalysis = campaigns.map(c => {
            let status = 'stable';
            let insight = '';
            
            // Winning: CPA below target
            if (c.cpa && c.cpa < targets.target_cpa) {
                status = 'winning';
                insight = `CPA ${formatRp(c.cpa)} - ${((targets.target_cpa - c.cpa) / targets.target_cpa * 100).toFixed(0)}% below target`;
            }
            // Losing: CPA above target OR zero conversions with spend
            else if ((c.cpa && c.cpa > targets.target_cpa * 1.5) || (c.spend_rp > 50000 && c.conversions == 0)) {
                status = 'losing';
                if (c.conversions == 0 && c.spend_rp > 0) {
                    insight = `Spend ${formatRp(c.spend_rp)} but 0 conversions - REVIEW NEEDED`;
                } else {
                    insight = `CPA ${formatRp(c.cpa)} - ${((c.cpa ? c.cpa : 0) / targets.target_cpa * 100 - 100).toFixed(0)}% above target`;
                }
            }
            // Stable: CPA within range
            else if (c.cpa) {
                insight = `CPA ${formatRp(c.cpa)} - within target range`;
            } else if (c.spend_rp > 0) {
                insight = `Spend ${formatRp(c.spend_rp)}, 0 conversions`;
            }
            
            // CTR analysis
            const ctr = c.clicks / c.impressions;
            if (ctr < targets.target_ctr) {
                insight += ` | CTR ${(ctr * 100).toFixed(1)}% below ${(targets.target_ctr * 100)}% target`;
            }
            
            return {
                campaign_id: c.campaign_id,
                campaign_name: c.campaign_name,
                impressions: c.impressions,
                clicks: c.clicks,
                spend_rp: c.spend_rp,
                conversions: c.conversions,
                cpa: c.cpa,
                status,
                insight
            };
        });
        
        // Summary
        const winning = campaignAnalysis.filter(c => c.status === 'winning');
        const losing = campaignAnalysis.filter(c => c.status === 'losing');
        const stable = campaignAnalysis.filter(c => c.status === 'stable');
        
        analysis.push({
            client_id: client.client_id,
            client_name: client.client_name,
            campaigns: campaignAnalysis,
            summary: {
                total: campaigns.length,
                winning: winning.length,
                losing: losing.length,
                stable: stable.length
            }
        });
    }
    
    return analysis;
}

// ============================================================================
// 3. GENERATE BRIEF INSIGHTS
// ============================================================================
function generateBriefInsights(yesterday, analysis) {
    const insights = {
        date: yesterday.date,
        generated_at: new Date().toISOString(),
        clients: []
    };
    
    for (const client of analysis) {
        const yesterdayData = yesterday.performance.find(p => p.client_id === client.client_id);
        
        if (!yesterdayData) continue;
        
        const brief = {
            client_name: client.client_name,
            yesterday_summary: {
                spend: formatRp(yesterdayData.yesterday?.spend || 0),
                impressions: yesterdayData.yesterday?.impressions || 0,
                clicks: yesterdayData.yesterday?.clicks || 0,
                conversions: yesterdayData.yesterday?.conversions || 0,
                avg_cpa: yesterdayData.yesterday?.avg_cpa ? formatRp(yesterdayData.yesterday.avg_cpa) : '-'
            },
            week_comparison: {
                avg_spend: formatRp(yesterdayData.week_avg?.avg_spend || 0),
                avg_conversions: Math.round(yesterdayData.week_avg?.avg_conversions || 0)
            },
            winning_campaigns: client.campaigns
                .filter(c => c.status === 'winning')
                .map(c => ({
                    name: c.campaign_name,
                    insight: c.insight
                })),
            losing_campaigns: client.campaigns
                .filter(c => c.status === 'losing')
                .map(c => ({
                    name: c.campaign_name,
                    insight: c.insight
                })),
            recommendations: []
        };
        
        // Generate recommendations
        if (brief.losing_campaigns.length > 0) {
            brief.recommendations.push(`Review ${brief.losing_campaigns.length} underperforming campaign(s) - consider reducing budget`);
        }
        if (brief.winning_campaigns.length > 0) {
            brief.recommendations.push(`Scale ${brief.winning_campaigns.length} winning campaign(s) - increase budget`);
        }
        if (yesterdayData.yesterday?.conversions == 0 && yesterdayData.yesterday?.spend > 50000) {
            brief.recommendations.push(`ALERT: Spent but no conversions - check campaign settings`);
        }
        if (brief.winning_campaigns.length === 0 && brief.losing_campaigns.length === 0) {
            brief.recommendations.push(`All campaigns within target range`);
        }
        
        insights.clients.push(brief);
    }
    
    return insights;
}

// ============================================================================
// 4. SAVE TO DATABASE
// ============================================================================
function saveBriefToDB(insights) {
    // Create table if not exists
    db.exec(`
        CREATE TABLE IF NOT EXISTS ads_briefing (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            brief_date TEXT NOT NULL,
            data_json TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    const insert = db.prepare(`
        INSERT INTO ads_briefing (client_id, brief_date, data_json)
        VALUES (?, ?, ?)
    `);
    
    for (const client of insights.clients) {
        const clientData = insights.performance?.find(p => p.client_name === client.client_name);
        insert.run(
            clientData?.client_id || client.client_id,
            insights.date,
            JSON.stringify(client)
        );
    }
    
    log(`Saved briefing for ${insights.clients.length} clients`);
}

// ============================================================================
// 5. GENERATE BRIEF FOR BRIEFING ORCHESTRATOR
// ============================================================================
function generateBriefText(insights) {
    let brief = '';
    
    for (const client of insights.clients) {
        brief += `\n📊 ${client.client_name}\n`;
        brief += `━━━━━━━━━━━━━━━\n`;
        
        brief += `📅 Kemarin:\n`;
        brief += `• Spend: ${client.yesterday_summary.spend}\n`;
        brief += `• Impressions: ${client.yesterday_summary.impressions?.toLocaleString() || 0}\n`;
        brief += `• Clicks: ${client.yesterday_summary.clicks || 0}\n`;
        brief += `• Conv: ${client.yesterday_summary.conversions || 0}\n`;
        brief += `• CPA: ${client.yesterday_summary.avg_cpa || '-'}\n`;
        
        if (client.winning_campaigns.length > 0) {
            brief += `\n🔥 Winning:\n`;
            client.winning_campaigns.forEach(c => {
                brief += `• ${c.name}: ${c.insight}\n`;
            });
        }
        
        if (client.losing_campaigns.length > 0) {
            brief += `\n❌ Underperforming:\n`;
            client.losing_campaigns.forEach(c => {
                brief += `• ${c.name}: ${c.insight}\n`;
            });
        }
        
        if (client.recommendations.length > 0) {
            brief += `\n💡 Actions:\n`;
            client.recommendations.forEach(r => {
                brief += `• ${r}\n`;
            });
        }
        
        brief += `\n`;
    }
    
    return brief.trim();
}

// ============================================================================
// MAIN
// ============================================================================
async function main(shiftArg) {
    const shift = shiftArg || process.argv[2] || 'morning'; // morning or evening
    
    log(`Generating ${shift} briefing...`);
    
    try {
        // 1. Get data
        const yesterday = getYesterdayPerformance();
        
        if (yesterday.performance.length === 0) {
            log('No Google Ads clients found');
            return { generated: false };
        }
        
        // 2. Analyze
        const analysis = analyzeCampaigns(yesterday);
        
        // 3. Generate insights
        const insights = generateBriefInsights(yesterday, analysis);
        insights.performance = yesterday.performance;
        
        // 4. Save to DB
        saveBriefToDB(insights);
        
        // 5. Generate text brief
        const briefText = generateBriefText(insights);
        
        log('Briefing generated successfully');
        
        console.log(JSON.stringify({
            success: true,
            shift,
            date: insights.date,
            clients: insights.clients.map(c => ({
                name: c.client_name,
                status: c.winning_campaigns.length > 0 ? 'winning' : 
                        c.losing_campaigns.length > 0 ? 'needs_review' : 'stable'
            })),
            brief_text: briefText
        }, null, 2));
        
        return { generated: true, insights, briefText };
        
    } catch (error) {
        log(`Error: ${error.message}`);
        console.error(error);
        return { generated: false, error: error.message };
    }
}

// Run if called directly
if (require.main === module) {
    main().then(r => {
        if (!r.generated) {
            console.log(JSON.stringify({ success: false, message: 'No data' }));
        }
        process.exit(r.generated ? 0 : 1);
    }).catch(e => {
        console.error(e);
        process.exit(1);
    });
}

module.exports = { main, getYesterdayPerformance, analyzeCampaigns, generateBriefInsights };
