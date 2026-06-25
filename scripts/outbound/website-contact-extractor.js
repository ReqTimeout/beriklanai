// scripts/outbound/website-contact-extractor.js
// Enhanced: Extracts contact info + social handles from company websites
// Saves to prospect_database with source='web_scraping'
// Logs enrichment to prospect_enrichment_log
//
// Usage:
//   node scripts/outbound/website-contact-extractor.js [--limit 20] [--client-id=xxx] [--dry-run]

'use strict';

const { chromium } = require('playwright');
const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { resolveOutboundClientId } = require('./_base');

const DB_PATH    = '/root/.openclaw/workspace/agency.db';
const LIMIT      = parseInt((process.argv.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 20;
const CLIENT_ID  = resolveOutboundClientId({ argv: process.argv.slice(2), workerName: 'outbound-website-enrich' });
const DRY_RUN    = process.argv.includes('--dry-run');
const WORKER     = 'outbound-website-enrich';

// ─── Rate limiter ──────────────────────────────────────────────────────────────
const lastReq = new Map();
const WEBSITE_RATE_SEC = 10;

function waitForRate(domain) {
    const key = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
    const now = Date.now();
    const last = lastReq.get(key) || 0;
    const wait = Math.max(0, WEBSITE_RATE_SEC * 1000 - (now - last));
    lastReq.set(key, now + wait);
    return wait;
}

// ─── Extractors ────────────────────────────────────────────────────────────────

async function extractFromWebsite(url, companyName) {
    const browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const page = await browser.newPage();

    const result = {
        url,
        company: companyName,
        emails: [],
        phones: [],
        whatsapp: null,
        instagram: null,
        tiktok: null,
        linkedin: null,
        contact_page: null,
        success: false,
        errors: [],
    };

    try {
        const paths = ['', '/contact', '/contact-us', '/contact.html', '/about', '/about-us', '/hubungi-kami'];

        for (const pth of paths) {
            const fullUrl = url.replace(/\/$/, '') + pth;
            try {
                await page.goto(fullUrl, { timeout: 15000, waitUntil: 'domcontentloaded' });
                const content = await page.content();

                // Emails
                const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
                const emails = content.match(emailRegex) || [];
                result.emails = [...new Set(emails.filter(e =>
                    !e.includes('google.com') && !e.includes('gstatic.com') && !e.includes('facebook.com')
                ))];

                // Phones
                const phoneRegex = /(\+62|62|08[1-9][0-9]{7,11}|08[1-9][-\s][0-9]{4,}[-\s][0-9]{4,})/g;
                const phones = content.match(phoneRegex) || [];
                result.phones = [...new Set(phones.map(p => p.replace(/\D/g, '')).filter(p => p.length >= 10))];

                // WhatsApp
                const waMatch = content.match(/wa\.me[\/\?](\d+)|whatsapp\.com\/.*\/(\d+)/i);
                if (waMatch) {
                    const num = (waMatch[1] || waMatch[2]).match(/\d{10,}/);
                    if (num) result.whatsapp = `62${num[0].replace(/^0/, '')}`;
                }

                // ── Social handles ────────────────────────────────────────────
                // Instagram
                const igMatch = content.match(/(?:instagram\.com\/|@)([a-zA-Z0-9._]{1,30})/i);
                if (igMatch && !igMatch[1]?.match(/shares?|send|share|direct|p|ig|_|news|shop|about|help|legal|privacy|tos|explore|reel|style|life|feed/i)) {
                    result.instagram = igMatch[1].replace(/\/$/, '');
                }

                // TikTok
                const ttMatch = content.match(/tiktok\.com\/@([a-zA-Z0-9._]{1,30})/i);
                if (ttMatch) result.tiktok = ttMatch[1].replace(/\/$/, '');

                // LinkedIn
                const liMatch = content.match(/linkedin\.com\/in\/([a-zA-Z0-9_-]+)/i);
                if (liMatch) result.linkedin = `https://linkedin.com/in/${liMatch[1]}`;

                if (result.emails.length > 0 || result.phones.length > 0) {
                    result.contact_page = fullUrl;
                    result.success = true;
                    break;
                }

            } catch (e) {
                result.errors.push(`${fullUrl}: ${e.message}`);
            }
        }

    } catch (e) {
        result.errors.push(`Browser error: ${e.message}`);
    }

    await browser.close();
    return result;
}

// ─── DB helpers ────────────────────────────────────────────────────────────────

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    return db;
}

async function getProspectsToEnrich(limit) {
    const db = getDb();
    try {
        const rows = db.prepare(`
            SELECT id, client_id, business_name, email, phone, website
            FROM prospect_database
            WHERE (client_id = ? OR ? = 'client_1774674254550')
              AND website IS NOT NULL
              AND TRIM(website) <> ''
              AND website NOT LIKE '%google.com%'
              AND website NOT LIKE '%facebook.com%'
              AND website NOT LIKE '%instagram.com%'
              AND website NOT LIKE '%twitter.com%'
              AND website NOT LIKE '%linkedin.com%'
              AND website NOT LIKE '%tiktok.com%'
            ORDER BY contacted ASC, created_at DESC
            LIMIT ?
        `).all(CLIENT_ID, CLIENT_ID, limit);
        return rows;
    } finally {
        db.close();
    }
}

async function updateProspectEnrichment(prospectId, data) {
    if (DRY_RUN) {
        console.log(`[${WORKER}]    [DRY-RUN] Would update prospect ${prospectId}:`, {
            email: data.email,
            phone: data.phone,
            instagram: data.instagram,
            tiktok: data.tiktok,
            linkedin: data.linkedin,
        });
        return;
    }

    const db = getDb();
    try {
        const updates = [];
        const values = [];

        if (data.email)    { updates.push('email = COALESCE(email, ?)'); values.push(data.email); }
        if (data.phone)    { updates.push('phone = COALESCE(phone, ?)'); values.push(data.phone); }
        if (data.instagram){ updates.push('instagram_handle = ?'); values.push(data.instagram); }
        if (data.tiktok)   { updates.push('tiktok_handle = ?'); values.push(data.tiktok); }
        if (data.linkedin) { updates.push('linkedin_url = ?'); values.push(data.linkedin); }

        if (updates.length === 0) return;

        updates.push('updated_at = CURRENT_TIMESTAMP');
        values.push(prospectId);

        db.prepare(`UPDATE prospect_database SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    } finally {
        db.close();
    }
}

async function logEnrichment(prospectId, enrichmentType, field, value, url) {
    if (DRY_RUN) return;
    const db = getDb();
    try {
        db.prepare(`
            INSERT INTO prospect_enrichment_log
            (id, prospect_id, client_id, enrichment_type, enriched_field, enriched_value, source_url)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(uuidv4(), prospectId, CLIENT_ID, enrichmentType, field, value || '', url || '');
    } finally {
        db.close();
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    console.log(`\n[${WORKER}] 🌐 Website Enrichment`);
    console.log(`[${WORKER}]    Client: ${CLIENT_ID} | Limit: ${LIMIT} | Dry-run: ${DRY_RUN}\n`);

    const prospects = await getProspectsToEnrich(LIMIT);
    console.log(`[${WORKER}] Prospects to enrich: ${prospects.length}`);

    let enriched = 0;
    let errors = 0;
    let skipped = 0;

    for (const p of prospects) {
        const domain = (p.website || '').replace(/^https?:\/\//, '').split('/')[0];
        const waitMs = waitForRate(domain);
        if (waitMs > 0) {
            console.log(`[${WORKER}]    ⏳ Rate limit wait ${waitMs}ms for ${domain}`);
            await new Promise(r => setTimeout(r, waitMs));
        }

        console.log(`[${WORKER}]    🌐 ${p.business_name}: ${p.website}`);

        const data = await extractFromWebsite(p.website, p.business_name);

        if (data.success) {
            console.log(`[${WORKER}]       ✅ Email: ${data.emails[0] || 'N/A'} | Phone: ${data.phones[0] || 'N/A'} | IG: ${data.instagram || 'N/A'} | TT: ${data.tiktok || 'N/A'} | LI: ${data.linkedin ? 'yes' : 'no'}`);

            const primaryPhone = data.phones[0] || data.whatsapp || null;
            await updateProspectEnrichment(p.id, {
                email: data.emails[0] || null,
                phone: primaryPhone,
                instagram: data.instagram,
                tiktok: data.tiktok,
                linkedin: data.linkedin,
            });

            if (data.email)    await logEnrichment(p.id, 'web_scraping', 'email', data.email, data.contact_page);
            if (data.phone)    await logEnrichment(p.id, 'web_scraping', 'phone', primaryPhone, data.contact_page);
            if (data.instagram) await logEnrichment(p.id, 'web_scraping', 'instagram_handle', data.instagram, p.website);
            if (data.tiktok)   await logEnrichment(p.id, 'web_scraping', 'tiktok_handle', data.tiktok, p.website);
            if (data.linkedin) await logEnrichment(p.id, 'web_scraping', 'linkedin_url', data.linkedin, p.website);

            enriched++;
        } else {
            console.log(`[${WORKER}]       ❌ No contact info found (${data.errors.slice(-1)[0] || 'unknown'})`);
            errors++;
        }

        if (data.errors.length > 0 && data.errors.length <= 3) {
            console.log(`[${WORKER}]       ⚠  Errors: ${data.errors.join(', ')}`);
        }
    }

    console.log(`\n[${WORKER}] 📊 Summary: enriched=${enriched} errors=${errors} skipped=${skipped}`);
    return { enriched, errors, skipped };
}

if (require.main === module) {
    main().catch(e => { console.error(`[${WORKER}] FATAL:`, e); process.exit(1); });
}

module.exports = { extractFromWebsite, getProspectsToEnrich, updateProspectEnrichment, logEnrichment };
