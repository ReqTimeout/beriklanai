/**
 * STRATEGY COMPOSER (SUBAGENT/WORKER)
 * 
 * File: /scripts/subagent-strategy-composer.js
 * 
 * Fungsi:
 * 1. Gather data dari cache (0 API calls baru!)
 * 2. Score divisions (reuse DivisionScorer)
 * 3. Analyze with skills (0 LLM tokens!)
 * 4. LLM interpretation (token-optimized via TokenOptimizer)
 * 5. Parse into phases
 * 6. Store strategy to DB
 * 7. Integration dengan Watchdog + Notifications
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const { v4: uuid } = require('uuid');

// Import local modules
const { DivisionScorer } = require('./middleware/division-scorer');
const { callGeminiStrategy } = require('./middleware/gemini-strategist');
const { NotificationSystem } = require('./middleware/notification-system');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class StrategyComposer {
  constructor() {
    this.scorer = new DivisionScorer();
    this.notifier = new NotificationSystem();
  }

  /**
   * Main: Compose strategy untuk client
   */
  async composeStrategy(clientId) {
    const startTime = Date.now();
    const runId = uuid();

    try {
      console.log(`[Composer] ${runId}: Starting strategy composition for ${clientId}...`);
      await this.notifier.sendInfo('Strategy composition started', { clientId });

      // Step 1: Gather data (dari cache, 0 API calls!)
      const data = await this.gatherData(clientId);
      console.log(`[Composer] ${runId}: Data gathered`);

      const readiness = await this.getDataReadiness(clientId);
      console.log(`[Composer] ${runId}: Data readiness ${readiness.coverageScore}% (${readiness.sourcesWithData}/${readiness.totalSources} sources)`);

      // Step 2: Score divisions
      const scores = await this.scorer.calculateAllScores(clientId);
      console.log(`[Composer] ${runId}: Divisions scored - Overall: ${scores.overall.toFixed(1)}/100`);

      // Step 3: Analyze with skills (0 LLM tokens!)
      const analysis = await this.analyzeWithSkills(clientId, data, scores);
      console.log(`[Composer] ${runId}: Analysis complete`);

      // Step 4: LLM interpretation (token-optimized!)
      const strategy = readiness.ready
        ? await this.generateStrategy(clientId, analysis, scores, readiness)
        : this.buildDataGapStrategy(readiness);
      console.log(`[Composer] ${runId}: Strategy generated`);

      // Step 5: Parse into phases
      const phases = this.parsePhases(strategy);
      console.log(`[Composer] ${runId}: Parsed into ${Object.keys(phases).length} sections`);

      // Step 6: Store to DB
      const analysisWithReadiness = {
        ...analysis,
        dataReadiness: readiness,
      };
      await this.storeStrategy(clientId, runId, phases, scores, analysisWithReadiness);
      console.log(`[Composer] ${runId}: Strategy stored`);

      // Step 7: Calculate duration
      const duration = Date.now() - startTime;
      console.log(`[Composer] ${runId}: Complete! Duration: ${duration}ms`);

      await this.notifier.sendInfo('Strategy composition complete', {
        clientId,
        overall_score: scores.overall.toFixed(1),
        data_readiness: readiness.coverageScore,
        duration_ms: duration
      });

      return {
        runId,
        clientId,
        phases,
        scores,
        dataReadiness: readiness,
        duration,
        status: 'success'
      };

    } catch (error) {
      console.error(`[Composer] ${runId}: ERROR`, error.message);
      await this.notifier.sendCritical('Strategy composition failed', {
        clientId,
        error: error.message
      });
      throw error;
    }
  }

  /**
   * Gather data from cache (0 new API calls!)
   */
  async gatherData(clientId) {
    return new Promise((resolve) => {
      db.all(
        `SELECT key, data FROM api_cache 
         WHERE key LIKE ? AND expires_at > datetime('now')
         ORDER BY fetched_at DESC LIMIT 20`,
        [`${clientId}-%`],
        (err, rows) => {
          const data = {
            googleAds: null,
            metaAds: null,
            analytics: null,
            seo: null,
            bi: null,
            raw: []
          };

          if (rows) {
            rows.forEach(row => {
              try {
                const parsed = JSON.parse(row.data);
                data.raw.push({ key: row.key, data: parsed });

                if (row.key.includes('ads')) data.googleAds = parsed;
                if (row.key.includes('meta')) data.metaAds = parsed;
                if (row.key.includes('analytics') || row.key.includes('ga4')) data.analytics = parsed;
                if (row.key.includes('seo') || row.key.includes('gsc')) data.seo = parsed;
                if (row.key.includes('revenue') || row.key.includes('bi')) data.bi = parsed;
              } catch (e) {
                // Skip invalid
              }
            });
          }

          resolve(data);
        }
      );
    });
  }

  async safeCount(sql, params = []) {
    return new Promise((resolve) => {
      db.get(sql, params, (err, row) => {
        if (err) {
          resolve(0);
          return;
        }
        resolve(Number(row?.cnt || 0));
      });
    });
  }

  async getDataReadiness(clientId) {
    const [googleAdsCount, metaAdsCount, analyticsCount, seoCount] = await Promise.all([
      this.safeCount('SELECT COUNT(*) AS cnt FROM ads_daily_learning WHERE client_id = ?', [clientId]),
      this.safeCount("SELECT COUNT(*) AS cnt FROM ads_snapshots WHERE client_id = ? AND platform = 'meta'", [clientId]),
      this.safeCount('SELECT COUNT(*) AS cnt FROM daily_funnel_audit WHERE client_id = ?', [clientId]),
      this.safeCount('SELECT COUNT(*) AS cnt FROM keywords WHERE client_id = ?', [clientId]),
    ]);

    const perSource = {
      googleAds: googleAdsCount,
      metaAds: metaAdsCount,
      analytics: analyticsCount,
      seo: seoCount,
    };

    const totalSources = Object.keys(perSource).length;
    const sourcesWithData = Object.values(perSource).filter((count) => count > 0).length;
    const missingSources = Object.entries(perSource)
      .filter(([, count]) => count === 0)
      .map(([name]) => name);
    const coverageScore = Math.round((sourcesWithData / totalSources) * 100);

    return {
      ready: sourcesWithData >= 2 || googleAdsCount >= 7,
      coverageScore,
      sourcesWithData,
      totalSources,
      missingSources,
      perSource,
    };
  }

  buildDataGapStrategy(readiness) {
    const missing = readiness.missingSources.length > 0
      ? readiness.missingSources.join(', ')
      : 'tidak ada';

    return [
      'Phase 1: audit tracking dan credential agar data inti valid; sinkronkan integrasi yang belum aktif.',
      `Phase 2: kumpulkan data minimum 14 hari untuk sumber yang masih kosong (${missing}) dengan logging harian yang konsisten.`,
      'Phase 3: jalankan ulang strategy composer setelah coverage >= 50% agar rekomendasi berbasis bukti, bukan asumsi.',
    ].join('\n');
  }

  /**
   * Analyze with skills (0 LLM tokens!)
   */
  async analyzeWithSkills(clientId, data, scores) {
    // Use skill knowledge to extract insights
    // (In real system, would call skill APIs)

    const issues = [];
    const opportunities = [];

    const hasScore = (value) => Number.isFinite(value);
    const fmt = (value) => hasScore(value) ? value.toFixed(0) : 'N/A';

    // SEO analysis
    if (hasScore(scores.seo) && scores.seo < 50) {
      issues.push({ severity: 'HIGH', area: 'SEO', issue: 'Low indexing or ranking' });
    }
    if (hasScore(scores.seo) && hasScore(scores.googleAds) && scores.seo >= 70 && scores.googleAds < 30) {
      opportunities.push({ area: 'SEO', opportunity: 'Strong SEO, low ads conversion - optimize landing pages' });
    }

    // Ads analysis
    if (hasScore(scores.googleAds) && hasScore(scores.metaAds) && scores.googleAds > 70 && scores.metaAds < 40) {
      opportunities.push({ area: 'Meta Ads', opportunity: 'Google Ads performing well - test similar strategy on Meta' });
    }
    if (hasScore(scores.googleAds) && scores.googleAds < 30) {
      issues.push({ severity: 'CRITICAL', area: 'Google Ads', issue: 'Poor ROAS or CPA efficiency' });
    }

    // Analytics analysis
    if (hasScore(scores.analytics) && scores.analytics < 40) {
      issues.push({ severity: 'HIGH', area: 'Analytics', issue: 'High bounce rate or low conversion' });
    }

    // BI analysis
    if (hasScore(scores.bi) && scores.bi < 30) {
      issues.push({ severity: 'CRITICAL', area: 'BI', issue: 'Low revenue growth or margin' });
    }

    return {
      summary: `Client overall score: ${scores.overall.toFixed(1)}/100. SEO:${fmt(scores.seo)}, Ads:${fmt(scores.googleAds)}, Meta:${fmt(scores.metaAds)}, Analytics:${fmt(scores.analytics)}, BI:${fmt(scores.bi)}.`,
      topIssues: issues.sort((a, b) => (a.severity === 'CRITICAL' ? -1 : 1)).slice(0, 3),
      opportunities: opportunities.slice(0, 3),
      dataAvailable: {
        googleAds: !!data.googleAds,
        metaAds: !!data.metaAds,
        analytics: !!data.analytics,
        seo: !!data.seo,
        bi: !!data.bi
      }
    };
  }

  /**
   * Generate strategy using Gemini 2.5-flash (token-optimized)
   */
  async generateStrategy(clientId, analysis, scores, readiness) {
    const fmt = (value) => Number.isFinite(value) ? value.toFixed(0) : 'N/A';
    const sys = 'Expert marketer. Output strictly: Phase 1: actions; Phase 2: actions; Phase 3: actions.';
    const usr = `Strategy for ID: ${clientId}. 
Scores: Overall ${scores.overall.toFixed(1)}, SEO ${fmt(scores.seo)}, GAds ${fmt(scores.googleAds)}, Meta ${fmt(scores.metaAds)}.
Data readiness: ${readiness.coverageScore}% (${readiness.sourcesWithData}/${readiness.totalSources} sources with real data).
Issues: ${analysis.topIssues.map(i => `${i.area}:${i.issue}`).join('; ')}.
Opps: ${analysis.opportunities.map(o => `${o.area}:${o.opportunity}`).join('; ')}.
Req: 3 phases (30d each), 3-5 specific steps/phase. Format: "Phase X: action1; action2; action3".
Rules: gunakan hanya data yang tersedia; jika data kurang pada area tertentu, tulis "belum cukup data" untuk area itu, jangan asumsi angka.`;

    const response = await callGeminiStrategy(sys, usr, {
      preferBrain: true,
      thinking: 'low',
      maxOutputTokens: 1200,
      timeout: 90,
      groundingChars: 900,
      maxInputChars: 9000,
      allowWorkerFallback: true,
    });
    if (!response.success || !response.content) {
      throw new Error(`Gemini strategy failed: ${response.error || 'empty response'}`);
    }
    return response.content;
  }

  /**
   * Parse LLM output into structured phases
   */
  parsePhases(strategyText) {
    // Simple parsing: extract sections
    const phase1Match = strategyText.match(/Phase\s*1[:\s]*([\s\S]*?)(?=Phase\s*2[:\s]|$)/i);
    const phase2Match = strategyText.match(/Phase\s*2[:\s]*([\s\S]*?)(?=Phase\s*3[:\s]|$)/i);
    const phase3Match = strategyText.match(/Phase\s*3[:\s]*([\s\S]+)$/i);

    return {
      phase1: phase1Match ? phase1Match[1].trim() : 'Optimize SEO foundation',
      phase2: phase2Match ? phase2Match[1].trim() : 'Scale paid ads',
      phase3: phase3Match ? phase3Match[1].trim() : 'Maximize conversion rate',
      rawText: strategyText
    };
  }

  /**
   * Store strategy to DB
   */
  async storeStrategy(clientId, runId, phases, scores, analysis) {
    return new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO client_strategies (client_id, run_id, phases_json, overall_score, analysis_json, generated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(client_id) DO UPDATE SET
           run_id = excluded.run_id,
           phases_json = excluded.phases_json,
           overall_score = excluded.overall_score,
           analysis_json = excluded.analysis_json,
           generated_at = excluded.generated_at`,
        [
          clientId,
          runId,
          JSON.stringify(phases),
          scores.overall,
          JSON.stringify(analysis)
        ],
        function(err) {
          if (err) reject(err);
          else resolve(this.lastID);
        }
      );
    });
  }
}

module.exports = { StrategyComposer };

// ============= TESTING =============
if (require.main === module) {
  (async () => {
    const composer = new StrategyComposer();

    console.log('\n=== STRATEGY COMPOSER TEST ===\n');

    // Test with test client ID (no real data, but should not error)
    const testClientId = 'test_client_' + Date.now();

    try {
      console.log('Test: Compose strategy (may use mock data)');
      const result = await composer.composeStrategy(testClientId);

      console.log('\n✅ Strategy Composition Complete!');
      console.log(`Duration: ${result.duration}ms`);
      console.log(`Overall Score: ${result.scores.overall.toFixed(1)}/100`);
      console.log(`Phases:`);
      console.log(`  Phase 1: ${result.phases.phase1.substring(0, 50)}...`);
      console.log(`  Phase 2: ${result.phases.phase2.substring(0, 50)}...`);
      console.log(`  Phase 3: ${result.phases.phase3.substring(0, 50)}...`);

    } catch (error) {
      console.error('❌ Test failed:', error.message);
    }

    console.log('\n✅ Composer test complete!');
    process.exit(0);
  })();
}
