// scripts/seo_writer.js
// TASK 2B: SEO Writer Worker - Generate & publish articles setiap 2 jam
// Cron produksi: executor + OpenClaw cron (maks 1 artikel per client per 2 jam)
// Rank Math schema compliant dengan FAQ + multi-platform support

const sqlite3 = require('sqlite3').verbose();
const cron = require('node-cron');
const { generateArticle, checkQuota } = require('./openrouter-client');
const { mergeFallbackModels } = require('./middleware/openrouter-free-models');
const { getFeaturedImage, formatImageForArticle } = require('./featured-image-fetcher');
const { publishArticle, updateKeywordStatus } = require('./multi-platform-publisher');
const { generateRankMathArticle, generateFaqSchema, generateRankMathChecklistHtml } = require('./rank-math-schema-builder');
const { submitUrlToGSC } = require('./gsc-submission');
const { submitBacklinkForArticle } = require('./backlink-processor');
const { sendAlert } = require('./middleware/alert');
const { seoWriterComplete, seoPublishSuccess } = require('./system-notification-standard');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { addHeartbeat } = require('./system-heartbeat-monitor');
console.log('[DEBUG] Imports:', { sendAlert: typeof sendAlert });
const { appendDailyLog, logLearning } = require('./self-improving');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MEMORY_CLIENTS_DIR = '/root/.openclaw/workspace/memory/clients';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function parsePositiveInt(value, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.floor(parsed);
}

function uniqueStrings(values = []) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function getSeoMinIntervalHours() {
    return parsePositiveInt(process.env.OPENCLAW_SEO_MIN_INTERVAL_HOURS, 2);
}

function getSeoPreferredModels() {
    const priorityModels = uniqueStrings([
        process.env.OPENCLAW_SEO_MODEL_PRIMARY,
        process.env.OPENCLAW_SEO_MODEL_FALLBACK,
        process.env.OPENROUTER_FREE_MODEL_PRIMARY,
        process.env.OPENROUTER_FREE_MODEL_SECONDARY,
    ]);

    return mergeFallbackModels(priorityModels);
}

function buildSeoGenerationOptions(baseOptions = {}) {
    return {
        ...baseOptions,
        preferredModels: getSeoPreferredModels(),
        disableExternalFallback: false,
        allowBrainFallback: true,
    };
}

function isHttpUrl(value) {
    return /^https?:\/\//i.test(String(value || ''));
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function getJakartaDayKey(d = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(d);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${map.year}-${map.month}-${map.day}`;
}

async function ensureSheetRecapTables() {
    await dbRun(`CREATE TABLE IF NOT EXISTS sheet_write_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        service TEXT NOT NULL,
        sheet_id TEXT,
        status TEXT NOT NULL,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await dbRun(`CREATE TABLE IF NOT EXISTS daily_sheet_recap_sent (
        day_key TEXT PRIMARY KEY,
        sent_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
}

async function ensureKeywordOperationalColumns() {
    const cols = await dbAll(`PRAGMA table_info(keywords)`);
    const colSet = new Set(cols.map((col) => String(col.name || '').toLowerCase()));
    const alterStatements = [];

    if (!colSet.has('retry_count')) alterStatements.push(`ALTER TABLE keywords ADD COLUMN retry_count INTEGER DEFAULT 0`);
    if (!colSet.has('last_error')) alterStatements.push(`ALTER TABLE keywords ADD COLUMN last_error TEXT`);
    if (!colSet.has('last_attempt_at')) alterStatements.push(`ALTER TABLE keywords ADD COLUMN last_attempt_at DATETIME`);

    for (const sql of alterStatements) {
        try {
            await dbRun(sql);
        } catch (_) {
            // Ignore concurrent or already-applied migrations.
        }
    }
}

async function sendDailySheetRecapIfNeeded() {
    await ensureSheetRecapTables();
    const dayKey = getJakartaDayKey();

    const already = await dbGet(
        `SELECT day_key FROM daily_sheet_recap_sent WHERE day_key = ? LIMIT 1`,
        [dayKey]
    );
    if (already) return false;

    const rows = await dbAll(
        `SELECT
            COALESCE(c.nama, a.client_id, 'Unknown Client') AS client_name,
            a.service,
            SUM(CASE WHEN a.status = 'success' THEN 1 ELSE 0 END) AS ok_count,
            SUM(CASE WHEN a.status = 'failed' THEN 1 ELSE 0 END) AS fail_count
         FROM sheet_write_audit a
         LEFT JOIN clients c ON c.client_id = a.client_id
         WHERE date(datetime(a.created_at, '+7 hours')) = ?
         GROUP BY COALESCE(c.nama, a.client_id, 'Unknown Client'), a.service
         ORDER BY client_name, a.service`,
        [dayKey]
    );

    if (!rows.length) {
        return false;
    }

    const total = rows.reduce((acc, r) => {
        acc.ok += Number(r.ok_count || 0);
        acc.fail += Number(r.fail_count || 0);
        return acc;
    }, { ok: 0, fail: 0 });

    const detailLines = rows.map(
        (r) => `- ${r.client_name} | ${r.service}: ok=${r.ok_count || 0}, fail=${r.fail_count || 0}`
    );

    await sendAlert(
        total.fail > 0 ? 'WARNING' : 'SUCCESS',
        'SEO_DAILY_SHEET_RECAP',
        'System',
        `Rekap harian write-sheet SEO pipeline (${dayKey}): ok=${total.ok}, fail=${total.fail}`,
        detailLines.join('\n'),
        total.fail > 0
            ? 'Investigasi sheet/service yang fail agar rekap tetap konsisten.'
            : 'Semua write-sheet harian berjalan normal.'
    );

    await dbRun(
        `INSERT OR IGNORE INTO daily_sheet_recap_sent (day_key) VALUES (?)`,
        [dayKey]
    );
    return true;
}

/**
 * Load client context from memory/RAG files for better article generation.
 * Returns a context string or empty string if not available.
 */
function loadClientContext(domain) {
    const slug = String(domain || '').replace(/[^a-zA-Z0-9.-]/g, '_');
    const ragDir = path.join(MEMORY_CLIENTS_DIR, `${slug}_rag`);
    const profilePath = path.join(MEMORY_CLIENTS_DIR, `${slug}_profile.md`);
    const publishedPath = path.join(ragDir, 'published_articles.md');
    const snapshotPath = path.join(ragDir, 'performance_snapshot.md');

    const parts = [];

    if (fs.existsSync(profilePath)) {
        const profile = fs.readFileSync(profilePath, 'utf8');
        // Extract relevant sections only (avoid embedding full file)
        const businessMatch = profile.match(/## Business Context[\s\S]*?(?=\n## |$)/);
        const funnelMatch = profile.match(/## Sales Funnel[\s\S]*?(?=\n## |$)/);
        if (businessMatch) parts.push(businessMatch[0].trim());
        if (funnelMatch) parts.push(funnelMatch[0].trim());
    }

    if (fs.existsSync(publishedPath)) {
        const artContent = fs.readFileSync(publishedPath, 'utf8');
        // Extract only the topic coverage section
        const topicsMatch = artContent.match(/## Topik yang Sudah Tercover[\s\S]*?(?=\n## |$)/);
        if (topicsMatch) parts.push(`## Topik Artikel Yang Sudah Ada\n${topicsMatch[0].trim()}`);
    }

    return parts.join('\n\n');
}

/**
 * Append published article to RAG index.
 */
function logPublishedArticle(domain, keyword, url) {
    try {
        const slug = String(domain || '').replace(/[^a-zA-Z0-9.-]/g, '_');
        const ragDir = path.join(MEMORY_CLIENTS_DIR, `${slug}_rag`);
        if (!fs.existsSync(ragDir)) fs.mkdirSync(ragDir, { recursive: true });
        const logPath = path.join(ragDir, 'published_articles_log.md');
        const time = new Date().toISOString().split('T')[0];
        const entry = `| ${keyword} | ${url} | ${time} |\n`;
        if (!fs.existsSync(logPath)) {
            fs.writeFileSync(logPath, `# Published Articles Log — ${domain}\n| Keyword | URL | Date |\n|---------|-----|------|\n`, 'utf8');
        }
        fs.appendFileSync(logPath, entry, 'utf8');
    } catch (e) {
        // non-critical, skip silently
    }
}

/**
 * Main SEO Writer Worker
 */
async function runSEO(options = {}) {
    const dryRun = options && options.dryRun === true;
    const minIntervalHours = getSeoMinIntervalHours();
    console.log(`\n${'='.repeat(60)}`);
    console.log(`[SEO Writer] Starting at ${new Date().toISOString()}`);
    await jobStarted('SEO', 'System');
    try { addHeartbeat('seo-writer'); } catch (e) { console.warn('[Heartbeat]', e.message); }
    if (dryRun) {
        console.log('[SEO Writer] Mode: DRY-RUN (publish/index/backlink disabled)');
    }
    console.log(`[SEO Writer] Cadence guard: max 1 article/client/${minIntervalHours}h`);
    console.log(`${'='.repeat(60)}\n`);

    try {
        await ensureKeywordOperationalColumns();

        // Check quota free
        try {
            const quota = await checkQuota();
            console.log(`💰 OpenRouter Balance: ${quota.balance || 'N/A'} credits`);
        } catch (err) {
            console.warn(`⚠️ Could not check quota: ${err.message}`);
        }
        
        const clientIds = await getActiveSeoClientIds();

        if (clientIds.length === 0) {
            console.log('ℹ️ No active SEO clients found.');
            await jobCompleted('SEO', 'System', 'No active clients');
            return { ok: true, processed: 0, skippedCooldown: 0, failed: 0, dryRun, minIntervalHours };
        }

        const seoJitterMs = Math.max(0, Number(process.env.SEO_WRITER_CLIENT_JITTER_MS || 800));
        const staggerSlot = (clientId) => {
            const hash = crypto.createHash('md5').update(String(clientId || '')).digest()[0];
            return (hash / 255) * seoJitterMs;
        };

        let processed = 0;
        let skippedCooldown = 0;
        let failed = 0;
        for (const clientId of clientIds) {
            if (seoJitterMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, staggerSlot(clientId)));
            }
            const recentPublication = await getRecentPublishedKeyword(clientId, minIntervalHours);
            if (recentPublication) {
                skippedCooldown += 1;
                console.log(`ℹ️ Skipping client ${clientId}: last published "${recentPublication.keyword}" at ${recentPublication.published_at}`);
                continue;
            }

            const keyword = await getNextKeywordFromQueue(clientId, { minRetryIntervalHours: minIntervalHours });
            if (!keyword) {
                console.log(`ℹ️ No pending keyword for client ${clientId}`);
                continue;
            }

            const keywordLogId = keyword.id || `rowid:${keyword._rowid}`;
            console.log(`\n📝 Processing keyword: "${keyword.keyword}" (ID: ${keywordLogId})`);
            console.log(`   Domain: ${keyword.domain}`);
            console.log(`   Client: ${keyword.client_id}\n`);

            const result = await processKeyword(keyword, { dryRun });
            if (result?.ok) {
                processed += 1;
            } else if (result?.status === 'failed') {
                failed += 1;
            }
        }

        if (processed === 0 && skippedCooldown === 0) {
            console.log('ℹ️ No keywords in queue for all active SEO clients.');
        }

        console.log(`[SEO Writer] Summary: processed=${processed}, skippedCooldown=${skippedCooldown}, failed=${failed}`);

        // Kirim rekap write-sheet harian sekali per hari (WIB).
        try {
            await sendDailySheetRecapIfNeeded();
        } catch (recapErr) {
            console.warn(`⚠️ Daily sheet recap skipped: ${recapErr.message}`);
        }

        await jobCompleted('SEO', 'System', `Processed ${processed} articles, ${failed} failed`);

        // ─── SEND PROAKTIF NOTIFIKASI SETIAP 2 JAM ────────────────────────────
        // Even if no article published (cadence guard / no keyword / failed),
        // Boss tetap perlu tau SEO Writer sudah jalan dan statusnya apa
        try {
            const now = new Date();
            const waktu = now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
            const tanggal = now.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' });

            let notifMsg;
            if (processed > 0) {
                notifMsg = `🔄 SEO Writer selesai — ${waktu} WIB\n\n📝 *${processed} artikel published*${failed > 0 ? `, ${failed} failed` : ''}`;
            } else if (skippedCooldown > 0) {
                notifMsg = `⏳ SEO Writer — ${waktu} WIB\n\nCadence guard active (maks 1 artikel / 2 jam / client)\n${skippedCooldown} client di-skip — belum 2 jam sejak publish terakhir`;
            } else {
                notifMsg = `ℹ️ SEO Writer — ${waktu} WIB\n\nTidak ada keyword ready di antrean untuk semua client aktif.`;
            }

            await seoWriterComplete('SEO', notifMsg).catch(e => {
                console.warn(`[SEO Writer] Failed to send completion notification: ${e.message}`);
            });
        } catch (notifErr) {
            console.warn(`[SEO Writer] Notification error: ${notifErr.message}`);
        }

        // Send run summary notification to owner
        const totalProcessed = processed + failed;
        const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        let summaryMsg = `📊 *SEO Writer Run Summary*\n${now} WIB\n\nProcessed: ${processed} | Skipped (cooldown): ${skippedCooldown} | Failed: ${failed}`;
        if (failed > 0) {
            summaryMsg += `\n\n⚠️ ${failed} article(s) failed — check logs for details.`;
        } else if (processed > 0) {
            summaryMsg += `\n\n✅ All articles processed successfully.`;
        }
        try {
            const { sendAlertToChat } = require('./middleware/alert');
            sendAlertToChat('1474849212', summaryMsg).catch(() => {});
        } catch (e) { /* non-blocking */ }

        try { addHeartbeat('seo-writer'); } catch (e) { /* non-blocking */ }
        return { ok: true, processed, skippedCooldown, failed, dryRun, minIntervalHours };

    } catch (err) {
        console.error(`❌ Fatal error in runSEO:`, err.message);
        try {
            await sendAlert(`🚨 *SEO Writer Error*\n${err.message}`);
        } catch (alertErr) {
            console.warn(`Could not send alert: ${alertErr.message}`);
        }
        await jobCompleted('SEO', 'System', `Failed: ${err.message}`);
        try { addHeartbeat('seo-writer'); } catch (e) { /* non-blocking */ }
        return { ok: false, error: err.message, dryRun, minIntervalHours };
    }
}

async function validateSeoQueue() {
    const minIntervalHours = getSeoMinIntervalHours();
    const preferredModels = getSeoPreferredModels();

    console.log(`\n${'='.repeat(60)}`);
    console.log(`[SEO Writer] Validation mode at ${new Date().toISOString()}`);
    console.log(`[SEO Writer] Cadence guard: max 1 article/client/${minIntervalHours}h`);
    console.log(`[SEO Writer] Preferred models: ${preferredModels.join(' -> ')}`);
    console.log(`${'='.repeat(60)}\n`);

    try {
        await ensureKeywordOperationalColumns();

        const clientIds = await getActiveSeoClientIds();
        if (clientIds.length === 0) {
            console.log('ℹ️ No active SEO clients found.');
            return {
                ok: true,
                mode: 'validate',
                activeClients: 0,
                ready: 0,
                cooldown: 0,
                idle: 0,
                totalPending: 0,
                minIntervalHours,
                preferredModels,
                clients: [],
            };
        }

        let ready = 0;
        let cooldown = 0;
        let idle = 0;
        let totalPending = 0;
        const clients = [];

        for (const clientId of clientIds) {
            const [client, recentPublication, nextKeyword, pendingCount] = await Promise.all([
                getClientConfig(clientId),
                getRecentPublishedKeyword(clientId, minIntervalHours),
                getNextKeywordFromQueue(clientId, { minRetryIntervalHours: minIntervalHours }),
                getRemainingKeywordsCount(clientId),
            ]);

            const pending = Number(pendingCount || 0);
            totalPending += pending;

            let status = 'idle';
            let detail = 'no pending keyword';

            if (recentPublication) {
                status = 'cooldown';
                cooldown += 1;
                detail = `last published "${recentPublication.keyword}" at ${recentPublication.published_at}`;
            } else if (nextKeyword) {
                status = 'ready';
                ready += 1;
                detail = `next keyword "${nextKeyword.keyword}" ready`;
            } else {
                idle += 1;
            }

            const snapshot = {
                clientId,
                clientName: client?.nama || clientId,
                domain: client?.domain || nextKeyword?.domain || '-',
                status,
                pendingCount: pending,
                nextKeyword: nextKeyword?.keyword || null,
                recentKeyword: recentPublication?.keyword || null,
                recentPublishedAt: recentPublication?.published_at || null,
            };
            clients.push(snapshot);

            console.log(`- [${status.toUpperCase()}] ${snapshot.clientName} (${snapshot.domain}) | pending=${pending} | ${detail}`);
        }

        console.log(`\n[SEO Writer] Validation summary: activeClients=${clientIds.length}, ready=${ready}, cooldown=${cooldown}, idle=${idle}, totalPending=${totalPending}`);

        return {
            ok: true,
            mode: 'validate',
            activeClients: clientIds.length,
            ready,
            cooldown,
            idle,
            totalPending,
            minIntervalHours,
            preferredModels,
            clients,
        };
    } catch (err) {
        console.error(`❌ SEO validation failed: ${err.message}`);
        return {
            ok: false,
            mode: 'validate',
            error: err.message,
            minIntervalHours,
            preferredModels,
        };
    }
}

async function processKeyword(keyword, options = {}) {
    const dryRun = options && options.dryRun === true;
    const keywordRef = keyword.id || (keyword._rowid ? `rowid:${keyword._rowid}` : null);

    // Get client config
    const client = await getClientConfig(keyword.client_id);
    if (!client) {
        console.log(`❌ Client not found: ${keyword.client_id}`);
        return { ok: false, status: 'failed', reason: 'client_not_found' };
    }

    // SEO clients - dynamically from service_sheets (no hardcoded whitelist)
    // This check is already done via getActiveSeoClientIds() in main flow
    // Only skip if client not in active SEO service
    
    // HOLD: Skip clients without WordPress credentials
    const HOLD_CLIENTS = ['client_1774638038094', 'client_1775882428042'];
    if (HOLD_CLIENTS.includes(keyword.client_id) && (!client.platform_credentials || Object.keys(client.platform_credentials).length === 0)) {
        console.log(`⏸️  HOLD: ${client.nama} - no credentials, skipping article generation`);
        return { ok: false, status: 'held', reason: 'no_credentials', client: client.nama };
    }

    // Load client business context from memory/RAG
    const clientContext = loadClientContext(keyword.domain);
    if (clientContext) {
        console.log(`   🧠 Business context loaded from memory (${clientContext.length} chars)`);
    }

    // Generate article dengan ladder OpenRouter free penuh, lalu fallback ke OpenClaw Brain
    // Increased maxTokens to 2000 for comprehensive 1200+ word articles
    console.log(`📚 Generating article content...`);
    const articleContent = await generateArticle(
        keyword.keyword,
        getOutlineForKeyword(keyword.keyword),
        buildSeoGenerationOptions({ maxTokens: 2000, temperature: 0.7, clientContext })
    );

    if (!articleContent.success) {
        console.error(`❌ Article generation failed: ${articleContent.error}`);
        await recordFailure(keyword, client, 'generation', articleContent.error);
        return { ok: false, status: 'failed', reason: 'generation_failed' };
    }

    console.log(`✅ Article generated using: ${articleContent.model}`);

    // Parse & prepare article data
    let article = null;
    try {
        const rawContent = typeof articleContent.content === 'string' 
            ? articleContent.content 
            : JSON.stringify(articleContent.content);
        
        // Try to extract and parse JSON - handle nested JSON responses
        // Method 1: Try direct JSON parse first
        try {
            article = JSON.parse(rawContent);
        } catch (e1) {
            // Method 2: Find JSON object with multiple passes (handle nested JSON)
            const jsonPatterns = [
                /\{[\s\S]*"content"\s*:\s*"[\s\S]*?"[\s\S]*?\}/,  // Has content field
                /\{[\s\S]*"title"\s*:\s*"[\s\S]*?"[\s\S]*?\}/,    // Has title field
                /\{[\s\S]*\}\s*\}\s*\}/,                           // Closing nested objects
            ];
            
            for (const pattern of jsonPatterns) {
                const match = rawContent.match(pattern);
                if (match?.[0]) {
                    try {
                        // Try to find balanced braces
                        let startIdx = rawContent.indexOf('{');
                        let jsonStr = rawContent.substring(startIdx);
                        
                        // Find proper closing brace by counting
                        let depth = 0;
                        let endIdx = 0;
                        for (let i = 0; i < jsonStr.length; i++) {
                            if (jsonStr[i] === '{') depth++;
                            else if (jsonStr[i] === '}') {
                                depth--;
                                if (depth === 0) {
                                    endIdx = i + 1;
                                    break;
                                }
                            }
                        }
                        
                        if (endIdx > 0) {
                            jsonStr = jsonStr.substring(0, endIdx);
                            const cleanedJson = jsonStr
                                .replace(/[\x00-\x1F\x7F]/g, ' ')
                                .replace(/\\\n/g, ' ')
                                .replace(/\\"/g, '"')
                                .replace(/\s+/g, ' ')
                                .trim();
                            article = JSON.parse(cleanedJson);
                            break;
                        }
                    } catch (e2) {
                        // Continue to next pattern
                    }
                }
            }
        }
        
        if (!article) {
            throw new Error('Could not parse article JSON');
        }
        
        // Handle case where LLM returns JSON as STRING inside content field
        if (typeof article.content === 'string' && article.content.startsWith('{')) {
            console.log('📋 LLM returned JSON as string in content field - extracting...');
            try {
                const nestedArticle = JSON.parse(article.content);
                article = { ...article, ...nestedArticle };
                console.log('✅ Extracted nested JSON article');
            } catch (e) {
                console.warn('⚠️ Could not parse nested content, using outer fields');
            }
        }
        
        console.log('✅ Article JSON parsed successfully');
    } catch (err) {
        console.warn(`⚠️ Could not parse article JSON (${err.message}), extracting title and building HTML structure`);
        const rawText = typeof articleContent.content === 'string'
            ? articleContent.content
            : JSON.stringify(articleContent.content);
        const cleanText = rawText.replace(/[\x00-\x1F\x7F]/g, ' ').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();

        // Extract title from first markdown heading or H1 in raw content
        let extractedTitle = null;
        const titleMatch = cleanText.match(/^#+\s+(.+)/m) || cleanText.match(/<h1[^>]*>([^<]+)<\/h1>/i);
        if (titleMatch) {
            extractedTitle = titleMatch[1].trim();
        }
        if (!extractedTitle) {
            const firstMeaningfulLine = cleanText.split('\n').find(l => l.trim().length > 20 && !l.startsWith('#')) || '';
            const context = firstMeaningfulLine.split(' ').filter(w => w.length > 3).slice(0, 4).join(' ').replace(/[^\w\s]/g, '').trim();
            extractedTitle = context ? `${keyword.keyword}: ${context.substring(0, 35)}` : keyword.keyword;
        }

        const paragraphs = cleanText.split(/\n\n+/).filter(p => p.trim());
        let htmlContent = `<h1>${extractedTitle}</h1>`;

        let h2Count = 0;
        for (const para of paragraphs) {
            const trimmed = para.trim();
            if (!trimmed) continue;

            if (h2Count < 4 && trimmed.length > 50 && !trimmed.startsWith('<')) {
                const h2Match = trimmed.match(/^#{1,2}\s+(.+)/);
                if (h2Match) {
                    htmlContent += `<h2>${h2Match[1]}</h2>`;
                    h2Count++;
                } else if (h2Count > 0 && Math.random() > 0.5) {
                    // Include keyword in auto-generated heading
                    const autoHeading = trimmed.substring(0, 50).replace(/[^\w\s]/g, '').trim();
                    htmlContent += `<h2>${keyword.keyword}: ${autoHeading || 'Informasi Penting'}</h2>`;
                    h2Count++;
                } else {
                    htmlContent += `<p>${trimmed}</p>`;
                }
            } else {
                htmlContent += `<p>${trimmed}</p>`;
            }
        }

        article = {
            title: extractedTitle,
            metaDescription: `Pelajari tentang ${keyword.keyword}. Temukan informasi terkini, tips ahli, dan solusi terbaik untuk kebutuhan Anda.`,
            content: htmlContent,
            externalLinks: [
                { url: 'https://wikipedia.org', text: 'Referensi umum', doFollow: false },
                { url: 'https://google.com', text: 'Google', doFollow: false }
            ],
            internalLinks: [],
            imagePlaceholders: [
                { position: 'after_intro', alt: keyword.keyword, caption: keyword.keyword }
            ]
        };
    }

    // Only use LLM-provided title; if missing, generate one that starts with keyword
    if (!article.title) {
        article.title = keyword.keyword;
    }
    if (!article.metaDescription) {
        article.metaDescription = `Pelajari tentang ${keyword.keyword}. Temukan informasi terkini, tips ahli, dan solusi terbaik untuk kebutuhan Anda.`;
    }
    if (!article.content || article.content.trim() === '<h1>...</h1><p>Content unavailable</p>') {
        console.warn(`⚠️ Article content is empty or placeholder, regenerating...`);
        // Try to regenerate with a simpler prompt
        const fallbackContent = await generateArticle(
            keyword.keyword,
            [`Tulis artikel singkat tentang ${keyword.keyword} dalam bahasa Indonesia. Minimal 500 kata.`],
            buildSeoGenerationOptions({ maxTokens: 1500, temperature: 0.7, clientContext })
        );
        if (fallbackContent.success && fallbackContent.content) {
            try {
                const fallbackArticle = typeof fallbackContent.content === 'string' 
                    ? JSON.parse(fallbackContent.content.match(/\{[\s\S]*\}/)?.[0] || fallbackContent.content)
                    : fallbackContent.content;
                if (fallbackArticle.content && fallbackArticle.content.trim()) {
                    article.content = fallbackArticle.content;
                    article.title = fallbackArticle.title || article.title;
                    article.metaDescription = fallbackArticle.metaDescription || article.metaDescription;
                    console.log(`✅ Fallback regeneration successful`);
                } else {
                    article.content = `<h1>${article.title}</h1><p>Maaf, konten sedang dalam proses pembuatan. Silakan coba lagi nanti.</p>`;
                }
            } catch (e) {
                article.content = `<h1>${article.title}</h1><p>Maaf, konten sedang dalam proses pembuatan. Silakan coba lagi nanti.</p>`;
            }
        } else {
            article.content = `<h1>${article.title}</h1><p>Maaf, konten sedang dalam proses pembuatan. Silakan coba lagi nanti.</p>`;
        }
    }

    console.log(`\n🎨 Fetching featured image...`);
    let featuredImages = [];
    const directFeaturedImageUrl = client.platform_credentials?.featured_image_url
        || (isHttpUrl(client.featured_image_folder_link) && !String(client.featured_image_folder_link).includes('drive.google.com/drive/folders/')
            ? client.featured_image_folder_link
            : null);

    if (directFeaturedImageUrl) {
        featuredImages = [
            {
                url: directFeaturedImageUrl,
                alt: `${keyword.keyword} - featured image`,
                caption: keyword.keyword
            }
        ];
        console.log(`✅ Using direct featured image URL from client config`);
    } else if (client.featured_image_folder_link) {
        const imageResult = await getFeaturedImage(client.featured_image_folder_link, 3, false);
        if (imageResult.success && imageResult.images) {
            featuredImages = imageResult.images.map(img => formatImageForArticle(img, keyword.keyword));
            console.log(`✅ Fetched ${featuredImages.length} image(s)`);
        } else {
            console.warn(`⚠️ Could not fetch images: ${imageResult.error}`);
        }
    }

    console.log(`\n❓ Generating FAQ section...`);
    const faqs = [
        { question: `Apa itu ${keyword.keyword}?`, answer: `${keyword.keyword} adalah...` },
        { question: `Bagaimana cara menggunakan ${keyword.keyword}?`, answer: `Untuk menggunakan ${keyword.keyword}...` },
        { question: `Apa manfaat ${keyword.keyword}?`, answer: `Manfaat utama ${keyword.keyword} adalah...` },
        { question: `Berapa harga ${keyword.keyword}?`, answer: `Harga ${keyword.keyword} bervariasi...` },
        { question: `Apakah ${keyword.keyword} aman digunakan?`, answer: `Ya, ${keyword.keyword} aman jika...` }
    ];

    const faqSchema = generateFaqSchema(faqs);

    console.log(`\n✨ Calculating Rank Math metrics...`);
    const rankMathData = generateRankMathArticle(
        keyword.keyword,
        article.title,
        article.metaDescription,
        article.content,
        featuredImages,
        article.externalLinks || [],
        article.internalLinks || []
    );

    const finalArticle = {
        ...article,
        keyword: keyword.keyword,
        focusKeyword: keyword.keyword,
        keywordId: keywordRef,
        domain: keyword.domain,
        slug: generateSlug(article.title),
        featuredImage: featuredImages[0] || null,
        featuredImages,
        faqSchema,
        seoTitle: article.seoTitle || article.title,
        seoDescription: article.metaDescription,
        rankMathScore: rankMathData.metrics.rankMathScore,
        rankMathChecklistHtml: generateRankMathChecklistHtml(rankMathData.metrics, keyword.keyword),
        schema: rankMathData.schema,
        wordCount: rankMathData.metrics.wordCount,
        keywordDensity: rankMathData.metrics.keywordDensity,
        metrics: rankMathData.metrics
    };

    if (dryRun) {
        console.log('\n🧪 DRY-RUN: publish/index/backlink skipped for safety.');
        console.log(`   Candidate title: ${finalArticle.title}`);
        console.log(`   Keyword: ${keyword.keyword}`);
        return { ok: true, status: 'dry-run', model: articleContent.model };
    }

    console.log(`\n🚀 Publishing article...`);
    const publishResult = await publishArticle(
        keyword.client_id,
        finalArticle,
        client.platform_type || 'wordpress',
        client.platform_credentials
    );
    console.log(`[DEBUG] Publish result:`, JSON.stringify(publishResult));

    if (!publishResult.success) {
        console.error(`❌ Publishing failed: ${publishResult.error}`);
        await recordFailure(keyword, client, 'publish', publishResult.error);
        return { ok: false, status: 'failed', reason: 'publish_failed' };
    }

    await markKeywordPublished(keyword, publishResult.url);

    logPublishedArticle(keyword.domain || client.domain, keyword.keyword, publishResult.url);
    appendDailyLog(`SEO PUBLISH - ${keyword.domain || client.domain}`,
        `keyword="${keyword.keyword}" url=${publishResult.url} model=${articleContent.model}`);
    logLearning(`SEO Writer - ${keyword.domain || client.domain}`,
        `keyword="${keyword.keyword}" title="${finalArticle.title}" rank_math_score=${finalArticle.rankMathScore}`);

    console.log(`\n🔍 Triggering GSC indexer...`);
    let gscStatus = '⏳ Pending';
    try {
        const gscResult = await submitUrlToGSC(keywordRef, publishResult.url, keyword.keyword, keyword.client_id);
        if (gscResult.success) {
            gscStatus = '✅ Submitted';
        } else {
            gscStatus = `⚠️ Failed: ${gscResult.error}`;
        }
    } catch (gscErr) {
        gscStatus = `⚠️ Error: ${gscErr.message}`;
    }

    console.log(`\n🔗 Triggering backlink submission...`);
    let backlinkStatus = '⏳ Pending';
    try {
        const backlinkResult = await submitBacklinkForArticle(keywordRef, publishResult.url, keyword.keyword, keyword.client_id);
        if (backlinkResult.success) {
            backlinkStatus = `✅ ${backlinkResult.count}`;
        } else {
            backlinkStatus = `⚠️ Failed: ${backlinkResult.error}`;
        }
    } catch (backlinkErr) {
        backlinkStatus = `⚠️ Error: ${backlinkErr.message}`;
    }

    const pendingCount = await new Promise((resolve) => {
        db.get("SELECT COUNT(*) as count FROM keywords WHERE client_id = ? AND status = 'pending'", [keyword.client_id], (err, row) => resolve(row ? row.count : 0));
    });

    await sendAlert(
        'INFO',
        'SEO_ARTICLE_PUBLISHED',
        client.nama,
        'Artikel berhasil tayang!',
        `Keyword: ${keyword.keyword}\nWebsite: ${keyword.domain}\n🔗 ${publishResult.url}\nSisa antrean: ${pendingCount}`,
        'Pantau indexing dan performa trafik dari artikel ini.'
    );
    
    // Send Telegram notification - CRITICAL (must not fail silently)
    // Include GSC status, backlink status, and SEO sheet URL
    const seoSheetId = client.seo_sheet_id || '';
    try {
        await seoPublishSuccess(client.nama, keyword.keyword, publishResult.url, gscStatus, backlinkStatus, seoSheetId);
        console.log(`[SEO] Telegram notification sent for: ${keyword.keyword}`);
    } catch (e) {
        console.error(`[SEO] Telegram notification failed: ${e.message}`);
        const sheetLine = seoSheetId ? `\n📊 Sheet: https://docs.google.com/spreadsheets/d/${seoSheetId}` : '';
        await sendAlertToChat('1474849212', 
            `✅ *SEO PUBLISH ALERT*\n\n` +
            `Client: ${client.nama}\n` +
            `Keyword: ${keyword.keyword}\n` +
            `🔗 ${publishResult.url}\n` +
            `📍 GSC: ${gscStatus}\n` +
            `🔗 Backlink: ${backlinkStatus}${sheetLine}`
        ).catch(() => {});
    }

    console.log(`\n${new Date().toISOString()} - Completed successfully\n`);
    return { ok: true, status: 'published', pendingCount, gscStatus, backlinkStatus };
}

/**
 * Get next keyword dari queue (FIFO)
 */
function getNextKeywordFromQueue(clientId, options = {}) {
    const minRetryIntervalHours = parsePositiveInt(options.minRetryIntervalHours, getSeoMinIntervalHours());
    return new Promise((resolve, reject) => {
        const params = [`-${minRetryIntervalHours} hours`];
        let whereClause = `WHERE k.status = 'pending'
               AND (k.last_attempt_at IS NULL OR datetime(k.last_attempt_at) <= datetime('now', ?))`;

        if (clientId) {
            whereClause += ` AND k.client_id = ?`;
            params.push(clientId);
        }

        const sql = `SELECT k.*, k.rowid AS _rowid, c.platform_type, c.platform_credentials, c.featured_image_folder_link
               FROM keywords k
               JOIN clients c ON k.client_id = c.client_id
               ${whereClause}
             ORDER BY CASE WHEN COALESCE(k.retry_count, 0) > 0 THEN 0 ELSE 1 END ASC,
                   datetime(COALESCE(k.last_attempt_at, k.created_at)) ASC,
                   COALESCE(k.retry_count, 0) ASC,
                   datetime(k.created_at) ASC
               LIMIT 1`;

        db.get(
            sql,
            params,
            (err, row) => {
                if (err) reject(err);
                else {
                    if (row && row.platform_credentials) {
                        try {
                            row.platform_credentials = JSON.parse(row.platform_credentials);
                        } catch (e) {
                            // Handle already-parsed or string format
                        }
                    }
                    resolve(row);
                }
            }
        );
    });
}

function getRecentPublishedKeyword(clientId, hours) {
    return dbGet(
        `SELECT keyword, published_at, url_publikasi
         FROM keywords
         WHERE client_id = ?
           AND status IN ('published', 'indexed')
           AND datetime(COALESCE(published_at, created_at)) > datetime('now', ?)
         ORDER BY datetime(COALESCE(published_at, created_at)) DESC
         LIMIT 1`,
        [clientId, `-${parsePositiveInt(hours, getSeoMinIntervalHours())} hours`]
    );
}

function getActiveSeoClientIds() {
    // SEO clients - dynamically from service_sheets (no hardcoded whitelist)
    return new Promise((resolve, reject) => {
        db.all(
            `SELECT DISTINCT c.client_id, c.nama
             FROM clients c
             LEFT JOIN service_sheets s ON s.client_id = c.client_id AND s.service = 'seo'
             WHERE c.status = 'active'
               AND s.service = 'seo'
             ORDER BY c.created_at ASC`,
            (err, rows) => {
                if (err) return reject(err);
                const seoClientIds = (rows || []).map((r) => r.client_id);
                console.log(`[SEO] Active SEO clients: ${seoClientIds.length} - ${seoClientIds.join(', ')}`);
                resolve(seoClientIds);
            }
        );
    });
}

/**
 * Get client configuration
 */
function getClientConfig(clientId) {
    return new Promise((resolve, reject) => {
        db.get(
            `SELECT c.client_id, c.nama, c.domain, c.platform_type, c.platform_credentials, c.featured_image_folder_link,
                    s.sheet_id as seo_sheet_id
             FROM clients c
             LEFT JOIN service_sheets s ON s.client_id = c.client_id AND s.service = 'seo'
             WHERE c.client_id = ?`,
            [clientId],
            (err, row) => {
                if (err) reject(err);
                else {
                    if (row && row.platform_credentials) {
                        try {
                            row.platform_credentials = JSON.parse(row.platform_credentials);
                        } catch (e) {
                            // Handle already-parsed or string format
                        }
                    }
                    resolve(row);
                }
            }
        );
    });
}

/**
 * Generate outline untuk article berdasarkan keyword
 */
function getOutlineForKeyword(keyword) {
    return [
        `Pendahuluan tentang ${keyword}`,
        `Manfaat utama ${keyword}`,
        `Cara menggunakan ${keyword}`,
        `Tips dan trik ${keyword}`,
        `Kesalahan umum dalam ${keyword}`,
        `${keyword} untuk pemula`,
        `Tren terbaru ${keyword}`,
        `FAQ tentang ${keyword}`
    ];
}

/**
 * Generate URL slug
 */
function generateSlug(title) {
    return title
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_]+/g, '-')
        .replace(/-+/g, '-')
        .substring(0, 60);
}

/**
 * Record failure untuk retry kemudian
 */
async function recordFailure(keyword, client, stage, error) {
    const message = `${stage}: ${String(error || 'Unknown error')}`.slice(0, 1000);
    const retryCount = Number(keyword.retry_count || 0) + 1;

    console.log(`   Recorded failure: ${message}`);

    if (keyword && keyword._rowid) {
        await dbRun(
            `UPDATE keywords
             SET retry_count = COALESCE(retry_count, 0) + 1,
                 last_error = ?,
                 last_attempt_at = CURRENT_TIMESTAMP
             WHERE rowid = ?`,
            [message, keyword._rowid]
        ).catch(() => null);
    }

    await sendAlert(
        'WARNING',
        'SEO_ARTICLE_FAILED',
        client?.nama || keyword.client_id || 'SEO Client',
        `Gagal ${stage} artikel SEO untuk keyword "${keyword.keyword}".`,
        `Domain: ${keyword.domain || client?.domain || '-'}\nRetry: ${retryCount}\nError: ${message}`,
        'Eskalasi: cek kredensial website, antrean keyword, dan koneksi model/publisher.',
        keyword.client_id,
        retryCount
    ).catch((alertErr) => {
        console.warn(`Could not send SEO failure alert: ${alertErr.message}`);
    });
}

function getRemainingKeywordsCount(clientId) {
    return new Promise((resolve, reject) => {
        const sql = clientId
            ? `SELECT COUNT(*) as count FROM keywords WHERE status = 'pending' AND client_id = ?`
            : `SELECT COUNT(*) as count FROM keywords WHERE status = 'pending'`;
        db.get(sql, clientId ? [clientId] : [], (err, row) => {
            if (err) reject(err);
            else resolve(row ? row.count : 0);
        });
    });
}

function markKeywordPublished(keyword, publishedUrl = null) {
    if (keyword.id) {
        return dbRun(
            `UPDATE keywords
             SET status = ?,
                 url_publikasi = COALESCE(?, url_publikasi),
                 published_at = CURRENT_TIMESTAMP,
                 retry_count = 0,
                 last_error = NULL,
                 last_attempt_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            ['published', publishedUrl, keyword.id]
        );
    }

    if (keyword._rowid) {
        return dbRun(
            `UPDATE keywords
             SET status = ?,
                 url_publikasi = COALESCE(?, url_publikasi),
                 published_at = CURRENT_TIMESTAMP,
                 retry_count = 0,
                 last_error = NULL,
                 last_attempt_at = CURRENT_TIMESTAMP
             WHERE rowid = ?`,
            ['published', publishedUrl, keyword._rowid]
        );
    }

    return Promise.resolve();
}

/**
 * Schedule lokal dengan cron: setiap 2 jam
 */
function scheduleWorker() {
    console.log('\n⏰ Scheduling SEO Writer cron: every 2 hours');
    
    // Jalankan setiap 2 jam pada menit ke-0
    cron.schedule('0 */2 * * *', async () => {
        await runSEO();
    });
    
    console.log('✅ SEO Writer scheduled successfully\n');
}

// Export untuk manual trigger dan cron scheduling
module.exports = { runSEO, validateSeoQueue, generateSEOContent: runSEO, scheduleWorker };

// If run directly
if (require.main === module) {
    const command = process.argv[2];
    
    if (command === 'once') {
        // Run once
        runSEO()
            .then(() => process.exit(0))
            .catch(err => {
                console.error('Fatal error:', err);
                process.exit(1);
            });
    } else if (command === 'schedule') {
        // Run scheduler
        scheduleWorker();
        // Keep process alive
        setInterval(() => {}, 1000);
    } else if (command === 'validate') {
        validateSeoQueue()
            .then((result) => process.exit(result?.ok ? 0 : 1))
            .catch(err => {
                console.error('SEO validation failed:', err);
                process.exit(1);
            });
    } else if (command === 'recap') {
        sendDailySheetRecapIfNeeded()
            .then((sent) => {
                console.log(sent ? 'Daily sheet recap sent.' : 'Daily sheet recap not sent (already sent/no data).');
                process.exit(0);
            })
            .catch((err) => {
                console.error('Daily sheet recap failed:', err.message);
                process.exit(1);
            });
    } else {
        console.log('Usage: node seo_writer.js [once|schedule|validate|recap]');
        console.log('  once    - Run SEO writer once immediately');
        console.log('  schedule - Start cron scheduler (runs every 2 hours)');
        console.log('  validate - Check SEO queue and cadence without generating content');
        console.log('  recap   - Send daily sheet recap now (if not sent yet)');
        process.exit(1);
    }
}
