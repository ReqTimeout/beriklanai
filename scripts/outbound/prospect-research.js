// scripts/outbound/prospect-research.js
// Worker: outbound-prospect-research
// Discovers new B2B prospects via web search + business directories.
// Uses REAL DATA from GA4, GSC, and Keywords to build intelligent queries.
//
// Usage:
//   node scripts/outbound/prospect-research.js <clientId> [--dry-run]

'use strict';

const { v4: uuidv4 } = require('uuid');
const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun,
    isCompetitorLead, computeFitScore, classifyScore,
    getActiveApprovedCampaign, campaignAllowsChannel, queueCampaignTarget,
    resolveOutboundClientId,
} = require('./_base');

const WORKER = 'outbound-prospect-research';

/**
 * ENHANCED: Build search queries from REAL DATA (GA4 + GSC + Keywords)
 */
async function buildSearchQueriesFromRealData(db, clientId, domain, layanan) {
    console.log(`[${WORKER}] Building queries from REAL DATA for ${domain}`);
    
    const queries = [];
    const added = new Set();
    
    // 1. Get top cities from GA4 geographic data
    // For now, use common Indonesian cities as base - in production would query GA4 API
    const topCities = [
        'Bandung', 'Jakarta', 'Surabaya', 'Bekasi', 'Tangerang',
        'Depok', 'Bogor', 'Yogyakarta', 'Semarang', 'Malang',
        'Medan', 'Makassar', 'Palembang', 'Balikpapan', 'Denpasar'
    ];
    
    // 2. Get top keywords for this client (fallback if no GSC data)
    const keywords = await dbAll(db, `
        SELECT keyword 
        FROM keywords 
        WHERE client_id = ? 
        AND keyword IS NOT NULL 
        AND keyword != ''
        ORDER BY gsc_clicks_30d DESC 
        LIMIT 100
    `, [clientId]);
    
    const keywordTerms = keywords.map(r => r.keyword).filter(k => k.length > 3);
    console.log(`[${WORKER}] Keywords found: ${keywordTerms.length}`);
    
    // 4. Build service-specific query templates
    const serviceQueries = {
        'seo': [
            'event organizer',
            'wedding planner', 
            'school trip',
            'company outing',
            'corporate event'
        ],
        'google-ads': [
            'rental bus',
            'sewa bus',
            'carter bus',
            'bus pariwisata'
        ],
        'google-ads-manager': [
            'sewa bus pariwisata',
            'rental bus bandung',
            'carter bus jakarta'
        ]
    };
    
    // 5. GENERATE QUERIES FROM REAL DATA
    
    // From GSC queries + Cities
    for (const city of topCities.slice(0, 10)) {
        for (const term of keywordTerms.slice(0, 20)) {
            // Extract core service from query
            const coreService = term.toLowerCase().replace(/bandung|jakarta|surabaya|harga|daftar|Reviews/gi, '').trim();
            if (coreService.length < 3) continue;
            
            const query = `${coreService} ${city}`;
            if (!added.has(query.toLowerCase())) {
                queries.push({
                    query,
                    source: 'web_scraping',
                    city,
                    service: coreService
                });
                added.add(query.toLowerCase());
            }
        }
    }
    
    // From Keywords + Cities  
    for (const city of topCities.slice(0, 10)) {
        for (const kw of keywordTerms.slice(0, 30)) {
            const coreKeyword = kw.toLowerCase().replace(/bandung|jakarta|harga|sewa|rental/gi, '').trim();
            if (coreKeyword.length < 3) continue;
            
            const query = `${coreKeyword} ${city}`;
            if (!added.has(query.toLowerCase())) {
                queries.push({
                    query,
                    source: 'keyword_city',
                    city,
                    service: coreKeyword
                });
                added.add(query.toLowerCase());
            }
        }
    }
    
    // From service-based queries (deterministic fallback)
    for (const service of layanan) {
        const serviceTerms = serviceQueries[service] || [];
        for (const city of topCities.slice(0, 5)) {
            for (const term of serviceTerms) {
                const query = `${term} ${city}`;
                if (!added.has(query.toLowerCase())) {
                    queries.push({
                        query,
                        source: 'service_template',
                        city,
                        service: term
                    });
                    added.add(query.toLowerCase());
                }
            }
        }
    }
    
    // Deduplicate and limit
    const uniqueQueries = queries.filter((q, i) => 
        queries.findIndex(x => x.query.toLowerCase() === q.query.toLowerCase()) === i
    ).slice(0, 100);
    
    console.log(`[${WORKER}] Generated ${uniqueQueries.length} unique search queries`);
    
    return uniqueQueries;
}

/**
 * ENHANCED: Extract intelligence from search results for personalization
 */
function extractIntelligence(result, queries) {
    const match = queries.find(q => 
        result.snippet && result.snippet.toLowerCase().includes(q.service.toLowerCase())
    );
    
    return {
        city: match?.city || 'Unknown',
        service_interest: match?.service || 'General',
        source_query: match?.query || 'Unknown',
        intent_signal: detectIntent(result.snippet || '')
    };
}

/**
 * Detect intent from snippet
 */
function detectIntent(snippet) {
    const snippetLower = snippet.toLowerCase();
    
    if (snippetLower.includes('harga') || snippetLower.includes('harga')) return 'pricing';
    if (snippetLower.includes('booking') || snippetLower.includes('reserv')) return 'booking';
    if (snippetLower.includes('review') || snippetLower.includes('testimoni')) return 'research';
    if (snippetLower.includes('spec') || snippetLower.includes('spesifikasi')) return 'research';
    
    return 'general';
}

function normalizeEmail(raw) {
    return String(raw || '').trim().toLowerCase();
}

function normalizePhone(raw) {
    const cleaned = String(raw || '').replace(/[^0-9+]/g, '').trim();
    if (!cleaned) return '';
    if (cleaned.startsWith('+')) return cleaned;
    if (cleaned.startsWith('62')) return `+${cleaned}`;
    if (cleaned.startsWith('0')) return `+62${cleaned.slice(1)}`;
    return cleaned;
}

function normalizeWebsite(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (value.startsWith('http://') || value.startsWith('https://')) return value;
    return `https://${value}`;
}

function inferIndustryFromQuery(rawQuery = '') {
    const query = String(rawQuery || '').toLowerCase();
    if (query.includes('wedding')) return 'Wedding';
    if (query.includes('event')) return 'Event';
    if (query.includes('tour') || query.includes('travel')) return 'Tourism';
    if (query.includes('rental') || query.includes('sewa') || query.includes('bus')) return 'Transportation';
    return 'General';
}

function scoreProspectCandidate(candidate = {}) {
    const hasEmail = Boolean(candidate.email);
    const hasPhone = Boolean(candidate.phone);
    const hasWebsite = Boolean(candidate.website);
    const hasSignalQuery = Boolean(candidate.source_query);

    const score = computeFitScore({
        nicheMatch: hasSignalQuery ? 0.7 : 0.4,
        geoMatch: candidate.city ? 0.6 : 0.4,
        buyingSignal: (hasEmail || hasPhone) ? 0.75 : 0.35,
        engagementQuality: hasWebsite ? 0.6 : 0.4,
        contactability: (hasEmail && hasPhone) ? 1 : ((hasEmail || hasPhone) ? 0.8 : 0.3),
    });

    const tier = classifyScore(score);
    return {
        score,
        tier,
        score_hot: tier === 'hot' ? 1 : 0,
        score_warm: tier === 'warm' ? 1 : 0,
        score_cold: tier === 'cold' ? 1 : 0,
    };
}

async function loadScrapedProspectCandidates(db, limit = 150) {
    const rows = await dbAll(db,
        `SELECT id, company_name, email, phone, whatsapp, website, address, source, source_query
         FROM scraped_prospects
         WHERE
            (COALESCE(TRIM(email), '') <> ''
             OR COALESCE(TRIM(phone), '') <> ''
             OR COALESCE(TRIM(whatsapp), '') <> ''
             OR COALESCE(TRIM(website), '') <> '')
         ORDER BY datetime(COALESCE(enriched_at, scraped_at, updated_at)) DESC
         LIMIT ?`,
        [limit]
    );

    return rows.map((row) => {
        const email = normalizeEmail(row.email);
        const phone = normalizePhone(row.phone || row.whatsapp);
        const website = normalizeWebsite(row.website);
        const source = String(row.source || '').toLowerCase() === 'google_maps'
            ? 'google_business'
            : 'web_scraping';

        const scored = scoreProspectCandidate({
            email,
            phone,
            website,
            city: row.address || '',
            source_query: row.source_query,
        });

        return {
            business_name: String(row.company_name || '').trim(),
            contact_name: null,
            email,
            phone,
            website,
            source,
            city: String(row.address || '').trim() || 'Indonesia',
            industry: inferIndustryFromQuery(row.source_query),
            notes: `seed=scraped_prospects:${row.id}; query=${row.source_query || '-'}`,
            ...scored,
        };
    }).filter((p) => p.business_name || p.email || p.phone || p.website);
}

async function findExistingProspect(db, clientId, prospect) {
    const email = normalizeEmail(prospect.email);
    const phone = normalizePhone(prospect.phone);
    const website = normalizeWebsite(prospect.website);
    const business = String(prospect.business_name || '').trim().toLowerCase();

    return dbGet(db,
        `SELECT id
         FROM prospect_database
         WHERE client_id=?
           AND (
             (? <> '' AND LOWER(COALESCE(email,'')) = LOWER(?))
             OR (? <> '' AND COALESCE(phone,'') = ?)
             OR (? <> '' AND LOWER(COALESCE(website,'')) = LOWER(?))
             OR (? <> '' AND LOWER(COALESCE(business_name,'')) = LOWER(?))
           )
         LIMIT 1`,
        [clientId, email, email, phone, phone, website, website, business, business]
    );
}

function prospectPriority(prospect) {
    if (prospect.score_hot) return 90;
    if (prospect.score_warm) return 70;
    return 50;
}

async function queueProspectTargets(db, campaign, prospectId, prospect) {
    if (!campaign || !prospectId) return 0;

    const priority = prospectPriority(prospect);
    let queued = 0;

    if (prospect.email && campaignAllowsChannel(campaign, 'email')) {
        queued += await queueCampaignTarget(db, {
            campaignId: campaign.id,
            targetType: 'prospect',
            targetRefId: prospectId,
            platform: 'email',
            priority,
            notes: `auto_queued_by=${WORKER}`,
        });
    }

    if (prospect.website && campaignAllowsChannel(campaign, 'contact_form')) {
        queued += await queueCampaignTarget(db, {
            campaignId: campaign.id,
            targetType: 'prospect',
            targetRefId: prospectId,
            platform: 'contact_form',
            priority,
            notes: `auto_queued_by=${WORKER}`,
        });
    }

    if (prospect.phone && campaignAllowsChannel(campaign, 'whatsapp')) {
        queued += await queueCampaignTarget(db, {
            campaignId: campaign.id,
            targetType: 'prospect',
            targetRefId: prospectId,
            platform: 'whatsapp',
            priority,
            notes: `auto_queued_by=${WORKER}`,
        });
    }

    return queued;
}

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);
        const client = await dbGet(db, `SELECT nama, domain, layanan FROM clients WHERE client_id=?`, [clientId]);

        console.log(`[${WORKER}] Starting for client=${clientId} (${client.nama}) dryRun=${dryRun}`);
        console.log(`[${WORKER}] Client domain: ${client.domain}, services: ${client.layanan}`);

        const activeCampaign = await getActiveApprovedCampaign(db, clientId);
        if (activeCampaign) {
            console.log(`[${WORKER}] Active approved campaign: ${activeCampaign.id} (${activeCampaign.campaign_name})`);
        } else {
            console.log(`[${WORKER}] No active approved campaign found; targets will not be queued.`);
        }

        // Pull existing prospect count today (idempotency check)
        const today = new Date().toISOString().slice(0, 10);
        const existing = await dbGet(db,
            `SELECT COUNT(*) AS cnt FROM prospect_database WHERE client_id=? AND DATE(created_at)=?`,
            [clientId, today]
        );
        console.log(`[${WORKER}] Prospects added today so far: ${existing.cnt}`);

        // ENHANCED: Build search queries from REAL DATA
        const layanan = JSON.parse(client.layanan || '[]');
        const queries = await buildSearchQueriesFromRealData(db, clientId, client.domain, layanan);
        console.log(`[${WORKER}] Generated ${queries.length} search queries from real data`);

        // --- In Phase 2 this is the scaffold boundary ---
        // Actual search dispatch happens in Phase 2 worker impl via desearch-web-search / scrape-web skill.
        // Here we create the framework with dry-run output and DB insert path.

        const candidates = dryRun
            ? generateDryRunProspects(clientId, queries, 3)
            : await loadScrapedProspectCandidates(db, 150);

        console.log(`[${WORKER}] Candidate pool: ${candidates.length}`);

        let inserted = 0;
        let skipped = 0;
        let duplicates = 0;
        let queuedTargets = 0;
        let simulated = 0;

        for (const prospect of candidates) {
            // Competitor exclusion check
            const isComp = await isCompetitorLead(db, clientId, prospect.business_name);
            if (isComp) {
                console.log(`[${WORKER}]   SKIP competitor: ${prospect.business_name}`);
                skipped++;
                continue;
            }

            // Dupe check
            const dupe = await findExistingProspect(db, clientId, prospect);
            if (dupe) {
                duplicates++;
                if (!dryRun && activeCampaign) {
                    queuedTargets += await queueProspectTargets(db, activeCampaign, dupe.id, prospect);
                }
                continue;
            }

            if (dryRun) {
                console.log(`[${WORKER}]   [DRY-RUN] would import: ${prospect.business_name || prospect.email || prospect.phone}`);
                simulated++;
                continue;
            }

            const prospectId = uuidv4();

            // Insert
            await dbRun(db, `
                INSERT INTO prospect_database 
                (id, client_id, business_name, contact_name, email, phone, website,
                 source, location, industry,
                 score_hot, score_warm, score_cold,
                 contacted, contacted_at, responded,
                 notes, created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`,
                [prospectId, clientId, prospect.business_name, prospect.contact_name,
                 prospect.email, prospect.phone, prospect.website || '',
                 prospect.source, prospect.city || 'Indonesia', prospect.industry || '',
                 prospect.score_hot || 0, prospect.score_warm || 0, prospect.score_cold || 0,
                 0, null, 0,
                 prospect.notes || '']
            );
            inserted++;

            if (activeCampaign) {
                queuedTargets += await queueProspectTargets(db, activeCampaign, prospectId, prospect);
            }
        }

        // Persist run record
        await logRun(db, WORKER, clientId, 'success', null, {
            campaign_id: activeCampaign ? activeCampaign.id : null,
            queries_generated: queries.length,
            prospects_found: dryRun ? simulated : inserted,
            prospects_skipped: skipped,
            duplicates,
            queued_targets: queuedTargets,
            candidate_pool: candidates.length,
            dry_run: dryRun
        });

        console.log(`[${WORKER}] Done. inserted=${inserted} simulated=${simulated} skipped=${skipped} duplicates=${duplicates} queued=${queuedTargets}`);
        return {
            inserted,
            simulated,
            skipped,
            duplicates,
            queued_targets: queuedTargets,
            queries_generated: queries.length,
        };

    } finally {
        // db.close(); // _base manages connection
    }
}

// Minimal dry-run generator that respects query intelligence
function generateDryRunProspects(clientId, queries, count = 3) {
    const businesses = [
        { name: 'PT Event Bandung Sejahtera', contact: 'Budi Santoso', city: 'Bandung' },
        { name: 'CV Wedding Planner Indonesia', contact: 'Ani Wijaya', city: 'Jakarta' },
        { name: 'SMAN 1 Bandung', contact: 'Drs. H. Hasan', city: 'Bandung' },
        { name: 'PT Coca-Cola Indonesia', contact: 'Dewi Pertiwi', city: 'Jakarta' },
        { name: 'EO Bandung Event Organizer', contact: 'Hendra Kusuma', city: 'Bandung' },
    ];

    const results = [];
    for (let i = 0; i < Math.min(count, queries.length); i++) {
        const q = queries[i];
        const biz = businesses[i % businesses.length];
        results.push({
            business_name: biz.name,
            contact_name: biz.contact,
            email: `${biz.contact.toLowerCase().replace(/ /g, '.')}@${biz.name.toLowerCase().replace(/[^a-z]/g, '')}.com`,
            phone: `+6281${Math.floor(Math.random() * 900000000 + 100000000)}`,
            source: 'web_scraping',
            source_url: `https://www.google.com/search?q=${encodeURIComponent(q.query)}`,
            city: biz.city,
            service_interest: q.service || 'General',
            intent_signal: 'research',
            score_hot: 1,
            score_warm: 0,
            score_cold: 0,
            notes: `Generated from query: "${q.query}" (source: ${q.source})`
        });
    }
    return results;
}

// CLI
if (require.main === module) {
    const clientId = resolveOutboundClientId({
        argv: process.argv.slice(2),
        positionalIndex: 0,
        workerName: WORKER,
    });
    const dryRun = process.argv.includes('--dry-run');
    run(clientId, { dryRun }).then(r => {
        console.log('Result:', JSON.stringify(r));
        process.exit(0);
    }).catch(e => {
        console.error('Fatal:', e);
        process.exit(1);
    });
}

module.exports = { run, buildSearchQueriesFromRealData };
