// scripts/competitor-intelligence.js — P8: Competitor & Market Intelligence
// 8.1 Competitor tracker, 8.2 Schema, 8.4 Niche intelligence, 8.5 Competitive alerts
'use strict';

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function dbAll(sql, params = []) { return new Promise((r, j) => db.all(sql, params, (e, rows) => e ? j(e) : r(rows || []))); }
function dbRun(sql, params = []) { return new Promise((r, j) => db.run(sql, params, function(e) { e ? j(e) : r(this); })); }
function dbGet(sql, params = []) { return new Promise((r, j) => db.get(sql, params, (e, row) => e ? j(e) : r(row))); }

// ═══════════════════════════════════════════════════════════════════════════════
// 8.2 — COMPETITOR SCHEMA (extend existing competitor_snapshots + new tables)
// ═══════════════════════════════════════════════════════════════════════════════

async function ensureCompetitorSchema() {
    // Competitors registry — manually tracked per client
    await dbRun(`CREATE TABLE IF NOT EXISTS competitor_registry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        competitor_domain TEXT NOT NULL,
        competitor_name TEXT,
        notes TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, competitor_domain),
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Competitor metrics — daily tracked
    await dbRun(`CREATE TABLE IF NOT EXISTS competitor_metrics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        competitor_domain TEXT NOT NULL,
        metric_date DATE NOT NULL,
        keyword_overlap INTEGER DEFAULT 0,
        avg_our_position REAL DEFAULT 0,
        avg_comp_position REAL DEFAULT 0,
        keywords_we_win INTEGER DEFAULT 0,
        keywords_they_win INTEGER DEFAULT 0,
        gap_score_total REAL DEFAULT 0,
        our_total_clicks INTEGER DEFAULT 0,
        our_total_impressions INTEGER DEFAULT 0,
        opportunity_score REAL DEFAULT 0,
        raw_keywords TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, competitor_domain, metric_date)
    )`);

    // Competitive alerts log
    await dbRun(`CREATE TABLE IF NOT EXISTS competitive_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        alert_type TEXT NOT NULL,
        severity TEXT DEFAULT 'info',
        competitor_domain TEXT,
        title TEXT NOT NULL,
        detail TEXT,
        metric_before REAL,
        metric_after REAL,
        delta_pct REAL,
        is_read INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await dbRun(`CREATE INDEX IF NOT EXISTS idx_competitive_alerts_client ON competitive_alerts(client_id, created_at DESC)`);
    await dbRun(`CREATE INDEX IF NOT EXISTS idx_competitive_alerts_unread ON competitive_alerts(is_read, created_at DESC)`);

    // Niche benchmarks
    await dbRun(`CREATE TABLE IF NOT EXISTS niche_benchmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        niche TEXT NOT NULL,
        metric_name TEXT NOT NULL,
        avg_value REAL,
        p25_value REAL,
        p75_value REAL,
        sample_size INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(niche, metric_name)
    )`);

    console.log('[P8] Competitor intelligence schema ready');
}

// ═══════════════════════════════════════════════════════════════════════════════
// 8.1 — COMPETITOR TRACKER CRON
// Runs daily: compare our keyword positions against competitor positions
// ═══════════════════════════════════════════════════════════════════════════════

async function runCompetitorTracker() {
    console.log('[P8] Running competitor tracker...');
    await ensureCompetitorSchema();

    const clients = await dbAll(`
        SELECT c.client_id, c.nama, c.domain
        FROM clients c WHERE c.status = 'active'
    `);
    if (!clients.length) return { status: 'no_clients', tracked: 0, alerts: 0 };

    let totalTracked = 0, totalAlerts = 0;
    const today = new Date().toISOString().split('T')[0];

    for (const client of clients) {
        try {
            // Get registered competitors
            const competitors = await dbAll(
                `SELECT competitor_domain, competitor_name FROM competitor_registry
                 WHERE client_id = ? AND is_active = 1`, [client.client_id]
            );

            // Auto-discover competitors from existing competitor_snapshots + GSC data
            if (competitors.length === 0) {
                const discovered = await autoDiscoverCompetitors(client.client_id, client.domain);
                competitors.push(...discovered);
            }

            // Get our current keyword data
            const ourKeywords = await dbAll(`
                SELECT keyword, gsc_position, gsc_clicks_30d, gsc_impressions_30d
                FROM keywords WHERE client_id = ? AND gsc_position IS NOT NULL AND gsc_position > 0
                ORDER BY gsc_clicks_30d DESC LIMIT 50
            `, [client.client_id]);

            if (ourKeywords.length === 0) continue;

            // For each competitor, compute overlap and gap
            for (const comp of competitors) {
                const prev = await dbGet(`
                    SELECT * FROM competitor_metrics
                    WHERE client_id = ? AND competitor_domain = ?
                    ORDER BY metric_date DESC LIMIT 1
                `, [client.client_id, comp.competitor_domain]);

                // Build metrics from our keyword data relative to competitor
                // Since we don't have actual competitor position data,
                // we approximate: gap_score from competitor_snapshots, or
                // use our position as proxy (lower = we're winning)
                const snapshots = await dbAll(`
                    SELECT keyword, our_position, competitor_position, gap_score, our_clicks, our_impressions
                    FROM competitor_snapshots
                    WHERE client_id = ? AND competitor_domain = ?
                    ORDER BY audit_date DESC LIMIT 50
                `, [client.client_id, comp.competitor_domain]);

                // Merge with keyword data
                const kwMap = new Map(ourKeywords.map(k => [k.keyword, k]));
                let keywordOverlap = 0, weWin = 0, theyWin = 0;
                let ourPosSum = 0, compPosSum = 0, gapTotal = 0;
                let totalClicks = 0, totalImpressions = 0;
                const kwDetails = [];

                // If real competitor snapshots exist, use them
                if (snapshots.length > 0) {
                    for (const s of snapshots) {
                        keywordOverlap++;
                        const ourPos = s.our_position || 100;
                        const compPos = s.competitor_position || 100;
                        ourPosSum += ourPos;
                        compPosSum += compPos;
                        gapTotal += s.gap_score || 0;
                        totalClicks += s.our_clicks || 0;
                        totalImpressions += s.our_impressions || 0;
                        if (ourPos < compPos) weWin++; else if (compPos < ourPos) theyWin++;
                        kwDetails.push({ kw: s.keyword, us: ourPos, them: compPos, gap: s.gap_score });
                    }
                } else {
                    // Use our keywords as baseline, competitor position unknown
                    for (const kw of ourKeywords) {
                        keywordOverlap++;
                        const ourPos = kw.gsc_position || 100;
                        ourPosSum += ourPos;
                        compPosSum += 100; // unknown
                        gapTotal += Math.max(0, ourPos - 3); // gap from top 3
                        totalClicks += kw.gsc_clicks_30d || 0;
                        totalImpressions += kw.gsc_impressions_30d || 0;
                        if (ourPos <= 10) weWin++;
                        kwDetails.push({ kw: kw.keyword, us: ourPos, them: '?', gap: Math.max(0, ourPos - 3) });
                    }
                }

                if (keywordOverlap === 0) continue;

                const avgOurPos = ourPosSum / keywordOverlap;
                const avgCompPos = compPosSum / keywordOverlap;
                // Opportunity: high when they win many and gap is small (we can overtake)
                const opportunityScore = Math.min(100, Math.round(
                    (theyWin / Math.max(1, keywordOverlap)) * 50 +
                    (keywordOverlap / 50) * 30 +
                    (totalClicks > 0 ? 20 : 0)
                ));

                // Upsert daily metrics
                await dbRun(`INSERT INTO competitor_metrics
                    (client_id, competitor_domain, metric_date, keyword_overlap, avg_our_position, avg_comp_position,
                     keywords_we_win, keywords_they_win, gap_score_total, our_total_clicks, our_total_impressions,
                     opportunity_score, raw_keywords)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(client_id, competitor_domain, metric_date)
                    DO UPDATE SET keyword_overlap=excluded.keyword_overlap, avg_our_position=excluded.avg_our_position,
                        avg_comp_position=excluded.avg_comp_position, keywords_we_win=excluded.keywords_we_win,
                        keywords_they_win=excluded.keywords_they_win, gap_score_total=excluded.gap_score_total,
                        our_total_clicks=excluded.our_total_clicks, our_total_impressions=excluded.our_total_impressions,
                        opportunity_score=excluded.opportunity_score, raw_keywords=excluded.raw_keywords`,
                    [client.client_id, comp.competitor_domain, today, keywordOverlap,
                     avgOurPos, avgCompPos, weWin, theyWin, gapTotal, totalClicks, totalImpressions,
                     opportunityScore, JSON.stringify(kwDetails.slice(0, 20))]
                );

                totalTracked++;

                // 8.5 — COMPETITIVE ALERTS: detect significant changes
                if (prev) {
                    const alerts = detectCompetitiveChanges(client, comp, prev, {
                        keywordOverlap, avgOurPos, avgCompPos, weWin, theyWin, gapTotal, opportunityScore
                    });
                    for (const alert of alerts) {
                        await dbRun(`INSERT INTO competitive_alerts
                            (client_id, alert_type, severity, competitor_domain, title, detail,
                             metric_before, metric_after, delta_pct)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                            [client.client_id, alert.type, alert.severity, comp.competitor_domain,
                             alert.title, alert.detail, alert.before, alert.after, alert.deltaPct]
                        );
                        totalAlerts++;
                    }

                    // Send urgent alerts via Telegram
                    const urgentAlerts = alerts.filter(a => a.severity === 'critical' || a.severity === 'urgent');
                    if (urgentAlerts.length > 0) {
                        try {
                            const { sendAlert } = require('./middleware/alert');
                            const summary = urgentAlerts.map(a => `• ${a.title}`).join('\n');
                            await sendAlert(
                                urgentAlerts.some(a => a.severity === 'critical') ? 'CRITICAL' : 'URGENT',
                                'COMPETITOR_ALERT',
                                client.nama,
                                `${urgentAlerts.length} competitive alert(s):\n${summary}`,
                                urgentAlerts.map(a => a.detail).join('\n'),
                                urgentAlerts[0].action || 'Review competitor dashboard',
                                client.client_id
                            );
                        } catch (e) { console.warn('[P8] Alert send failed:', e.message); }
                    }
                }
            }
        } catch (e) {
            console.error(`[P8] Tracker error for ${client.nama}:`, e.message);
        }
    }

    console.log(`[P8] Competitor tracker done: ${totalTracked} tracked, ${totalAlerts} alerts`);
    return { status: 'ok', tracked: totalTracked, alerts: totalAlerts };
}

// ═══════════════════════════════════════════════════════════════════════════════
// 8.5 — CHANGE DETECTION (competitive alerts)
// ═══════════════════════════════════════════════════════════════════════════════

function detectCompetitiveChanges(client, comp, prev, current) {
    const alerts = [];

    // Position change: our avg position worsened by >3 spots
    const posDelta = current.avgOurPos - prev.avg_our_position;
    if (posDelta > 3) {
        alerts.push({
            type: 'POSITION_DROP', severity: posDelta > 8 ? 'critical' : 'urgent',
            title: `Posisi turun ${posDelta.toFixed(1)} spots vs ${comp.competitor_domain}`,
            detail: `Avg posisi: ${prev.avg_our_position.toFixed(1)} → ${current.avgOurPos.toFixed(1)}. Keyword overlap: ${current.keywordOverlap}.`,
            before: prev.avg_our_position, after: current.avgOurPos,
            deltaPct: (posDelta / Math.max(1, prev.avg_our_position)) * 100,
            action: 'Audit konten dan backlink untuk keyword yang turun posisi.'
        });
    }

    // We lost keyword dominance: weWin decreased significantly
    const winDelta = (prev.keywords_we_win || 0) - current.weWin;
    if (winDelta >= 3) {
        alerts.push({
            type: 'KEYWORD_DOMINANCE_LOST', severity: winDelta >= 5 ? 'urgent' : 'warning',
            title: `Kehilangan ${winDelta} keyword dominance vs ${comp.competitor_domain}`,
            detail: `Keywords kita menang: ${prev.keywords_we_win} → ${current.weWin}. They win: ${prev.keywords_they_win} → ${current.theyWin}.`,
            before: prev.keywords_we_win, after: current.weWin,
            deltaPct: (winDelta / Math.max(1, prev.keywords_we_win)) * -100,
            action: 'Cek keyword mana yang lost, buat content refresh strategy.'
        });
    }

    // Gap score increased significantly (we're falling behind)
    const gapDelta = current.gapTotal - (prev.gap_score_total || 0);
    if (gapDelta > 20 && prev.gap_score_total > 0) {
        const pct = (gapDelta / Math.max(1, prev.gap_score_total)) * 100;
        if (pct > 30) {
            alerts.push({
                type: 'GAP_WIDENING', severity: pct > 60 ? 'urgent' : 'warning',
                title: `Gap score naik ${pct.toFixed(0)}% vs ${comp.competitor_domain}`,
                detail: `Gap total: ${prev.gap_score_total.toFixed(0)} → ${current.gapTotal.toFixed(0)}. Tren negatif, perlu tindakan SEO.`,
                before: prev.gap_score_total, after: current.gapTotal, deltaPct: pct,
                action: 'Prioritaskan keyword dengan gap terbesar, audit technical SEO.'
            });
        }
    }

    // Opportunity score change: new opportunity emerged
    const oppDelta = current.opportunityScore - (prev.opportunity_score || 0);
    if (oppDelta > 15) {
        alerts.push({
            type: 'NEW_OPPORTUNITY', severity: 'info',
            title: `Peluang baru (+${oppDelta}pts) vs ${comp.competitor_domain}`,
            detail: `Opportunity score: ${prev.opportunity_score || 0} → ${current.opportunityScore}. Ada celah untuk overtake.`,
            before: prev.opportunity_score, after: current.opportunityScore, deltaPct: oppDelta,
            action: 'Review keyword opportunities, pertimbangkan content sprint.'
        });
    }

    // Click volume drop: our clicks dropped >30%
    if (prev.our_total_clicks > 10) {
        const clickDelta = ((current.totalClicks - prev.our_total_clicks) / prev.our_total_clicks) * 100;
        if (clickDelta < -30) {
            alerts.push({
                type: 'TRAFFIC_DROP', severity: clickDelta < -50 ? 'critical' : 'urgent',
                title: `Traffic turun ${Math.abs(clickDelta).toFixed(0)}% untuk keyword overlap`,
                detail: `Clicks: ${prev.our_total_clicks} → ${current.totalClicks}. Impressions: ${prev.our_total_impressions} → ${current.totalImpressions}.`,
                before: prev.our_total_clicks, after: current.totalClicks, deltaPct: clickDelta,
                action: 'Cek apakah ada perubahan SERP, algorithm update, atau technical issue.'
            });
        }
    }

    return alerts;
}

// ═══════════════════════════════════════════════════════════════════════════════
// AUTO-DISCOVER COMPETITORS
// Infer competitors from competitor_snapshots + the client's own domain
// ═══════════════════════════════════════════════════════════════════════════════

async function autoDiscoverCompetitors(clientId, clientDomain) {
    // Get domains from competitor_snapshots that are NOT '-'
    const domains = await dbAll(`
        SELECT DISTINCT competitor_domain FROM competitor_snapshots
        WHERE client_id = ? AND competitor_domain != '-' AND competitor_domain IS NOT NULL
        LIMIT 10
    `, [clientId]);

    if (domains.length > 0) {
        // Register them
        for (const d of domains) {
            await dbRun(`INSERT OR IGNORE INTO competitor_registry (client_id, competitor_domain, competitor_name, notes)
                VALUES (?, ?, ?, 'auto-discovered')`, [clientId, d.competitor_domain, d.competitor_domain]);
        }
        return domains.map(d => ({ competitor_domain: d.competitor_domain, competitor_name: d.competitor_domain }));
    }

    // If no real competitors, create a "benchmark" entry using our own domain
    // This tracks our own progress over time
    const benchDomain = clientDomain || `benchmark-${clientId}`;
    await dbRun(`INSERT OR IGNORE INTO competitor_registry (client_id, competitor_domain, competitor_name, notes)
        VALUES (?, ?, 'Self-Benchmark', 'Auto: internal baseline tracking')`, [clientId, benchDomain]);

    return [{ competitor_domain: benchDomain, competitor_name: 'Self-Benchmark' }];
}

// ═══════════════════════════════════════════════════════════════════════════════
// 8.4 — NICHE INTELLIGENCE
// Compute niche benchmarks from cross-client data
// ═══════════════════════════════════════════════════════════════════════════════

async function computeNicheBenchmarks() {
    console.log('[P8] Computing niche benchmarks...');
    await ensureCompetitorSchema();

    // Group clients by niche (from client_objectives or services)
    const clients = await dbAll(`
        SELECT c.client_id, c.nama, c.domain,
               c.layanan as niche
        FROM clients c
        WHERE c.status = 'active'
    `);

    const nicheData = {};
    for (const client of clients) {
        const niche = client.niche || 'general';
        if (!nicheData[niche]) nicheData[niche] = [];

        // Get latest ads performance
        const ads = await dbGet(`
            SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
                   COALESCE(SUM(impressions), 0) as impr, COALESCE(SUM(conversions), 0) as conv
            FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-30 day')
        `, [client.client_id]);

        // Get latest keyword performance
        const seo = await dbGet(`
            SELECT AVG(gsc_position) as avg_pos, SUM(gsc_clicks_30d) as clicks,
                   SUM(gsc_impressions_30d) as impr, COUNT(*) as kw_count
            FROM keywords WHERE client_id = ? AND gsc_position IS NOT NULL AND gsc_position > 0
        `, [client.client_id]);

        // Get latest strategy confidence
        const strat = await dbGet(`
            SELECT confidence_score FROM client_strategy_snapshots
            WHERE client_id = ? ORDER BY created_at DESC LIMIT 1
        `, [client.client_id]);

        nicheData[niche].push({
            clientId: client.client_id,
            cpa: ads && ads.conv > 0 ? ads.spend / ads.conv : null,
            ctr: ads && ads.impr > 0 ? (ads.clicks / ads.impr) * 100 : null,
            roas: ads && ads.spend > 0 ? (ads.conv * 100000) / ads.spend : null, // assume 100k conv value
            avgPosition: seo?.avg_pos || null,
            organicClicks: seo?.clicks || 0,
            keywordCount: seo?.kw_count || 0,
            confidence: strat?.confidence_score || null,
            adSpend: ads?.spend || 0,
        });
    }

    // Calculate benchmarks per niche
    for (const [niche, data] of Object.entries(nicheData)) {
        const metrics = {
            cpa: data.map(d => d.cpa).filter(v => v !== null && v > 0),
            ctr: data.map(d => d.ctr).filter(v => v !== null && v > 0),
            roas: data.map(d => d.roas).filter(v => v !== null && v > 0),
            avg_position: data.map(d => d.avgPosition).filter(v => v !== null),
            organic_clicks: data.map(d => d.organicClicks).filter(v => v > 0),
            keyword_count: data.map(d => d.keywordCount).filter(v => v > 0),
            confidence: data.map(d => d.confidence).filter(v => v !== null),
            ad_spend_30d: data.map(d => d.adSpend).filter(v => v > 0),
        };

        for (const [metric, values] of Object.entries(metrics)) {
            if (values.length === 0) continue;
            const sorted = [...values].sort((a, b) => a - b);
            const avg = sorted.reduce((s, v) => s + v, 0) / sorted.length;
            const p25 = sorted[Math.floor(sorted.length * 0.25)] || sorted[0];
            const p75 = sorted[Math.floor(sorted.length * 0.75)] || sorted[sorted.length - 1];

            await dbRun(`INSERT INTO niche_benchmarks (niche, metric_name, avg_value, p25_value, p75_value, sample_size)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(niche, metric_name) DO UPDATE SET
                    avg_value=excluded.avg_value, p25_value=excluded.p25_value,
                    p75_value=excluded.p75_value, sample_size=excluded.sample_size,
                    updated_at=CURRENT_TIMESTAMP`,
                [niche, metric, avg, p25, p75, values.length]
            );
        }
    }

    const totalNiches = Object.keys(nicheData).length;
    console.log(`[P8] Niche benchmarks done: ${totalNiches} niches`);
    return { status: 'ok', niches: totalNiches };
}

// ═══════════════════════════════════════════════════════════════════════════════
// GETTERS (used by API routes)
// ═══════════════════════════════════════════════════════════════════════════════

async function getCompetitorOverview(clientId) {
    const competitors = await dbAll(`
        SELECT cr.competitor_domain, cr.competitor_name, cr.is_active,
               cm.keyword_overlap, cm.avg_our_position, cm.avg_comp_position,
               cm.keywords_we_win, cm.keywords_they_win, cm.gap_score_total,
               cm.our_total_clicks, cm.our_total_impressions, cm.opportunity_score,
               cm.metric_date
        FROM competitor_registry cr
        LEFT JOIN competitor_metrics cm ON cr.client_id = cm.client_id
            AND cr.competitor_domain = cm.competitor_domain
            AND cm.metric_date = (SELECT MAX(metric_date) FROM competitor_metrics
                                  WHERE client_id = cr.client_id AND competitor_domain = cr.competitor_domain)
        WHERE cr.client_id = ?
        ORDER BY cm.opportunity_score DESC NULLS LAST
    `, [clientId]);

    return competitors;
}

async function getCompetitorTrends(clientId, competitorDomain, days = 30) {
    return dbAll(`
        SELECT metric_date, keyword_overlap, avg_our_position, avg_comp_position,
               keywords_we_win, keywords_they_win, gap_score_total,
               our_total_clicks, our_total_impressions, opportunity_score
        FROM competitor_metrics
        WHERE client_id = ? AND competitor_domain = ?
          AND metric_date >= date('now', '-' || ? || ' day')
        ORDER BY metric_date
    `, [clientId, competitorDomain, days]);
}

async function getCompetitiveAlerts(clientId, options = {}) {
    const limit = Math.min(Number(options.limit) || 50, 200);
    const unreadOnly = options.unread_only === 'true' || options.unread_only === true;

    let sql = `SELECT ca.*, c.nama as client_name FROM competitive_alerts ca
               LEFT JOIN clients c ON ca.client_id = c.client_id`;
    const params = [];

    const conditions = [];
    if (clientId) { conditions.push('ca.client_id = ?'); params.push(clientId); }
    if (unreadOnly) { conditions.push('ca.is_read = 0'); }
    if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');

    sql += ' ORDER BY ca.created_at DESC LIMIT ?';
    params.push(limit);

    const alerts = await dbAll(sql, params);
    const unreadCount = await dbGet(
        `SELECT COUNT(*) as c FROM competitive_alerts WHERE is_read = 0${clientId ? ' AND client_id = ?' : ''}`,
        clientId ? [clientId] : []
    );

    return { alerts, unreadCount: unreadCount?.c || 0 };
}

async function markAlertRead(alertId) {
    return dbRun(`UPDATE competitive_alerts SET is_read = 1 WHERE id = ?`, [alertId]);
}

async function markAllAlertsRead(clientId) {
    if (clientId) {
        return dbRun(`UPDATE competitive_alerts SET is_read = 1 WHERE client_id = ? AND is_read = 0`, [clientId]);
    }
    return dbRun(`UPDATE competitive_alerts SET is_read = 1 WHERE is_read = 0`);
}

async function getNicheBenchmarks(niche) {
    if (niche) {
        return dbAll(`SELECT * FROM niche_benchmarks WHERE niche = ? ORDER BY metric_name`, [niche]);
    }
    return dbAll(`SELECT * FROM niche_benchmarks ORDER BY niche, metric_name`);
}

async function getNicheComparison(clientId) {
    // Get client's niche
    const obj = await dbGet(`SELECT layanan FROM clients WHERE client_id = ?`, [clientId]);
    const niche = obj?.layanan || 'general';

    // Get benchmarks for this niche
    const benchmarks = await dbAll(`SELECT * FROM niche_benchmarks WHERE niche = ?`, [niche]);

    // Get client's current metrics
    const ads = await dbGet(`
        SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
               COALESCE(SUM(impressions), 0) as impr, COALESCE(SUM(conversions), 0) as conv
        FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-30 day')
    `, [clientId]);

    const seo = await dbGet(`
        SELECT AVG(gsc_position) as avg_pos, SUM(gsc_clicks_30d) as clicks,
               COUNT(*) as kw_count
        FROM keywords WHERE client_id = ? AND gsc_position IS NOT NULL AND gsc_position > 0
    `, [clientId]);

    const clientMetrics = {
        cpa: ads && ads.conv > 0 ? ads.spend / ads.conv : null,
        ctr: ads && ads.impr > 0 ? (ads.clicks / ads.impr) * 100 : null,
        roas: ads && ads.spend > 0 ? (ads.conv * 100000) / ads.spend : null,
        avg_position: seo?.avg_pos || null,
        organic_clicks: seo?.clicks || 0,
        keyword_count: seo?.kw_count || 0,
        ad_spend_30d: ads?.spend || 0,
    };

    // Compare client vs niche benchmarks
    const comparison = {};
    const benchMap = {};
    for (const b of benchmarks) benchMap[b.metric_name] = b;

    for (const [metric, value] of Object.entries(clientMetrics)) {
        const bench = benchMap[metric];
        if (!bench || value === null) {
            comparison[metric] = { value, benchmark: bench || null, rating: 'no_data' };
            continue;
        }
        // For position: lower is better. For others: higher is better.
        const isLowerBetter = metric === 'cpa' || metric === 'avg_position';
        let rating;
        if (isLowerBetter) {
            rating = value <= bench.p25_value ? 'excellent' : value <= bench.avg_value ? 'good' : value <= bench.p75_value ? 'average' : 'below';
        } else {
            rating = value >= bench.p75_value ? 'excellent' : value >= bench.avg_value ? 'good' : value >= bench.p25_value ? 'average' : 'below';
        }
        comparison[metric] = { value, benchmark: bench, rating };
    }

    return { niche, clientMetrics, benchmarks, comparison };
}

async function addCompetitor(clientId, domain, name, notes) {
    const cleaned = String(domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    await ensureCompetitorSchema();
    return dbRun(`INSERT OR IGNORE INTO competitor_registry (client_id, competitor_domain, competitor_name, notes)
        VALUES (?, ?, ?, ?)`, [clientId, cleaned, name || cleaned, notes || '']);
}

async function removeCompetitor(clientId, domain) {
    return dbRun(`UPDATE competitor_registry SET is_active = 0
        WHERE client_id = ? AND competitor_domain = ?`, [clientId, domain]);
}

// Full cron runner (8.1 tracker + 8.4 niche + 8.5 alerts in one)
async function runCompetitorIntelligence() {
    const tracker = await runCompetitorTracker();
    const niche = await computeNicheBenchmarks();
    return { tracker, niche };
}

module.exports = {
    ensureCompetitorSchema,
    runCompetitorTracker,
    runCompetitorIntelligence,
    computeNicheBenchmarks,
    getCompetitorOverview,
    getCompetitorTrends,
    getCompetitiveAlerts,
    markAlertRead,
    markAllAlertsRead,
    getNicheBenchmarks,
    getNicheComparison,
    addCompetitor,
    removeCompetitor,
};
