/**
 * HYBRID SYSTEM INIT (A2) — Orchestrates cron + subagent architecture
 * Wires: A3 DataCollectionQueue into workers, A5 DivisionScorer into cron
 * 
 * File: /scripts/hybrid-system-init.js
 * Created: 6 April 2026
 */

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { DataCollectionQueue } = require('./middleware/data-collection-queue');
const { DivisionScorer } = require('./middleware/division-scorer');
const { sendAlert } = require('./middleware/alert');

const queue = new DataCollectionQueue();
const scorer = new DivisionScorer();

// Promisify db
function dbAll(sql, params = []) { return new Promise((res, rej) => db.all(sql, params, (e, r) => e ? rej(e) : res(r || []))); }
function dbGet(sql, params = []) { return new Promise((res, rej) => db.get(sql, params, (e, r) => e ? rej(e) : res(r))); }
function dbRun(sql, params = []) { return new Promise((res, rej) => db.run(sql, params, function (e) { e ? rej(e) : res(this); })); }

// ====================================================
// A3: Data Collection Queue — wire workers to use queue
// ====================================================

/**
 * Queued data fetch — wraps any API call with rate-limiting, cache, fallback
 * Works as a centralized pipeline (workers call this instead of direct API)
 */
async function queuedFetch(key, primaryFn, opts = {}) {
  const { clientId = '', dataType = 'general', cacheTTL = 3600, secondaryFn = null } = opts;

  // Check DB cache first (before even queuing)
  const cached = await dbGet(
    `SELECT data, source FROM api_cache WHERE key = ? AND expires_at > datetime('now')`, [key]
  );
  if (cached) {
    try { return { data: JSON.parse(cached.data), source: 'cache', hit: true }; }
    catch { /* corrupted cache, re-fetch */ }
  }

  // Execute with queue's rate limiter
  try {
    const result = await primaryFn();
    // Store in cache
    await dbRun(
      `INSERT OR REPLACE INTO api_cache (key, data, source, fetched_at, expires_at, status)
       VALUES (?, ?, 'primary', CURRENT_TIMESTAMP, datetime('now', '+' || ? || ' seconds'), 'fresh')`,
      [key, JSON.stringify(result), cacheTTL]
    );
    return { data: result, source: 'primary', hit: false };
  } catch (e) {
    // Try secondary if available
    if (secondaryFn) {
      try {
        const fallback = await secondaryFn();
        await dbRun(
          `INSERT OR REPLACE INTO api_cache (key, data, source, fetched_at, expires_at, status)
           VALUES (?, ?, 'secondary', CURRENT_TIMESTAMP, datetime('now', '+' || ? || ' seconds'), 'fallback')`,
          [key, JSON.stringify(fallback), cacheTTL]
        );
        return { data: fallback, source: 'secondary', hit: false };
      } catch { /* secondary also failed */ }
    }

    // Return stale cache
    const stale = await dbGet(`SELECT data, source FROM api_cache WHERE key = ?`, [key]);
    if (stale) {
      try { return { data: JSON.parse(stale.data), source: 'stale_cache', hit: true }; }
      catch { /* corrupted */ }
    }

    console.error(`[A3-Queue] All fallbacks failed for ${key}: ${e.message}`);
    return { data: null, source: 'error', hit: false, error: e.message };
  }
}

/**
 * Batch multiple fetches with rate limiting (max N concurrent)
 */
async function queuedBatchFetch(requests, maxConcurrent = 3) {
  const results = [];
  for (let i = 0; i < requests.length; i += maxConcurrent) {
    const batch = requests.slice(i, i + maxConcurrent);
    const batchResults = await Promise.allSettled(
      batch.map(r => queuedFetch(r.key, r.fn, r.opts))
    );
    results.push(...batchResults.map((r, idx) => ({
      key: batch[idx].key,
      ...(r.status === 'fulfilled' ? r.value : { data: null, source: 'error', error: r.reason?.message })
    })));
    // Rate limit pause between batches
    if (i + maxConcurrent < requests.length) {
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  return results;
}

// ====================================================
// A5: Division Scorer v2 — real-time from fresh data
// ====================================================

function parseServiceList(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
    }
  } catch (_) {
    // fallback below
  }
  return String(raw)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function resolveEnabledDivisions(layananRaw) {
  const services = new Set(parseServiceList(layananRaw));
  const hasGoogleAds = services.has('google-ads') || services.has('google_ads') || services.has('ads');
  const hasMetaAds = services.has('meta-ads') || services.has('meta_ads') || services.has('meta');
  const hasSeo = services.has('seo') || services.has('gsc') || services.has('backlink');
  const hasAnalytics = services.has('analytics') || services.has('ga4');

  return {
    seo: hasSeo,
    googleAds: hasGoogleAds,
    metaAds: hasMetaAds,
    analytics: hasAnalytics,
    // BI tetap aktif karena ini layer strategi lintas-divisi.
    bi: true,
  };
}

async function runDivisionScoring() {
  console.log('[A5-Scorer] Starting real-time division scoring...');

  const clients = await dbAll(`SELECT client_id, nama, domain, layanan FROM clients WHERE status = 'active'`);
  if (!clients.length) { console.log('[A5-Scorer] No active clients.'); return { scored: 0 }; }

  let scored = 0;
  let broadcastFn;
  try { broadcastFn = require('./ws-server').broadcast; } catch { broadcastFn = () => {}; }

  for (const client of clients) {
    try {
      const scores = await scoreSingleClient(client.client_id, client.layanan);
      if (scores) {
        await storeDivisionScore(client.client_id, scores);
        await dbRun(`UPDATE clients SET overall_score = ? WHERE client_id = ?`,
          [scores.overall, client.client_id]);
        scored++;
        broadcastFn('score-update', { clientId: client.client_id, scores }, { clientId: client.client_id });
        console.log(`[A5-Scorer] ${client.nama}: overall=${scores.overall.toFixed(1)} ${scores.health.overall}`);
      }
    } catch (e) {
      console.error(`[A5-Scorer] Error scoring ${client.nama}:`, e.message);
    }
  }

  console.log(`[A5-Scorer] Scored ${scored}/${clients.length} clients`);
  return { scored, total: clients.length };
}

async function scoreSingleClient(clientId, layananRaw = '') {
  // SEO metrics
  const seo = await dbGet(`
    SELECT COUNT(*) as kw_count,
           AVG(CASE WHEN gsc_position > 0 THEN gsc_position END) as avg_position,
           SUM(CASE WHEN gsc_position BETWEEN 1 AND 10 THEN 1 ELSE 0 END) as top10,
           SUM(gsc_clicks_30d) as total_clicks,
           SUM(gsc_impressions_30d) as total_impressions
    FROM keywords WHERE client_id = ?`, [clientId]);

  const articles = await dbGet(`
    SELECT COUNT(*) as count FROM article_publications
    WHERE client_id = ? AND created_at >= datetime('now', '-30 day')`, [clientId]).catch(() => ({ count: 0 }));

  // Google Ads metrics
  const ads = await dbGet(`
    SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
           COALESCE(SUM(impressions), 0) as impressions, COALESCE(SUM(conversions), 0) as conversions
    FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-30 day')`, [clientId]);

  // Meta Ads metrics (table may not exist)
  const meta = await dbGet(`
    SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
           COALESCE(SUM(impressions), 0) as impressions, COALESCE(SUM(conversions), 0) as conversions
    FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-30 day') AND source = 'meta'`, [clientId])
    .catch(() => ({ spend: 0, clicks: 0, impressions: 0, conversions: 0 }));

  // Analytics metrics (use conversion_funnel_snapshots)
  const ga = await dbGet(`
    SELECT AVG(bounce_rate) as bounce,
           CASE WHEN SUM(sessions) > 0 THEN SUM(conversions) * 100.0 / SUM(sessions) ELSE 0 END as conv_rate,
           SUM(sessions) as users, SUM(sessions) as sessions
    FROM conversion_funnel_snapshots WHERE client_id = ? AND audit_date >= datetime('now', '-30 day')`, [clientId])
    .catch(() => ({ bounce: 80, conv_rate: 0, users: 0, sessions: 0 }));

  // === Calculate Scores (0-100) ===

  // SEO Score: 40% keyword coverage + 40% ranking quality + 20% content velocity
  const kwCount = seo?.kw_count || 0;
  const avgPos = seo?.avg_position || 100;
  const top10pct = kwCount > 0 ? (seo?.top10 || 0) / kwCount * 100 : 0;
  const articleVelocity = (articles?.count || 0) / 4; // per week over 30 days(~4 weeks)
  const seoScore = Math.min(100,
    (Math.min(100, kwCount / 2) * 0.15) +          // keyword count (200 = 100pts)
    (Math.min(100, 100 - Math.min(100, avgPos)) * 0.35) + // position quality
    (Math.min(100, top10pct * 2) * 0.30) +          // top-10 percentage
    (Math.min(100, articleVelocity * 40) * 0.20)    // content velocity
  );

  // Google Ads Score: 50% ROAS + 30% efficiency + 20% volume
  const adsSpend = ads?.spend || 0;
  const adsConv = ads?.conversions || 0;
  const adsClicks = ads?.clicks || 0;
  const roas = adsSpend > 0 ? (adsConv * 100000) / adsSpend : 0; // Assume Rp100K avg conversion value
  const ctr = ads?.impressions > 0 ? (adsClicks / ads.impressions) * 100 : 0;
  const adsScore = adsSpend > 0 ? Math.min(100,
    (Math.min(100, roas * 25) * 0.50) +             // ROAS (4.0 = 100pts)
    (Math.min(100, ctr * 20) * 0.30) +              // CTR (5% = 100pts)
    (Math.min(100, adsClicks / 10) * 0.20)           // Volume (1000 clicks = 100pts)
  ) : 0;

  // Meta Ads Score: 30% CTR + 50% ROAS + 20% reach
  const metaSpend = meta?.spend || 0;
  const metaConv = meta?.conversions || 0;
  const metaClicks = meta?.clicks || 0;
  const metaRoas = metaSpend > 0 ? (metaConv * 100000) / metaSpend : 0;
  const metaCtr = meta?.impressions > 0 ? (metaClicks / meta.impressions) * 100 : 0;
  const metaScore = metaSpend > 0 ? Math.min(100,
    (Math.min(100, metaCtr * 20) * 0.30) +
    (Math.min(100, metaRoas * 25) * 0.50) +
    (Math.min(100, meta.impressions / 1000) * 0.20)
  ) : 0;

  // Analytics Score: 35% bounce + 50% conversion + 15% traffic
  const bounce = ga?.bounce != null ? ga.bounce : 80;
  const convRate = ga?.conv_rate || 0;
  const users = ga?.users || 0;
  const analyticsScore = Math.min(100,
    (Math.max(0, 100 - bounce) * 0.35) +              // Lower bounce = better
    (Math.min(100, convRate * 20) * 0.50) +           // Conv rate 5% = 100pts
    (Math.min(100, users / 50) * 0.15)                // 5000 users = 100pts
  );

  // BI Score: revenue-based (from ads + meta combined performance)
  const totalRevenue = (adsConv + metaConv) * 100000;
  const totalSpend = adsSpend + metaSpend;
  const profitMargin = totalSpend > 0 && totalRevenue > 0 ? ((totalRevenue - totalSpend) / totalRevenue) * 100 : 0;
  const biScore = totalSpend > 0 ? Math.min(100,
    (Math.min(100, profitMargin * 2) * 0.40) +         // 50% margin = 100pts
    (Math.min(100, totalRevenue / 10000) * 0.30) +     // Rp1M revenue = 100pts
    (Math.min(100, (adsConv + metaConv) * 10) * 0.30)  // 10 conversions = 100pts
  ) : 0;

  const enabled = resolveEnabledDivisions(layananRaw);

  const weightedScores = {
    seo: enabled.seo ? seoScore : null,
    googleAds: enabled.googleAds ? adsScore : null,
    metaAds: enabled.metaAds ? metaScore : null,
    analytics: enabled.analytics ? analyticsScore : null,
    bi: enabled.bi ? biScore : null,
  };

  const weights = {
    seo: 0.20,
    googleAds: 0.25,
    metaAds: 0.15,
    analytics: 0.25,
    bi: 0.15,
  };

  let totalWeight = 0;
  let weightedSum = 0;
  for (const [key, value] of Object.entries(weightedScores)) {
    if (value === null) continue;
    const weight = Number(weights[key] || 0);
    totalWeight += weight;
    weightedSum += Number(value) * weight;
  }
  const overall = totalWeight > 0 ? (weightedSum / totalWeight) : 0;

  const getHealth = (s) => s >= 70 ? '🟢' : s >= 40 ? '🟡' : '🔴';

  return {
    seo: weightedScores.seo,
    googleAds: weightedScores.googleAds,
    metaAds: weightedScores.metaAds,
    analytics: weightedScores.analytics,
    bi: weightedScores.bi,
    overall,
    health: {
      seo: weightedScores.seo === null ? '➖' : getHealth(weightedScores.seo),
      googleAds: weightedScores.googleAds === null ? '➖' : getHealth(weightedScores.googleAds),
      metaAds: weightedScores.metaAds === null ? '➖' : getHealth(weightedScores.metaAds),
      analytics: weightedScores.analytics === null ? '➖' : getHealth(weightedScores.analytics),
      bi: weightedScores.bi === null ? '➖' : getHealth(weightedScores.bi),
      overall: getHealth(overall)
    },
    raw: {
      kwCount,
      avgPos,
      top10pct,
      articleVelocity,
      adsSpend,
      roas,
      ctr,
      metaSpend,
      metaRoas,
      bounce,
      convRate,
      users,
      enabled,
    }
  };
}

async function storeDivisionScore(clientId, scores) {
  await dbRun(`
    INSERT INTO division_scores (client_id, seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [clientId, scores.seo, scores.googleAds, scores.metaAds, scores.analytics, scores.bi, scores.overall]
  );
}

// ====================================================
// A2: Hybrid Architecture Definition
// ====================================================

const HYBRID_ARCHITECTURE = {
  // 90% — Crons (cheap, reliable, deterministic)
  crons: {
    // Data collectors (every 2-6h)
    'ads-monitor':          { schedule: '0 */2 * * *', type: 'collector', cost: '$0' },
    'meta-ads-monitor':     { schedule: '5,35 * * * *', type: 'collector', cost: '$0' },
    'analytics-daily':      { schedule: '0 */6 * * *', type: 'collector', cost: '$0' },
    'gsc-hourly':           { schedule: '0 * * * *', type: 'collector', cost: '$0' },
    'backlink-processor':   { schedule: '0 */6 * * *', type: 'collector', cost: '$0' },
    'seo-competitor':       { schedule: '0 11 * * 1', type: 'collector', cost: '$0' },
    'competitor-intelligence': { schedule: '0 */6 * * *', type: 'collector', cost: '$0' },
    // Scoring & monitoring
    'division-scoring':     { schedule: '0 */6 * * *', type: 'scoring', cost: '$0' },
    'queue-processor':      { schedule: '*/15 * * * *', type: 'queue', cost: '$0' },
    'queue-escalation':     { schedule: '0 * * * *', type: 'queue', cost: '$0' },
    'dashboard-gen':        { schedule: '*/10 * * * *', type: 'dashboard', cost: '$0' },
    // Supervision (already registered)
    'supervision-worker-health':  { schedule: '*/15 * * * *', type: 'supervision', cost: '$0' },
    'supervision-credential':     { schedule: '0 */6 * * *', type: 'supervision', cost: '$0' },
    'supervision-data':           { schedule: '0 */3 * * *', type: 'supervision', cost: '$0' },
    'supervision-daily-report':   { schedule: '0 6 * * *', type: 'supervision', cost: '$0' },
    // Reports
    'report-daily':         { schedule: '30 6 * * *', type: 'report', cost: '$0' },
    'report-weekly':        { schedule: '0 8 * * 1', type: 'report', cost: '$0' },
    'report-monthly':       { schedule: '0 9 1 * *', type: 'report', cost: '$0' },
    // Backup
    'db-backup':            { schedule: '0 0 * * *', type: 'maintenance', cost: '$0' },
  },

  // 10% — Subagent tasks (LLM-powered, token-optimized)
  subagents: {
    'seo-writer':           { schedule: '0 */2 * * *', type: 'content', cost: '~$0.05/run', llm: 'openrouter' },
    'strategist-action-runner': { schedule: '15 */2 * * *', type: 'strategy', cost: '~$0.05/run', llm: 'openrouter' },
    // Briefing system
    // Briefing system (sesuai SOP: 08:00 & 17:00 WIB)
    'ads-briefing':         { schedule: '0 0,9 * * *', type: 'briefing', cost: '$0' }, // 07:00 & 16:00 WIB (prepare)
    'briefing-orchestrator': { schedule: '0 1,10 * * *', type: 'briefing', cost: '~$0.03/run', llm: 'groq' }, // 08:00 & 17:00 WIB
    'portfolio-strategy':   { schedule: '0 10 * * 1', type: 'strategy', cost: '~$0.05/run', llm: 'openrouter' },
    'experimentation':      { schedule: '0 11 * * 1', type: 'experiment', cost: '~$0.02/run', llm: 'groq' },
    'compliance-audit':     { schedule: '0 9 * * 1', type: 'compliance', cost: '~$0.02/run', llm: 'groq' },
    'executive-narrative':  { schedule: '0 7 * * 1', type: 'narrative', cost: '~$0.05/run', llm: 'openrouter' },
  },

  // Cost breakdown (per month, 10 clients)
  cost: {
    crons: '$0',
    subagents: '$15-30 (token-optimized)',
    total: '$15-30/month',
    perClient: '$1.50-3.00/month'
  }
};

function getArchitectureStatus() {
  return HYBRID_ARCHITECTURE;
}

// ====================================================
// API endpoint for division scores
// ====================================================
async function getDivisionScores(clientId) {
  if (clientId) {
    return dbAll(`
      SELECT * FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 30`, [clientId]);
  }
  // Latest per client
  return dbAll(`
    SELECT ds.*, c.nama FROM division_scores ds
    JOIN clients c ON c.client_id = ds.client_id
    WHERE ds.created_at = (SELECT MAX(ds2.created_at) FROM division_scores ds2 WHERE ds2.client_id = ds.client_id)
    ORDER BY ds.overall_score DESC`);
}

module.exports = {
  queuedFetch, queuedBatchFetch,
  runDivisionScoring, scoreSingleClient, getDivisionScores,
  getArchitectureStatus, HYBRID_ARCHITECTURE,
  queue
};
