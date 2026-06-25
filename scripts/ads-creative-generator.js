#!/usr/bin/env node
'use strict';

/**
 * ads-creative-generator.js
 * AI-powered Ad Creative Generator
 *
 * Uses Gemini/AI to generate:
 * 1. Responsive search ad headlines and descriptions
 * 2. Display ad copy variations
 * 3. Call-to-action variations
 * 4. A/B test variations
 *
 * Output: Saves to ads_creatives table for review
 *
 * Usage: node ads-creative-generator.js [--client-id X] [--dry-run]
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('../scripts/middleware/skill-bridge');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

let db = null;
let adsApi = null;

// Gemini API for creative generation
const GEMINI_API = process.env.GEMINI_API_URL || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const GEMINI_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_GEMINI_API_KEY;

function openDb() {
    if (!db) {
        db = new sqlite3.Database(DB_PATH);
        db.configure('busyTimeout', 30000);
        db.exec('PRAGMA busy_timeout = 30000; PRAGMA journal_mode = WAL;');
    }
    return db;
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        openDb().run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        openDb().all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        openDb().get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function closeDb() {
    if (db) { db.close(); db = null; }
}

// ─── Get Google Ads clients ─────────────────────────────────────────────────
async function getGoogleAdsClients() {
    return dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id
        FROM clients c
        WHERE c.status = 'active'
          AND c.layanan LIKE '%google-ads%'
        ORDER BY c.nama
    `);
}

// ─── Get Business Context ───────────────────────────────────────────────────
async function getBusinessContext(clientId) {
    const contextPath = `/root/.openclaw/workspace/memory/clients/${clientId}/business_context.md`;
    try {
        const fs = require('fs');
        if (fs.existsSync(contextPath)) {
            return fs.readFileSync(contextPath, 'utf8');
        }
    } catch (_) {}
    return null;
}

// ─── Get Top Performing Keywords ────────────────────────────────────────────
async function getTopKeywords(clientId, limit = 20) {
    return dbAll(`
        SELECT keyword_text
        FROM keyword_intelligence
        WHERE client_id = ? AND status IN ('approved', 'auto_approved', 'published')
        ORDER BY updated_at DESC
        LIMIT ?
    `, [clientId, limit]);
}

// ─── Get existing ad groups for context ─────────────────────────────────────
async function getAdGroups(customerId) {
    const query = `
        SELECT ad_group.id, ad_group.name, campaign.id, campaign.name
        FROM ad_group
        WHERE ad_group.status != 'REMOVED'
        LIMIT 20
    `;
    return adsApi.query(customerId, query);
}

// ─── Save generated creatives ────────────────────────────────────────────────
async function saveCreative({ clientId, campaignId, adGroupId, creativeType, headlines, descriptions, status = 'draft' }) {
    return dbRun(`
        INSERT INTO ads_creatives (
            client_id, campaign_id, ad_group_id, creative_type,
            headlines, descriptions, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
        clientId,
        campaignId,
        adGroupId,
        creativeType,
        JSON.stringify(headlines),
        JSON.stringify(descriptions),
        status
    ]);
}

// ─── Call API for creative generation ───
// Priority: OpenRouter free models (Groq is also a valid fast path) → Gemini (last resort due to quota limits)
const { callOpenRouterApi, callGroqApi } = require('./openrouter-client');

async function generateWithOpenRouter(prompt, retries = 3) {
    // Try Groq direct first (dedicated free tier, fast, no quota issues)
    const groqModels = ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile', 'mixtral-8x7b-32768'];
    for (const model of groqModels) {
        try {
            const response = await callGroqApi(prompt, 1024, 0.7);
            if (response && response.success) {
                const content = response.content?.rawContent || JSON.stringify(response.content);
                if (content) return content;
            }
            console.error(`[Creative] Groq (${model}) failed: ${response?.error || 'empty response'}`);
        } catch (err) {
            console.error(`[Creative] Groq (${model}) error: ${err.message}`);
        }
    }

    // Try OpenRouter free models as second resort
    const openrouterFreeModels = [
        'google/gemini-2.0-flash-exp:free',
        'meta-llama/llama-3.1-8b-instruct:free',
        'qwen/qwen-2.5-72b-instruct:free',
        'mistralai/mistral-7b-instruct:free',
        'openrouter/auto:free'
    ];
    for (const model of openrouterFreeModels) {
        try {
            const result = await callOpenRouterApi(model, prompt, 1024, 0.7);
            if (result && result.success) {
                const content = result.content?.rawContent || JSON.stringify(result.content);
                if (content) return content;
            }
            console.error(`[Creative] OpenRouter (${model}) failed: ${result?.error || 'empty response'}`);
        } catch (err) {
            console.error(`[Creative] OpenRouter (${model}) error: ${err.message}`);
        }
    }

    // Gemini as last resort (has quota limits)
    try {
        const result = await generateWithGemini(prompt);
        if (result) return result;
    } catch (err) {
        console.error(`[Creative] Gemini direct failed: ${err.message}`);
    }

    return null;
}

// Keep Gemini as fallback if OpenRouter fails completely
async function generateWithGemini(prompt) {
    try {
        const https = require('https');
        const GEMINI_KEY = process.env.GEMINI_API_KEY;

        const body = JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
                temperature: 0.7,
                maxOutputTokens: 2048
            }
        });

        const options = {
            hostname: 'generativelanguage.googleapis.com',
            path: `/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_KEY}`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': body.length
            }
        };

        return new Promise((resolve, reject) => {
            const req = https.request(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const parsed = JSON.parse(data);
                        if (parsed.error?.code === 429) {
                            reject(new Error('GEMINI_QUOTA_EXCEEDED'));
                            return;
                        }
                        resolve(parsed.candidates?.[0]?.content?.parts?.[0]?.text || '');
                    } catch (e) {
                        reject(e);
                    }
                });
            });
            req.on('error', reject);
            req.write(body);
            req.end();
        });
    } catch (err) {
        console.error(`[Creative] Gemini error: ${err.message}`);
        return null;
    }
}

// ─── Generate Responsive Search Ads ─────────────────────────────────────────
async function generateResponsiveSearchAds({ clientName, businessContext, keywords, productService }) {
    const topKws = keywords.slice(0, 5).map(k => k.keyword_text || k.keyword || k).filter(Boolean);
    const prompt = `You are an expert Google Ads copywriter. Generate 5 variations of Google Ads responsive search ads for:

Client: ${clientName}
Product/Service: ${productService || 'General service'}
Top Keywords: ${topKws.join(', ') || 'general'}

Business Context:
${businessContext || 'No specific context available'}

For each variation, provide:
- 3 headlines (max 30 chars each)
- 2 descriptions (max 90 chars each)

Format as JSON with no markdown:
{"variations":[{"headlines":["H1","H2","H3"],"descriptions":["D1","D2"]}]}`;

    let response = await generateWithOpenRouter(prompt);
    if (!response) return null;

    try {
        const jsonMatch = response.match(/\{[\s\S]*\}/);
        if (jsonMatch) return JSON.parse(jsonMatch[0]);
    } catch (_) {}

    return { raw: response };
}

// ─── Generate Display Ad Copy ────────────────────────────────────────────────
async function generateDisplayAds({ clientName, businessContext, productService }) {
    const prompt = `You are an expert Google Ads copywriter. Generate 3 variations of Google Display ad copy for:

Client: ${clientName}
Product/Service: ${productService || 'General service'}

Business Context:
${businessContext || 'No specific context available'}

For each variation provide:
- Headline (max 50 chars)
- Description (max 200 chars)
- Call to Action (max 25 chars)

Format as JSON with no markdown:
{"variations":[{"headline":"H","description":"D","cta":"CTA"}]}`;

    let response = await generateWithOpenRouter(prompt);
    if (!response) return null;

    try {
        const jsonMatch = response.match(/\{[\s\S]*\}/);
        if (jsonMatch) return JSON.parse(jsonMatch[0]);
    } catch (_) {}

    return { raw: response };
}

// ─── Main: Generate creatives for a client ────────────────────────────────
async function generateForClient(client, options = {}) {
    const { client_id, nama, google_ads_customer_id } = client;
    const dryRun = options.dryRun || false;

    if (!google_ads_customer_id) {
        console.log(`[Creative] No Google Ads ID for ${nama}`);
        return { clientId: client_id, clientName: nama, status: 'no_ads_id' };
    }

    console.log(`\n[Creative] Generating for ${nama}...`);

    try {
        // Get context
        const businessContext = await getBusinessContext(client_id);
        const topKeywords = await getTopKeywords(client_id, 20);
        const adGroupsRaw = await getAdGroups(google_ads_customer_id);
        const adGroupsList = adGroupsRaw?.results || adGroupsRaw || [];

        const results = {
            clientId: client_id,
            clientName: nama,
            creatives: []
        };

        // Generate responsive search ads for each ad group
        for (const adGroup of adGroupsList.slice(0, 3)) {
            const productService = adGroup.name || adGroup.ad_group?.name || 'General';

            // Generate RSA
            const rsa = await generateResponsiveSearchAds({
                clientName: nama,
                businessContext,
                keywords: topKeywords,
                productService
            });

            if (rsa && rsa.variations) {
                for (const variation of rsa.variations) {
                    if (!dryRun) {
                        await saveCreative({
                            clientId: client_id,
                            campaignId: adGroup.campaignId || adGroup.campaign?.id,
                            adGroupId: adGroup.id || adGroup.ad_group?.id,
                            creativeType: 'responsive_search',
                            headlines: variation.headlines,
                            descriptions: variation.descriptions,
                            status: 'draft'
                        });
                    }
                    results.creatives.push({
                        type: 'responsive_search',
                        adGroup: adGroup.name || adGroup.ad_group?.name || 'General',
                        headlines: variation.headlines,
                        descriptions: variation.descriptions
                    });
                }
            }

            // Generate display ads
            const display = await generateDisplayAds({
                clientName: nama,
                businessContext,
                productService
            });

            if (display && display.variations) {
                for (const variation of display.variations) {
                    if (!dryRun) {
                        await saveCreative({
                            clientId: client_id,
                            campaignId: adGroup.campaignId || adGroup.campaign?.id,
                            adGroupId: adGroup.id || adGroup.ad_group?.id,
                            creativeType: 'display',
                            headlines: [variation.headline],
                            descriptions: [variation.description, variation.cta],
                            status: 'draft'
                        });
                    }
                    results.creatives.push({
                        type: 'display',
                        adGroup: adGroup.name || adGroup.ad_group?.name || 'General',
                        ...variation
                    });
                }
            }
        }

        // Log notification
        if (!dryRun && results.creatives.length > 0) {
            await logNotification({
                clientId: client_id,
                clientName: nama,
                notificationType: NOTIF_TYPES.INFO,
                level: LEVELS.INFO,
                title: `Ad Creatives Generated - ${nama}`,
                message: `Generated ${results.creatives.length} creative variations for ${nama}`,
                data: { count: results.creatives.length },
                sourceScript: 'ads-creative-generator'
            });
        }

        console.log(`[Creative] ${nama}: ${results.creatives.length} creatives generated`);

        return {
            clientId: client_id,
            clientName: nama,
            status: 'success',
            count: results.creatives.length
        };

    } catch (err) {
        console.error(`[Creative] Error for ${nama}: ${err.message}`);
        return { clientId: client_id, clientName: nama, status: 'error', error: err.message };
    }
}

// ─── CLI Parser ──────────────────────────────────────────────────────────────
function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = { clientId: null, dryRun: false };

    for (let i = 0; i < args.length; i++) {
        const token = args[i];
        if (token === '--client-id' && args[i + 1]) {
            options.clientId = args[i + 1];
            i++;
        } else if (token === '--dry-run') {
            options.dryRun = true;
        }
    }
    return options;
}

// ─── Main ───────────────────────────────────────────────────────────────────
async function main() {
    const options = parseArgs(process.argv);
    console.log(`[Creative] Starting... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[Creative] Found ${clients.length} clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) continue;
            const result = await generateForClient(client, options);
            results.push(result);
        }

        console.log('\n========== CREATIVE GENERATION SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName} (${r.status}):`);
            if (r.count !== undefined) {
                console.log(`  Creatives generated: ${r.count}`);
            }
            if (r.error) console.log(`  Error: ${r.error}`);
        }

        return results;
    } finally {
        closeDb();
    }
}

module.exports = {
    generateForClient,
    generateResponsiveSearchAds,
    generateDisplayAds,
    getGoogleAdsClients
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('ads-creative-generator', 'success').catch(() => {});
            console.log('\n[Creative] Done.'); process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('ads-creative-generator', 'error', e.message).catch(() => {});
            console.error('[Creative] Error:', e.message); process.exit(1);
        });
}