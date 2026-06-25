#!/usr/bin/env node
/**
 * agency-division-sync.js
 * Hourly memory sync — updates division memory files automatically
 * 
 * Runs: Every hour via cron (0 * * * *)
 * Purpose: Keep division memories fresh without manual intervention
 * 
 * Division coverage:
 * - Paid Ads (google-ads)
 * - SEO/Content/Backlink
 * - Meta Ads
 * - Analytics
 * - Outbound
 * - AI Learning
 * - System/CNS
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const WORKSPACE = '/root/.openclaw/workspace';
const MEMORY_DIR = path.join(WORKSPACE, 'memory');
const MEMORY_CLIENTS = path.join(MEMORY_DIR, 'clients');
const MEMORY_DIVISIONS = path.join(WORKSPACE, 'memory', 'divisions');
const HOT_DIR = '/root/memory-tiering/HOT';
const SELF_EVOLVING = '/root/self-evolving';

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function log(msg) {
    console.log(`[DivisionSync ${new Date().toISOString()}] ${msg}`);
}

function query(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function queryOne(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row || null);
        });
    });
}

// ─── PAID ADS DIVISION ─────────────────────────────────────
async function syncPaidAds() {
    const clients = await query(`
        SELECT c.client_id, c.nama, c.domain,
            ROUND((julianday('now') - julianday(MAX(a.timestamp))) * 24, 2) as hours_stale
        FROM clients c
        LEFT JOIN ads_snapshots a ON a.client_id = c.client_id
        WHERE c.status = 'active' AND c.google_ads_customer_id IS NOT NULL
        GROUP BY c.client_id
    `);

    const workers = await query(`
        SELECT worker_name, status, last_run, consecutive_failures
        FROM worker_status
        WHERE worker_name IN ('ads-monitor','google-ads-winning-engine','ads-performance-controller','budget-pacing','queue-processor')
    `);

    const alerts = await query(`
        SELECT COUNT(*) as cnt FROM cns_alerts WHERE resolved_at IS NULL AND level IN ('error','warning')
    `);

    const pending = await queryOne(`SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE approval_status='pending'`);

    const content = `# Paid Ads Division Memory
Updated: ${new Date().toISOString()}

## Client Ads Freshness
| Client | Hours Stale | Status |
|--------|------------|--------|
${clients.map(c => {
    let status = '✅ FRESH';
    if (c.hours_stale === null) { status = '🔴 NO DATA'; c.hours_stale = 999; }
    else if (c.hours_stale > 24) status = '🟡 STALE';
    else if (c.hours_stale > 48) status = '🔴 CRITICAL';
    return `| ${c.nama} | ${c.hours_stale}h | ${status} |`;
}).join('\n')}

## Key Workers
${workers.map(w => `- ${w.worker_name}: ${w.status} (last: ${w.last_run ? new Date(w.last_run).toISOString() : 'never'}, failures: ${w.consecutive_failures})`).join('\n')}

## Active Alerts: ${alerts[0]?.cnt || 0}
## Queue Pending: ${pending?.cnt || 0}
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'ads-division.md');
    fs.writeFileSync(filePath, content);
    log(`Paid Ads synced: ${clients.length} clients, ${workers.length} workers`);
}

// ─── SEO/CONTENT/BACKLINK DIVISION ─────────────────────────────────────
async function syncSEODivision() {
    const keywords = await query(`
        SELECT c.client_id, c.nama, k.status, COUNT(*) as cnt
        FROM clients c
        LEFT JOIN keywords k ON k.client_id = c.client_id
        WHERE c.status = 'active'
        GROUP BY c.client_id, k.status
    `);

    const articles = await query(`
        SELECT COUNT(*) as total,
            SUM(CASE WHEN published_at IS NOT NULL THEN 1 ELSE 0 END) as published,
            SUM(CASE WHEN published_at IS NULL AND created_at > datetime('now', '-2 days') THEN 1 ELSE 0 END) as pending
        FROM article_publications WHERE client_id IN (SELECT client_id FROM clients WHERE status='active')
    `);

    const gscData = await query(`
        SELECT c.client_id, c.nama,
            ROUND((julianday('now') - julianday(MAX(gsc.timestamp))) * 24, 2) as hours_stale
        FROM clients c
        LEFT JOIN gsc_snapshots gsc ON gsc.client_id = c.client_id
        WHERE c.status = 'active'
        GROUP BY c.client_id
    `);

    const workers = await query(`
        SELECT worker_name, status, last_run, consecutive_failures
        FROM worker_status
        WHERE worker_name IN ('seo-writer','gsc-indexer','backlink-processor','seo-competitor')
    `);

    const content = `# SEO Division Memory
Updated: ${new Date().toISOString()}

## Keyword Status
${keywords.length > 0 ? keywords.map(k => `- ${k.nama}: ${k.status}=${k.cnt}`).join('\n') : 'No data'}

## Articles
- Total: ${articles[0]?.total || 0}
- Published: ${articles[0]?.published || 0}
- Pending (last 2d): ${articles[0]?.pending || 0}

## GSC Freshness
${gscData.map(g => `| ${g.nama} | ${g.hours_stale ? g.hours_stale + 'h' : 'no data'} stale |`).join('\n') || 'No data'}

## Workers
${workers.map(w => `- ${w.worker_name}: ${w.status} (last: ${w.last_run ? new Date(w.last_run).toISOString() : 'never'})`).join('\n')}
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'seo-division.md');
    fs.writeFileSync(filePath, content);
    log(`SEO synced: ${keywords.length} keyword groups`);
}

// ─── ANALYTICS DIVISION ─────────────────────────────────────
async function syncAnalytics() {
    const ga4Clients = await query(`
        SELECT c.client_id, c.nama,
            ROUND((julianday('now') - julianday(MAX(a.recorded_at))) * 24, 2) as hours_stale
        FROM clients c
        LEFT JOIN analytics_metrics a ON a.client_id = c.client_id
        WHERE c.status = 'active' AND a.property_id IS NOT NULL
        GROUP BY c.client_id
    `);

    const workers = await query(`
        SELECT worker_name, status, last_run
        FROM worker_status
        WHERE worker_name IN ('analytics-daily','analytics-morning','analytics-funnel','hourly-metrics-collector')
    `);

    const funnel = await queryOne(`SELECT COUNT(*) as cnt FROM conversion_funnel_snapshots WHERE date(audit_date) = date('now')`);

    const content = `# Analytics Division Memory
Updated: ${new Date().toISOString()}

## GA4 Freshness
| Client | Hours Stale |
|--------|------------|
${ga4Clients.map(g => {
    let status = '✅';
    if (!g.hours_stale) status = '🔴 no data';
    else if (g.hours_stale > 24) status = '🟡';
    else if (g.hours_stale > 48) status = '🔴';
    return `| ${g.nama} | ${g.hours_stale ? g.hours_stale + 'h' : 'no data'} ${status} |`;
}).join('\n')}

## Workers: ${workers.length} tracked
${workers.map(w => `- ${w.worker_name}: ${w.status} (${w.last_run ? new Date(w.last_run).toISOString() : 'never'})`).join('\n')}

## Funnel Today: ${funnel?.cnt || 0} entries
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'analytics-division.md');
    fs.writeFileSync(filePath, content);
    log(`Analytics synced: ${ga4Clients.length} GA4 clients`);
}

// ─── OUTBOUND DIVISION ─────────────────────────────────────
async function syncOutbound() {
    const prospects = await query(`SELECT COUNT(*) as cnt, SUM(score_hot) as hot FROM prospect_database`);
    const campaigns = await query(`SELECT COUNT(*) as cnt, SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) as active FROM outbound_campaigns`);
    const events = await queryOne(`SELECT COUNT(*) as cnt FROM outbound_campaign_events WHERE date(created_at) = date('now')`);

    const workers = await query(`
        SELECT worker_name, status, last_run
        FROM worker_status
        WHERE worker_name LIKE 'outbound%'
    `);

    const content = `# Outbound Division Memory
Updated: ${new Date().toISOString()}

## Prospect Pool
- Total: ${prospects[0]?.cnt || 0}
- Hot score: ${prospects[0]?.hot || 0}

## Campaigns
- Total: ${campaigns[0]?.cnt || 0}
- Active: ${campaigns[0]?.active || 0}

## Today's Events: ${events?.cnt || 0}

## Workers
${workers.map(w => `- ${w.worker_name}: ${w.status} (${w.last_run ? new Date(w.last_run).toISOString() : 'never'})`).join('\n')}
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'outbound-division.md');
    fs.writeFileSync(filePath, content);
    log(`Outbound synced: ${prospects[0]?.cnt || 0} prospects, ${campaigns[0]?.active || 0} active campaigns`);
}

// ─── META ADS DIVISION ─────────────────────────────────────
async function syncMetaAds() {
    const workers = await query(`
        SELECT worker_name, status, last_run
        FROM worker_status
        WHERE worker_name IN ('meta-ads-monitor','meta-daily-report','meta-campaign-audit')
    `);

    const snapshots = await queryOne(`SELECT COUNT(*) as cnt, MAX(created_at) as latest FROM meta_ads_snapshots`);

    const content = `# Meta Ads Division Memory
Updated: ${new Date().toISOString()}

## Snapshots
- Total: ${snapshots?.cnt || 0}
- Latest: ${snapshots?.latest || 'never'}

## Workers
${workers.map(w => `- ${w.worker_name}: ${w.status} (${w.last_run ? new Date(w.last_run).toISOString() : 'never'})`).join('\n')}
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'meta-ads-division.md');
    fs.writeFileSync(filePath, content);
    log(`Meta Ads synced: ${snapshots?.cnt || 0} snapshots`);
}

// ─── AI LEARNING DIVISION ─────────────────────────────────────
async function syncAILearning() {
    const patterns = await query(`SELECT COUNT(*) as cnt FROM playbook_bank WHERE status='winning'`);
    const experiments = await queryOne(`SELECT COUNT(*) as cnt FROM ai_learning_jobs WHERE date(created_at) = date('now')`);

    const workers = await query(`
        SELECT worker_name, status, last_run
        FROM worker_status
        WHERE worker_name IN ('ai-learning-daily','ai-learning-engine','strategy-log-sync')
    `);

    const content = `# AI Learning Division Memory
Updated: ${new Date().toISOString()}

## Playbook Bank
- Winning patterns: ${patterns[0]?.cnt || 0}

## Today's Learning Events: ${experiments?.cnt || 0}

## Workers
${workers.map(w => `- ${w.worker_name}: ${w.status} (${w.last_run ? new Date(w.last_run).toISOString() : 'never'})`).join('\n')}
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'ai-learning-division.md');
    fs.writeFileSync(filePath, content);
    log(`AI Learning synced: ${patterns[0]?.cnt || 0} winning patterns`);
}

// ─── SYSTEM/CNS DIVISION ─────────────────────────────────────
async function syncSystemCNS() {
    const criticalWorkers = await query(`
        SELECT worker_name, status, last_run, consecutive_failures
        FROM worker_status
        WHERE worker_name IN ('openclaw-controller','cns-watcher','memory-indexer','queue-processor','watchdog-monitor')
        OR status IN ('error','critical')
        ORDER BY consecutive_failures DESC
    `);

    const alerts = await query(`SELECT COUNT(*) as cnt FROM cns_alerts WHERE resolved_at IS NULL AND level IN ('error','warning')`);
    const heartbeatData = (() => {
        try {
            return JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'logs', 'cron-heartbeats.json'), 'utf8'));
        } catch { return {}; }
    })();

    const staleHeartbeats = Object.entries(heartbeatData)
        .filter(([name, hb]) => {
            if (!hb.lastRun || hb.status === 'unknown') return false;
            const ageMin = (Date.now() - new Date(hb.lastRun).getTime()) / 60000;
            return ageMin > (name === 'cns-watcher' ? 20 : name === 'dashboard' ? 20 : name === 'queue-processor' ? 30 : 180);
        })
        .map(([name, hb]) => `${name}(${Math.round((Date.now() - new Date(hb.lastRun).getTime()) / 60000)}m)`);

    const content = `# System/CNS Division Memory
Updated: ${new Date().toISOString()}

## Critical Workers
${criticalWorkers.length > 0 ? criticalWorkers.map(w => {
    let icon = '✅';
    if (w.consecutive_failures > 0) icon = '⚠️';
    if (w.status === 'error' || w.status === 'critical') icon = '🔴';
    return `- ${icon} ${w.worker_name}: ${w.status} (last: ${w.last_run ? new Date(w.last_run).toISOString() : 'never'}, failures: ${w.consecutive_failures})`;
}).join('\n') : 'All healthy'}

## Active Alerts: ${alerts[0]?.cnt || 0}

## Stale Heartbeats: ${staleHeartbeats.length > 0 ? staleHeartbeats.join(', ') : 'none'}
`;

    const filePath = path.join(MEMORY_DIVISIONS, 'system-cns-division.md');
    fs.writeFileSync(filePath, content);
    log(`System/CNS synced: ${criticalWorkers.length} critical, ${alerts[0]?.cnt || 0} alerts`);
}

// ─── HOT ISSUE DETECTION ─────────────────────────────────────
async function detectHotIssues() {
    const issues = [];

    // Check ads freshness
    const staleAds = await query(`
        SELECT c.nama, ROUND((julianday('now') - julianday(MAX(a.timestamp))) * 24, 1) as hours
        FROM clients c
        LEFT JOIN ads_snapshots a ON a.client_id = c.client_id
        WHERE c.status = 'active' AND c.google_ads_customer_id IS NOT NULL
        GROUP BY c.client_id
        HAVING hours > 24 OR hours IS NULL
    `);
    if (staleAds.length > 0) {
        issues.push({ division: 'paid-ads', type: 'stale-data', detail: staleAds.map(s => `${s.nama}(${s.hours}h)`).join(', ') });
    }

    // Check worker failures
    const failingWorkers = await query(`SELECT worker_name, consecutive_failures FROM worker_status WHERE consecutive_failures > 0`);
    if (failingWorkers.length > 0) {
        issues.push({ division: 'system', type: 'worker-failures', detail: failingWorkers.map(w => `${w.worker_name}(${w.consecutive_failures})`).join(', ') });
    }

    // Check pending queue
    const pending = await queryOne(`SELECT COUNT(*) as cnt FROM strategy_action_queue WHERE approval_status='pending' HAVING cnt > 10`);
    if (pending?.cnt > 10) {
        issues.push({ division: 'queue', type: 'backlog', detail: `${pending.cnt} pending items` });
    }

    if (issues.length > 0) {
        const hotContent = `# HOT Issues (Auto-Detected)
Updated: ${new Date().toISOString()}

${issues.map(i => `## ${i.division.toUpperCase()} — ${i.type}
${i.detail}
`).join('\n')}

---
Auto-generated by agency-division-sync.js
`;
        fs.writeFileSync(path.join(HOT_DIR, 'auto-detected-issues.md'), hotContent);
        log(`⚠️ HOT issues detected: ${issues.length}`);
    } else {
        const hotFile = path.join(HOT_DIR, 'auto-detected-issues.md');
        if (fs.existsSync(hotFile)) fs.unlinkSync(hotFile);
    }

    return issues;
}

// ─── MAIN SYNC ─────────────────────────────────────
async function main() {
    log('Starting hourly division sync...');
    const start = Date.now();

    await syncPaidAds();
    await syncSEODivision();
    await syncAnalytics();
    await syncOutbound();
    await syncMetaAds();
    await syncAILearning();
    await syncSystemCNS();

    const hotIssues = await detectHotIssues();

    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    log(`Division sync complete in ${elapsed}s. ${hotIssues.length} issues detected.`);

    // Update worker status
    try {
        db.run(`INSERT OR REPLACE INTO worker_status (worker_name, status, last_run, last_success)
                VALUES ('division-sync-hourly', 'success', datetime('now'), datetime('now'))`);
    } catch(e) { /* ignore */ }

    db.close();
}

main().catch(e => {
    console.error(`[DivisionSync] ERROR: ${e.message}`);
    process.exit(1);
});