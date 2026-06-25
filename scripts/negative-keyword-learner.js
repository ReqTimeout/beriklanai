#!/usr/bin/env node
/**
 * negative-keyword-learner.js v2
 * Learn from BUSINESS CONTEXT vs ACTUAL ADVERTISED KEYWORDS
 *
 * LOGIC:
 * 1. Get current advertised keywords from Google Ads API
 * 2. Compare against client business context (products/services)
 * 3. Identify irrelevant keywords (keyword does not match business)
 * 4. Add to negative list BEFORE waste happens (proactive)
 *
 * Run: node scripts/negative-keyword-learner.js [--client-id xxx]
 */

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MAPPING_PATH = '/root/.openclaw/workspace/config/domain-mapping.json';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const adsApi = new GoogleAdsApi();

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
    });
}

function loadDomainMappingSync() {
    if (!fs.existsSync(MAPPING_PATH)) return null;
    try {
        return JSON.parse(fs.readFileSync(MAPPING_PATH, 'utf8'));
    } catch(e) {
        return null;
    }
}

// Normalize text for matching
function normalizeText(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Extract business context from client's business_context.md
function loadBusinessContext(domain) {
    const bcPath = `/root/.openclaw/workspace/memory/clients/${domain}/business_context.md`;
    if (!fs.existsSync(bcPath)) return null;

    const content = fs.readFileSync(bcPath, 'utf8');
    const info = {
        products: [],
        services: [],
        negatives: [],
        removed: []
    };

    // Extract products section
    const productsMatch = content.match(/### Keywords[\s\S]*?(?=###|\n##|\n---)/i);
    if (productsMatch) {
        const lines = productsMatch[0].split('\n');
        for (const line of lines) {
            const cleaned = line.replace(/^[-•\*#\s]+/, '').trim();
            if (cleaned && cleaned.length > 2 && !cleaned.startsWith('Keyword')) {
                info.products.push(normalizeText(cleaned));
            }
        }
    }

    // Extract negative keywords
    const negMatch = content.match(/### Negative Keywords[\s\S]*?(?=###|\n##|\n---)/i);
    if (negMatch) {
        const lines = negMatch[0].split('\n');
        for (const line of lines) {
            const cleaned = line.replace(/^[-•\*#\s]+/, '').trim();
            if (cleaned && !cleaned.startsWith('Negative')) {
                info.negatives.push(normalizeText(cleaned));
            }
        }
    }

    // Extract removed keywords (these are IRRELEVANT)
    const removedMatch = content.match(/## Keywords REMOVED[\s\S]*?(?=###|\n##|\n---|$)/i);
    if (removedMatch) {
        const lines = removedMatch[0].split('\n');
        for (const line of lines) {
            const match = line.match(/❌\s*"([^"]+)"/);
            if (match) {
                info.removed.push(normalizeText(match[1]));
            }
            const removedMatch2 = line.match(/❌ REMOVE:\s*"([^"]+)"/);
            if (removedMatch2) {
                info.removed.push(normalizeText(removedMatch2[1]));
            }
        }
    }

    return info;
}

// Check if keyword is relevant to business context
function isKeywordRelevant(keyword, context) {
    const normKw = normalizeText(keyword);

    // Check against removed keywords (definitely irrelevant)
    for (const removed of context.removed) {
        if (removed.length >= 3 && normKw.includes(removed)) return false;
        if (removed.length >= 3 && normKw.split(' ').includes(removed)) return false;
    }

    // Check against negatives
    for (const neg of context.negatives) {
        if (neg.length >= 3 && normKw.includes(neg)) return false;
        if (neg.length >= 3 && normKw.split(' ').includes(neg)) return false;
    }

    // Check if keyword matches any product/service keyword
    let hasPositiveMatch = false;
    for (const product of context.products) {
        if (product.length >= 3) {
            // Check if keyword contains product term OR product contains keyword term
            if (normKw.includes(product) || product.split(' ').some(t => normKw.includes(t))) {
                hasPositiveMatch = true;
                break;
            }
        }
    }

    // If no positive match at all, keyword may be irrelevant
    if (!hasPositiveMatch && context.products.length > 0) {
        // Check for common irrelevant patterns
        const irrelevantPatterns = [
            'tutorial', 'cara buat', 'cara membuat', 'diy', 'buat sendiri',
            'murah', 'cheap', 'jual', 'beli', 'harga', 'Harga',
            'free', 'gratis', 'job', 'lowongan', 'kerja',
            'gamis', 'fashion', 'muslimah', 'baju',
            'toko', 'online shop', 'marketplace',
            'tutorial', 'belajar', 'kursus'
        ];

        for (const pattern of irrelevantPatterns) {
            if (normKw.includes(pattern)) return false;
        }
    }

    return true;
}

// Get all advertised keywords for a client from Google Ads API
async function getClientKeywords(clientId, customerId, loginCustomerId) {
    try {
        const query = `
            SELECT
                campaign.id,
                campaign.name,
                ad_group_criterion.keyword.text,
                ad_group_criterion.keyword.match_type,
                metrics.clicks,
                metrics.cost_micros,
                metrics.conversions
            FROM keyword_view
            WHERE metrics.clicks > 0
            ORDER BY metrics.cost_micros DESC
            LIMIT 100
        `;

        const result = await adsApi.query(customerId, query, { loginCustomerId });
        return result.results || [];
    } catch(e) {
        console.error('[NegativeKeyword-Learner] API error:', e.message.split('\n')[0]);
        return [];
    }
}

// Main learning function
async function learnForClient(client, domainMapping) {
    const { client_id: clientId, nama: clientName, domain } = client;
    const clientMapping = domainMapping?.domains?.[domain];
    const customerId = clientMapping?.ads?.customer_id;
    if (!customerId) return { client_id: clientId, status: 'skip', reason: 'no_customer_id' };

    const loginCustomerId = clientMapping?.ads?.login_customer_id || '9678844213';
    const context = loadBusinessContext(domain);
    if (!context) return { client_id: clientId, status: 'skip', reason: 'no_business_context' };

    console.log(`\n[${clientName}] Learning from ${domain}`);
    console.log(`  Products: ${context.products.slice(0, 5).join(', ')}`);
    console.log(`  Negatives: ${context.negatives.slice(0, 5).join(', ')}`);
    console.log(`  Removed: ${context.removed.slice(0, 5).join(', ')}`);

    const keywords = await getClientKeywords(clientId, customerId, loginCustomerId);
    console.log(`  Keywords from API: ${keywords.length}`);

    // Classify each keyword
    const relevant = [];
    const irrelevant = [];

    for (const kw of keywords) {
        const keywordText = kw.adGroupCriterion?.keyword?.text || '';
        const clicks = Number(kw.metrics?.clicks || 0);
        const spend = Number(kw.metrics?.costMicros || 0) / 1000000;
        const conversions = Number(kw.metrics?.conversions || 0);

        if (!keywordText) continue;

        const isRelevant = isKeywordRelevant(keywordText, context);

        const kwData = {
            text: keywordText,
            clicks,
            spend,
            conversions,
            cpa: conversions > 0 ? spend / conversions : null,
            campaign: kw.campaign?.name || '',
            matchType: kw.adGroupCriterion?.keyword?.matchType || ''
        };

        if (isRelevant) {
            relevant.push(kwData);
        } else {
            irrelevant.push(kwData);
        }
    }

    console.log(`  Relevant: ${relevant.length}, Irrelevant: ${irrelevant.length}`);

    // Log irrelevant keywords to decision log (for learning)
    const now = new Date().toISOString();
    const dateYmd = now.split('T')[0];
    let autoApplied = 0;

    for (const kw of irrelevant) {
        if (kw.spend < 30000) continue; // Only auto-apply if meaningful spend

        try {
            db.run(`
                INSERT INTO negative_keyword_decision_log
                (client_id, date_ymd, search_term, decision, reason, source, spend, clicks, created_at)
                VALUES (?, ?, ?, 'learned_irrelevant', ?, 'negative-keyword-learner', ?, ?, ?)
            `, [clientId, dateYmd, kw.text, `Business context mismatch | CPA:${kw.cpa}|campaign:${kw.campaign}`, kw.spend, kw.clicks, now]);
            autoApplied++;
        } catch(e) {
            // Duplicate or other error, skip
        }
    }

    return {
        client_id: clientId,
        client_name: clientName,
        domain,
        status: 'ok',
        total_keywords: keywords.length,
        relevant: relevant.length,
        irrelevant: irrelevant.length,
        auto_learned: autoApplied,
        top_irrelevant: irrelevant.slice(0, 5).map(k => k.text),
        top_relevant: relevant.slice(0, 5).map(k => k.text)
    };
}

async function main() {
    const args = process.argv.slice(2);
    const clientIdArg = args.find((a, i) => a === '--client-id' && args[i + 1]);
    const domainMapping = loadDomainMappingSync();

    if (clientIdArg) {
        const clientId = args[args.indexOf(clientIdArg) + 1];
        const client = await dbGet('SELECT client_id, nama, domain FROM clients WHERE client_id = ?', [clientId]);
        if (!client) {
            console.log('Client not found:', clientId);
            process.exit(1);
        }
        const result = await learnForClient(client, domainMapping);
        console.log(JSON.stringify(result, null, 2));
    } else {
        // Run for all active clients
        const clients = await dbAll("SELECT client_id, nama, domain FROM clients WHERE status = 'active' AND domain IS NOT NULL");

        console.log(`[NegativeKeyword-Learner] Processing ${clients.length} clients...`);

        const results = [];
        for (const client of clients) {
            try {
                const result = await learnForClient(client, domainMapping);
                results.push(result);
            } catch(e) {
                console.error(`[${client.nama}] Error:`, e.message);
                results.push({ client_id: client.client_id, client_name: client.nama, status: 'error', error: e.message });
            }
        }

        const successCount = results.filter(r => r.status === 'ok').length;
        console.log(`\n[NegativeKeyword-Learner] Done. ${successCount}/${clients.length} clients processed.`);

        // Summary
        const irrelevantTotal = results.reduce((sum, r) => sum + (r.irrelevant || 0), 0);
        const learnedTotal = results.reduce((sum, r) => sum + (r.auto_learned || 0), 0);
        console.log(`Total irrelevant keywords detected: ${irrelevantTotal}`);
        console.log(`Auto-learned (logged for review): ${learnedTotal}`);

        console.log(JSON.stringify({ ok: true, results }, null, 2));
    }

    db.close();
}

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('negative-keyword-learner', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('negative-keyword-learner', 'error', e.message).catch(() => {});
            console.error('[NegativeKeyword-Learner] Fatal:', e.message);
            process.exit(1);
        });
}

module.exports = { learnForClient, loadBusinessContext, isKeywordRelevant };