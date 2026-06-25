'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const sqlite3 = require('sqlite3').verbose();

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');
const MEMORY_CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');
const USER_AGENT = 'OpenClaw-WebContextWorker/1.0';

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function normalizeDomainToUrl(domain) {
    const raw = String(domain || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw.replace(/\/$/, '');
    return `https://${raw.replace(/\/$/, '')}`;
}

function normalizeHost(domain) {
    return String(domain || '')
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./i, '')
        .trim()
        .toLowerCase();
}

function slugDomain(domain) {
    const host = normalizeHost(domain);
    const base = host || String(domain || '');
    return String(base)
        .replace(/[^a-zA-Z0-9.-]/g, '_')
        .replace(/^_+|_+$/g, '') || 'client';
}

function stripHtml(html) {
    return String(html || '')
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
        .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
        .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function pickMatch(pattern, text) {
    const match = String(text || '').match(pattern);
    return match && match[1] ? String(match[1]).trim() : '';
}

function decodeHtmlEntities(text) {
    return String(text || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .trim();
}

function extractTitle(html) {
    return decodeHtmlEntities(pickMatch(/<title[^>]*>([\s\S]*?)<\/title>/i, html));
}

function extractMetaDescription(html) {
    const one = pickMatch(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["'][^>]*>/i, html);
    if (one) return decodeHtmlEntities(one);
    const two = pickMatch(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["'][^>]*>/i, html);
    return decodeHtmlEntities(two);
}

function extractH1(html) {
    return decodeHtmlEntities(pickMatch(/<h1[^>]*>([\s\S]*?)<\/h1>/i, html));
}

function normalizeUrl(url) {
    try {
        const parsed = new URL(String(url || ''));
        parsed.hash = '';
        parsed.search = '';
        const cleaned = parsed.toString();
        return cleaned.endsWith('/') ? cleaned.slice(0, -1) : cleaned;
    } catch {
        return '';
    }
}

function buildCandidateUrls(baseUrl) {
    const seeds = [
        baseUrl,
        `${baseUrl}/about`,
        `${baseUrl}/tentang`,
        `${baseUrl}/services`,
        `${baseUrl}/layanan`,
        `${baseUrl}/produk`,
        `${baseUrl}/contact`,
        `${baseUrl}/kontak`,
        `${baseUrl}/pricing`,
    ];
    return [...new Set(seeds.map(normalizeUrl).filter(Boolean))];
}

function extractInternalLinks(html, baseUrl, limit = 20) {
    const links = [];
    const host = normalizeHost(baseUrl);
    const regex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi;
    let match;

    while ((match = regex.exec(String(html || ''))) !== null) {
        const href = String(match[1] || '').trim();
        if (!href || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
            continue;
        }

        let absolute;
        try {
            absolute = normalizeUrl(new URL(href, baseUrl).toString());
        } catch {
            continue;
        }
        if (!absolute) continue;

        const linkHost = normalizeHost(absolute);
        if (linkHost !== host) continue;

        links.push(absolute);
        if (links.length >= limit) break;
    }

    return [...new Set(links)];
}

async function fetchHtml(url) {
    try {
        const res = await axios.get(url, {
            timeout: 12000,
            maxRedirects: 5,
            validateStatus: () => true,
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml',
            },
        });

        if (Number(res.status) >= 400) {
            return { ok: false, url, error: `HTTP ${res.status}` };
        }

        const contentType = String(res.headers['content-type'] || '').toLowerCase();
        if (contentType && !contentType.includes('text/html')) {
            return { ok: false, url, error: `Unsupported content-type: ${contentType}` };
        }

        const body = typeof res.data === 'string' ? res.data : String(res.data || '');
        if (!body.trim()) {
            return { ok: false, url, error: 'Empty body' };
        }

        return {
            ok: true,
            url: normalizeUrl(res.request?.res?.responseUrl || url),
            html: body,
        };
    } catch (error) {
        return { ok: false, url, error: String(error.message || error || 'fetch failed') };
    }
}

const STOPWORDS = new Set([
    'dan', 'atau', 'yang', 'untuk', 'dengan', 'dari', 'pada', 'adalah', 'kami', 'anda',
    'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'our', 'about', 'home',
    'sebagai', 'lebih', 'agar', 'juga', 'bisa', 'tidak', 'akan', 'jadi', 'oleh', 'ke',
    'di', 'of', 'to', 'in', 'is', 'are', 'be', 'it', 'as', 'an', 'or', 'by', 'at', 'on',
]);

function tokenize(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function topKeywordsFromTexts(texts, limit = 20) {
    const map = new Map();
    for (const text of texts) {
        for (const token of tokenize(text)) {
            map.set(token, (map.get(token) || 0) + 1);
        }
    }
    return [...map.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([keyword, count]) => ({ keyword, count }));
}

function detectServiceSignals(keywords) {
    const names = new Set(keywords.map((item) => item.keyword));
    const signals = [];

    const hasAny = (list) => list.some((word) => names.has(word));

    if (hasAny(['seo', 'keyword', 'search', 'ranking', 'backlink'])) signals.push('seo');
    if (hasAny(['ads', 'google', 'campaign', 'cpc', 'ppc'])) signals.push('google-ads');
    if (hasAny(['analytics', 'ga4', 'tracking', 'funnel', 'conversion'])) signals.push('analytics');
    if (hasAny(['meta', 'facebook', 'instagram'])) signals.push('meta-ads');

    return [...new Set(signals)];
}

async function ensureWebContextSchema(db) {
    await dbRun(db, `CREATE TABLE IF NOT EXISTS client_web_context_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        domain TEXT,
        run_type TEXT DEFAULT 'onboarding',
        pages_target INTEGER DEFAULT 0,
        pages_fetched INTEGER DEFAULT 0,
        pages_saved INTEGER DEFAULT 0,
        status TEXT DEFAULT 'ok',
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await dbRun(db, `CREATE TABLE IF NOT EXISTS client_web_context_pages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        page_url TEXT NOT NULL,
        page_title TEXT,
        meta_description TEXT,
        heading_h1 TEXT,
        text_excerpt TEXT,
        keyword_json TEXT,
        content_hash TEXT,
        last_crawled_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, page_url)
    )`);

    await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_web_context_runs_client_time
        ON client_web_context_runs(client_id, created_at)`);
}

async function isFreshRun(db, clientId, minIntervalHours) {
    if (!minIntervalHours || minIntervalHours <= 0) return false;
    const row = await dbGet(
        db,
        `SELECT created_at FROM client_web_context_runs
         WHERE client_id = ? AND status = 'ok'
         ORDER BY id DESC LIMIT 1`,
        [clientId]
    );
    if (!row?.created_at) return false;
    const ts = new Date(row.created_at).getTime();
    if (!Number.isFinite(ts)) return false;
    const ageMs = Date.now() - ts;
    return ageMs < minIntervalHours * 3600000;
}

async function persistPage(db, clientId, page) {
    await dbRun(
        db,
        `INSERT INTO client_web_context_pages (
            client_id, page_url, page_title, meta_description, heading_h1,
            text_excerpt, keyword_json, content_hash, last_crawled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(client_id, page_url) DO UPDATE SET
            page_title = excluded.page_title,
            meta_description = excluded.meta_description,
            heading_h1 = excluded.heading_h1,
            text_excerpt = excluded.text_excerpt,
            keyword_json = excluded.keyword_json,
            content_hash = excluded.content_hash,
            last_crawled_at = CURRENT_TIMESTAMP`,
        [
            clientId,
            page.url,
            page.title || '',
            page.metaDescription || '',
            page.h1 || '',
            page.textExcerpt || '',
            JSON.stringify(page.keywords || []),
            page.hash || '',
        ]
    );

    await dbRun(
        db,
        `INSERT OR IGNORE INTO client_pages (client_id, page_url, page_label, source, is_active)
         VALUES (?, ?, ?, 'web-context-crawl', 1)`,
        [clientId, page.url, page.title || page.h1 || 'Web Page']
    ).catch(() => null);
}

function buildMarkdownContext(domain, result) {
    const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const topKeywords = result.topKeywords || [];
    const topPages = result.pages || [];
    const serviceSignals = result.serviceSignals || [];

    let md = `# Website Context Snapshot — ${domain}\n`;
    md += `*Generated: ${time} WIB*\n\n`;
    md += `## Crawl Summary\n`;
    md += `- Pages Target: ${result.pagesTarget}\n`;
    md += `- Pages Fetched: ${result.pagesFetched}\n`;
    md += `- Pages Saved: ${result.pagesSaved}\n`;
    md += `- Service Signals: ${serviceSignals.length ? serviceSignals.join(', ') : '-'}\n\n`;

    md += `## Top Keywords\n`;
    if (!topKeywords.length) {
        md += `- Tidak ada keyword signifikan dari crawl.\n\n`;
    } else {
        for (const item of topKeywords) {
            md += `- ${item.keyword} (${item.count})\n`;
        }
        md += '\n';
    }

    md += `## Crawled Pages\n`;
    for (const page of topPages) {
        md += `\n### ${page.title || page.h1 || page.url}\n`;
        md += `- URL: ${page.url}\n`;
        if (page.metaDescription) md += `- Meta: ${page.metaDescription}\n`;
        if (page.h1) md += `- H1: ${page.h1}\n`;
        md += `- Excerpt: ${(page.textExcerpt || '').slice(0, 400)}\n`;
    }

    return md;
}

function buildRawScrapeDump(domain, pages, fetchErrors) {
    const header = [
        `# Raw Scrape Dump — ${domain}`,
        `Generated: ${new Date().toISOString()}`,
        '',
    ];

    const errorLines = ['## Fetch Errors'];
    if (!fetchErrors || fetchErrors.length === 0) {
        errorLines.push('- none');
    } else {
        for (const err of fetchErrors) {
            errorLines.push(`- ${err.url || '-'} :: ${err.error || 'unknown error'}`);
        }
    }

    const pageLines = ['','## Pages'];
    for (const page of pages || []) {
        pageLines.push('');
        pageLines.push(`### ${page.url || '-'}`);
        pageLines.push(`TITLE: ${page.title || '-'}`);
        pageLines.push(`META: ${page.metaDescription || '-'}`);
        pageLines.push(`H1: ${page.h1 || '-'}`);
        pageLines.push('EXCERPT:');
        pageLines.push((page.textExcerpt || '').slice(0, 5000));
    }

    return [...header, ...errorLines, ...pageLines].join('\n');
}

async function runOnboardingWebContextWorker(clientId, domain, options = {}) {
    const db = openDb();
    const runType = options.runType || 'onboarding';
    const maxPages = Number(options.maxPages || 8);
    const maxInternalLinksPerPage = Number(options.maxInternalLinksPerPage || 12);
    const minIntervalHours = Number(options.minIntervalHours || 0);

    try {
        await ensureWebContextSchema(db);

        const fresh = await isFreshRun(db, clientId, minIntervalHours);
        if (fresh) {
            return {
                success: true,
                skipped: true,
                reason: `recent_run_under_${minIntervalHours}h`,
            };
        }

        const baseUrl = normalizeDomainToUrl(domain);
        if (!baseUrl) throw new Error('domain kosong atau invalid');

        const queue = buildCandidateUrls(baseUrl);
        const visited = new Set();
        const pages = [];
        const savedUrls = new Set();
        const savedHashes = new Set();
        const fetchErrors = [];
        let fetchSuccessCount = 0;

        while (queue.length > 0 && pages.length < maxPages) {
            const next = queue.shift();
            if (!next || visited.has(next)) continue;
            visited.add(next);

            const fetched = await fetchHtml(next);
            if (!fetched.ok || !fetched.html) {
                fetchErrors.push({ url: next, error: fetched.error || 'fetch failed' });
                continue;
            }

            fetchSuccessCount += 1;

            const html = fetched.html;
            const text = stripHtml(html);
            if (!text) {
                fetchErrors.push({ url: next, error: 'no text content' });
                continue;
            }

            const title = extractTitle(html);
            const metaDescription = extractMetaDescription(html);
            const h1 = extractH1(html);
            const textExcerpt = text.slice(0, 1500);
            const pageKeywords = topKeywordsFromTexts([`${title} ${metaDescription} ${h1} ${textExcerpt}`], 8);
            const hash = crypto.createHash('sha1').update(text).digest('hex');
            const pageUrl = normalizeUrl(fetched.url || next);

            // Avoid inflating context with duplicate URL redirects or identical page bodies.
            const isDuplicate = savedUrls.has(pageUrl) || (hash && savedHashes.has(hash));

            const page = {
                url: pageUrl,
                title,
                metaDescription,
                h1,
                textExcerpt,
                keywords: pageKeywords,
                hash,
            };
            if (!isDuplicate) {
                pages.push(page);
                savedUrls.add(pageUrl);
                if (hash) savedHashes.add(hash);
                await persistPage(db, clientId, page);
            }

            const internalLinks = extractInternalLinks(html, pageUrl, maxInternalLinksPerPage);
            for (const link of internalLinks) {
                if (!visited.has(link) && !queue.includes(link) && queue.length < maxPages * 6) {
                    queue.push(link);
                }
            }
        }

        const topKeywords = topKeywordsFromTexts(
            pages.map((page) => [page.title, page.metaDescription, page.h1, page.textExcerpt].join(' ')),
            20
        );
        const serviceSignals = detectServiceSignals(topKeywords);

        const summary = {
            clientId,
            domain,
            runType,
            pagesTarget: maxPages,
            pagesFetched: fetchSuccessCount,
            pagesSaved: pages.length,
            topKeywords,
            serviceSignals,
            fetchErrors: fetchErrors.slice(0, 20),
            pages,
            generatedAt: new Date().toISOString(),
        };

        const safeDomain = slugDomain(domain);
        const ragDir = path.join(MEMORY_CLIENTS_DIR, `${safeDomain}_rag`);
        ensureDir(ragDir);

        const jsonPath = path.join(ragDir, 'website_context.json');
        const mdPath = path.join(ragDir, 'website_context.md');
        const rawPath = path.join(MEMORY_CLIENTS_DIR, `${safeDomain}_scraped_raw.txt`);
        fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');
        fs.writeFileSync(mdPath, buildMarkdownContext(domain, summary), 'utf8');
        fs.writeFileSync(rawPath, buildRawScrapeDump(domain, pages, fetchErrors), 'utf8');

        const runNote = pages.length > 0
            ? `ok; pages_saved=${pages.length}; top_keywords=${topKeywords.slice(0, 5).map((item) => item.keyword).join(',')}`
            : `no_pages_saved; errors=${fetchErrors.length}`;

        await dbRun(
            db,
            `INSERT INTO client_web_context_runs (
                client_id, domain, run_type, pages_target, pages_fetched, pages_saved, status, note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                clientId,
                domain,
                runType,
                maxPages,
                fetchSuccessCount,
                pages.length,
                pages.length > 0 ? 'ok' : 'warning',
                runNote,
            ]
        );

        return {
            success: true,
            skipped: false,
            pagesTarget: maxPages,
            pagesFetched: fetchSuccessCount,
            pagesSaved: pages.length,
            topKeywords,
            serviceSignals,
            ragFiles: { jsonPath, mdPath, rawPath },
        };
    } catch (error) {
        const message = String(error.message || error || 'web context worker failed');
        await dbRun(
            db,
            `INSERT INTO client_web_context_runs (
                client_id, domain, run_type, pages_target, pages_fetched, pages_saved, status, note
            ) VALUES (?, ?, ?, ?, ?, ?, 'failed', ?)`,
            [clientId, domain, runType, maxPages, 0, 0, message.slice(0, 800)]
        ).catch(() => null);

        return { success: false, error: message };
    } finally {
        db.close();
    }
}

async function runWebContextRefreshForActiveClients(options = {}) {
    const db = openDb();
    try {
        const clients = await new Promise((resolve, reject) => {
            db.all(
                `SELECT client_id, domain
                 FROM clients
                 WHERE status IN ('active', 'pending-data')`,
                (err, rows) => (err ? reject(err) : resolve(rows || []))
            );
        });

        let processed = 0;
        let refreshed = 0;
        let failed = 0;

        for (const client of clients) {
            processed += 1;
            const result = await runOnboardingWebContextWorker(client.client_id, client.domain, {
                runType: options.runType || 'refresh',
                maxPages: options.maxPages || 5,
                minIntervalHours: options.minIntervalHours || 24,
            });
            if (result.success && !result.skipped) refreshed += 1;
            if (!result.success) failed += 1;
        }

        return { success: true, processed, refreshed, failed };
    } finally {
        db.close();
    }
}

module.exports = {
    runOnboardingWebContextWorker,
    runWebContextRefreshForActiveClients,
};

if (require.main === module) {
    const args = process.argv.slice(2);
    const mode = args[0] || 'single';

    if (mode === 'refresh-all') {
        runWebContextRefreshForActiveClients({ minIntervalHours: 24, maxPages: 5 })
            .then((result) => {
                console.log(JSON.stringify(result, null, 2));
                process.exit(0);
            })
            .catch((error) => {
                console.error(error.message || error);
                process.exit(1);
            });
    } else {
        const clientId = args[0];
        const domain = args[1];
        if (!clientId || !domain) {
            console.log('Usage: node scripts/onboarding-web-context-worker.js <clientId> <domain>');
            process.exit(1);
        }
        runOnboardingWebContextWorker(clientId, domain, { runType: 'manual', maxPages: 8 })
            .then((result) => {
                console.log(JSON.stringify(result, null, 2));
                process.exit(result.success ? 0 : 1);
            })
            .catch((error) => {
                console.error(error.message || error);
                process.exit(1);
            });
    }
}
