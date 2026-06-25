// scripts/outbound/transfer-to-prospect-db.js
// Transfers enriched prospects from scraped_prospects to prospect_database
// Runs AFTER web_enrich + social_extract (enrichment pipeline)

'use strict';

const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { resolveOutboundClientId } = require('./_base');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKER = 'outbound-transfer';

const LIMIT     = parseInt((process.argv.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 200;
const CLIENT_ID = resolveOutboundClientId({ argv: process.argv.slice(2), workerName: WORKER });
const DRY_RUN   = process.argv.includes('--dry-run');

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    return db;
}

function log(msg) {
    console.log(`[${WORKER}] ${msg}`);
}

/**
 * Map scraped_prospects row to prospect_database insert
 * Handles schema differences and data type conversion
 */
function mapToProspectDatabase(scrapedRow) {
    // Map source 'google_maps' to allowed value 'google_business'
    const sourceMap = {
        'google_maps': 'google_business',
        'google_business': 'google_business',
        'web_scraping': 'web_scraping',
        'linkedin': 'linkedin',
        'manual': 'manual',
        'social': 'social'
    };
    const mappedSource = sourceMap[scrapedRow.source] || 'google_business';

    // Extract contact_name from company_name if contains names
    // For now, leave contact_name as null (many prospects don't have)
    const businessName = scrapedRow.company_name || scrapedRow.email || 'Unknown';

    return {
        id: uuidv4(),
        client_id: CLIENT_ID,
        business_name: businessName,
        contact_name: null,
        email: scrapedRow.email || null,
        phone: scrapedRow.phone || scrapedRow.whatsapp || null,
        website: scrapedRow.website || null,
        source: mappedSource,
        location: scrapedRow.address || 'Indonesia',
        industry: null, // Will be enriched later
        instagram_handle: null,
        tiktok_handle: null,
        linkedin_url: null,
        notes: `transferred_from_scraped_prospects:${scrapedRow.id}`,
        created_at: new Date().toISOString(),
    };
}

/**
 * Transfer scraped_prospects to prospect_database
 * Transfer ALL new prospects regardless of contact info
 * (web enrichment happens after transfer, in prospect_database)
 */
async function transferToProspectDatabase() {
    const db = getDb();
    let inserted = 0;
    let skipped = 0;
    let errors = 0;

    try {
        // Get prospects from scraped_prospects that haven't been transferred yet
        // Note: We transfer ALL prospects, not just those with contact info
        // because enrichment happens AFTER transfer in the pipeline
        const toTransfer = db.prepare(`
            SELECT s.*
            FROM scraped_prospects s
            WHERE s.status = 'new'
              AND s.id NOT IN (
                  SELECT CAST(substr(notes, length('transferred_from_scraped_prospects:') + 1) AS TEXT)
                  FROM prospect_database
                  WHERE notes LIKE 'transferred_from_scraped_prospects:%'
              )
            ORDER BY s.scraped_at DESC
            LIMIT ?
        `).all(LIMIT);

        log(`Found ${toTransfer.length} prospects to transfer`);

        const insertStmt = db.prepare(`
            INSERT INTO prospect_database
            (id, client_id, business_name, contact_name, email, phone, website,
             source, location, industry, instagram_handle, tiktok_handle, linkedin_url,
             notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertAll = db.transaction((rows) => {
            for (const row of rows) {
                try {
                    const mapped = mapToProspectDatabase(row);
                    insertStmt.run(
                        mapped.id, mapped.client_id, mapped.business_name, mapped.contact_name,
                        mapped.email, mapped.phone, mapped.website, mapped.source, mapped.location,
                        mapped.industry, mapped.instagram_handle, mapped.tiktok_handle, mapped.linkedin_url,
                        mapped.notes, mapped.created_at
                    );
                    // Mark scraped_prospects as transferred
                    db.prepare(`UPDATE scraped_prospects SET status='transferred' WHERE id=?`).run(row.id);
                    inserted++;
                } catch (e) {
                    if (e.message.includes('UNIQUE constraint')) {
                        skipped++;
                    } else {
                        log(`    ⚠ Error: ${e.message}`);
                        errors++;
                    }
                }
            }
        });

        if (toTransfer.length > 0) {
            insertAll(toTransfer);
        }

    } finally {
        db.close();
    }

    log(`💾 Transfer complete: inserted=${inserted} skipped=${skipped} errors=${errors}`);
    return { inserted, skipped, errors };
}

// Also expose a function to check if enrichment is complete for a prospect
function isEnriched(prospect) {
    return Boolean(prospect.email || prospect.phone || prospect.whatsapp);
}

async function main() {
    console.log(`\n[${WORKER}] 🔄 Transfer to Prospect Database`);
    console.log(`[${WORKER}]    Client: ${CLIENT_ID} | Limit: ${LIMIT} | Dry-run: ${DRY_RUN}\n`);

    if (DRY_RUN) {
        log('[DRY-RUN] Would transfer prospects from scraped_prospects to prospect_database');
        return;
    }

    const result = await transferToProspectDatabase();
    console.log(`[${WORKER}] 📊 Summary: inserted=${result.inserted} skipped=${result.skipped} errors=${result.errors}`);
    return result;
}

if (require.main === module) {
    main().catch(e => { console.error(`[${WORKER}] FATAL:`, e); process.exit(1); });
}

module.exports = { transferToProspectDatabase, isEnriched };