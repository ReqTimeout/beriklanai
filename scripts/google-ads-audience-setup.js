#!/usr/bin/env node
'use strict';

/**
 * google-ads-audience-setup.js
 * Google Ads Remarketing & Audience Setup
 *
 * Uses Google Ads API to create remarketing audiences from:
 * 1. Website visitors (via GSC data)
 * 2. CRM customer lists (via imported emails)
 * 3. Conversion data (from ads_search_terms with conversions)
 * 4. Search term patterns (high-intent queries)
 *
 * API: https://developers.google.com/google-ads/api/docs/remarketing/overview
 *
 * Usage: node google-ads-audience-setup.js [--client-id X] [--dry-run]
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

let db = null;
let adsApi = null;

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
    if (db) {
        db.close();
        db = null;
    }
}

// ─── Get clients with Google Ads ─────────────────────────────────────────
async function getGoogleAdsClients() {
    return dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id
        FROM clients c
        WHERE c.status = 'active'
          AND c.layanan LIKE '%google-ads%'
        ORDER BY c.nama
    `);
}

// ─── Get high-intent search terms for audience building ──────────────────
async function getHighIntentSearchTerms(clientId, { minConversions = 1, minClicks = 5 } = {}) {
    return dbAll(`
        SELECT search_term, SUM(clicks) as total_clicks, SUM(conversions) as total_conversions,
               SUM(spend) as total_spend, campaign_name
        FROM ads_search_terms
        WHERE client_id = ?
          AND clicks >= ?
          AND conversions >= ?
        GROUP BY search_term
        ORDER BY total_conversions DESC, total_clicks DESC
        LIMIT 100
    `, [clientId, minClicks, minConversions]);
}

// ─── Get top performing pages from GSC for remarketing ────────────────────
async function getTopPerformingPages(clientId, { minClicks = 10 } = {}) {
    return dbAll(`
        SELECT page, SUM(clicks) as total_clicks, SUM(impressions) as total_impressions,
               AVG(position) as avg_position
        FROM gsc_snapshots
        WHERE client_id = ?
          AND clicks >= ?
        GROUP BY page
        ORDER BY total_clicks DESC
        LIMIT 50
    `, [clientId, minClicks]);
}

// ─── Get conversion-driving keywords for audience ──────────────────────────
async function getConversionKeywords(clientId, { limit = 50 } = {}) {
    return dbAll(`
        SELECT keyword_text, COUNT(*) as keyword_count,
               MAX(result_score) as max_score
        FROM keyword_intelligence
        WHERE client_id = ?
          AND source IN ('search_terms', 'gsc')
          AND status = 'published'
          AND keyword_text IS NOT NULL
          AND keyword_text != ''
        GROUP BY keyword_text
        ORDER BY max_score DESC
        LIMIT ?
    `, [clientId, limit]);
}

// ─── Save audience setup to DB ─────────────────────────────────────────────
async function saveAudienceSetup({
    clientId,
    campaignId = null,
    listName,
    listId = null,
    audienceSize = 0,
    avgCpa = 0,
    status = 'pending',
    performance = null,
    action = null,
    reason = null,
    confidence = 0,
    actionStatus = 'pending'
}) {
    return dbRun(`
        INSERT INTO audience_setup (
            client_id, campaign_id, list_name, list_id, audience_size,
            avg_cpa, status, performance, action, reason, confidence, action_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        clientId, campaignId, listName, listId, audienceSize,
        avgCpa, status, performance, action, reason, confidence, actionStatus
    ]);
}

// ─── Check if audience already exists ─────────────────────────────────────
async function audienceExists(clientId, listName) {
    const existing = await dbGet(`
        SELECT id, list_id, audience_size FROM audience_setup
        WHERE client_id = ? AND list_name = ? AND action_status != 'rejected'
        ORDER BY created_at DESC LIMIT 1
    `, [clientId, listName]);
    return existing;
}

// ─── Google Ads API: Create User List (Remarketing) ────────────────────────
// https://developers.google.com/google-ads/api/docs/remarketing/samples#create-user-list
// Note: UserList creation via API is limited - requires setting oneof user_list type
// For basic remarketing, consider using campaign-level remarketing settings instead
async function createUserList(customerId, { name, description, membershipLifeSpanDays = 365, conversionActionResourceName = null }) {
    const cleanId = customerId.replace(/-/g, '');

    // Use adsApi.call directly for correct REST API format
    // Note: Creating user lists via API requires special permissions and setup
    // The API may return USER_LIST_MUTATE_NOT_SUPPORTED for some list types
    try {
        const actions = conversionActionResourceName
            ? [{ conversion_action: conversionActionResourceName }]
            : [];
        const response = await adsApi.call('google-ads', `v23/customers/${cleanId}/userLists:mutate`, 'POST', {
            operations: [{
                create: {
                    name: name,
                    description: description || `Remarketing list for ${name}`,
                    membership_status: 'OPEN',
                    // basic_user_list requires a non-empty actions array; without a
                    // conversion action we fall back to a rule-based user list below.
                    basic_user_list: actions.length > 0 ? { actions } : {}
                }
            }]
        });
        return response.results?.[0]?.resource_name;
    } catch (err) {
        // User list creation may not be supported for this account type
        console.error(`[AudienceSetup] Cannot create user list via API: ${err.message}`);
        return null;
    }
}

// ─── Google Ads API: Create Rule-Based User List (URL rules) ───────────────
// https://developers.google.com/google-ads/api/docs/remarketing/audience-segments/scenario/create-user-list
// Uses flexible_rule_user_list with URL CONTAINS rules. Best for site-visit remarketing
// when you have Google Ads remarketing tag on the site and a list of target URLs.
async function createRuleBasedUserList(customerId, { name, description, urlRules = [], membershipLifeSpanDays = 30 }) {
    const cleanId = customerId.replace(/-/g, '');
    if (!Array.isArray(urlRules) || urlRules.length === 0) {
        console.error('[AudienceSetup] createRuleBasedUserList requires non-empty urlRules');
        return null;
    }
    try {
        const inclusiveOperands = urlRules.map((url) => ({
            rule: {
                rule_type: 'OR_OF_ANDS',
                rule_item_groups: [{
                    rule_items: [{
                        string_rule_item: {
                            operand: 'URL',
                            operator: 'CONTAINS',
                            value: url
                        }
                    }]
                }]
            }
        }));
        const response = await adsApi.call('google-ads', `v23/customers/${cleanId}/userLists:mutate`, 'POST', {
            operations: [{
                create: {
                    name,
                    description: description || `Rule-based remarketing list: ${name}`,
                    membership_status: 'OPEN',
                    membership_life_span: membershipLifeSpanDays,
                    rule_based_user_list: {
                        prepopulation_status: 'REQUESTED',
                        flexible_rule_user_list: {
                            inclusive_rule_operator: 'OR',
                            inclusive_operands: inclusiveOperands
                        }
                    }
                }
            }]
        });
        return response.results?.[0]?.resource_name;
    } catch (err) {
        console.error(`[AudienceSetup] Cannot create rule-based user list: ${err.message}`);
        return null;
    }
}

// ─── Google Ads API: Add users to User List ───────────────────────────────
// https://developers.google.com/google-ads/api/docs/remarketing/samples#add-user-list-members
async function addUsersToUserList(customerId, userListResourceName, users) {
    const cleanId = customerId.replace(/-/g, '');

    // Use adsApi.call directly for correct REST API format
    try {
        const response = await adsApi.call('google-ads', `v23/customers/${cleanId}/userListMembers:mutate`, 'POST', {
            operations: [{
                create: {
                    user_list: userListResourceName,
                    members: users.map(u => ({
                        hashed_email: u.hashedEmail || undefined,
                        hashed_phone_number: u.hashedPhoneNumber || undefined,
                        user_identifier: u.userId ? { user_id: u.userId } : undefined
                    }))
                }
            }]
        });
        return response;
    } catch (err) {
        console.error(`[AudienceSetup] Cannot add users to user list: ${err.message}`);
        return null;
    }
}

// ─── Google Ads API: Get User Lists ────────────────────────────────────────
async function getUserLists(customerId) {
    const query = `
        SELECT user_list.id, user_list.name,
               user_list.type, user_list.size_for_search,
               user_list.size_for_display
        FROM user_list
        WHERE user_list.name != ''
        ORDER BY user_list.name
    `;
    return adsApi.query(customerId, query);
}

// ─── Google Ads API: Create Combined Audience ─────────────────────────────
async function createCombinedAudience(customerId, { name, userLists }) {
    // Combine multiple user lists into one
    const response = await adsApi.mutate(customerId, 'combined_audiences', {
        operations: [{
            create: {
                name: name,
                description: `Combined audience: ${name}`,
                combined_audience_list: userLists.map(rl => ({
                    user_list: rl.resource_name
                }))
            }
        }]
    });
    return response.results?.[0]?.resource_name;
}

// ─── Google Ads API: Set up Remarketing Tag ───────────────────────────────
// For website remarketing, need to add remarketing tag to website
// This returns the tag snippet to be added to website
function getRemarketingTagSnippet({ conversionId, googleAdsId }) {
    return `<!-- Google Ads Remarketing Tag -->
<script>
var google_conversion_id = ${conversionId};
var google_custom_params = {};
var google_conversion_label = "";
var google_remarketing_only = true;
</script>
<script src="//www.googleadservices.com/pagead/conversion.js"></script>

<!-- Alternative: gtag-based remarketing -->
<script>
gtag('config', '${googleAdsId}', {
    'allow_remarketing': true
});
</script>`;
}

// ─── Build audience from search terms ──────────────────────────────────────
async function buildSearchTermAudience(clientId, clientName, customerId, options = {}) {
    const { dryRun = false } = options;
    const listName = `Remarketing_${clientName.replace(/\s+/g, '_')}_SearchTerms`;

    // Check if already exists
    const existing = await audienceExists(clientId, listName);
    if (existing && !dryRun) {
        console.log(`[AudienceSetup] ${listName} already exists (ID: ${existing.id})`);
        return { status: 'existing', existing };
    }

    // Get high-intent search terms
    const searchTerms = await getHighIntentSearchTerms(clientId, { minConversions: 1, minClicks: 5 });
    if (searchTerms.length === 0) {
        console.log(`[AudienceSetup] No high-intent search terms for ${clientName}`);
        return { status: 'no_data' };
    }

    // Create audience name based on top search terms
    const topTerms = searchTerms.slice(0, 5).map(s => s.search_term.replace(/\s+/g, '_')).join('_');
    const audienceName = `${listName}_${topTerms}`.substring(0, 64);

    if (dryRun) {
        console.log(`[AudienceSetup] Would create user list: ${audienceName}`);
        console.log(`[AudienceSetup]   Based on ${searchTerms.length} search terms`);
        return { status: 'dry_run', audienceName, searchTerms };
    }

    // Search-term-based remarketing requires CRM user data (Customer Match)
    // or Google Ads remarketing-tag URL rules tied to search-term landing pages.
    // Without a landing-page mapping in the DB we cannot safely build a rule.
    // Record the planned audience for later fulfillment.
    if (!dryRun) {
        await saveAudienceSetup({
            clientId,
            listName: audienceName,
            audienceSize: searchTerms.length,
            avgCpa: searchTerms.reduce((sum, s) => sum + (s.total_spend / s.total_conversions || 0), 0) / searchTerms.length,
            status: 'planned',
            performance: JSON.stringify({ searchTerms: searchTerms.length }),
            action: 'create_user_list',
            reason: 'Search-term audience requires landing-page mapping or CRM data; queued',
            confidence: 0.55,
            actionStatus: 'pending'
        });
        console.log(`[AudienceSetup] Queued search-term audience plan: ${audienceName}`);
    }
    return { status: 'planned', audienceName, searchTerms };
}

// ─── Build audience from GSC pages ─────────────────────────────────────────
async function buildPageAudience(clientId, clientName, customerId, options = {}) {
    const { dryRun = false } = options;
    const listName = `Remarketing_${clientName.replace(/\s+/g, '_')}_Pages`;

    const existing = await audienceExists(clientId, listName);
    if (existing && !dryRun) {
        console.log(`[AudienceSetup] ${listName} already exists`);
        return { status: 'existing' };
    }

    const pages = await getTopPerformingPages(clientId, { minClicks: 10 });
    if (pages.length === 0) {
        return { status: 'no_data' };
    }

    const audienceName = `Remarketing_${clientName.replace(/\s+/g, '_')}_TopPages`;
    if (dryRun) {
        return { status: 'dry_run', audienceName, pages };
    }

    try {
        // Use rule-based user list with URL CONTAINS rules from top GSC pages.
        // Requires Google Ads remarketing tag on the site; prepopulation will
        // backfill the last 30 days of matching visitors.
        const topUrls = pages
            .map(p => p.page)
            .filter(Boolean)
            .slice(0, 20);

        if (topUrls.length === 0) {
            return { status: 'no_urls' };
        }

        const resourceName = await createRuleBasedUserList(customerId, {
            name: audienceName,
            description: `Users who visited top pages for ${clientName}`,
            urlRules: topUrls,
            membershipLifeSpanDays: 60
        });

        if (resourceName) {
            await saveAudienceSetup({
                clientId,
                listName: audienceName,
                listId: resourceName,
                audienceSize: pages.reduce((sum, p) => sum + p.total_clicks, 0),
                status: 'created',
                performance: JSON.stringify({ pages: pages.length }),
                action: 'create_user_list',
                reason: 'Top performing GSC pages for remarketing',
                confidence: 0.70,
                actionStatus: 'pending'
            });

            console.log(`[AudienceSetup] Created page audience: ${audienceName}`);
            return { status: 'created', resourceName, pages };
        }
    } catch (err) {
        console.error(`[AudienceSetup] Failed: ${err.message}`);
        return { status: 'error', error: err.message };
    }
}

// ─── Build audience from conversion keywords ──────────────────────────────────
async function buildKeywordAudience(clientId, clientName, customerId, options = {}) {
    const { dryRun = false } = options;
    const listName = `Remarketing_${clientName.replace(/\s+/g, '_')}_Conversions`;

    const existing = await audienceExists(clientId, listName);
    if (existing && !dryRun) {
        return { status: 'existing' };
    }

    const keywords = await getConversionKeywords(clientId, { limit: 50 });
    if (keywords.length === 0) {
        return { status: 'no_data' };
    }

    const audienceName = `Remarketing_${clientName.replace(/\s+/g, '_')}_Converters`;
    if (dryRun) {
        return { status: 'dry_run', audienceName, keywords };
    }

    // Keyword-based remarketing requires Customer Match (CRM data).
    // Without user identifiers we queue the plan for later fulfillment.
    if (!dryRun) {
        await saveAudienceSetup({
            clientId,
            listName: audienceName,
            audienceSize: keywords.length,
            avgCpa: 0,
            status: 'planned',
            performance: JSON.stringify({ keywords: keywords.length }),
            action: 'create_user_list',
            reason: 'Conversion-keyword audience requires CRM data (Customer Match); queued',
            confidence: 0.65,
            actionStatus: 'pending'
        });
    }
    return { status: 'planned', audienceName, keywords };
}

// ─── Main: Setup all audiences for a client ────────────────────────────────
async function setupClientAudiences(client, options = {}) {
    const { dryRun = false } = options;
    const { client_id, nama, google_ads_customer_id } = client;

    console.log(`\n[AudienceSetup] Processing ${nama} (${client_id})...`);

    const results = {
        clientId: client_id,
        clientName: nama,
        audiences: []
    };

    // 1. Search term audience
    const searchTermResult = await buildSearchTermAudience(client_id, nama, google_ads_customer_id, { dryRun });
    results.audiences.push({ type: 'search_terms', ...searchTermResult });

    // 2. Page audience
    const pageResult = await buildPageAudience(client_id, nama, google_ads_customer_id, { dryRun });
    results.audiences.push({ type: 'pages', ...pageResult });

    // 3. Keyword audience
    const keywordResult = await buildKeywordAudience(client_id, nama, google_ads_customer_id, { dryRun });
    results.audiences.push({ type: 'keywords', ...keywordResult });

    // Get existing remarketing lists from Google Ads
    if (!dryRun && google_ads_customer_id) {
        try {
            const existingLists = await getUserLists(google_ads_customer_id);
            if (existingLists.result?.length > 0) {
                console.log(`[AudienceSetup] Existing user lists in Google Ads: ${existingLists.result.length}`);
                for (const list of existingLists.result.slice(0, 5)) {
                    console.log(`  - ${list.user_list?.name} (${list.user_list?.member_count} members)`);
                }
            }
        } catch (err) {
            console.log(`[AudienceSetup] Could not fetch existing lists: ${err.message}`);
        }
    }

    return results;
}

// ─── CLI Parser ──────────────────────────────────────────────────────────────
function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = {
        clientId: null,
        dryRun: false
    };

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

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
    const options = parseArgs(process.argv);
    console.log(`[AudienceSetup] Starting audience setup... (dry-run: ${options.dryRun})`);

    adsApi = new GoogleAdsApi();

    try {
        const clients = await getGoogleAdsClients();
        console.log(`[AudienceSetup] Found ${clients.length} Google Ads clients`);

        const results = [];
        for (const client of clients) {
            if (options.clientId && client.client_id !== options.clientId) {
                continue;
            }
            const result = await setupClientAudiences(client, options);
            results.push(result);
        }

        // Summary
        console.log('\n========== AUDIENCE SETUP SUMMARY ==========');
        for (const r of results) {
            console.log(`\n${r.clientName}:`);
            for (const a of r.audiences) {
                console.log(`  ${a.type}: ${a.status}`);
            }
        }

        return results;
    } finally {
        closeDb();
    }
}

module.exports = {
    setupClientAudiences,
    buildSearchTermAudience,
    buildPageAudience,
    buildKeywordAudience,
    createRuleBasedUserList,
    createUserList
};

if (require.main === module) {
    main()
        .then(async (r) => {
            await updateWorkerStatus('google-ads-audience-setup', 'success').catch(() => {});
            console.log('\n[AudienceSetup] Done.');
            process.exit(0);
        })
        .catch(async (e) => {
            await updateWorkerStatus('google-ads-audience-setup', 'error', e.message).catch(() => {});
            console.error('[AudienceSetup] Error:', e.message);
            process.exit(1);
        });
}
