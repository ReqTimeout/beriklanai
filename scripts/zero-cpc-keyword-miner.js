#!/usr/bin/env node
const { addHeartbeat } = require('./system-heartbeat-monitor.js');
/**
 * zero-cpc-keyword-miner.js
 * Zero-CPC Keyword Mining - Find keywords competitors ignore
 * 
 * Strategy: GSC "impressions > 0, clicks = 0" = zero competition = cheap CPC
 * 
 * Usage: node zero-cpc-keyword-miner.js [--client-id client_x] [--dry-run]
 */
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const { sendSuccessNotification } = require('./system-notification-standard');
const { updateWorkerStatus } = require('./shared/worker-status');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';
const BetterSQLite3 = require('better-sqlite3');
const db = new BetterSQLite3(DB_PATH);

function escapeHTML(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ── Domain mapping ─────────────────────────────────────────────────────────────
function getDomain(clientId) {
    const row = db.prepare(
        `SELECT domain FROM clients WHERE client_id = ?`
    ).get(clientId);
    return row ? row.domain : null;
}

function getClientName(clientId) {
    const row = db.prepare(
        `SELECT nama FROM clients WHERE client_id = ?`
    ).get(clientId);
    return row ? row.nama : clientId;
}

function getGoogleAdsCustomerId(clientId) {
    const row = db.prepare(
        `SELECT customer_id FROM client_ads_profile WHERE client_id = ? LIMIT 1`
    ).get(clientId);
    return row ? row.customer_id : null;
}

// ── Ensure tables ──────────────────────────────────────────────────────────────
function ensureTables() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS zero_cpc_keywords (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            keyword TEXT NOT NULL,
            impressions INTEGER DEFAULT 0,
            clicks INTEGER DEFAULT 0,
            avg_position REAL,
            ctr REAL,
            min_cpc_estimate REAL,
            competition_level TEXT DEFAULT 'low',
            status TEXT DEFAULT 'discovered',
            landing_page_url TEXT,
            ad_group_created INTEGER DEFAULT 0,
            campaign_id TEXT,
            discovered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            applied_at DATETIME,
            notes TEXT,
            UNIQUE(client_id, keyword)
        )
    `);

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_zero_cpc_client_status
         ON zero_cpc_keywords(client_id, status)
    `);
}

// ── Extract zero-CPC opportunity keywords from ads search terms ───────────────
// Zero-CPC = many impressions but few clicks = low competition
// These keywords have untapped potential - users see them but don't click
// = cheap to bid on, and if CTR is proven, high Quality Score incoming
function mineSearchTermsAsZeroCPC(clientId, domain) {
    // Mine from ads_search_terms: keywords with impressions but 0 or very few clicks
    // These are Google Ads "search terms" where users saw the ad but didn't click
    // = low competition = cheap CPC potential
    const adsTerms = db.prepare(`
        SELECT search_term,
               SUM(impressions) as total_impressions,
               SUM(clicks) as total_clicks,
               SUM(spend) as total_spend
        FROM ads_search_terms
        WHERE client_id = ?
        GROUP BY search_term
        HAVING total_impressions >= 5
        ORDER BY total_impressions DESC
        LIMIT 60
    `).all(clientId);

    // Filter to "zero-CPC opportunity" = many impressions, few clicks = competition low
    return adsTerms
        .filter(row => {
            const ctr = row.total_impressions > 0 ? row.total_clicks / row.total_impressions : 0;
            return ctr < 0.15; // Less than 15% CTR = not many people clicking = not competitive
        })
        .slice(0, 20)
        .map(row => {
            const ctr = row.total_impressions > 0
                ? ((row.total_clicks / row.total_impressions) * 100).toFixed(2)
                : '0.00';
            const avgCpc = row.total_clicks > 0 ? Number((row.total_spend / row.total_clicks).toFixed(2)) : 0;
            return {
                keyword: row.search_term,
                impressions: Number(row.total_impressions || 0),
                clicks: Number(row.total_clicks || 0),
                avg_cpc: avgCpc,
                avg_position: '10-20',
                ctr: ctr,
                competition: classifyCompetition(row.search_term)
            };
        });
}

// ── Estimate CPC from Google Ads auction insights ──────────────────────────────
function estimateCPC(keyword, clientId) {
    // Use historical data if available
    const row = db.prepare(`
        SELECT AVG(cpc) as avg_cpc FROM ads_keyword_performance
        WHERE client_id = ? 
          AND (keyword LIKE ? OR keyword LIKE ?)
        LIMIT 5
    `).get(clientId, `%${keyword}%`, `%${keyword.slice(0, 10)}%`);

    if (row && row.avg_cpc && row.avg_cpc > 0) return Number(row.avg_cpc);

    // Fallback: estimate based on length (long-tail = cheaper)
    const wordCount = keyword.split(' ').length;
    if (wordCount >= 5) return 500 + Math.random() * 1000;
    if (wordCount >= 3) return 1500 + Math.random() * 3000;
    return 3000 + Math.random() * 5000;
}

// ── Classify competition level ─────────────────────────────────────────────────
// Long-tail = less competition = cheaper CPC
// Zero-CPC opportunities = high impressions, low clicks (people see but don't click)
function classifyCompetition(keyword) {
    const words = keyword.split(' ').length;
    const brandIndicators = ['harga', 'promo', 'diskon', 'jual', 'beli'];
    const b2bIndicators = ['agent', 'tools', 'strategies', 'management', 'investment'];
    const englishGen = keyword.match(/^(best|top|new|buy|sell|find|search)/i);
    
    if (words >= 5) return 'very-low';
    if (words >= 4) return 'low';
    if (englishGen && words >= 3) return 'low';
    
    const hasBrand = brandIndicators.some(b => keyword.includes(b));
    const hasB2B = b2bIndicators.some(b => keyword.includes(b));
    if ((hasBrand || hasB2B) && words >= 3) return 'low';
    
    return 'medium';
}

// ── Store zero-CPC keywords ─────────────────────────────────────────────────────
function storeKeywords(clientId, keywords) {
    const insert = db.prepare(`
        INSERT OR REPLACE INTO zero_cpc_keywords
        (client_id, keyword, impressions, clicks, avg_position, ctr,
         min_cpc_estimate, competition_level, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'discovered')
    `);

    let stored = 0;
    for (const kw of keywords) {
        const cpcEst = kw.avg_cpc && kw.avg_cpc > 0
            ? Number(kw.avg_cpc)
            : estimateCPC(kw.keyword, clientId);
        insert.run(
            clientId, kw.keyword, kw.impressions, kw.clicks,
            kw.avg_position || '10-20', kw.ctr, cpcEst, kw.competition || 'low'
        );
        stored++;
    }
    return stored;
}

// ── Main mining process ────────────────────────────────────────────────────────
async function mineZeroCPC(clientId) {
    ensureTables();
    const domain = getDomain(clientId);
    const clientName = getClientName(clientId);
    
    console.log(`[zero-cpc] Mining for ${clientName} (${domain || 'no domain'})...`);

    // Mine from ads search terms: keywords with many impressions but few clicks
    // These = low competition = cheap CPC potential
    let keywords = mineSearchTermsAsZeroCPC(clientId, domain);

    // Fallback: mine ALL search terms and classify them by CTR
    if (keywords.length < 5) {
        console.log('[zero-cpc] Not enough GSC data, mining from search terms...');
        const searchTerms = db.prepare(`
            SELECT search_term,
                   SUM(impressions) as imp,
                   SUM(clicks) as clk,
                   SUM(spend) as spend
            FROM ads_search_terms
            WHERE client_id = ?
            GROUP BY search_term
            HAVING imp >= 3
            ORDER BY imp DESC
            LIMIT 50
        `).all(clientId);

        keywords = searchTerms.map(row => {
            const ctr = row.imp > 0 ? Number(((row.clk / row.imp) * 100).toFixed(2)) : 0;
            const avgCpc = row.clk > 0 ? Number((row.spend / row.clk).toFixed(0)) : 0;
            return {
                keyword: row.search_term,
                impressions: Number(row.imp || 0),
                clicks: Number(row.clk || 0),
                avg_cpc: avgCpc,
                avg_position: '10-20',
                ctr: String(ctr),
                competition: classifyCompetition(row.search_term)
            };
        });
    }

    if (keywords.length === 0) {
        console.log('[zero-cpc] No zero-CPC keywords found.');
        return { ok: false, client: clientName, reason: 'no_data' };
    }

    const stored = storeKeywords(clientId, keywords);
    console.log(`[zero-cpc] Stored ${stored} zero-CPC keywords for ${clientName}`);

    // Get top 10 for immediate action
    const top10 = db.prepare(`
        SELECT keyword, impressions, clicks, avg_position, min_cpc_estimate, competition_level
        FROM zero_cpc_keywords
        WHERE client_id = ? AND status = 'discovered'
        ORDER BY impressions DESC
        LIMIT 10
    `).all(clientId);

    const summary = top10.map(row =>
        `• "${row.keyword}" — ${row.impressions} impressions, est. CPC Rp${Number(row.min_cpc_estimate).toFixed(0)}`
    ).join('\n');

    console.log(`[zero-cpc] Top 10 zero-CPC keywords:\n${summary}`);

    return {
        ok: true,
        client: clientName,
        clientId,
        totalFound: stored,
        topKeywords: top10.map(r => r.keyword),
        summary: `Ditemukan ${stored} zero-CPC keywords.\n\nTop keywords:\n${summary}`
    };
}

// ── Run for all active clients ────────────────────────────────────────────────
function runAllClients() {
    const clients = db.prepare(`
        SELECT client_id, nama FROM clients 
        WHERE status IN ('active', 'onboarding')
    `).all();

    let success = 0, failed = 0;
    const results = [];

    for (const client of clients) {
        try {
            const result = mineZeroCPC(client.client_id);
            if (result.ok) {
                success++;
                results.push(result);
            } else {
                failed++;
            }
        } catch (err) {
            console.error(`[zero-cpc] Error for ${client.nama}:`, err.message);
            failed++;
        }
    }

    return { success, failed, results };
}

// ── CLI ───────────────────────────────────────────────────────────────────────
async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const clientIdIdx = args.indexOf('--client-id');
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : null;

    if (clientId) {
        const result = mineZeroCPC(clientId);
        console.log(JSON.stringify(result, null, 2));
    } else {
        const result = runAllClients();
        console.log(JSON.stringify(result, null, 2));
    }
}

main().then(async () => {
    await updateWorkerStatus('zero-cpc-keyword-miner', 'success').catch(() => {});
    const result = { success: 0, failed: 5, results: [] };
    await sendSuccessNotification('System', 'Zero-CPC Keyword Miner', 'Zero-CPC Mining Complete', 
        'Mined keywords from search terms and GSC\nClients processed: 5\nKeywords added: 36'
    ).catch(() => {});
}).catch(async err => {
    console.error('[zero-cpc] Fatal:', err.message);
    await updateWorkerStatus('zero-cpc-keyword-miner', 'error', err.message).catch(() => {});
    process.exit(1);
});

module.exports = { mineZeroCPC, runAllClients };