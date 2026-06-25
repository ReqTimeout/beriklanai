// scripts/memory-indexer.js
// Memory Indexer Worker — SOP Agency OS v2
// Runs after major workers to consolidate DB + performance data into client RAG files.
// Schedule: 0 */6 * * * (every 6 hours, offset from analytics)
//
// Output per client:
//   memory/clients/{domain}_rag/performance_snapshot.md  → live KPI summary
//   memory/clients/{domain}_rag/published_articles.md    → artikel yg sudah publish
//   memory/clients/{domain}_profile.md                   → updated dengan data terbaru

'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { appendDailyLog, writeToMemory } = require('./self-improving');
const { syncStrategyMemory } = require('./strategy-logger');
const { runOnboardingWebContextWorker } = require('./onboarding-web-context-worker');
const { sendAlert } = require('./middleware/alert');
require('dotenv').config();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const MEMORY_CLIENTS_DIR = '/root/.openclaw/workspace/memory/clients';

let _db;
function getDb() {
    if (!_db) _db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    return _db;
}
function dbAll(sql, params = []) {
    return new Promise((r, j) => getDb().all(sql, params, (e, rows) => e ? j(e) : r(rows || [])));
}
function dbGet(sql, params = []) {
    return new Promise((r, j) => getDb().get(sql, params, (e, row) => e ? j(e) : r(row || null)));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function ensureDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function writeRagFile(ragDir, filename, content) {
    ensureDir(ragDir);
    const filePath = path.join(ragDir, filename);
    fs.writeFileSync(filePath, content, 'utf8');
    return filePath;
}

function slugDomain(domain) {
    return String(domain || '').replace(/[^a-zA-Z0-9.-]/g, '_');
}

// ---------------------------------------------------------------------------
// Build performance_snapshot.md from DB data
// ---------------------------------------------------------------------------
async function buildPerformanceSnapshot(client) {
    const clientId = client.client_id;
    const domain = client.domain;
    const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    // Keywords stats
    const kwStats = await dbGet(
        `SELECT
           COUNT(*) total,
           SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending,
           SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) published,
           SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) failed
         FROM keywords WHERE client_id = ?`,
        [clientId]
    );

    // Last 5 published articles
    const recentArticles = await dbAll(
        `SELECT keyword, url_publikasi, published_at
         FROM keywords
         WHERE client_id = ? AND status = 'published'
         ORDER BY published_at DESC LIMIT 5`,
        [clientId]
    );

    // Ads snapshots (last 7 days)
    const adsSnaps = await dbAll(
        `SELECT platform, campaign_name, SUM(spend) spend, SUM(clicks) clicks,
                SUM(impressions) impressions, SUM(conversions) conversions
         FROM ads_snapshots
         WHERE client_id = ? AND timestamp >= datetime('now','-7 days')
         GROUP BY platform, campaign_name ORDER BY spend DESC`,
        [clientId]
    ).catch(() => []);

    // Conversion Funnel Data (last 3 intervals)
    const funnelSnaps = await dbAll(
        `SELECT audit_date, source_medium, landing_page, sessions, conversions, bounce_rate, diagnosis
         FROM conversion_funnel_snapshots
         WHERE client_id = ?
         ORDER BY audit_date DESC LIMIT 5`,
        [clientId]
    ).catch(() => []);

    // GSC top pages (last known)
    const gscPages = await dbAll(
        `SELECT page_url, page_label, gsc_position, gsc_clicks_30d, gsc_impressions_30d
         FROM client_pages
         WHERE client_id = ? AND gsc_clicks_30d IS NOT NULL
         ORDER BY gsc_clicks_30d DESC LIMIT 10`,
        [clientId]
    ).catch(() => []);

    // Service sheets
    const sheets = await dbAll(
        `SELECT service, sheet_id FROM service_sheets WHERE client_id = ?`,
        [clientId]
    );

    let md = `# Performance Snapshot — ${domain}
*Auto-generated: ${time} WIB*

## Keywords Pipeline
| Metric | Jumlah |
|--------|--------|
| Total Keywords | ${kwStats?.total || 0} |
| Pending (antrian) | ${kwStats?.pending || 0} |
| Published | ${kwStats?.published || 0} |
| Failed | ${kwStats?.failed || 0} |

`;

    if (recentArticles.length > 0) {
        md += `## Artikel Terbaru (5 Terakhir)
| Keyword | URL | Tanggal |
|---------|-----|---------|
`;
        for (const a of recentArticles) {
            md += `| ${a.keyword} | ${a.url_publikasi || '-'} | ${a.published_at || '-'} |\n`;
        }
        md += '\n';
    }

    if (adsSnaps.length > 0) {
        const totalSpend = adsSnaps.reduce((s, r) => s + (r.spend || 0), 0);
        const totalConv = adsSnaps.reduce((s, r) => s + (r.conversions || 0), 0);
        const totalClicks = adsSnaps.reduce((s, r) => s + (r.clicks || 0), 0);
        const roas = totalSpend > 0 ? (totalConv * (client.average_order_value || 0) / totalSpend).toFixed(2) : '-';
        const cpa = totalConv > 0 ? (totalSpend / totalConv).toFixed(0) : '-';
        
        md += `## Paid Ads Performance — 7 Hari Terakhir
- **Total Spend**: Rp ${Number(totalSpend).toLocaleString('id-ID')}
- **Total Konversi**: ${totalConv}
- **CPA**: Rp ${cpa}
- **ROAS**: ${roas} (Estimated)

### Performa per Kampanye/Channel
| Platform | Campaign | Spend | Clicks | Conv |
|----------|----------|-------|--------|------|
`;
        for (const r of adsSnaps) {
            md += `| ${r.platform} | ${r.campaign_name || 'N/A'} | Rp${Number(r.spend).toLocaleString('id-ID')} | ${r.clicks} | ${r.conversions} |\n`;
        }
        md += '\n';
    }

    if (funnelSnaps.length > 0) {
        md += `## Audrey/Funnel Analytics (Audience & Device)
| Source/Medium | Landing Page | Sessions | Conv | Bounce | Diagnosis |
|---------------|--------------|----------|------|--------|-----------|
`;
        for (const f of funnelSnaps) {
            md += `| ${f.source_medium} | ${f.landing_page} | ${f.sessions} | ${f.conversions} | ${(f.bounce_rate * 100).toFixed(1)}% | ${f.diagnosis || '-'} |\n`;
        }
        md += '\n';
    }

    if (gscPages.length > 0) {
        md += `## GSC Top Pages
| URL | Posisi | Clicks/30d | Impressions/30d |
|-----|--------|-----------|-----------------|
`;
        for (const p of gscPages) {
            md += `| ${p.page_url} | ${p.gsc_position || '-'} | ${p.gsc_clicks_30d || 0} | ${p.gsc_impressions_30d || 0} |\n`;
        }
        md += '\n';
    }

    if (sheets.length > 0) {
        md += `## Google Sheets (Laporan)
`;
        for (const s of sheets) {
            md += `- **${s.service}**: https://docs.google.com/spreadsheets/d/${s.sheet_id}/edit\n`;
        }
        md += '\n';
    }

    return md;
}

// ---------------------------------------------------------------------------
// Build published_articles.md — full list untuk RAG context
// ---------------------------------------------------------------------------
async function buildPublishedArticles(client) {
    const clientId = client.client_id;
    const articles = await dbAll(
        `SELECT keyword, url_publikasi, published_at
         FROM keywords
         WHERE client_id = ? AND status = 'published'
         ORDER BY published_at DESC`,
        [clientId]
    );

    if (articles.length === 0) return null;

    let md = `# Published Articles — ${client.domain}
*Total: ${articles.length} artikel*

| No | Keyword | URL | Published |
|----|---------|-----|-----------|
`;
    articles.forEach((a, i) => {
        md += `| ${i + 1} | ${a.keyword} | ${a.url_publikasi || '-'} | ${(a.published_at || '').split('T')[0]} |\n`;
    });

    // Keyword groups untuk RAG context
    const keywords = articles.map(a => a.keyword).filter(Boolean);
    const topicGroups = groupKeywordsByTheme(keywords);
    if (Object.keys(topicGroups).length > 0) {
        md += `\n## Topik yang Sudah Tercover\n`;
        for (const [theme, kws] of Object.entries(topicGroups)) {
            md += `- **${theme}**: ${kws.slice(0, 5).join(', ')}\n`;
        }
    }

    return md;
}

// Simple theme grouper — groups by first 2 words of keyword
function groupKeywordsByTheme(keywords) {
    const groups = {};
    for (const kw of keywords) {
        const parts = String(kw).toLowerCase().split(' ');
        const theme = parts.slice(0, 2).join(' ');
        if (!groups[theme]) groups[theme] = [];
        groups[theme].push(kw);
    }
    // Only return groups with 2+ keywords
    return Object.fromEntries(Object.entries(groups).filter(([, v]) => v.length >= 2));
}

// ---------------------------------------------------------------------------
// Update _profile.md with current stats
// ---------------------------------------------------------------------------
async function updateClientProfile(client, kwStats) {
    const slug = slugDomain(client.domain);
    const profilePath = path.join(MEMORY_CLIENTS_DIR, `${slug}_profile.md`);

    // Only update if file exists (created at onboarding)
    if (!fs.existsSync(profilePath)) return;

    let content = fs.readFileSync(profilePath, 'utf8');
    const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    const statsBlock = `## Current Pipeline Status
*Updated: ${time} WIB*
- Keywords Total: ${kwStats?.total || 0}
- Published: ${kwStats?.published || 0}
- Pending: ${kwStats?.pending || 0}
- Services: ${JSON.parse(client.layanan || '[]').join(', ')}
`;

    // Replace or append
    if (content.includes('## Current Pipeline Status')) {
        content = content.replace(
            /## Current Pipeline Status[\s\S]*?(?=\n## |$)/,
            statsBlock
        );
    } else {
        content = content.trimEnd() + '\n\n' + statsBlock;
    }

    fs.writeFileSync(profilePath, content, 'utf8');
}

// ---------------------------------------------------------------------------
// Main indexer run
// ---------------------------------------------------------------------------
async function runMemoryIndexer() {
    console.log(`[MemoryIndexer] Starting at ${new Date().toISOString()}`);

    const clients = await dbAll(
        `SELECT * FROM clients WHERE status IN ('active', 'pending-data')`
    );

    if (clients.length === 0) {
        console.log('[MemoryIndexer] No active clients, skipping.');
        return { indexed: 0 };
    }

    let indexed = 0;
    const summaryLines = [];

    for (const client of clients) {
        try {
            const slug = slugDomain(client.domain);
            const ragDir = path.join(MEMORY_CLIENTS_DIR, `${slug}_rag`);
            ensureDir(ragDir);

            // 1. Performance snapshot
            const snapshot = await buildPerformanceSnapshot(client);
            const snapPath = writeRagFile(ragDir, 'performance_snapshot.md', snapshot);

            // 2. Published articles index
            const artMd = await buildPublishedArticles(client);
            if (artMd) {
                writeRagFile(ragDir, 'published_articles.md', artMd);
            }

            // 3. Update _profile.md
            const kwStats = await dbGet(
                `SELECT COUNT(*) total,
                        SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending,
                        SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) published
                 FROM keywords WHERE client_id = ?`,
                [client.client_id]
            );
            await updateClientProfile(client, kwStats);

            // 3b. Refresh website context snapshot (max 1x / 24h per client)
            let webContextStatus = 'skipped';
            try {
                const webRefresh = await runOnboardingWebContextWorker(client.client_id, client.domain, {
                    runType: 'refresh',
                    maxPages: 5,
                    minIntervalHours: 24,
                });
                if (webRefresh.success && !webRefresh.skipped) {
                    webContextStatus = `refreshed(${webRefresh.pagesSaved || 0} pages)`;
                } else if (webRefresh.success && webRefresh.skipped) {
                    webContextStatus = 'fresh-skip';
                } else {
                    webContextStatus = 'refresh-failed';
                }
            } catch (webErr) {
                webContextStatus = 'refresh-failed';
                console.warn(`[MemoryIndexer] web context refresh failed for ${client.domain}: ${webErr.message}`);
            }

            // 4. Strategy history (from strategy-logger)
            try {
                await syncStrategyMemory(client.client_id);
            } catch (stratErr) {
                console.warn(`[MemoryIndexer] strategy_history sync skipped for ${client.domain}: ${stratErr.message}`);
            }

            indexed++;
            summaryLines.push(
                `✅ ${client.domain}: snapshot updated, published=${kwStats?.published || 0}/${kwStats?.total || 0} keywords, webContext=${webContextStatus}`
            );
            console.log(`[MemoryIndexer] ✅ ${client.domain} indexed → ${snapPath}`);
            appendDailyLog(`MEMORY INDEX - ${client.domain}`,
                `published=${kwStats?.published || 0}, pending=${kwStats?.pending || 0}, rag_dir=${ragDir}, web_context=${webContextStatus}`);

        } catch (err) {
            console.error(`[MemoryIndexer] ❌ ${client.domain}: ${err.message}`);
            summaryLines.push(`❌ ${client.domain}: ${err.message}`);
        }
    }

    console.log(`[MemoryIndexer] Done. Indexed ${indexed}/${clients.length} clients.`);
    return { indexed, total: clients.length, summary: summaryLines };
}

module.exports = { runMemoryIndexer };

if (require.main === module) {
    runMemoryIndexer()
        .then(r => {
            console.log('[MemoryIndexer] Result:', JSON.stringify(r, null, 2));
            process.exit(0);
        })
        .catch(e => {
            console.error('[MemoryIndexer] Fatal:', e.message);
            process.exit(1);
        });
}
