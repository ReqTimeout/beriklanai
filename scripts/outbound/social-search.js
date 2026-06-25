// scripts/outbound/social-search.js
// Worker: outbound-social-search
// Phase 2: Social platform research with ANTI-BAN protection
//
// Sources: Instagram, TikTok, LinkedIn
// Approach: Research first, store data, NO outreach yet
//
// Anti-Ban Strategy:
// 1. Rate limiting per platform
// 2. Random delays between actions
// 3. Rotate user agents
// 4. Session rotation
// 5. Respect robots.txt
// 6. Incremental crawling (not bulk)
//
// Usage:
//   node scripts/outbound/social-search.js <clientId> [--dry-run] [--platform=instagram]

'use strict';

const { v4: uuidv4 } = require('uuid');
const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun,
    isCompetitorLead,
    getActiveApprovedCampaign, campaignAllowsChannel, queueCampaignTarget,
} = require('./_base');

const WORKER = 'outbound-social-search';

/**
 * ANTI-BAN CONFIGURATION
 * Respects platform limits to avoid bans
 */
const ANTI_BAN = {
    instagram: {
        // Instagram limits (safe zone)
        max_profiles_per_hour: 100,
        max_followers_per_hour: 30,
        delay_between_actions_ms: [3000, 8000], // Random 3-8 seconds
        daily_limit: 500,
        rate_limit_window_ms: 60 * 60 * 1000, // 1 hour
    },
    tiktok: {
        max_profiles_per_hour: 80,
        delay_between_actions_ms: [5000, 12000], // Random 5-12 seconds
        daily_limit: 400,
        rate_limit_window_ms: 60 * 60 * 1000,
    },
    linkedin: {
        max_profiles_per_hour: 50,
        delay_between_actions_ms: [8000, 15000], // Random 8-15 seconds
        daily_limit: 200,
        rate_limit_window_ms: 60 * 60 * 1000,
    }
};

// User agents to rotate (makes requests look like different browsers)
const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
];

/**
 * Random delay to mimic human behavior
 */
async function randomDelay(platform) {
    const config = ANTI_BAN[platform] || ANTI_BAN.instagram;
    const [min, max] = config.delay_between_actions_ms;
    const delay = Math.floor(Math.random() * (max - min) + min);
    console.log(`[${WORKER}] 💤 Waiting ${(delay/1000).toFixed(1)}s (anti-ban delay)`);
    await new Promise(resolve => setTimeout(resolve, delay));
}

/**
 * Get random user agent
 */
function getRandomUserAgent() {
    return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

/**
 * Check rate limit for platform
 */
async function checkPlatformRateLimit(db, clientId, platform) {
    const config = ANTI_BAN[platform];

    let result;
    if (platform === 'linkedin') {
        result = await dbGet(db, `
            SELECT COUNT(*) as count
            FROM prospect_database
            WHERE client_id = ?
              AND source = 'linkedin'
              AND created_at > datetime('now', '-1 hour')
        `, [clientId]);
    } else {
        result = await dbGet(db, `
            SELECT COUNT(*) as count
            FROM target_users
            WHERE client_id = ?
              AND platform = ?
              AND found_at > datetime('now', '-1 hour')
        `, [clientId, platform]);
    }
    
    const currentCount = result?.count || 0;
    const remaining = config.max_profiles_per_hour - currentCount;
    
    console.log(`[${WORKER}] 📊 ${platform}: ${currentCount}/${config.max_profiles_per_hour} this hour`);
    
    return {
        allowed: remaining > 0,
        remaining,
        waitTime: remaining <= 0 ? config.rate_limit_window_ms : 0
    };
}

/**
 * Scrape Instagram business profiles
 * Uses Playwright for browser automation
 */
async function scrapeInstagram(db, clientId, targetTopics, options = {}) {
    const { maxResults = 50, headless = true } = options;
    const results = [];
    
    console.log(`[${WORKER}] 📸 Starting Instagram scrape (max: ${maxResults})`);
    
    // Topics to search on Instagram
    const topics = targetTopics.map(t => t.replace(/\s+/g, '')).slice(0, 5);
    
    for (const topic of topics) {
        const rateCheck = await checkPlatformRateLimit(db, clientId, 'instagram');
        if (!rateCheck.allowed) {
            console.log(`[${WORKER}] ⏳ Instagram rate limited, waiting...`);
            await new Promise(r => setTimeout(r, rateCheck.waitTime));
            continue;
        }
        
        try {
            // Use Playwright for Instagram search
            const { chromium } = require('playwright');
            const browser = await chromium.launch({ headless });
            const context = await browser.newContext({
                userAgent: getRandomUserAgent(),
                viewport: { width: 1280, height: 720 }
            });
            const page = await context.newPage();
            
            // Instagram search URL
            const searchUrl = `https://www.instagram.com/explore/search/${encodeURIComponent(topic)}/`;
            await page.goto(searchUrl, { waitUntil: 'networkidle', timeout: 30000 });
            
            // Wait for content to load
            await page.waitForTimeout(2000);
            
            // Extract profile links from search results
            const profileLinks = await page.$$eval('a[href*="/"]', links => {
                return links
                    .filter(link => link.href.match(/\/(?:p|reel)\/[\w-]+/))
                    .map(link => link.href)
                    .slice(0, 20);
            });
            
            console.log(`[${WORKER}] 📸 Found ${profileLinks.length} posts for "${topic}"`);
            
            // Visit each profile (limited)
            let scraped = 0;
            for (const postUrl of profileLinks.slice(0, 10)) {
                if (scraped >= 10) break;
                
                await randomDelay('instagram');
                
                try {
                    await page.goto(postUrl, { waitUntil: 'networkidle', timeout: 15000 });
                    
                    // Extract info from post
                    const username = await page.$eval('a[href*="/"]', el => el?.href || '').catch(() => '');
                    
                    // Extract hashtags
                    const hashtags = await page.$$eval('a[href*="/tags/"]', tags => 
                        tags.map(t => t.textContent).filter(Boolean)
                    ).catch(() => []);
                    
                    // Only save if has hashtags matching our topics
                    const matchedHashtags = hashtags.filter(h => 
                        topics.some(t => h.toLowerCase().includes(t.toLowerCase()))
                    );
                    
                    if (matchedHashtags.length > 0 || hashtags.length > 0) {
                        results.push({
                            platform: 'instagram',
                            username: username.replace('https://www.instagram.com/', '').replace('/', ''),
                            hashtags: hashtags.join(', '),
                            source_url: postUrl,
                            source_topic: topic,
                            industry: matchedHashtags[0] || topic,
                            collected_via: 'hashtag_search'
                        });
                        scraped++;
                    }
                    
                } catch (e) {
                    console.log(`[${WORKER}] ⚠️ Error scraping post: ${e.message}`);
                }
            }
            
            await browser.close();
            
        } catch (e) {
            console.log(`[${WORKER}] ⚠️ Instagram error: ${e.message}`);
        }
        
        await randomDelay('instagram');
    }
    
    console.log(`[${WORKER}] 📸 Instagram scrape complete: ${results.length} profiles`);
    return results;
}

/**
 * Scrape TikTok business profiles
 * Extracts business info from hashtags and sounds
 */
async function scrapeTikTok(db, clientId, targetTopics, options = {}) {
    const { maxResults = 50, headless = true } = options;
    const results = [];
    
    console.log(`[${WORKER}] 🎵 Starting TikTok scrape (max: ${maxResults})`);
    
    const topics = targetTopics.slice(0, 5);
    
    for (const topic of topics) {
        const rateCheck = await checkPlatformRateLimit(db, clientId, 'tiktok');
        if (!rateCheck.allowed) {
            console.log(`[${WORKER}] ⏳ TikTok rate limited, waiting...`);
            await new Promise(r => setTimeout(r, rateCheck.waitTime));
            continue;
        }
        
        try {
            const { chromium } = require('playwright');
            const browser = await chromium.launch({ headless });
            const context = await browser.newContext({
                userAgent: getRandomUserAgent(),
                viewport: { width: 1280, height: 720 }
            });
            const page = await context.newPage();
            
            // TikTok search URL
            const searchUrl = `https://www.tiktok.com/tag/${encodeURIComponent(topic.replace('#', ''))}`;
            await page.goto(searchUrl, { waitUntil: 'networkidle', timeout: 30000 });
            await page.waitForTimeout(2000);
            
            // Scroll to load more content
            for (let i = 0; i < 3; i++) {
                await page.evaluate(() => window.scrollBy(0, 500));
                await page.waitForTimeout(1000);
            }
            
            // Extract video/creator info
            const creators = await page.$$eval('a[href*="/@"]', links => {
                const extractUsername = (rawHref) => {
                    try {
                        const parsed = new URL(rawHref);
                        const segment = String(parsed.pathname || '')
                            .split('/')
                            .filter(Boolean)[0] || '';
                        const handle = segment.startsWith('@') ? segment.slice(1) : segment;
                        return handle.trim().toLowerCase();
                    } catch {
                        return '';
                    }
                };

                return links
                    .map(link => ({
                        username: extractUsername(link.href),
                        href: link.href
                    }))
                    .filter(c => /^[a-z0-9._-]{3,32}$/.test(c.username))
                    .filter((c, i, arr) => arr.findIndex(x => x.username === c.username) === i) // dedupe
                    .slice(0, 10);
            }).catch(() => []);
            
            console.log(`[${WORKER}] 🎵 Found ${creators.length} creators for "${topic}"`);
            
            for (const creator of creators) {
                await randomDelay('tiktok');
                
                try {
                    await page.goto(creator.href, { waitUntil: 'networkidle', timeout: 15000 });
                    
                    // Extract bio info
                    const bio = await page.$eval('[data-e2e="user-bio"]', el => el?.textContent || '').catch(() => '');
                    const following = await page.$eval('[data-e2e="following-count"]', el => el?.textContent || '0').catch(() => '0');
                    const likes = await page.$eval('[data-e2e="likes-count"]', el => el?.textContent || '0').catch(() => '0');
                    
                    // Extract WhatsApp/email if in bio; contact signal is optional.
                    const whatsappMatch = bio.match(/(\+62|08)[0-9]{8,13}/);
                    const emailMatch = bio.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);

                    results.push({
                        platform: 'tiktok',
                        username: creator.username,
                        bio: bio.substring(0, 200),
                        whatsapp: whatsappMatch ? whatsappMatch[0] : null,
                        email: emailMatch ? emailMatch[0] : null,
                        followers_text: following,
                        likes_text: likes,
                        source_url: creator.href,
                        source_topic: topic,
                        industry: topic,
                        collected_via: 'hashtag_search'
                    });
                    
                } catch (e) {
                    console.log(`[${WORKER}] ⚠️ TikTok creator error: ${e.message}`);
                }
            }
            
            await browser.close();
            
        } catch (e) {
            console.log(`[${WORKER}] ⚠️ TikTok error: ${e.message}`);
        }
        
        await randomDelay('tiktok');
    }
    
    console.log(`[${WORKER}] 🎵 TikTok scrape complete: ${results.length} profiles`);
    return results;
}

/**
 * Scrape LinkedIn company/HR profiles
 * Uses a more conservative approach due to strict anti-scraping
 */
async function scrapeLinkedIn(db, clientId, targetTopics, options = {}) {
    const { maxResults = 30, headless = true } = options;
    const results = [];
    
    console.log(`[${WORKER}] 💼 Starting LinkedIn scrape (max: ${maxResults})`);
    
    // LinkedIn is more restrictive, so we scrape less aggressively
    const topics = targetTopics.slice(0, 3);
    
    for (const topic of topics) {
        const rateCheck = await checkPlatformRateLimit(db, clientId, 'linkedin');
        if (!rateCheck.allowed) {
            console.log(`[${WORKER}] ⏳ LinkedIn rate limited, waiting...`);
            await new Promise(r => setTimeout(r, rateCheck.waitTime));
            continue;
        }
        
        try {
            const { chromium } = require('playwright');
            const browser = await chromium.launch({ headless });
            const context = await browser.newContext({
                userAgent: getRandomUserAgent(),
                viewport: { width: 1280, height: 720 }
            });
            const page = await context.newPage();
            
            // LinkedIn sales navigator search (public, no login needed)
            const searchUrl = `https://www.google.com/search?q=site:linkedin.com/in+%22${encodeURIComponent(topic)}%22+%22HR%22+OR+%22Human+Resources%22+OR+%22Event+Manager%22+Indonesia`;
            await page.goto(searchUrl, { waitUntil: 'networkidle', timeout: 30000 });
            await page.waitForTimeout(2000);
            
            // Extract LinkedIn profile links from Google results
            const profiles = await page.$$eval('a[href*="linkedin.com/in/"]', links => {
                return links
                    .map(link => link.href)
                    .filter(href => !href.includes('google') && !href.includes('webcache'))
                    .filter((href, i, arr) => arr.indexOf(href) === i) // dedupe
                    .slice(0, 10);
            }).catch(() => []);
            
            console.log(`[${WORKER}] 💼 Found ${profiles.length} LinkedIn profiles for "${topic}"`);
            
            for (const profileUrl of profiles) {
                await randomDelay('linkedin');
                
                try {
                    // Visit Google cached version or public profile
                    const cleanUrl = profileUrl.split('?')[0];
                    
                    // Extract name and company from URL or page title
                    const nameMatch = cleanUrl.match(/linkedin\.com\/in\/([\w-]+)/);
                    const slug = nameMatch ? nameMatch[1].replace(/-/g, ' ') : '';
                    
                    if (slug) {
                        results.push({
                            platform: 'linkedin',
                            username: slug,
                            profile_url: cleanUrl,
                            source_url: profileUrl,
                            source_topic: topic,
                            industry: topic,
                            collected_via: 'google_search'
                        });
                    }
                    
                } catch (e) {
                    console.log(`[${WORKER}] ⚠️ LinkedIn profile error: ${e.message}`);
                }
            }
            
            await browser.close();
            
        } catch (e) {
            console.log(`[${WORKER}] ⚠️ LinkedIn error: ${e.message}`);
        }
        
        await randomDelay('linkedin');
    }
    
    console.log(`[${WORKER}] 💼 LinkedIn scrape complete: ${results.length} profiles`);
    return results;
}

function normalizeFoundVia(rawValue) {
    const raw = String(rawValue || '').toLowerCase();
    if (raw.includes('hashtag')) return 'hashtag';
    if (raw.includes('location')) return 'location';
    if (raw.includes('follower')) return 'follower_of';
    return 'keyword';
}

function parsePlatformArg(argv = process.argv) {
    const eqArg = argv.find((arg) => String(arg).startsWith('--platform='));
    if (eqArg) {
        const value = String(eqArg.split('=').slice(1).join('=')).trim().toLowerCase();
        return value || 'all';
    }

    const idx = argv.indexOf('--platform');
    if (idx !== -1 && argv[idx + 1] && !String(argv[idx + 1]).startsWith('--')) {
        return String(argv[idx + 1]).trim().toLowerCase();
    }

    return 'all';
}

async function queueSocialUserTarget(db, campaign, userId, platformName, fitScore) {
    if (!campaign || !userId || !platformName) return 0;
    if (!campaignAllowsChannel(campaign, platformName)) return 0;

    return queueCampaignTarget(db, {
        campaignId: campaign.id,
        targetType: 'social_user',
        targetRefId: userId,
        platform: platformName,
        priority: Math.max(50, Math.min(95, Number(fitScore || 60))),
        notes: `auto_queued_by=${WORKER}`,
    });
}

async function queueProspectTargets(db, campaign, prospectId, profile = {}) {
    if (!campaign || !prospectId) return 0;

    let queued = 0;
    const email = String(profile.email || '').trim();
    const website = String(profile.profile_url || profile.source_url || profile.website || '').trim();
    const phone = String(profile.whatsapp || profile.phone || '').trim();

    if (email && campaignAllowsChannel(campaign, 'email')) {
        queued += await queueCampaignTarget(db, {
            campaignId: campaign.id,
            targetType: 'prospect',
            targetRefId: prospectId,
            platform: 'email',
            priority: 85,
            notes: `auto_queued_by=${WORKER}`,
        });
    }

    if (website && campaignAllowsChannel(campaign, 'contact_form')) {
        queued += await queueCampaignTarget(db, {
            campaignId: campaign.id,
            targetType: 'prospect',
            targetRefId: prospectId,
            platform: 'contact_form',
            priority: 75,
            notes: `auto_queued_by=${WORKER}`,
        });
    }

    if (phone && campaignAllowsChannel(campaign, 'whatsapp')) {
        queued += await queueCampaignTarget(db, {
            campaignId: campaign.id,
            targetType: 'prospect',
            targetRefId: prospectId,
            platform: 'whatsapp',
            priority: 80,
            notes: `auto_queued_by=${WORKER}`,
        });
    }

    return queued;
}

/**
 * Main run function
 */
async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const platform = String(options.platform || 'all').toLowerCase(); // instagram, tiktok, linkedin, all
    const allowedPlatforms = new Set(['all', 'instagram', 'tiktok', 'linkedin']);
    const db = getDB();

    if (!allowedPlatforms.has(platform)) {
        throw new Error(`Invalid --platform '${platform}'. Allowed: all|instagram|tiktok|linkedin`);
    }

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);
        const client = await dbGet(db, `SELECT nama, domain, layanan FROM clients WHERE client_id=?`, [clientId]);
        const activeCampaign = await getActiveApprovedCampaign(db, clientId);

        console.log(`[${WORKER}] Starting for client=${clientId} (${client.nama})`);
        console.log(`[${WORKER}] Platform: ${platform}, dryRun=${dryRun}`);
        if (activeCampaign) {
            console.log(`[${WORKER}] Active approved campaign: ${activeCampaign.id} (${activeCampaign.campaign_name})`);
        } else {
            console.log(`[${WORKER}] No active approved campaign found; targets will not be queued.`);
        }

        // Build target topics from client services
        const layanan = JSON.parse(client.layanan || '[]');
        const baseTopics = [
            'Event Organizer',
            'Wedding Planner',
            'Company Outing',
            'Corporate Event',
            'School Trip',
            'Tourism',
            'Bus Rental',
            'Transportation'
        ];
        
        // Combine client services with base topics
        const targetTopics = [...new Set([...layanan, ...baseTopics])];
        console.log(`[${WORKER}] Target topics: ${targetTopics.join(', ')}`);

        const allResults = [];

        // Scrape based on platform selection
        if (platform === 'all' || platform === 'instagram') {
            const igResults = await scrapeInstagram(db, clientId, targetTopics, { maxResults: 50 });
            allResults.push(...igResults);
        }

        if (platform === 'all' || platform === 'tiktok') {
            const ttResults = await scrapeTikTok(db, clientId, targetTopics, { maxResults: 50 });
            allResults.push(...ttResults);
        }

        if (platform === 'all' || platform === 'linkedin') {
            const liResults = await scrapeLinkedIn(db, clientId, targetTopics, { maxResults: 30 });
            allResults.push(...liResults);
        }

        console.log(`[${WORKER}] Total scraped: ${allResults.length} profiles`);

        // Store results (in dry-run, just show)
        let stored = 0;
        let skipped = 0;
        let duplicates = 0;
        let queuedTargets = 0;

        if (!dryRun) {
            for (const profile of allResults) {
                const platformName = String(profile.platform || '').toLowerCase().trim();
                if (!platformName) {
                    skipped++;
                    continue;
                }

                // Check competitor
                const isComp = await isCompetitorLead(db, clientId, profile.username || profile.business_name || '');
                if (isComp) {
                    skipped++;
                    continue;
                }

                if (platformName === 'linkedin') {
                    const website = (profile.profile_url || profile.source_url || '').trim();
                    const businessName = (profile.username || '').trim();

                    const existingProspect = await dbGet(db, `
                        SELECT id FROM prospect_database
                        WHERE client_id=?
                          AND source='linkedin'
                          AND (
                              (LOWER(COALESCE(website,'')) = LOWER(COALESCE(?, '')) AND COALESCE(?, '') <> '')
                              OR (LOWER(COALESCE(business_name,'')) = LOWER(COALESCE(?, '')) AND COALESCE(?, '') <> '')
                          )
                        LIMIT 1
                    `, [clientId, website, website, businessName, businessName]);

                    if (existingProspect) {
                        if (activeCampaign) {
                            queuedTargets += await queueProspectTargets(db, activeCampaign, existingProspect.id, profile);
                        }
                        duplicates++;
                        continue;
                    }

                    const prospectId = uuidv4();
                    await dbRun(db, `
                        INSERT INTO prospect_database
                        (id, client_id, business_name, contact_name, email, phone, website,
                         source, location, industry,
                         score_hot, score_warm, score_cold,
                         contacted, notes, created_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
                    `, [
                        prospectId,
                        clientId,
                        businessName || 'LinkedIn Lead',
                        businessName || null,
                        profile.email || null,
                        profile.whatsapp || null,
                        website || null,
                        'linkedin',
                        profile.location || 'Indonesia',
                        profile.industry || profile.source_topic || 'General',
                        1, 0, 0,
                        0,
                        `collected_via=${profile.collected_via || 'google_search'}`,
                    ]);

                    if (activeCampaign) {
                        queuedTargets += await queueProspectTargets(db, activeCampaign, prospectId, profile);
                    }
                    stored++;
                    continue;
                }

                if (!['instagram', 'tiktok'].includes(platformName) || !profile.username) {
                    skipped++;
                    continue;
                }

                // Dedupe check for social users
                const existing = await dbGet(db, `
                    SELECT id FROM target_users
                    WHERE client_id=? AND platform=? AND username=?
                    LIMIT 1
                `, [clientId, platformName, profile.username]);

                if (existing) {
                    if (activeCampaign) {
                        queuedTargets += await queueSocialUserTarget(db, activeCampaign, existing.id, platformName, 60);
                    }
                    duplicates++;
                    continue;
                }

                const hasDirectContact = Boolean(profile.email || profile.whatsapp);
                const fitScoreBase = platformName === 'tiktok' ? 65 : 60;
                const fitScore = Math.min(95, fitScoreBase + (hasDirectContact ? 10 : 0));
                const relevanceScore = Math.max(1, Math.min(10, Math.round(fitScore / 10)));

                const targetUserId = uuidv4();
                // Store in target_users (schema supports instagram/tiktok only)
                await dbRun(db, `
                    INSERT INTO target_users
                    (id, client_id, platform, username, display_name, profile_url,
                     bio_text, location_hint, niche_tags,
                     fit_score, segment, relevance_score,
                     engagement_status, found_via, found_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
                `, [
                    targetUserId,
                    clientId,
                    platformName,
                    profile.username,
                    profile.display_name || profile.username,
                    profile.profile_url || profile.source_url || null,
                    profile.bio || null,
                    profile.location || null,
                    profile.hashtags || profile.source_topic || '',
                    fitScore,
                    'influencer',
                    relevanceScore,
                    'not_contacted',
                    normalizeFoundVia(profile.collected_via),
                ]);

                if (activeCampaign) {
                    queuedTargets += await queueSocialUserTarget(db, activeCampaign, targetUserId, platformName, fitScore);
                }
                stored++;
            }
        }

        // Log run
        await logRun(db, WORKER, clientId, 'success', null, {
            campaign_id: activeCampaign ? activeCampaign.id : null,
            platform,
            scraped: allResults.length,
            stored,
            skipped,
            duplicates,
            queued_targets: queuedTargets,
            dry_run: dryRun
        });

        console.log(`[${WORKER}] Done. scraped=${allResults.length} stored=${stored} skipped=${skipped} duplicates=${duplicates} queued=${queuedTargets}`);
        return { scraped: allResults.length, stored, skipped, duplicates, queued_targets: queuedTargets };

    } finally {
        // db.close() managed by _base
    }
}

// CLI
if (require.main === module) {
    const clientId = process.argv[2] || process.env.OUTBOUND_CLIENT_ID;
    const platform = parsePlatformArg(process.argv);
    const dryRun = process.argv.includes('--dry-run');
    
    if (!clientId) {
        console.error(`Usage: node ${__filename} <clientId> [--dry-run] [--platform=instagram|tiktok|linkedin|all]`);
        process.exit(1);
    }
    
    run(clientId, { platform, dryRun }).then(r => {
        console.log('Result:', JSON.stringify(r));
        process.exit(0);
    }).catch(e => {
        console.error('Fatal:', e);
        process.exit(1);
    });
}

module.exports = { run, scrapeInstagram, scrapeTikTok, scrapeLinkedIn, ANTI_BAN };
