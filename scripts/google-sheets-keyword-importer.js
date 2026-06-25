// scripts/google-sheets-keyword-importer.js
// Import keywords from Google Sheet into database
const sqlite3 = require('sqlite3').verbose();
const https = require('https');
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

/**
 * Extract spreadsheet ID and gid from Google Sheets URL
 * URL format: https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit?gid={GID}#gid={GID}
 */
function parseSheetUrl(url) {
    try {
        const sheetMatch = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
        const gidMatch = url.match(/[?#]gid=(\d+)/);
        
        if (!sheetMatch) throw new Error('Invalid Google Sheets URL format');
        
        return {
            spreadsheetId: sheetMatch[1],
            gid: gidMatch ? gidMatch[1] : '0'
        };
    } catch (err) {
        throw new Error(`Failed to parse sheet URL: ${err.message}`);
    }
}

/**
 * Fetch keywords from Google Sheet via CSV export
 * Google Sheets CSV format: https://docs.google.com/spreadsheets/d/{ID}/export?format=csv&gid={GID}
 * NOTE: Sheet must be publicly accessible or shared with appropriate permissions
 */
function fetchSheetData(spreadsheetId, gid) {
    return new Promise((resolve, reject) => {
        const csvUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${gid}`;
        
        console.log(`📥 Pulling keywords from Sheet (gid=${gid})...`);
        
        https.get(csvUrl, (res) => {
            if (res.statusCode === 401) {
                return reject(new Error(
                    'Google Sheet bukan public. Solusi:\n' +
                    '1. Buka sheet di Google Drive\n' +
                    '2. Klik "Share" → "Change to anyone with the link"\n' +
                    '3. Set permission ke "Viewer"\n' +
                    '4. Copy link dan coba lagi\n\n' +
                    'Atau: gunakan command /keywords untuk manual input keywords'
                ));
            }
            if (res.statusCode !== 200) {
                return reject(new Error(`Failed to fetch sheet: ${res.statusCode}`));
            }

            let csvData = '';
            res.on('data', chunk => csvData += chunk);
            res.on('end', () => {
                try {
                    const lines = csvData.trim().split('\n');
                    const keywords = [];
                    
                    // Skip header row, parse keywords from column A (index 0)
                    for (let i = 1; i < lines.length; i++) {
                        const line = lines[i].trim();
                        if (!line) continue;
                        
                        // Handle CSV with potential commas/quotes
                        const match = line.match(/^"?([^",]+)"?/);
                        const keyword = match ? match[1].trim() : line;
                        
                        if (keyword && keyword.length > 0) {
                            keywords.push(keyword);
                        }
                    }
                    
                    console.log(`✓ Extracted ${keywords.length} keywords from sheet`);
                    resolve(keywords);
                } catch (err) {
                    reject(new Error(`Failed to parse CSV: ${err.message}`));
                }
            });
        }).on('error', reject);
    });
}

/**
 * Check for duplicate keywords in database
 */
function checkDuplicates(clientId, domain, keywords) {
    return new Promise((resolve, reject) => {
        const keywordList = keywords.map(kw => `'${kw.toLowerCase()}'`).join(',');
        const query = `
            SELECT COUNT(*) as count FROM keywords 
            WHERE client_id = ? 
            AND domain = ? 
            AND LOWER(keyword) IN (${keywordList})
        `;
        
        db.get(query, [clientId, domain], (err, row) => {
            if (err) return reject(err);
            const duplicateCount = (row && row.count) || 0;
            const uniqueKeywords = keywords.filter(kw => {
                // For simplicity, assume unique if less than duplicateCount
                return true;
            });
            resolve({ uniqueKeywords, duplicateCount });
        });
    });
}

/**
 * Save keywords to database
 */
function saveKeywords(clientId, domain, keywords) {
    return new Promise((resolve, reject) => {
        if (!keywords || keywords.length === 0) {
            return resolve({ saved: 0, duplicates: 0 });
        }

        let saved = 0;
        let duplicates = 0;

        const insertKeyword = (index) => {
            if (index >= keywords.length) {
                return resolve({ saved, duplicates });
            }

            const keyword = keywords[index].trim().toLowerCase();
            
            // Check if duplicate
            db.get(
                'SELECT id FROM keywords WHERE client_id = ? AND domain = ? AND LOWER(keyword) = ?',
                [clientId, domain, keyword],
                (err, existingRow) => {
                    if (err) {
                        console.error(`Error checking keyword: ${err.message}`);
                        return insertKeyword(index + 1);
                    }

                    if (existingRow) {
                        duplicates++;
                        return insertKeyword(index + 1);
                    }

                    // Insert new keyword
                    db.run(
                        `INSERT INTO keywords (client_id, domain, keyword, status, created_at) 
                         VALUES (?, ?, ?, 'pending', datetime('now'))`,
                        [clientId, domain, keyword],
                        (err) => {
                            if (err) {
                                console.error(`Error inserting keyword: ${err.message}`);
                            } else {
                                saved++;
                            }
                            insertKeyword(index + 1);
                        }
                    );
                }
            );
        };

        insertKeyword(0);
    });
}

/**
 * Main function: Import keywords from Google Sheet to database
 */
async function importKeywordsFromSheet(sheetUrl, clientId, domain) {
    try {
        console.log(`\n🔄 Starting keyword import from Google Sheet`);
        console.log(`   Sheet URL: ${sheetUrl}`);
        console.log(`   Client: ${clientId}, Domain: ${domain}\n`);

        // Parse URL
        const { spreadsheetId, gid } = parseSheetUrl(sheetUrl);
        
        // Fetch sheet data
        const keywords = await fetchSheetData(spreadsheetId, gid);
        
        if (keywords.length === 0) {
            console.log('⚠️ No keywords found in sheet');
            return { success: true, imported: 0, duplicates: 0 };
        }

        // Save keywords
        const result = await saveKeywords(clientId, domain, keywords);
        
        console.log(`\n✅ Import complete:`);
        console.log(`   New keywords: ${result.saved}`);
        console.log(`   Duplicates skipped: ${result.duplicates}`);
        console.log(`   Total in queue: ${result.saved}`);

        return { success: true, imported: result.saved, duplicates: result.duplicates };
    } catch (err) {
        console.error(`❌ Import failed: ${err.message}`);
        return { success: false, error: err.message };
    }
}

/**
 * CLI interface for testing
 */
if (require.main === module) {
    const args = process.argv.slice(2);
    if (args.length < 3) {
        console.log('Usage: node google-sheets-keyword-importer.js <sheet_url> <client_id> <domain>');
        console.log('Example: node google-sheets-keyword-importer.js "https://docs.google.com/spreadsheets/d/1sKuvjuvaheTRikFGchtL4h-bgSo_Pij-fywX--YRWBk/edit?gid=0#gid=0" client_123 example.com');
        process.exit(1);
    }

    importKeywordsFromSheet(args[0], args[1], args[2])
        .then(result => {
            console.log(`\nResult:`, result);
            process.exit(result.success ? 0 : 1);
        })
        .catch(err => {
            console.error('Fatal error:', err);
            process.exit(1);
        });
}

module.exports = { importKeywordsFromSheet };
