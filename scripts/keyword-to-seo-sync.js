// scripts/keyword-to-seo-sync.js
// Sync approved keyword_intelligence → keywords table (pending SEO articles)
// Run after keyword-intelligence (every 6h after keyword-intelligence completes)
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 30000);

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) { if (err) reject(err); else resolve(this); });
    });
}

async function syncApprovedKeywordsToSeoQueue() {
    console.log('[Keyword→SEO Sync] Starting...');
    
    // Get approved keywords from intelligence that are not yet in keywords table
    const rows = await new Promise((resolve, reject) => {
        db.all(`
            SELECT ki.client_id, ki.keyword_text as keyword, c.domain, ki.category, ki.priority, c.nama
            FROM keyword_intelligence ki
            JOIN clients c ON c.client_id = ki.client_id
            LEFT JOIN keywords k ON k.keyword = ki.keyword_text AND k.client_id = ki.client_id
            WHERE ki.approval_status IN ('approved', 'auto_approved')
              AND k.id IS NULL
              AND ki.client_id IN (
                SELECT client_id FROM service_sheets WHERE service = 'seo'
              )
            ORDER BY ki.priority DESC, ki.created_at ASC
            LIMIT 20
        `, (err, r) => { if (err) reject(err); else resolve(r || []); });
    });

    if (rows.length === 0) {
        console.log('[Keyword→SEO Sync] No new approved keywords to sync');
        db.close();
        return;
    }

    let synced = 0;
    for (const row of rows) {
        try {
            await run(
                `INSERT OR IGNORE INTO keywords 
                 (id, client_id, domain, keyword, related_keywords, status, created_at, retry_count, last_attempt_at)
                 VALUES (?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP, 0, NULL)`,
                [
                    `ki_${Date.now()}_${Math.random().toString(36).substr(2,9)}`,
                    row.client_id,
                    row.domain,
                    row.keyword,
                    row.category || '',
                ]
            );
            synced++;
            console.log(`[Keyword→SEO Sync] Synced: "${row.keyword}" (${row.nama})`);
        } catch (e) {
            if (!e.message.includes('UNIQUE')) console.warn(`[Keyword→SEO Sync] Error: ${e.message}`);
        }
    }

    console.log(`[Keyword→SEO Sync] Done: ${synced}/${rows.length} keywords synced to SEO queue`);
    db.close();
    return { synced, total: rows.length };
}

syncApprovedKeywordsToSeoQueue().catch(e => { console.error('[Keyword→SEO Sync] Fatal:', e.message); db.close(); });