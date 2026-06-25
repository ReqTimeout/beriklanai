// scripts/backlink-processor.js
// Backlink Processor (SOP Agency OS v2)
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 30000);
db.exec('PRAGMA busy_timeout = 30000; PRAGMA journal_mode = WAL;');
const fs = require('fs/promises');
const path = require('path');
const https = require('https');
const { pathToFileURL } = require('url');
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { logLearning } = require('./self-improving');

let cachedSkillSignals = null;

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

async function ensureSheetWriteAuditTable() {
    await run(`CREATE TABLE IF NOT EXISTS sheet_write_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        service TEXT NOT NULL,
        sheet_id TEXT,
        status TEXT NOT NULL,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
}

async function recordSheetWriteAudit(clientId, service, sheetId, status, note = '') {
    try {
        await ensureSheetWriteAuditTable();
        await run(
            `INSERT INTO sheet_write_audit (client_id, service, sheet_id, status, note)
             VALUES (?, ?, ?, ?, ?)`,
            [clientId || null, service, sheetId || null, status, String(note || '').slice(0, 500)]
        );
    } catch (e) {
        // Non-critical telemetry failure should not block main flow.
    }
}

async function ensureColumn(table, column, definition) {
    const cols = await all(`PRAGMA table_info(${table})`);
    const exists = cols.some((c) => c.name === column);
    if (!exists) {
        await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

async function ensureBacklinkTables() {
    await run(`CREATE TABLE IF NOT EXISTS backlink_directories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        niche TEXT NOT NULL,
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        source_key TEXT,
        canonical_domain TEXT,
        path_pattern TEXT,
        source_type TEXT DEFAULT 'directory',
        country TEXT DEFAULT 'global',
        da_hint INTEGER DEFAULT 0,
        spam_score_hint INTEGER DEFAULT 0,
        requires_login INTEGER DEFAULT 0,
        status_active INTEGER DEFAULT 1,
        quality_score REAL DEFAULT 0.5,
        skill_profile TEXT,
        context_compact TEXT,
        discovered_from TEXT DEFAULT 'seed',
        active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(niche, source_name)
    )`);

    await run(`CREATE TABLE IF NOT EXISTS backlink_submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        keyword_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        keyword TEXT NOT NULL,
        url_publikasi TEXT NOT NULL,
        niche TEXT NOT NULL,
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        submission_status TEXT DEFAULT 'submitted',
        verification_status TEXT DEFAULT 'pending',
        verification_notes TEXT,
        attempts INTEGER DEFAULT 0,
        submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_verified_at DATETIME,
        next_verify_at DATETIME,
        FOREIGN KEY(client_id) REFERENCES clients(client_id),
        UNIQUE(keyword_id, source_name)
    )`);

    await run(`CREATE TABLE IF NOT EXISTS backlink_weekly_summary_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        week_key TEXT NOT NULL,
        sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, week_key)
    )`);

    await run(`CREATE TABLE IF NOT EXISTS backlink_submission_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        priority INTEGER DEFAULT 50,
        status TEXT DEFAULT 'pending',
        retry_count INTEGER DEFAULT 0,
        next_retry_at DATETIME,
        last_error TEXT,
        idempotency_key TEXT NOT NULL,
        client_id TEXT NOT NULL,
        keyword_id TEXT NOT NULL,
        source_id INTEGER NOT NULL,
        article_url TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(idempotency_key)
    )`);

    await run(`CREATE TABLE IF NOT EXISTS backlink_domain_rate_limit (
        domain TEXT PRIMARY KEY,
        hour_bucket TEXT NOT NULL,
        submitted_count INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await run(`CREATE TABLE IF NOT EXISTS backlink_discovery_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_date TEXT NOT NULL,
        inserted_count INTEGER DEFAULT 0,
        updated_count INTEGER DEFAULT 0,
        raw_context_size INTEGER DEFAULT 0,
        compressed_context_size INTEGER DEFAULT 0,
        compression_ratio REAL DEFAULT 1.0,
        skill_supported_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(run_date)
    )`);

    // Backward-compatible schema upgrades for existing deployments.
    await ensureColumn('backlink_directories', 'source_key', 'TEXT');
    await ensureColumn('backlink_directories', 'canonical_domain', 'TEXT');
    await ensureColumn('backlink_directories', 'path_pattern', 'TEXT');
    await ensureColumn('backlink_directories', 'source_type', "TEXT DEFAULT 'directory'");
    await ensureColumn('backlink_directories', 'country', "TEXT DEFAULT 'global'");
    await ensureColumn('backlink_directories', 'da_hint', 'INTEGER DEFAULT 0');
    await ensureColumn('backlink_directories', 'spam_score_hint', 'INTEGER DEFAULT 0');
    await ensureColumn('backlink_directories', 'requires_login', 'INTEGER DEFAULT 0');
    await ensureColumn('backlink_directories', 'status_active', 'INTEGER DEFAULT 1');
    await ensureColumn('backlink_directories', 'quality_score', 'REAL DEFAULT 0.5');
    await ensureColumn('backlink_directories', 'skill_profile', 'TEXT');
    await ensureColumn('backlink_directories', 'context_compact', 'TEXT');
    await ensureColumn('backlink_directories', 'discovered_from', "TEXT DEFAULT 'seed'");
    await ensureColumn('backlink_discovery_log', 'raw_context_size', 'INTEGER DEFAULT 0');
    await ensureColumn('backlink_discovery_log', 'compressed_context_size', 'INTEGER DEFAULT 0');
    await ensureColumn('backlink_discovery_log', 'compression_ratio', 'REAL DEFAULT 1.0');
    await ensureColumn('backlink_discovery_log', 'skill_supported_count', 'INTEGER DEFAULT 0');

    await run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_backlink_directories_source_key ON backlink_directories(source_key)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_backlink_directories_niche_active ON backlink_directories(niche, status_active)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_backlink_directories_quality ON backlink_directories(quality_score DESC)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_backlink_queue_status_retry ON backlink_submission_queue(status, next_retry_at)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_backlink_queue_priority ON backlink_submission_queue(priority DESC, created_at ASC)`);
}

async function ensureClientPagesTable() {
    await run(`CREATE TABLE IF NOT EXISTS client_pages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        page_url TEXT NOT NULL,
        page_label TEXT,
        source TEXT DEFAULT 'domain-seed',
        is_active INTEGER DEFAULT 1,
        gsc_submitted INTEGER DEFAULT 0,
        gsc_verdict TEXT,
        gsc_position REAL,
        gsc_clicks_30d INTEGER,
        gsc_impressions_30d INTEGER,
        last_gsc_check DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, page_url)
    )`);
}

async function seedPublishedKeywordsFromClientPages() {
    await run(`
        INSERT OR IGNORE INTO keywords (
            id, client_id, domain, keyword, related_keywords, status,
            url_publikasi, published_at, gsc_submitted, created_at
        )
        SELECT
            'seed_page_' || cp.id,
            cp.client_id,
            c.domain,
            COALESCE(cp.page_label, c.domain),
            '',
            'published',
            cp.page_url,
            COALESCE(cp.created_at, CURRENT_TIMESTAMP),
            COALESCE(cp.gsc_submitted, 0),
            COALESCE(cp.created_at, CURRENT_TIMESTAMP)
        FROM client_pages cp
        JOIN clients c ON c.client_id = cp.client_id
        JOIN service_sheets s ON s.client_id = cp.client_id
        WHERE cp.is_active = 1
          AND c.status = 'active'
          AND s.service IN ('backlink', 'seo')
          AND COALESCE(cp.page_url, '') != ''
          AND NOT EXISTS (
              SELECT 1
              FROM keywords k
              WHERE k.client_id = cp.client_id
                AND COALESCE(k.url_publikasi, '') = cp.page_url
          )
    `);
}

function fetchTextBacklink(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, (res) => {
            if (res.statusCode >= 400) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => resolve(data));
        });
        req.on('error', reject);
        req.setTimeout(15000, () => { req.destroy(new Error('Timeout fetching sitemap')); });
    });
}

function parseSitemapLocs(xmlText) {
    const urls = [];
    const re = /<loc>(.*?)<\/loc>/gi;
    let m;
    while ((m = re.exec(String(xmlText || ''))) !== null) {
        const v = String(m[1] || '').trim();
        if (v && v.startsWith('http')) urls.push(v);
    }
    return urls;
}

function isUsefulUrl(u) {
    // Exclude images, tag pages, category pages, sitemaps themselves
    if (/\.(jpg|jpeg|png|webp|gif|svg|xml)(\?|$)/i.test(u)) return false;
    if (/\/tag\//i.test(u)) return false;
    if (/\/category\//i.test(u)) return false;
    if (/\/author\//i.test(u)) return false;
    if (/sitemap/i.test(u)) return false;
    return true;
}

async function fetchUrlsFromSitemapBacklink(siteRoot, maxUrls = 500) {
    const root = String(siteRoot || '').replace(/\/$/, '');
    try {
        const xml = await fetchTextBacklink(`${root}/sitemap.xml`);
        const locs = parseSitemapLocs(xml);
        const childSitemaps = locs.filter((u) => /sitemap.*\.xml/i.test(u));

        if (childSitemaps.length > 0) {
            // Prioritize post-sitemap and page-sitemap over tag/category sitemaps
            const priorityOrder = (u) => {
                if (/post-sitemap/i.test(u)) return 0;
                if (/page-sitemap/i.test(u)) return 1;
                if (/misc-sitemap|sitemap-misc/i.test(u)) return 2;
                if (/category-sitemap/i.test(u)) return 3;
                if (/tag-sitemap|post_tag/i.test(u)) return 10; // deprioritize
                return 5;
            };
            const sorted = [...childSitemaps].sort((a, b) => priorityOrder(a) - priorityOrder(b));

            const merged = [];
            for (const child of sorted) {
                // Skip tag sitemaps entirely — not useful for backlinks
                if (/post_tag|tag-sitemap/i.test(child)) continue;
                try {
                    const childXml = await fetchTextBacklink(child);
                    const childLocs = parseSitemapLocs(childXml).filter(isUsefulUrl);
                    merged.push(...childLocs);
                    if (merged.length >= maxUrls) break;
                } catch { /* ignore broken child sitemap */ }
            }
            return [...new Set(merged)].slice(0, maxUrls);
        }

        return [...new Set(locs.filter(isUsefulUrl))].slice(0, maxUrls);
    } catch {
        return [];
    }
}

async function seedClientPagesFromClients() {
    const clients = await all(`
        SELECT DISTINCT c.client_id, c.domain
        FROM clients c
        JOIN service_sheets s ON s.client_id = c.client_id
        WHERE c.status = 'active'
          AND s.service IN ('backlink', 'seo', 'gsc')
    `);

    for (const client of clients) {
        const host = normalizeDomainHost(client.domain);
        if (!host) continue;

        const seeds = [
            { label: 'Homepage', url: `https://${host}/` },
            { label: 'Contact', url: `https://${host}/contact` },
            { label: 'About', url: `https://${host}/about` },
        ];

        for (const seed of seeds) {
            await run(
                `INSERT OR IGNORE INTO client_pages (client_id, page_url, page_label, source, is_active)
                 VALUES (?, ?, ?, 'domain-seed', 1)`,
                [client.client_id, seed.url, seed.label]
            );
        }

        // Fetch sitemap URLs that haven't been seeded yet.
        const alreadySeeded = await get(
            `SELECT COUNT(*) as c FROM client_pages WHERE client_id=? AND source='sitemap'`,
            [client.client_id]
        );
        // Re-fetch sitemap every time to pick up new articles published since last run.
        const sitemapUrls = await fetchUrlsFromSitemapBacklink(`https://${host}`, 200);
        let newCount = 0;
        for (const pageUrl of sitemapUrls) {
            const result = await run(
                `INSERT OR IGNORE INTO client_pages (client_id, page_url, page_label, source, is_active)
                 VALUES (?, ?, 'Sitemap URL', 'sitemap', 1)`,
                [client.client_id, pageUrl]
            );
            if (result.changes > 0) newCount++;
        }
        if (newCount > 0) {
            console.log(`[Backlink-Seed] ${host}: +${newCount} new URLs from sitemap (total sitemap: ${sitemapUrls.length})`);
        }
    }
}

function canonicalDomain(rawUrl) {
    try {
        const u = new URL(rawUrl);
        return u.hostname.replace(/^www\./, '').toLowerCase();
    } catch {
        return '';
    }
}

function normalizeDomainHost(rawDomain) {
    return String(rawDomain || '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '')
        .trim()
        .toLowerCase();
}

function canonicalPathPattern(rawUrl) {
    try {
        const u = new URL(rawUrl);
        const cleaned = u.pathname
            .toLowerCase()
            .replace(/\d+/g, ':num')
            .replace(/[-_]{2,}/g, '-')
            .replace(/\/$/, '') || '/';
        return cleaned;
    } catch {
        return '/';
    }
}

function normalizeUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        u.hash = '';
        u.search = '';
        if (u.pathname !== '/') u.pathname = u.pathname.replace(/\/$/, '');
        return u.toString();
    } catch {
        return rawUrl;
    }
}

function computeQualityScore(source) {
    // Deterministic quality scoring to keep deterministic-first principle.
    const da = Number(source.da_hint || 0);
    const spam = Number(source.spam_score_hint || 0);
    const loginPenalty = source.requires_login ? 0.12 : 0;
    const forumPenalty = source.source_type === 'forum' ? 0.05 : 0;
    const daBonus = Math.min(0.45, da / 200);
    const spamPenalty = Math.min(0.35, spam / 200);
    const score = 0.45 + daBonus - spamPenalty - loginPenalty - forumPenalty;
    return Math.max(0.05, Math.min(0.99, Number(score.toFixed(3))));
}

function deriveSkillProfile(source) {
    const type = source.source_type || 'listing';
    if (type === 'directory') return 'backlink-submitter-pro:directory';
    if (type === 'forum') return 'backlink-submitter-pro:forum';
    if (type === 'profile') return 'backlink-submitter-pro:profile';
    if (type === 'bookmark') return 'backlink-submitter-pro:bookmark';
    return 'backlink-submitter-pro:listing';
}

function buildCompactContext(source) {
    // Compact context keeps only decision-critical attributes (openclaw-context-optimizer style).
    const compact = {
        d: canonicalDomain(source.url || source.source_url || ''),
        t: source.source_type || 'listing',
        n: source.niche || 'general',
        c: source.country || 'global',
        da: Number(source.da_hint || 0),
        sp: Number(source.spam_score_hint || 0),
        rl: source.requires_login ? 1 : 0,
        q: Number(source.quality_score || computeQualityScore(source)),
    };
    return JSON.stringify(compact);
}

async function loadBacklinkSubmitterSkillSignals() {
    if (cachedSkillSignals) return cachedSkillSignals;

    const scriptPath = path.join(__dirname, '..', 'skills', 'backlink-submitter-pro', 'script.sh');
    const raw = await fs.readFile(scriptPath, 'utf8');
    const slugMatches = [...raw.matchAll(/submit-site\s+([a-z0-9-]+)/g)].map((m) => m[1]);
    const slugs = [...new Set(slugMatches)];

    const slugToDomain = {
        toolverto: 'toolverto.com',
        submitaitools: 'submitaitools.org',
        dangai: 'dang.ai',
        startup88: 'startup88.com',
        saashub: 'saashub.com',
        uneed: 'uneed.best',
        baitools: 'bai.tools',
        '600tools': '600.tools',
    };

    const supportedDomains = new Set(
        slugs
            .map((slug) => slugToDomain[slug])
            .filter(Boolean)
    );

    cachedSkillSignals = { slugs, supportedDomains };
    return cachedSkillSignals;
}

async function enrichSourcesWithSkillSignals(niche, sources) {
    const skillSignals = await loadBacklinkSubmitterSkillSignals();
    return sources.map((source) => {
        const domain = canonicalDomain(source.url || source.source_url || '');
        const supportedBySkill = skillSignals.supportedDomains.has(domain) ? 1 : 0;
        const baseProfile = deriveSkillProfile(source);
        const boostedScore = computeQualityScore({
            ...source,
            da_hint: Number(source.da_hint || 0) + (supportedBySkill ? 8 : 0),
            spam_score_hint: Number(source.spam_score_hint || 0),
        });

        return {
            ...source,
            niche,
            supported_by_skill: supportedBySkill,
            skill_profile: supportedBySkill ? `${baseProfile}:supported` : baseProfile,
            quality_score: boostedScore,
        };
    });
}

async function compressContextBatch(sources) {
    if (!sources.length) {
        return { rawSize: 0, compressedSize: 0, compressionRatio: 1.0 };
    }

    const contextBlob = sources.map((source) => source.context_compact || buildCompactContext(source)).join('\n');
    const rawSize = contextBlob.length;

    try {
        const compressorPath = path.join(__dirname, '..', 'skills', 'openclaw-context-optimizer', 'src', 'compressor.js');
        const compressorModule = await import(pathToFileURL(compressorPath).href);
        const compressor = new compressorModule.ContextCompressor(null, {
            targetCompressionRatio: 0.4,
            preserveImportantSections: true,
        });
        const result = await compressor.compress(contextBlob, 'hybrid');
        const compressedSize = (result?.compressed || '').length || rawSize;
        return {
            rawSize,
            compressedSize,
            compressionRatio: rawSize > 0 ? Number((compressedSize / rawSize).toFixed(3)) : 1.0,
        };
    } catch (error) {
        console.warn(`[Backlink-Processor] Context optimizer unavailable: ${error.message}`);
        return { rawSize, compressedSize: rawSize, compressionRatio: 1.0 };
    }
}

function getSeedDomainsByNiche() {
    return {
        travel: [
            'tripadvisor.com', 'lonelyplanet.com', 'wikivoyage.org', 'travelblog.org',
            'viator.com', 'tripsavvy.com', 'expedia.com', 'booking.com', 'medium.com'
        ],
        property: [
            'rumah123.com', '99.co', 'lamudi.co.id', 'urbanindo.com',
            'olx.co.id', 'medium.com', 'blogger.com', 'wordpress.com'
        ],
        technology: [
            'producthunt.com', 'saashub.com', 'alternativeto.net', 'g2.com',
            'capterra.com', 'github.com', 'dev.to', 'hashnode.com', 'medium.com'
        ],
        general: [
            'medium.com', 'blogger.com', 'wordpress.com', 'tumblr.com',
            'reddit.com', 'quora.com', 'substack.com', 'alltop.com'
        ],
    };
}

function sourceTypeFromPath(path) {
    if (path.includes('/forum') || path.includes('/community') || path.includes('/discussions')) return 'forum';
    if (path.includes('/directory') || path.includes('/listing') || path.includes('/categories')) return 'directory';
    if (path.includes('/profile') || path.includes('/user')) return 'profile';
    if (path.includes('/bookmark') || path.includes('/submit')) return 'bookmark';
    return 'listing';
}

function buildSeedSourcesByNiche(niche) {
    const pathTemplates = [
        '/submit', '/directory', '/listing', '/categories', '/forum', '/community', '/profile', '/bookmarks'
    ];
    const domains = getSeedDomainsByNiche()[niche] || getSeedDomainsByNiche().general;

    const candidates = [];
    for (const domain of domains) {
        for (const path of pathTemplates) {
            const url = `https://${domain}${path}`;
            const source = {
                name: `${domain}-${path.replace('/', '')}`,
                url,
                source_type: sourceTypeFromPath(path),
                country: 'global',
                da_hint: domain.includes('medium') || domain.includes('github') ? 80 : 55,
                spam_score_hint: 18,
                requires_login: path.includes('/profile') ? 1 : 0,
                discovered_from: 'seed-template',
            };
            source.quality_score = computeQualityScore(source);
            source.skill_profile = deriveSkillProfile(source);
            source.context_compact = buildCompactContext({ ...source, niche });
            candidates.push(source);
        }
    }

    return candidates;
}

async function discoverAndStoreFreeSources() {
    await ensureBacklinkTables();

    const runDate = new Date().toISOString().slice(0, 10);
    const already = await get(`SELECT id FROM backlink_discovery_log WHERE run_date = ?`, [runDate]);
    if (already) return { inserted: 0, updated: 0, skipped: true };

    const niches = ['travel', 'property', 'technology', 'general'];
    let inserted = 0;
    let updated = 0;
    let rawContextSize = 0;
    let compressedContextSize = 0;
    let skillSupportedCount = 0;

    for (const niche of niches) {
        const seededSources = buildSeedSourcesByNiche(niche);
        const skillEnrichedSources = await enrichSourcesWithSkillSignals(niche, seededSources);
        const sources = skillEnrichedSources.map((source) => ({
            ...source,
            context_compact: buildCompactContext(source),
        }));
        const compressionMetrics = await compressContextBatch(sources);
        rawContextSize += compressionMetrics.rawSize;
        compressedContextSize += compressionMetrics.compressedSize;
        skillSupportedCount += sources.filter((source) => source.supported_by_skill).length;

        for (const source of sources) {
            const normalized = normalizeUrl(source.url);
            const domain = canonicalDomain(normalized);
            const pattern = canonicalPathPattern(normalized);
            const sourceKey = `${domain}${pattern}`;

            const existing = await get(`SELECT id FROM backlink_directories WHERE source_key = ?`, [sourceKey]);
            if (existing) {
                await run(
                    `UPDATE backlink_directories
                     SET niche = ?, source_name = ?, source_url = ?, source_type = ?, country = ?,
                         da_hint = ?, spam_score_hint = ?, requires_login = ?, status_active = 1,
                         quality_score = ?, skill_profile = ?, context_compact = ?, discovered_from = ?, updated_at = CURRENT_TIMESTAMP
                     WHERE source_key = ?`,
                    [
                        niche,
                        source.name,
                        normalized,
                        source.source_type,
                        source.country,
                        source.da_hint,
                        source.spam_score_hint,
                        source.requires_login,
                        source.quality_score,
                        source.skill_profile,
                        source.context_compact,
                        source.discovered_from,
                        sourceKey,
                    ]
                );
                updated += 1;
                continue;
            }

            await run(
                `INSERT INTO backlink_directories (
                    niche, source_name, source_url, source_key, canonical_domain, path_pattern,
                    source_type, country, da_hint, spam_score_hint, requires_login, status_active,
                    quality_score, skill_profile, context_compact, discovered_from, active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1)`,
                [
                    niche,
                    source.name,
                    normalized,
                    sourceKey,
                    domain,
                    pattern,
                    source.source_type,
                    source.country,
                    source.da_hint,
                    source.spam_score_hint,
                    source.requires_login,
                    source.quality_score,
                    source.skill_profile,
                    source.context_compact,
                    source.discovered_from,
                ]
            );
            inserted += 1;
        }
    }

    await run(
        `INSERT INTO backlink_discovery_log (
            run_date, inserted_count, updated_count, raw_context_size,
            compressed_context_size, compression_ratio, skill_supported_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            runDate,
            inserted,
            updated,
            rawContextSize,
            compressedContextSize,
            rawContextSize > 0 ? Number((compressedContextSize / rawContextSize).toFixed(3)) : 1.0,
            skillSupportedCount,
        ]
    );

    return {
        inserted,
        updated,
        skipped: false,
        rawContextSize,
        compressedContextSize,
        skillSupportedCount,
    };
}

function determineNiche(keyword) {
    const k = String(keyword || '').toLowerCase();
    if (/hotel|wisata|travel|tour|resort|villa|penginapan/.test(k)) return 'travel';
    if (/properti|rumah|jual|sewa|apartemen|tanah|kost/.test(k)) return 'property';
    if (/software|app|teknologi|digital|website|saas|tools/.test(k)) return 'technology';
    return 'general';
}

async function upsertDirectorySources(niche, sources) {
    for (const source of sources) {
        const normalized = normalizeUrl(source.url);
        const domain = canonicalDomain(normalized);
        const pattern = canonicalPathPattern(normalized);
        const sourceKey = `${domain}${pattern}`;
        const qualityScore = computeQualityScore(source);
        const skillProfile = deriveSkillProfile(source);
        const contextCompact = buildCompactContext({ ...source, niche, quality_score: qualityScore });

        await run(
            `INSERT INTO backlink_directories (
                niche, source_name, source_url, source_key, canonical_domain, path_pattern,
                source_type, country, da_hint, spam_score_hint, requires_login, status_active,
                quality_score, skill_profile, context_compact, discovered_from, active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1)
             ON CONFLICT(source_key)
             DO UPDATE SET
                 niche = excluded.niche,
                 source_name = excluded.source_name,
                 source_url = excluded.source_url,
                 source_type = excluded.source_type,
                 country = excluded.country,
                 da_hint = excluded.da_hint,
                 spam_score_hint = excluded.spam_score_hint,
                 requires_login = excluded.requires_login,
                 status_active = 1,
                 quality_score = excluded.quality_score,
                 skill_profile = excluded.skill_profile,
                 context_compact = excluded.context_compact,
                 discovered_from = excluded.discovered_from,
                 active = 1,
                 updated_at = CURRENT_TIMESTAMP`,
            [
                niche,
                source.name,
                normalized,
                sourceKey,
                domain,
                pattern,
                source.source_type || 'directory',
                source.country || 'global',
                source.da_hint || 0,
                source.spam_score_hint || 0,
                source.requires_login ? 1 : 0,
                qualityScore,
                skillProfile,
                contextCompact,
                source.discovered_from || 'keyword-niche',
            ]
        );
    }
}

async function ensureDirectoriesFromKeyword(keyword) {
    const niche = determineNiche(keyword);
    const fallbackSources = getBacklinkSources(keyword);
    const enrichedSources = await enrichSourcesWithSkillSignals(niche, fallbackSources);
    await upsertDirectorySources(niche, enrichedSources);

    const sources = await all(
        `SELECT source_name as name, source_url as url, source_type, country, da_hint, spam_score_hint, requires_login, quality_score
         FROM backlink_directories
         WHERE niche = ? AND status_active = 1
         ORDER BY quality_score DESC, updated_at DESC
         LIMIT 20`,
        [niche]
    );

    return { niche, sources: sources.length ? sources : fallbackSources };
}

async function submitPendingBacklinks() {
    const configuredBatch = Number(process.env.BACKLINK_PENDING_BATCH_SIZE || 60);
    const pendingLimit = Math.max(20, Math.min(300, configuredBatch));
    const configuredPerClient = Number(process.env.BACKLINK_PENDING_PER_CLIENT || 20);
    const perClientLimit = Math.max(5, Math.min(80, configuredPerClient));

    const sql = `
        WITH candidates AS (
            SELECT
                k.id,
                k.client_id,
                k.keyword,
                k.url_publikasi,
                c.nama AS client_nama,
                k.published_at,
                k.created_at,
                ROW_NUMBER() OVER (
                    PARTITION BY k.client_id
                    ORDER BY datetime(k.published_at) DESC, datetime(k.created_at) DESC, k.rowid DESC
                ) AS rn
            FROM keywords k
            JOIN clients c ON k.client_id = c.client_id
            WHERE k.status = 'published'
              AND c.status = 'active'
              AND EXISTS (
                  SELECT 1
                  FROM service_sheets s
                  WHERE s.client_id = c.client_id
                    AND s.service IN ('backlink', 'seo')
              )
              AND COALESCE(k.url_publikasi, '') != ''
              AND NOT EXISTS (
                  SELECT 1 FROM backlink_submissions bs WHERE bs.url_publikasi = k.url_publikasi
              )
              AND NOT EXISTS (
                  SELECT 1 FROM backlink_submission_queue bq
                  WHERE bq.article_url = k.url_publikasi
                    AND bq.status NOT IN ('failed_permanently')
              )
        )
        SELECT id, client_id, keyword, url_publikasi, client_nama
        FROM candidates
        WHERE rn <= ?
        ORDER BY rn ASC, datetime(published_at) DESC
        LIMIT ?
    `;

    return all(sql, [perClientLimit, pendingLimit]);
}

async function verifyDueBacklinks() {
    const sql = `
        SELECT bs.*, c.nama as client_nama
        FROM backlink_submissions bs
        JOIN clients c ON bs.client_id = c.client_id
        WHERE bs.verification_status IN ('pending', 'retry')
          AND datetime(bs.submitted_at) <= datetime('now', '-3 days')
          AND (
              bs.next_verify_at IS NULL
              OR datetime(bs.next_verify_at) <= datetime('now')
          )
        ORDER BY datetime(bs.submitted_at) ASC
        LIMIT 100
    `;

    return all(sql);
}

function currentHourBucket() {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')} ${String(now.getUTCHours()).padStart(2, '0')}`;
}

async function canSubmitForDomain(domain) {
    const bucket = currentHourBucket();
    const row = await get(`SELECT submitted_count, hour_bucket FROM backlink_domain_rate_limit WHERE domain = ?`, [domain]);
    if (!row || row.hour_bucket !== bucket) return true;
    const configuredHourly = Number(process.env.BACKLINK_DOMAIN_HOURLY_LIMIT || 20);
    const hourlyLimit = Math.max(5, Math.min(100, configuredHourly));
    return row.submitted_count < hourlyLimit;
}

async function consumeDomainQuota(domain) {
    const bucket = currentHourBucket();
    await run(
        `INSERT INTO backlink_domain_rate_limit(domain, hour_bucket, submitted_count, updated_at)
         VALUES (?, ?, 1, CURRENT_TIMESTAMP)
         ON CONFLICT(domain)
         DO UPDATE SET
            submitted_count = CASE
                WHEN backlink_domain_rate_limit.hour_bucket = excluded.hour_bucket
                    THEN backlink_domain_rate_limit.submitted_count + 1
                ELSE 1
            END,
            hour_bucket = excluded.hour_bucket,
            updated_at = CURRENT_TIMESTAMP`,
        [domain, bucket]
    );
}

async function processQueueBatch() {
    const configuredBatch = Number(process.env.BACKLINK_BATCH_SIZE || 300);
    const batchLimit = Math.max(50, Math.min(1000, configuredBatch));
    const queueRows = await all(
        `SELECT q.*, d.source_name, d.source_url
         FROM backlink_submission_queue q
         JOIN backlink_directories d ON d.id = q.source_id
         WHERE q.status IN ('pending', 'retry')
           AND (q.next_retry_at IS NULL OR datetime(q.next_retry_at) <= datetime('now'))
         ORDER BY q.priority DESC, datetime(q.created_at) ASC
         LIMIT ?`,
        [batchLimit]
    );

    if (queueRows.length === 0) return { processed: 0, submitted: 0, retried: 0, failed: 0, quotaBlocked: 0 };

    let submitted = 0;
    let retried = 0;
    let failed = 0;
    let quotaBlocked = 0;
    const domainSeenInRun = new Map();
    const clientSubmittedInRun = new Map();

    const configuredDailyTarget = Number(process.env.BACKLINK_DAILY_TARGET_PER_CLIENT || 500);
    const dailyTargetPerClient = Math.max(100, Math.min(1000, configuredDailyTarget));
    const configuredPerRunDomain = Number(process.env.BACKLINK_DOMAIN_PER_RUN_LIMIT || 5);
    const perRunDomainLimit = Math.max(1, Math.min(20, configuredPerRunDomain));

    for (const row of queueRows) {
        const submittedToday = await get(
            `SELECT COUNT(*) as c
             FROM backlink_submission_queue
             WHERE client_id = ?
               AND status = 'submitted'
               AND date(updated_at) = date('now')`,
            [row.client_id]
        );
        const alreadyInRun = clientSubmittedInRun.get(row.client_id) || 0;
        if ((submittedToday?.c || 0) + alreadyInRun >= dailyTargetPerClient) {
            await run(
                `UPDATE backlink_submission_queue
                 SET status = 'retry', next_retry_at = datetime('now', '+1 day'),
                     last_error = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [`Daily target reached (${dailyTargetPerClient}/client/day)`, row.id]
            );
            quotaBlocked += 1;
            continue;
        }

        const domain = canonicalDomain(row.source_url);
        const perRun = domainSeenInRun.get(domain) || 0;
        if (perRun >= perRunDomainLimit) {
            await run(
                `UPDATE backlink_submission_queue
                 SET status = 'retry', retry_count = retry_count + 1,
                     next_retry_at = datetime('now', '+1 hour'),
                     last_error = ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [`Per-run domain throttle (${perRunDomainLimit})`, row.id]
            );
            retried += 1;
            continue;
        }

        const domainAllowed = await canSubmitForDomain(domain);
        if (!domainAllowed) {
            await run(
                `UPDATE backlink_submission_queue
                 SET status = 'retry', retry_count = retry_count + 1,
                     next_retry_at = datetime('now', '+1 hour'),
                     last_error = 'Hourly domain quota reached',
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [row.id]
            );
            retried += 1;
            continue;
        }

        try {
            // Deterministic submit step: currently represented by a validated queue->submission transition.
            await run(
                `INSERT OR IGNORE INTO backlink_submissions (
                    keyword_id, client_id, keyword, url_publikasi, niche,
                    source_name, source_url, submission_status, verification_status,
                    submitted_at, next_verify_at
                )
                SELECT
                    q.keyword_id, q.client_id, qk.keyword, q.article_url, d.niche,
                    d.source_name, d.source_url, 'submitted', 'pending',
                    CURRENT_TIMESTAMP, datetime('now', '+3 days')
                FROM backlink_submission_queue q
                JOIN backlink_directories d ON d.id = q.source_id
                JOIN keywords qk ON qk.id = q.keyword_id
                WHERE q.id = ?`,
                [row.id]
            );

            await run(
                `UPDATE backlink_submission_queue
                 SET status = 'submitted', updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [row.id]
            );

            await consumeDomainQuota(domain);
            domainSeenInRun.set(domain, perRun + 1);
            clientSubmittedInRun.set(row.client_id, alreadyInRun + 1);
            submitted += 1;
        } catch (err) {
            const retryCount = Number(row.retry_count || 0) + 1;
            const nextDelay = retryCount >= 3 ? "+24 hours" : "+6 hours";
            const nextStatus = retryCount >= 5 ? 'failed' : 'retry';
            await run(
                `UPDATE backlink_submission_queue
                 SET status = ?, retry_count = ?,
                     next_retry_at = datetime('now', ?),
                     last_error = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [nextStatus, retryCount, nextDelay, err.message, row.id]
            );
            if (nextStatus === 'failed') failed += 1;
            else retried += 1;
        }
    }

    return { processed: queueRows.length, submitted, retried, failed, quotaBlocked };
}

async function verifySubmission(submission) {
    let verificationStatus = 'retry';
    let verificationNotes = 'Source check failed';
    let nextVerifySql = "datetime('now', '+3 days')";

    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const response = await fetch(submission.source_url, {
            method: 'GET',
            redirect: 'follow',
            signal: ctrl.signal,
        });
        clearTimeout(timer);

        if (response.ok) {
            const body = (await response.text()).slice(0, 300000);
            const hasPlacement =
                body.includes(submission.url_publikasi) ||
                body.includes(canonicalDomain(submission.url_publikasi));

            if (hasPlacement) {
                verificationStatus = 'verified';
                verificationNotes = `Proof-of-placement found (${response.status})`;
                nextVerifySql = 'NULL';
            } else {
                const nextAttempt = Number(submission.attempts || 0) + 1;
                if (nextAttempt >= 4) {
                    verificationStatus = 'failed';
                    verificationNotes = `Reachable but no placement proof after ${nextAttempt} attempts`;
                    nextVerifySql = 'NULL';
                } else if (nextAttempt === 1) {
                    verificationStatus = 'retry';
                    verificationNotes = 'Reachable but placement not found, retry in 3 days';
                    nextVerifySql = "datetime('now', '+3 days')";
                } else if (nextAttempt === 2) {
                    verificationStatus = 'retry';
                    verificationNotes = 'Placement not found, retry in 7 days';
                    nextVerifySql = "datetime('now', '+7 days')";
                } else {
                    verificationStatus = 'retry';
                    verificationNotes = 'Placement not found, retry in 14 days';
                    nextVerifySql = "datetime('now', '+14 days')";
                }
            }
        } else if (submission.attempts >= 3) {
            verificationStatus = 'failed';
            verificationNotes = `Source unreachable (${response.status}) after ${submission.attempts + 1} attempts`;
            nextVerifySql = 'NULL';
        } else {
            verificationStatus = 'retry';
            const nextAttempt = Number(submission.attempts || 0) + 1;
            const retryAt = nextAttempt === 1 ? '+3 days' : nextAttempt === 2 ? '+7 days' : '+14 days';
            verificationNotes = `Source unreachable (${response.status}), retry in ${retryAt.replace('+', '')}`;
            nextVerifySql = `datetime('now', '${retryAt}')`;
        }
    } catch (err) {
        if (submission.attempts >= 3) {
            verificationStatus = 'failed';
            verificationNotes = `Verification error after ${submission.attempts + 1} attempts: ${err.message}`;
            nextVerifySql = 'NULL';
        } else {
            verificationStatus = 'retry';
            const nextAttempt = Number(submission.attempts || 0) + 1;
            const retryAt = nextAttempt === 1 ? '+3 days' : nextAttempt === 2 ? '+7 days' : '+14 days';
            verificationNotes = `Verification error: ${err.message}; retry in ${retryAt.replace('+', '')}`;
            nextVerifySql = `datetime('now', '${retryAt}')`;
        }
    }

    await run(
        `UPDATE backlink_submissions
         SET verification_status = ?,
             verification_notes = ?,
             attempts = attempts + 1,
             last_verified_at = CURRENT_TIMESTAMP,
             next_verify_at = ${nextVerifySql}
         WHERE id = ?`,
        [verificationStatus, verificationNotes, submission.id]
    );

    if (verificationStatus === 'failed') {
        const failRow = await get(
            `SELECT COUNT(*) as fail_count FROM backlink_submissions WHERE source_name = ? AND verification_status = 'failed'`,
            [submission.source_name]
        );
        if ((failRow?.fail_count || 0) >= 10) {
            await run(
                `UPDATE backlink_directories
                 SET status_active = 0, active = 0, updated_at = CURRENT_TIMESTAMP
                 WHERE source_name = ?`,
                [submission.source_name]
            );
            await sendAlert('WARNING', 'BACKLINK_SOURCE_QUARANTINED', submission.client_nama || 'System', `Source di-quarantine: ${submission.source_name}`);
        }
    }

    return { verificationStatus, verificationNotes };
}

async function exportWeeklySummaryCsv(clientId, weekKey, rows) {
    const reportDir = path.join('/root/.openclaw/workspace', 'reports', 'backlink-weekly');
    await fs.mkdir(reportDir, { recursive: true });
    const filePath = path.join(reportDir, `${clientId}-${weekKey}.csv`);
    const header = 'source_name,niche,total,verified,pending,retry,failed\n';
    const lines = rows
        .map((r) => [
            JSON.stringify(r.source_name || ''),
            JSON.stringify(r.niche || ''),
            r.total || 0,
            r.verified || 0,
            r.pending || 0,
            r.retry || 0,
            r.failed || 0,
        ].join(','))
        .join('\n');
    await fs.writeFile(filePath, header + lines + '\n', 'utf8');
    return filePath;
}

async function sendWeeklySummaryIfDue() {
    const nowJakarta = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    const day = nowJakarta.getDay(); // 0=Sun, 1=Mon
    const hour = nowJakarta.getHours();

    // Kirim ringkasan mingguan setiap Senin jam 08 (sekali per client per minggu)
    if (day !== 1 || hour !== 8) return;

    const weekKey = `${nowJakarta.getFullYear()}-W${Math.ceil(nowJakarta.getDate() / 7)}-${nowJakarta.getMonth() + 1}`;

    const clients = await all(`
        SELECT DISTINCT bs.client_id, c.nama as client_nama
        FROM backlink_submissions bs
        JOIN clients c ON c.client_id = bs.client_id
    `);

    for (const client of clients) {
        const alreadySent = await get(
            `SELECT id FROM backlink_weekly_summary_log WHERE client_id = ? AND week_key = ? LIMIT 1`,
            [client.client_id, weekKey]
        );
        if (alreadySent) continue;

        const summary = await get(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN verification_status = 'verified' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN verification_status = 'pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN verification_status = 'retry' THEN 1 ELSE 0 END) as retry,
                SUM(CASE WHEN verification_status = 'failed' THEN 1 ELSE 0 END) as failed
            FROM backlink_submissions
            WHERE client_id = ?
        `, [client.client_id]);

        const topSource = await get(`
            SELECT source_name, COUNT(*) as total
            FROM backlink_submissions
            WHERE client_id = ?
            GROUP BY source_name
            ORDER BY total DESC
            LIMIT 1
        `, [client.client_id]);

        const topNiche = await get(`
            SELECT niche, COUNT(*) as total
            FROM backlink_submissions
            WHERE client_id = ?
            GROUP BY niche
            ORDER BY total DESC
            LIMIT 1
        `, [client.client_id]);

        const sourceBreakdown = await all(`
            SELECT
                source_name,
                niche,
                COUNT(*) as total,
                SUM(CASE WHEN verification_status = 'verified' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN verification_status = 'pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN verification_status = 'retry' THEN 1 ELSE 0 END) as retry,
                SUM(CASE WHEN verification_status = 'failed' THEN 1 ELSE 0 END) as failed
            FROM backlink_submissions
            WHERE client_id = ?
            GROUP BY source_name, niche
            ORDER BY total DESC
            LIMIT 50
        `, [client.client_id]);

        const csvPath = await exportWeeklySummaryCsv(client.client_id, weekKey, sourceBreakdown);

        await sendAlert(
            'INFO',
            'BACKLINK_WEEKLY_SUMMARY',
            client.client_nama,
            `Ringkasan Mingguan Backlink\n` +
            `Total: ${summary?.total || 0}\n` +
            `Verified: ${summary?.verified || 0}\n` +
            `Pending: ${summary?.pending || 0}\n` +
            `Retry: ${summary?.retry || 0}\n` +
            `Failed: ${summary?.failed || 0}\n` +
            `Top Source: ${topSource?.source_name || '-'}\n` +
            `Top Niche: ${topNiche?.niche || '-'}\n` +
            `CSV: ${csvPath}`
        );

        await run(
            `INSERT INTO backlink_weekly_summary_log (client_id, week_key) VALUES (?, ?)`,
            [client.client_id, weekKey]
        );
    }
}

async function processBacklinks() {
    console.log('[Backlink-Processor] Starting run...');
    await ensureBacklinkTables();
    await ensureClientPagesTable();
    await seedClientPagesFromClients();
    await seedPublishedKeywordsFromClientPages();

    const discovery = await discoverAndStoreFreeSources();
    if (!discovery.skipped) {
        console.log(`[Backlink-Processor] Discovery inserted=${discovery.inserted}, updated=${discovery.updated}`);
    }

    // 1) Submit batch backlink untuk artikel lama/new yang belum punya submission
    const pendingRows = await submitPendingBacklinks();

    if (pendingRows.length === 0) {
        console.log('[Backlink-Processor] No new published URLs requiring submission.');
    }

    for (const row of pendingRows) {
        try {
            await submitBacklinkForArticle(row.id, row.url_publikasi, row.keyword, row.client_id);
        } catch (err) {
            console.error(`[Backlink-Processor] Submission error for keyword ${row.id}:`, err.message);
        }
    }

    // 2) Verifikasi backlink setiap 3 hari
    const queueStats = await processQueueBatch();

    // 3) Verifikasi backlink setiap 3 hari
    const dueVerifications = await verifyDueBacklinks();
    for (const submission of dueVerifications) {
        try {
            await verifySubmission(submission);
        } catch (err) {
            console.error(`[Backlink-Processor] Verification error (id=${submission.id}):`, err.message);
        }
    }

    // 4) Ringkasan mingguan per client (Senin jam 08)
    await sendWeeklySummaryIfDue();

    if (pendingRows.length === 0 && dueVerifications.length === 0 && queueStats.processed === 0) {
        console.log('[Backlink-Processor] Idle run: no submission or verification work.');
    }

    await trackActivity('backlink', pendingRows.length + dueVerifications.length + queueStats.submitted);
}

/**
 * Submit backlinks untuk satu artikel segera setelah publish
 * Dipanggil langsung dari seo_writer.js setelah artikel berhasil dipublish
 * Deterministic-first: logika berbasis niche keyword, tanpa LLM
 * @param {number} keywordId - ID keyword di DB (untuk future backlink tracking)
 * @param {string} articleUrl - URL artikel
 * @param {string} keyword - teks keyword
 * @param {string} clientId - client_id
 */
async function submitBacklinkForArticle(keywordId, articleUrl, keyword, clientId) {
    if (!articleUrl) return { success: false, error: 'No article URL provided' };

    const sourceLabel = String(keywordId || '').startsWith('seed_page_')
        ? 'Sitemap URL'
        : 'Artikel Publish Baru';
    const tabName = sourceLabel === 'Sitemap URL' ? 'Backlink_Log_Sitemap' : 'Backlink_Log_Publish';

    console.log(`[Backlink] Submitting for: ${articleUrl}`);
    await ensureBacklinkTables();

    const { niche, sources } = await ensureDirectoriesFromKeyword(keyword);

    const submittedSources = [];
    const submittedSourceLinks = [];
    for (const source of sources) {
        try {
            // Deterministic directory submission (no LLM, SOP compliant)
            console.log(`  → ${source.name}: ${source.url}`);

            const normalized = normalizeUrl(source.url);
            const sourceKey = `${canonicalDomain(normalized)}${canonicalPathPattern(normalized)}`;
            const directory = await get(
                `SELECT id FROM backlink_directories WHERE source_key = ? LIMIT 1`,
                [sourceKey]
            );
            if (!directory?.id) continue;

            const idempotencyKey = `${keywordId}:${directory.id}`;

            await run(
                `INSERT OR IGNORE INTO backlink_submission_queue (
                    priority, status, retry_count, next_retry_at, last_error,
                    idempotency_key, client_id, keyword_id, source_id, article_url
                ) VALUES (?, 'pending', 0, NULL, NULL, ?, ?, ?, ?, ?)`,
                [Math.max(10, Math.round((source.quality_score || 0.5) * 100)), idempotencyKey, clientId, keywordId, directory.id, articleUrl]
            );

            submittedSources.push(source.name);
            submittedSourceLinks.push(`${source.name}: ${source.url}`);
        } catch (sourceErr) {
            console.warn(`  ⚠️ ${source.name} failed: ${sourceErr.message}`);
        }
    }

    // Log ke semua Backlink/SEO sheet client jika tersedia
    try {
        const sheetRows = await getClientSheets(clientId);
        for (const sheetRow of sheetRows) {
            if (!sheetRow?.sheet_id) continue;
            try {
                const drive = new GoogleDriveClient();
                const ranges = [`${tabName}!A1`];

                try {
                    await drive.addSheet(sheetRow.sheet_id, tabName);
                } catch (e) {
                    // ignore "already exists"
                }

                let headerExists = false;
                for (const r of [`${tabName}!A1:F1`]) {
                    try {
                        const headerCheck = await drive.call('google-sheets', `v4/spreadsheets/${sheetRow.sheet_id}/values/${r}`, 'GET');
                        if (headerCheck?.values && headerCheck.values.length > 0) {
                            headerExists = true;
                            break;
                        }
                    } catch {
                        // try alternate range format
                    }
                }

                if (!headerExists) {
                    let wroteHeader = false;
                    for (const r of ranges) {
                        try {
                            await drive.appendToSheet(sheetRow.sheet_id, r, [
                                'Tanggal & Jam',
                                'Source',
                                'Keyword/Label',
                                'Article URL',
                                'Submitter Sources',
                                'Status',
                            ]);
                            wroteHeader = true;
                            break;
                        } catch {
                            // try alternate range format
                        }
                    }
                    if (!wroteHeader) {
                        throw new Error('Unable to write backlink header row to sheet');
                    }
                }

                const dateStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
                let appended = false;
                for (const r of ranges) {
                    try {
                        await drive.appendToSheet(sheetRow.sheet_id, r, [
                            dateStr,
                            sourceLabel,
                            keyword,
                            articleUrl,
                            submittedSourceLinks.join(' | '),
                            `Submitted (${submittedSources.length} source)`
                        ]);
                        appended = true;
                        break;
                    } catch {
                        // try alternate range format
                    }
                }
                if (!appended) {
                    throw new Error('Unable to append backlink row to sheet');
                }

                await recordSheetWriteAudit(clientId, 'backlink', sheetRow.sheet_id, 'success', `submitBacklinkForArticle append ok (${tabName})`);
            } catch (sheetWriteErr) {
                await recordSheetWriteAudit(clientId, 'backlink', sheetRow.sheet_id, 'failed', sheetWriteErr.message);
            }
        }
    } catch (sheetErr) {
        console.warn(`[Backlink] Sheet log skipped: ${sheetErr.message}`);
    }

    // Log learning untuk RAG
    const clientRow = await get(`SELECT domain FROM clients WHERE client_id = ?`, [clientId]);
    if (clientRow && submittedSources.length > 0) {
        logLearning(`Backlink Submissions - ${clientRow.domain}`,
            `keyword=\"${keyword}\" sources=${submittedSources.length} (${submittedSources.join(', ')})`);
    }

    await trackActivity('backlink', submittedSources.length);
    console.log(`[Backlink] ✅ Submitted to ${submittedSources.length} source(s): ${submittedSources.join(', ')}`);
    
    return { success: true, sources: submittedSources, count: submittedSources.length };
}

/**
 * Tentukan sumber backlink berdasarkan niche keyword (deterministic, tanpa LLM)
 * General directories yang aman untuk semua niche
 */
function getBacklinkSources(keyword) {
    const k = String(keyword || '').toLowerCase();

    // Niche-specific sources
    if (/hotel|wisata|travel|tour|resort|villa|penginapan/.test(k)) {
        return [
            { name: 'TravelBlog.id', url: 'https://travelblog.id', source_type: 'listing', da_hint: 58, spam_score_hint: 19, requires_login: 0 },
            { name: 'Tripadvisor-Forum', url: 'https://tripadvisor.com/ShowForum', source_type: 'forum', da_hint: 92, spam_score_hint: 12, requires_login: 1 },
            { name: 'Dang.ai', url: 'https://dang.ai', source_type: 'directory', da_hint: 50, spam_score_hint: 17, requires_login: 0 }
        ];
    }
    if (/properti|rumah|jual|sewa|apartemen|tanah|kost/.test(k)) {
        return [
            { name: 'Rumah123-Forum', url: 'https://rumah123.com', source_type: 'forum', da_hint: 74, spam_score_hint: 16, requires_login: 1 },
            { name: 'OLX-Property', url: 'https://olx.co.id/properti', source_type: 'listing', da_hint: 78, spam_score_hint: 15, requires_login: 1 },
            { name: 'Medium-PropertyID', url: 'https://medium.com', source_type: 'profile', da_hint: 95, spam_score_hint: 10, requires_login: 1 }
        ];
    }
    if (/software|app|teknologi|digital|website|saas|tools/.test(k)) {
        return [
            { name: 'ProductHunt', url: 'https://producthunt.com', source_type: 'listing', da_hint: 88, spam_score_hint: 11, requires_login: 1 },
            { name: 'SaaSHub', url: 'https://saashub.com', source_type: 'directory', da_hint: 76, spam_score_hint: 12, requires_login: 0 },
            { name: 'AlternativeTo', url: 'https://alternativeto.net', source_type: 'directory', da_hint: 83, spam_score_hint: 10, requires_login: 0 }
        ];
    }

    // Default general sources untuk semua niche
    return [
        { name: 'Medium', url: 'https://medium.com', source_type: 'profile', da_hint: 95, spam_score_hint: 10, requires_login: 1 },
        { name: 'Dang.ai', url: 'https://dang.ai', source_type: 'directory', da_hint: 50, spam_score_hint: 17, requires_login: 0 },
        { name: 'AllTop', url: 'https://alltop.com', source_type: 'listing', da_hint: 62, spam_score_hint: 15, requires_login: 0 }
    ];
}

/**
 * Ambil sheet_id client untuk logging ke Google Sheets
 */
function getClientSheets(clientId) {
    return new Promise((resolve) => {
        db.all(
            `SELECT DISTINCT sheet_id
             FROM service_sheets
             WHERE client_id = ? AND service IN ('backlink', 'seo')
               AND COALESCE(sheet_id, '') != ''
             ORDER BY CASE WHEN service = 'backlink' THEN 0 ELSE 1 END
            `,
            [clientId],
            (err, rows) => resolve(err ? [] : (rows || []))
        );
    });
}

module.exports = { processBacklinks, submitBacklinkForArticle, discoverAndStoreFreeSources };
