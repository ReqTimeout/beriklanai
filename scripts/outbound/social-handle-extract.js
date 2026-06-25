// scripts/outbound/social-handle-extract.js
// Phase 6: Extract social handles (Instagram, TikTok, LinkedIn) from prospects
// Enriches prospect_database with instagram_handle, tiktok_handle, linkedin_url
//
// Usage:
//   node scripts/outbound/social-handle-extract.js [--limit 50] [--client-id=xxx] [--dry-run]

'use strict';

const { chromium } = require('playwright');
const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');
const { resolveOutboundClientId } = require('./_base');

const DB_PATH   = '/root/.openclaw/workspace/agency.db';
const LIMIT     = parseInt((process.argv.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 50;
const CLIENT_ID = resolveOutboundClientId({ argv: process.argv.slice(2), workerName: 'outbound-social-handle-extract' });
const DRY_RUN   = process.argv.includes('--dry-run');
const WORKER    = 'outbound-social-handle-extract';

const SOCIAL_RATE_MS = 15_000; // 1 req / 15 sec
const lastReq = new Map();

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

function waitForRate(key) {
    const now = Date.now();
    const last = lastReq.get(key) || 0;
    const wait = Math.max(0, SOCIAL_RATE_MS - (now - last));
    lastReq.set(key, now + wait);
    return wait;
}

function normalizeUrl(raw) {
    return String(raw || '').trim().toLowerCase().replace(/\/$/, '');
}

// ─── Extract handles from Instagram profile ───────────────────────────────────
async function extractInstagram(handle) {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const result = { handle, username: handle, found: false, followers: null, bio: null, error: null };

    try {
        await page.goto(`https://instagram.com/${handle.replace('@', '')}/`, {
            timeout: 20000,
            waitUntil: 'domcontentloaded'
        });
        await page.waitForTimeout(3000);

        const data = await page.evaluate(() => {
            const script = document.querySelector('script[type="application/ld+json"]');
            if (script) {
                try { return JSON.parse(script.textContent); } catch {}
            }
            // Fallback: meta tags
            const metaDesc = document.querySelector('meta[name="description"]');
            return metaDesc ? { description: metaDesc.getAttribute('content') } : null;
        });

        if (data) {
            result.found = true;
            result.bio = data.description || data.bio || null;
        }
    } catch (e) {
        result.error = e.message;
    }

    await browser.close();
    return result;
}

// ─── Extract handles from TikTok profile ───────────────────────────────────────
async function extractTiktok(handle) {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const result = { handle, found: false, followers: null, error: null };

    try {
        await page.goto(`https://www.tiktok.com/@${handle.replace('@', '')}?`, {
            timeout: 20000,
            waitUntil: 'domcontentloaded'
        });
        await page.waitForTimeout(3000);

        const sigil = await page.evaluate(() => {
            const title = document.title;
            const h1 = document.querySelector('h1');
            return { title, username: h1?.textContent?.trim() };
        });

        if (sigil && sigil.username) {
            result.found = true;
        }
    } catch (e) {
        result.error = e.message;
    }

    await browser.close();
    return result;
}

// ─── Extract from LinkedIn (requires auth — just validate URL) ────────────────
async function extractLinkedIn(profileUrl) {
    // LinkedIn scraping requires auth; we just validate the URL format here
    const isValid = /^https:\/\/www\.linkedin\.com\/in\/[a-zA-Z0-9_-]+\/?$/.test(normalizeUrl(profileUrl));
    return {
        url: profileUrl,
        found: isValid,
        validated: isValid,
        error: isValid ? null : 'Invalid LinkedIn URL format',
    };
}

// ─── Get prospects that have social links but no extracted handles ────────────
async function getProspectsWithSocialLinks() {
    const db = getDb();
    try {
        return db.prepare(`
            SELECT id, client_id, business_name, instagram_handle, tiktok_handle, linkedin_url
            FROM prospect_database
            WHERE client_id = ?
              AND (
                  (instagram_handle IS NULL OR instagram_handle = '')
               OR (tiktok_handle IS NULL OR tiktok_handle = '')
               OR (linkedin_url IS NULL OR linkedin_url = '')
              )
              AND (
                  notes LIKE '%instagram%'
               OR notes LIKE '%tiktok%'
               OR notes LIKE '%linkedin%'
               OR notes LIKE '%@%'
              )
            ORDER BY created_at DESC
            LIMIT ?
        `).all(CLIENT_ID, LIMIT);
    } finally {
        db.close();
    }
}

// ─── Get prospects with website but no social handles ─────────────────────────
async function getProspectsNeedingSocialEnrich() {
    const db = getDb();
    try {
        return db.prepare(`
            SELECT id, client_id, business_name, website
            FROM prospect_database
            WHERE client_id = ?
              AND website IS NOT NULL
              AND TRIM(website) <> ''
              AND (instagram_handle IS NULL OR tiktok_handle IS NULL OR linkedin_url IS NULL)
              AND (instagram_handle = '' OR tiktok_handle = '' OR linkedin_url = '' OR instagram_handle IS NULL OR tiktok_handle IS NULL OR linkedin_url IS NULL)
            ORDER BY contacted ASC
            LIMIT ?
        `).all(CLIENT_ID, LIMIT);
    } finally {
        db.close();
    }
}

// ─── Update prospect with extracted social data ───────────────────────────────
async function updateSocialHandles(prospectId, updates) {
    if (DRY_RUN) {
        console.log(`[${WORKER}]    [DRY-RUN] Would update ${prospectId}:`, JSON.stringify(updates));
        return;
    }

    const db = getDb();
    try {
        const fields = [];
        const values = [];
        if (updates.instagram) { fields.push('instagram_handle = ?'); values.push(updates.instagram); }
        if (updates.tiktok)    { fields.push('tiktok_handle = ?');    values.push(updates.tiktok); }
        if (updates.linkedin)  { fields.push('linkedin_url = ?');     values.push(updates.linkedin); }

        if (fields.length === 0) return;
        fields.push('updated_at = CURRENT_TIMESTAMP');
        values.push(prospectId);

        db.prepare(`UPDATE prospect_database SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    } finally {
        db.close();
    }
}

// ─── Log enrichment ───────────────────────────────────────────────────────────
async function logEnrichment(prospectId, field, value) {
    if (DRY_RUN) return;
    const db = getDb();
    try {
        db.prepare(`
            INSERT INTO prospect_enrichment_log
            (id, prospect_id, client_id, enrichment_type, enriched_field, enriched_value)
            VALUES (?, ?, ?, 'social_handle', ?, ?)
        `).run(uuidv4(), prospectId, CLIENT_ID, field, value || '');
    } finally {
        db.close();
    }
}

// ─── Scrape from website directly for social handles ───────────────────────────
async function scrapeSocialFromWebsite(url) {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const result = { instagram: null, tiktok: null, linkedin: null, errors: [] };

    try {
        await page.goto(url, { timeout: 20000, waitUntil: 'domcontentloaded' });
        const content = await page.content();

        // Instagram
        const igMatch = content.match(/(?:instagram\.com\/|@)([a-zA-Z0-9._]{2,30})/i);
        if (igMatch && !['shares', 'share', 'direct', 'p', 'about', 'help', 'explore', 'reel'].includes(igMatch[1]?.toLowerCase())) {
            result.instagram = igMatch[1].replace(/\/$/, '');
        }

        // TikTok
        const ttMatch = content.match(/tiktok\.com\/@([a-zA-Z0-9._]{2,30})/i);
        if (ttMatch) result.tiktok = ttMatch[1].replace(/\/$/, '');

        // LinkedIn
        const liMatch = content.match(/linkedin\.com\/in\/([a-zA-Z0-9_-]+)/i);
        if (liMatch) result.linkedin = `https://linkedin.com/in/${liMatch[1]}`;

    } catch (e) {
        result.errors.push(e.message);
    }

    await browser.close();
    return result;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    console.log(`\n[${WORKER}] 📱 Social Handle Extraction`);
    console.log(`[${WORKER}]    Client: ${CLIENT_ID} | Limit: ${LIMIT} | Dry-run: ${DRY_RUN}\n`);

    // Primary: enrich prospects with website but missing social handles
    const prospects = await getProspectsNeedingSocialEnrich();
    console.log(`[${WORKER}] Prospects needing social enrichment: ${prospects.length}`);

    let enriched = 0;
    let notFound = 0;

    for (const p of prospects) {
        const waitMs = waitForRate(p.website || p.id);
        if (waitMs > 0) {
            await new Promise(r => setTimeout(r, waitMs));
        }

        console.log(`[${WORKER}]    🌐 ${p.business_name}: ${p.website}`);

        const social = await scrapeSocialFromWebsite(p.website);
        const updates = {};

        if (social.instagram) {
            updates.instagram = social.instagram;
            console.log(`[${WORKER}]       ✅ IG: @${social.instagram}`);
        }
        if (social.tiktok) {
            updates.tiktok = social.tiktok;
            console.log(`[${WORKER}]       ✅ TT: @${social.tiktok}`);
        }
        if (social.linkedin) {
            updates.linkedin = social.linkedin;
            console.log(`[${WORKER}]       ✅ LI: ${social.linkedin}`);
        }

        if (Object.keys(updates).length > 0) {
            await updateSocialHandles(p.id, updates);
            for (const [k, v] of Object.entries(updates)) {
                await logEnrichment(p.id, k, v);
            }
            enriched++;
        } else {
            console.log(`[${WORKER}]       ❌ No social handles found`);
            notFound++;
        }
    }

    console.log(`\n[${WORKER}] 📊 Summary: enriched=${enriched} not_found=${notFound}`);
    return { enriched, notFound };
}

if (require.main === module) {
    main().catch(e => { console.error(`[${WORKER}] FATAL:`, e); process.exit(1); });
}

module.exports = {
    extractInstagram,
    extractTiktok,
    extractLinkedIn,
    scrapeSocialFromWebsite,
    updateSocialHandles,
    getProspectsNeedingSocialEnrich,
};
