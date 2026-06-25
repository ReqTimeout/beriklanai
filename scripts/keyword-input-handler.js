// scripts/keyword-input-handler.js
// TASK 2A: Handle keyword list input from pasted text, CSV, or JSON payload
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

// Parse keyword input (text, CSV, JSON)
function parseKeywordInput(input) {
    const keywords = [];
    
    // Try JSON array first
    try {
        const parsed = JSON.parse(input);
        if (Array.isArray(parsed)) {
            return parsed.map(k => ({ keyword: typeof k === 'string' ? k : k.keyword, related: k.related_keywords || '' }));
        }
    } catch (e) {
        // Not JSON, continue
    }

    // Try comma/newline separated
    const lines = input.split('\n').concat(input.split(','));
    const seen = new Set();
    
    for (const line of lines) {
        const keyword = line.trim();
        if (keyword && keyword.length > 2 && !seen.has(keyword.toLowerCase())) {
            seen.add(keyword.toLowerCase());
            keywords.push({ keyword, related: '' });
        }
    }

    return keywords;
}

// Check for duplicates in DB
async function checkDuplicates(clientId, keywords) {
    return new Promise((resolve) => {
        const keywordTexts = keywords.map(k => k.keyword.toLowerCase());
        const placeholders = keywordTexts.map(() => '?').join(',');
        
        db.all(
            `SELECT keyword FROM keywords WHERE client_id = ? AND LOWER(keyword) IN (${placeholders})`,
            [clientId, ...keywordTexts],
            (err, rows) => {
                const duplicates = new Set(rows?.map(r => r.keyword.toLowerCase()) || []);
                const unique = keywords.filter(k => !duplicates.has(k.keyword.toLowerCase()));
                resolve({ unique, duplicates: Array.from(duplicates) });
            }
        );
    });
}

// Save keywords to DB
async function saveKeywords(clientId, domain, keywords) {
    return new Promise((resolve) => {
        let saved = 0;
        let failed = 0;

        if (keywords.length === 0) {
            resolve({ saved: 0, failed: 0 });
            return;
        }

        keywords.forEach((kw, idx) => {
            const keywordId = `kw_${clientId}_${Date.now()}_${idx}`;
            db.run(
                `INSERT INTO keywords (id, client_id, domain, keyword, related_keywords, status, created_at)
                 VALUES (?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)`,
                [keywordId, clientId, domain, kw.keyword, kw.related],
                (err) => {
                    if (err) {
                        console.error(`Failed to insert keyword "${kw.keyword}":`, err.message);
                        failed++;
                    } else {
                        saved++;
                    }
                    
                    if (saved + failed === keywords.length) {
                        resolve({ saved, failed });
                    }
                }
            );
        });
    });
}

// Main handler
async function handleKeywordInput(clientId, domain, input) {
    try {
        console.log(`[KeywordInput] Processing for client: ${clientId}`);
        
        if (!input || input.trim().length === 0) {
            throw new Error('Input kosong');
        }

        // Get client info
        const client = await new Promise((resolve, reject) => {
            db.get('SELECT nama FROM clients WHERE client_id = ?', [clientId], (err, row) => {
                err ? reject(err) : resolve(row);
            });
        });

        if (!client) {
            throw new Error(`Client tidak ditemukan: ${clientId}`);
        }

        // Parse input
        const parsedKeywords = parseKeywordInput(input);
        console.log(`[KeywordInput] Parsed ${parsedKeywords.length} keywords from input`);

        // Check duplicates
        const { unique, duplicates } = await checkDuplicates(clientId, parsedKeywords);
        console.log(`[KeywordInput] Found ${unique.length} unique, ${duplicates.length} duplicates`);

        // Save unique keywords
        const { saved, failed } = await saveKeywords(clientId, domain, unique);
        console.log(`[KeywordInput] Saved ${saved} keywords, ${failed} failures`);

        // Get queue count
        const queueCount = await new Promise((resolve) => {
            db.get(
                `SELECT COUNT(*) as count FROM keywords WHERE client_id = ? AND status = 'pending'`,
                [clientId],
                (err, row) => resolve(row?.count || 0)
            );
        });

        const message = `📝 *Keyword Input for ${client.nama}*
✅ Baru: ${saved} keywords
⊘ Duplikat: ${duplicates.length}
📊 Total Queue: ${queueCount}
Domain: ${domain}

Status: Ready for SEO Writer (maks 1 artikel per client setiap 2 jam)`;

        console.log(`[KeywordInput] SUCCESS - Notifying...`);
        await sendAlert(message);

        return {
            success: true,
            saved,
            duplicates: duplicates.length,
            queueTotal: queueCount,
            clientName: client.nama
        };

    } catch (err) {
        console.error(`[KeywordInput] FAILED:`, err.message);
        const message = `🚨 *Keyword Input Error for ${clientId}*
Error: ${err.message}`;
        await sendAlert(message);
        throw err;
    }
}

// CLI interface
if (require.main === module) {
    const [clientId, domain, ...inputParts] = process.argv.slice(2);
    if (!clientId || !domain) {
        console.error('Usage: node scripts/keyword-input-handler.js <clientId> <domain> <keyword-input>');
        console.error('Example: node scripts/keyword-input-handler.js client_123 beradvertise.co.id "keyword1, keyword2, keyword3"');
        process.exit(1);
    }

    const input = inputParts.join(' ');
    handleKeywordInput(clientId, domain, input)
        .then(result => {
            console.log('\n✅ Result:', result);
            process.exit(0);
        })
        .catch(err => {
            console.error('\n❌ Error:', err.message);
            process.exit(1);
        });
} else {
    module.exports = { handleKeywordInput, parseKeywordInput, checkDuplicates, saveKeywords };
}
