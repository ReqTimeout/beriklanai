// scripts/outbound/google-maps-scraper.js
// Google Maps Business Scraper v10 — Enhanced to save directly to prospect_database
//
// Usage:
//   node scripts/outbound/google-maps-scraper.js "Event Organizer Bandung" --limit=50 [--client-id=xxx] [--dry-run]

'use strict';

const { chromium } = require('playwright');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
const { resolveOutboundClientId } = require('./_base');

const LIMIT        = parseInt((process.argv.filter(a => a.startsWith('--limit='))[0] || '').split('=')[1]) || 50;
const SEARCH_QUERY = (process.argv.find(a => a.startsWith('--search=')) || '').split('=')[1] || 'Event Organizer Bandung';
const CLIENT_ID    = resolveOutboundClientId({ argv: process.argv.slice(2), workerName: 'outbound-google-maps-scraper' });
const DRY_RUN      = process.argv.includes('--dry-run');
const DB_PATH      = '/root/.openclaw/workspace/agency.db';

const WORKER = 'outbound-google-maps-scraper';

async function scrapeGoogleMaps(query, limit = 50) {
    console.log(`\n[${WORKER}] 🌐 Google Maps Scraper v10`);
    console.log(`[${WORKER}]    Query: "${query}"`);
    console.log(`[${WORKER}]    Client: ${CLIENT_ID}`);
    console.log(`[${WORKER}]    Dry-run: ${DRY_RUN}\n`);

    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    });

    const results = [];

    try {
        const url = `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
        console.log(`[${WORKER}] 🔍 Loading...`);
        await page.goto(url, { timeout: 60000, waitUntil: 'domcontentloaded' });

        // Accept consent
        try {
            await page.waitForTimeout(2000);
            const clicked = await page.evaluate(() => {
                const btns = document.querySelectorAll('button');
                for (const btn of btns) {
                    if (btn.innerText.includes('Alle akzeptieren') || btn.innerText.includes('Accept all')) {
                        btn.click();
                        return btn.innerText;
                    }
                }
                return null;
            });
            if (clicked) console.log(`[${WORKER}] ✅ Consent: ${clicked}`);
            await page.waitForTimeout(15000);
        } catch (e) { console.log(`[${WORKER}] ⚠️  Consent: ${e.message}`); }

        console.log(`[${WORKER}] 📜 Collecting...`);

        let scrollCount = 0;
        let noNewResults = 0;

        while (results.length < limit && scrollCount < 60 && noNewResults < 8) {
            const businesses = await page.evaluate(() => {
                const items = [];
                const placeLinks = document.querySelectorAll('a[href*="/maps/place/"]');
                placeLinks.forEach(a => {
                    let name = a.getAttribute('aria-label') || '';
                    name = name.replace(/#\S+/g, '').trim();
                    if (name.length > 1 && name.length < 100) {
                        items.push({ name, href: a.href });
                    }
                });
                const seen = new Set();
                return items.filter(i => {
                    if (seen.has(i.name)) return false;
                    seen.add(i.name);
                    return true;
                });
            });

            const newBiz = businesses.filter(b => !results.some(r => r.company === b.name));

            if (newBiz.length > 0) {
                for (const biz of newBiz) {
                    if (results.length >= limit) break;
                    results.push({
                        id: uuidv4(),
                        company: biz.name,
                        source_query: query,
                        scraped_at: new Date().toISOString(),
                    });
                }
                console.log(`[${WORKER}]    ✅ ${results.length}/${limit}`);
                noNewResults = 0;
            } else {
                noNewResults++;
                if (noNewResults % 4 === 0) console.log(`[${WORKER}]    ⏳ no new results (${noNewResults})...`);
            }

            await page.evaluate(() => window.scrollBy(0, 500));
            await page.waitForTimeout(2000);
            scrollCount++;
        }

    } catch (e) {
        console.error(`[${WORKER}] ❌ Error: ${e.message}`);
    }

    await browser.close();
    return results;
}

// ─── Save to scraped_prospects (original table) ───────────────────────────────
async function saveToScrapedProspectsTable(results) {
    if (!results.length) return 0;
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');

    db.exec(`CREATE TABLE IF NOT EXISTS scraped_prospects (
        id TEXT PRIMARY KEY,
        company_name TEXT,
        phone TEXT,
        whatsapp TEXT,
        email TEXT,
        website TEXT,
        address TEXT,
        source TEXT DEFAULT 'google_maps',
        source_query TEXT,
        status TEXT DEFAULT 'new',
        scraped_at TEXT,
        enriched_at TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);

    const insert = db.prepare(`INSERT OR REPLACE INTO scraped_prospects
        (id, company_name, source_query, scraped_at)
        VALUES (?, ?, ?, ?)`);

    let saved = 0;
    const saveAll = db.transaction((items) => {
        for (const r of items) {
            try { insert.run(r.id, r.company, r.source_query, r.scraped_at); saved++; } catch (e) {}
        }
    });
    saveAll(results);
    db.close();
    console.log(`[${WORKER}] 💾 Saved ${saved} to scraped_prospects`);
    return saved;
}

// ─── Save to prospect_database with source=google_business ──────────────────
async function saveToProspectDatabase(results) {
    if (!results.length) return 0;
    if (DRY_RUN) {
        console.log(`[${WORKER}] [DRY-RUN] Would insert ${results.length} prospects into prospect_database`);
        return 0;
    }

    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');

    let inserted = 0;
    let skipped = 0;

    const insertProspect = db.prepare(`
        INSERT INTO prospect_database
        (id, client_id, business_name, source, location, notes, created_at)
        VALUES (?, ?, ?, 'google_business', ?, ?, datetime('now'))
        ON CONFLICT(id) DO NOTHING
    `);

    const updateExisting = db.transaction((items) => {
        for (const r of items) {
            try {
                // Check if already exists for this client+company
                const exists = db.prepare(`
                    SELECT id FROM prospect_database
                    WHERE client_id=? AND LOWER(business_name)=LOWER(?)
                `).get(CLIENT_ID, r.company);

                if (exists) {
                    skipped++;
                    continue;
                }

                insertProspect.run(uuidv4(), CLIENT_ID, r.company, r.address || 'Indonesia', `source_query=${r.source_query}`);
                inserted++;
            } catch (e) {
                console.warn(`[${WORKER}]    ⚠  Insert failed for ${r.company}: ${e.message}`);
            }
        }
    });

    updateExisting(results);
    db.close();
    console.log(`[${WORKER}] 💾 prospect_database: inserted=${inserted} skipped=${skipped}`);
    return inserted;
}

// ─── Log enrichment ──────────────────────────────────────────────────────────
async function logEnrichment(count) {
    if (DRY_RUN || !count) return;
    const db = new Database(DB_PATH);
    try {
        db.prepare(`
            INSERT INTO prospect_enrichment_log
            (id, prospect_id, client_id, enrichment_type, enriched_field, enriched_value, source_url)
            VALUES (?, ?, ?, 'maps_batch', 'prospect_count', ?, NULL)
        `).run(uuidv4(), 'batch:' + Date.now(), CLIENT_ID, String(count));
    } catch (e) {
        console.warn(`[${WORKER}] ⚠  logEnrichment failed: ${e.message}`);
    } finally {
        db.close();
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    const results = await scrapeGoogleMaps(SEARCH_QUERY, LIMIT);

    if (results.length > 0) {
        await saveToScrapedProspectsTable(results);
        await saveToProspectDatabase(results);
        await logEnrichment(results.length);
    }

    console.log(`\n[${WORKER}] ✅ Done: ${results.length} businesses scraped`);
    results.slice(0, 5).forEach((r, i) => console.log(`[${WORKER}]    ${i+1}. ${r.company}`));
    return results;
}

if (require.main === module) main().catch(e => { console.error('[outbound-google-maps-scraper] FATAL:', e); process.exit(1); });

module.exports = { scrapeGoogleMaps, saveToScrapedProspectsTable, saveToProspectDatabase };
