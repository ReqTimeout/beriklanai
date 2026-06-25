// /scripts/middleware/strategy-composer.js (REVISED)
// Strategy Mix Composer — Decide which divisi/strategy works best for this client
// Uses real client metrics from database

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { callGeminiFastJSON } = require('./gemini-strategist');
const { getReleventContext } = require('./auto-context');

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function pickNumber(source, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(source || {}, key)) {
      const value = toNumber(source[key]);
      if (value !== null) return value;
    }
  }
  return null;
}

function normalizeRate(value) {
  const num = toNumber(value);
  if (num === null) return null;
  return num > 1 ? num / 100 : num;
}

function toPercent(rate) {
  const normalized = normalizeRate(rate);
  if (normalized === null) return null;
  return Number((normalized * 100).toFixed(2));
}

function parseJson(raw, fallback = {}) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function parseServices(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
    }
  } catch (_) {
    // Fallback ke CSV string
  }
  return String(raw)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function pickFirst(...values) {
  for (const value of values) {
    if (value !== null && value !== undefined) return value;
  }
  return null;
}

function buildMetricSnapshot(metrics, client) {
  const kpiTargets = parseJson(client.kpi_targets, {});

  return {
    bounce_rate: pickNumber(metrics, ['bounce_rate', 'bounceRate']),
    conversion_rate: normalizeRate(pickNumber(metrics, ['conversion_rate', 'conversionRate', 'conv_rate'])),
    roas: pickNumber(metrics, ['roas']),
    cpa: pickNumber(metrics, ['cpa']),
    conversions: pickNumber(metrics, ['conversions']),
    spend: pickNumber(metrics, ['spend', 'cost']),
    ranking: pickNumber(metrics, ['ranking', 'avg_rank', 'position']),
    indexed_keywords: pickNumber(metrics, ['indexed_keywords', 'keywords_indexed']),
    target_keywords: pickFirst(
      pickNumber(metrics, ['target_keywords']),
      pickNumber(kpiTargets, ['target_keywords'])
    ),
    monthly_budget: pickFirst(
      pickNumber(metrics, ['monthly_budget']),
      pickNumber(kpiTargets, ['monthly_budget'])
    ),
    cpa_target: pickFirst(
      pickNumber(metrics, ['cpa_target']),
      pickNumber(kpiTargets, ['cpa_target', 'cpa'])
    ),
    roas_target: pickFirst(
      pickNumber(metrics, ['roas_target']),
      pickNumber(kpiTargets, ['roas_target', 'roas'])
    ),
    conversion_rate_target: pickFirst(
      normalizeRate(pickNumber(metrics, ['conversion_rate_target'])),
      normalizeRate(pickNumber(kpiTargets, ['conversion_rate_target']))
    ),
  };
}

function buildDataQuality(metrics) {
  const tracked = Object.keys(metrics);
  const available = tracked.filter((key) => metrics[key] !== null);
  const signalFields = ['bounce_rate', 'conversion_rate', 'conversions', 'ranking', 'cpa', 'roas', 'spend', 'monthly_budget'];
  const signalCount = signalFields.filter((key) => metrics[key] !== null).length;
  const required = ['bounce_rate', 'conversion_rate', 'conversions'];
  const missingRequired = required.filter((key) => metrics[key] === null);

  return {
    trackedCount: tracked.length,
    availableCount: available.length,
    completenessPct: Math.round((available.length / tracked.length) * 100),
    signalCount,
    missingRequired,
    readyForRuleEngine: missingRequired.length === 0 && signalCount >= 4,
  };
}

async function hydrateMetricsFromDb(clientId, metricSnapshot) {
  const hydrated = { ...metricSnapshot };

  try {
    const adsAgg = await dbGet(
      `SELECT SUM(spend) AS spend, SUM(conversions) AS conversions, AVG(NULLIF(cpa, 0)) AS cpa
       FROM ads_snapshots WHERE client_id = ?`,
      [clientId]
    );

    if (hydrated.spend === null) hydrated.spend = toNumber(adsAgg?.spend);
    if (hydrated.conversions === null) hydrated.conversions = toNumber(adsAgg?.conversions);
    if (hydrated.cpa === null) hydrated.cpa = toNumber(adsAgg?.cpa);
  } catch (_) {
    // ignore missing/invalid table state
  }

  try {
    const funnelAgg = await dbGet(
      `SELECT AVG(NULLIF(bounce_rate, 0)) AS bounce_rate,
              SUM(conversions) AS conversions,
              SUM(sessions) AS sessions
       FROM daily_funnel_audit WHERE client_id = ?`,
      [clientId]
    );

    if (hydrated.bounce_rate === null) hydrated.bounce_rate = toNumber(funnelAgg?.bounce_rate);
    if (hydrated.conversions === null) hydrated.conversions = toNumber(funnelAgg?.conversions);

    if (hydrated.conversion_rate === null) {
      const conversions = toNumber(funnelAgg?.conversions);
      const sessions = toNumber(funnelAgg?.sessions);
      if (conversions !== null && sessions !== null && sessions > 0) {
        hydrated.conversion_rate = conversions / sessions;
      }
    }
  } catch (_) {
    // ignore missing/invalid table state
  }

  try {
    const keywordAgg = await dbGet(
      `SELECT AVG(NULLIF(gsc_position, 0)) AS avg_rank,
              COUNT(*) AS indexed_keywords
       FROM keywords
       WHERE client_id = ? AND gsc_position IS NOT NULL`,
      [clientId]
    );

    if (hydrated.ranking === null) hydrated.ranking = toNumber(keywordAgg?.avg_rank);
    if (hydrated.indexed_keywords === null) hydrated.indexed_keywords = toNumber(keywordAgg?.indexed_keywords);
  } catch (_) {
    // ignore missing/invalid table state
  }

  if (hydrated.cpa === null && hydrated.spend !== null && hydrated.conversions !== null && hydrated.conversions > 0) {
    hydrated.cpa = Number((hydrated.spend / hydrated.conversions).toFixed(2));
  }

  return hydrated;
}

function buildDataGapPhases(dataQuality) {
  const requiredText = dataQuality.missingRequired.length > 0
    ? dataQuality.missingRequired.join(', ')
    : 'coverage lintas channel';

  return [
    {
      phase: 1,
      name: 'Audit Data & Tracking',
      duration: '7 hari',
      priority: 'CRITICAL',
      rationale: `Strategi diblokir sementara karena data inti belum cukup (${requiredText}). Fokus perbaikan tracking dan pengumpulan data dulu.`,
      actions: ['audit-tracking', 'validate-credentials', 'fix-data-pipeline'],
      assignedDivision: 'Analytics + Data',
    },
    {
      phase: 2,
      name: 'Generate Ulang Setelah Data Cukup',
      duration: 'Setelah >= 14 hari data valid',
      priority: 'HIGH',
      rationale: 'Rekomendasi taktis baru dibuat setelah sinyal performa cukup agar keputusan tidak berbasis asumsi.',
      actions: ['rerun-ai-learning', 'rerun-strategy-composer'],
      assignedDivision: 'Strategy',
    },
  ];
}

async function composeStrategy(clientId) {
  try {
    // Fetch client + latest strategy snapshot
    const client = await dbGet('SELECT * FROM clients WHERE client_id = ?', [clientId]);
    if (!client) return { error: `Client ${clientId} not found` };

    // Get latest strategy snapshot (has real metrics)
    const latestSnapshot = await dbGet(
      'SELECT * FROM client_strategy_snapshots WHERE client_id = ? ORDER BY created_at DESC LIMIT 1',
      [clientId]
    );

    if (!latestSnapshot) {
      return { error: `No strategy snapshot found for ${clientId}` };
    }

    let metrics;
    try {
      metrics = JSON.parse(latestSnapshot.metrics_json || '{}');
    } catch (e) {
      metrics = {};
    }

    // Extract metrics only from available evidence (no fallback assumptions)
    const baseMetrics = buildMetricSnapshot(metrics, client);
    const m = await hydrateMetricsFromDb(clientId, baseMetrics);
    const dataQuality = buildDataQuality(m);

    const phases = dataQuality.readyForRuleEngine
      ? evaluateStrategy(client, m)
      : buildDataGapPhases(dataQuality);

    // ─── Load niche benchmarks for context ─────────────────────────────────
    let benchmarkSection = '';
    try {
      // Detect niche dari field `layanan` (array JSON), bukan business_type (tidak ada di schema)
      const layanan = parseServices(client.layanan);
      const domainLower = (client.domain || '').toLowerCase();
      const nameLower = (client.nama || '').toLowerCase();
      const niche = (domainLower.includes('propert') || nameLower.includes('propert') || layanan.includes('backlink'))
                  ? 'property'
                  : (nameLower.includes('trip') || nameLower.includes('wisata') || nameLower.includes('travel') || domainLower.includes('trip'))
                  ? 'travel'
                  : (layanan.includes('ecommerce') || nameLower.includes('toko') || nameLower.includes('shop'))
                  ? 'ecommerce'
                  : 'general';
      const benchmarks = await dbAll(
        `SELECT metric_name, avg_value, p25_value, p75_value FROM niche_benchmarks WHERE niche=? OR niche='general' LIMIT 10`,
        [niche]
      );
      if (benchmarks && benchmarks.length > 0) {
        benchmarkSection = '\n\nBenchmark industri (' + niche + '):\n' +
          benchmarks.map(b =>
            `- ${b.metric_name}: avg=${Number(b.avg_value).toFixed(1)}, p25=${Number(b.p25_value).toFixed(1)}, p75=${Number(b.p75_value).toFixed(1)}`
          ).join('\n');
      }
    } catch (_) { /* ignore */ }
    // ────────────────────────────────────────────────────────────────────────

    // ─── LLM REFINEMENT: enrich rationale with client context ────────────────
    let enrichedPhases = phases;
    try {
      const clientRag = getReleventContext(client.domain || client.client_id).slice(0, 2000);
      if (dataQuality.readyForRuleEngine && clientRag && clientRag.length > 100) {
        const prompt = `Kamu adalah strategist senior untuk klien "${client.nama}" (${client.domain}).

Konteks bisnis klient:
${clientRag}${benchmarkSection}

Strategy phases yang sudah digenerate (rule-based):
${JSON.stringify(phases, null, 2)}

Perbaiki field "rationale" di setiap phase agar lebih spesifik ke bisnis klien ini. Bandingkan metrik klien dengan benchmark industri jika relevan. Jangan ubah struktur JSON. Return valid JSON array saja (tanpa markdown).`;

        // Enrichment pakai OpenClaw brain low-token profile (brain-first, no direct Gemini)
        const refined = await callGeminiFastJSON(
          `Kamu strategist senior. Return valid JSON array saja (tanpa markdown). Jangan ubah struktur JSON.`,
          prompt,
          {
            maxOutputTokens: 700,
            temperature: 0.3,
            preferBrain: true,
            allowWorkerFallback: false,
            thinking: 'low',
            groundingChars: 700,
            maxInputChars: 6500,
          }
        );
        if (refined && refined.success && refined.data && Array.isArray(refined.data) && refined.data.length > 0) {
          enrichedPhases = refined.data;
        }
      }
    } catch (llmErr) {
      console.warn('[strategy-composer] LLM enrichment skipped:', llmErr.message);
    }
    // ─────────────────────────────────────────────────────────────────────────

    return {
      clientId,
      businessType: client.platform_type || null,
      currentMetrics: {
        ...m,
        conversion_rate_pct: toPercent(m.conversion_rate),
        conversion_rate_target_pct: toPercent(m.conversion_rate_target),
      },
      dataQuality,
      recommendedPhases: enrichedPhases,
      generatedAt: new Date().toISOString()
    };

  } catch (error) {
    console.error('[strategy-composer]', error.message);
    return { error: error.message };
  }
}

function evaluateStrategy(client, m) {
  const conversionRatePct = toPercent(m.conversion_rate);

  // RULE 1: High bounce + low conversion = FIX UI FIRST (Best Property scenario)
  if (m.bounce_rate !== null && conversionRatePct !== null && m.conversions !== null && m.bounce_rate > 50 && conversionRatePct < 1 && m.conversions === 0) {
    return [
      {
        phase: 1,
        name: "Perbaiki Landing Page & CTA",
        duration: "2 minggu",
        priority: "CRITICAL",
        rationale: `Traffic datang tapi langsung keluar (bounce ${m.bounce_rate}%) dan CVR hanya ${conversionRatePct}%. Funnel perlu diperbaiki dulu.`,
        actions: ["audit-landing-page", "improve-cta", "simplify-form"],
        assignedDivision: "UI/UX"
      },
      {
        phase: 2,
        name: "Scale Google Ads",
        duration: "4 minggu",
        priority: "HIGH",
        rationale: "Landing page fixed → sekarang scale ads untuk lebih banyak qualified visitors.",
        actions: ["optimize-google-ads-bid", "increase-daily-budget"],
        assignedDivision: "Google Ads"
      },
      {
        phase: 3,
        name: "SEO Foundation",
        duration: "3 bulan",
        priority: "MEDIUM",
        rationale: "Build organic = sustainable, kurangi ad dependency.",
        actions: ["publish-content-weekly", "build-backlinks"],
        assignedDivision: "SEO"
      }
    ];
  }

  // RULE 2: Good ranking but low traffic/conversion = Content + SEO
  if (m.ranking !== null && m.bounce_rate !== null && m.ranking <= 20 && m.ranking > 5 && m.bounce_rate > 40) {
    return [
      {
        phase: 1,
        name: "Content Growth & SEO",
        duration: "2 bulan",
        priority: "HIGH",
        rationale: "Ranking bagus (top " + m.ranking + ") tapi traffic rendah. Publish content banyak = traffic + leads naik.",
        actions: ["publish-content-2x-per-minggu", "optimize-high-value-keywords"],
        assignedDivision: "SEO"
      },
      {
        phase: 2,
        name: "Google Ads",
        duration: "4 minggu",
        priority: "HIGH",
        rationale: "Organic foundation solid → Ads focus pada complementary channels.",
        actions: ["setup-google-ads-brand", "target-high-intent"],
        assignedDivision: "Google Ads"
      }
    ];
  }

  // RULE 3: Low budget + bad ranking = SEO FIRST
  if (m.monthly_budget !== null && m.ranking !== null && m.monthly_budget < 5000000 && m.ranking > 15) {
    const budgetText = `Rp ${Math.round(m.monthly_budget).toLocaleString('id-ID')}`;
    return [
      {
        phase: 1,
        name: "SEO Foundation",
        duration: "3 bulan",
        priority: "CRITICAL",
        rationale: `Budget kecil (${budgetText}) membuat ruang eksperimen Ads terbatas, jadi SEO jadi prioritas ROI jangka menengah.`,
        actions: ["publish-content-weekly", "build-backlinks"],
        assignedDivision: "SEO"
      },
      {
        phase: 2,
        name: "Google Ads",
        duration: "2 bulan",
        priority: "MEDIUM",
        rationale: "SEO strong → Ads jadi complementary + efisien.",
        actions: ["setup-search-ads", "optimize-bid-strategy"],
        assignedDivision: "Google Ads"
      }
    ];
  }

  // DEFAULT: Balanced
  return [
    {
      phase: 1,
      name: "Audit & Fix Foundations",
      duration: "2 minggu",
      priority: "HIGH",
      rationale: "Check landing page, tracking, funnel.",
      actions: ["audit-website", "fix-tracking"],
      assignedDivision: "UI/UX + Analytics"
    },
    {
      phase: 2,
      name: "Activate Growth Channels",
      duration: "4 minggu",
      priority: "HIGH",
      rationale: "Foundations solid → activate channels.",
      actions: ["setup-google-ads", "seo-content-plan"],
      assignedDivision: "Google Ads + SEO"
    }
  ];
}

// Helper functions
function dbGet(sql, params) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbAll(sql, params) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

module.exports = { composeStrategy };
