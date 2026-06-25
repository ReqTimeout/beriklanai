/**
 * DIVISION SCORER
 * 
 * File: /scripts/middleware/division-scorer.js
 * 
 * Fungsi:
 * 1. Calculate 5 real-time scores (SEO, Ads, Meta, Analytics, BI)
 * 2. Health status (🟢 🟡 🔴)
 * 3. Alert on score drop >10 points
 * 4. Store in DB for history + watchdog
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const { v4: uuid } = require('uuid');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class DivisionScorer {
  constructor() {
    this.weights = {
      seo: 0.20,
      googleAds: 0.25,
      metaAds: 0.15,
      analytics: 0.25,
      bi: 0.15
    };
  }

  /**
   * Calculate all scores for client
   * Only scores services that are in client's layanan (from DB)
   */
  async calculateAllScores(clientId) {
    const startTime = Date.now();
    const runId = uuid();

    try {
      console.log(`[Scorer] ${runId}: Starting score calculation for ${clientId}...`);

      // ── Get client's enabled services from DB ──────────────────────────────
      const client = await new Promise((resolve, reject) => {
        db.get(`SELECT layanan FROM clients WHERE client_id = ?`, [clientId], (err, row) => {
          if (err) reject(err);
          else resolve(row || null);
        });
      });
      let enabledServices = [];
      if (client?.layanan) {
        try { enabledServices = JSON.parse(client.layanan); } catch (_) { enabledServices = []; }
      }
      // Normalize: "google-ads" -> "googleAds", "meta" -> "metaAds", etc.
      const enabled = new Set(enabledServices.map(s => {
        if (s === 'google-ads') return 'googleAds';
        if (s === 'meta') return 'metaAds';
        return s; // seo, analytics, gsc, backlink -> as-is
      }));
      console.log(`[Scorer] ${runId}: Enabled services for ${clientId}:`, [...enabled]);

      // Gather data from cache (no new API calls!)
      const data = await this.gatherData(clientId);
      console.log(`[Scorer] ${runId}: Data gathered`);

      // Calculate each score ONLY for enabled services; null for disabled
      const rawScores = {
        seo:               this.calculateSEOScore(data.seo),
        googleAds:         this.calculateGoogleAdsScore(data.googleAds),
        metaAds:           this.calculateMetaAdsScore(data.metaAds),
        analytics:         this.calculateAnalyticsScore(data.analytics),
        bi:                this.calculateBIScore(data.bi),
      };

      // Apply enabled filter: null = not applicable (service not enabled for client)
      const scores = {};
      for (const [key, val] of Object.entries(rawScores)) {
        scores[key] = enabled.has(key) ? val : null;
      }

      // Calculate overall using ONLY enabled services (re-weight proportionally)
      const enabledWeights = {};
      let totalWeight = 0;
      for (const [key, val] of Object.entries(scores)) {
        if (val !== null) {
          enabledWeights[key] = this.weights[key] || 0;
          totalWeight += enabledWeights[key];
        }
      }
      if (totalWeight > 0) {
        scores.overall = Object.entries(scores)
          .filter(([, v]) => v !== null)
          .reduce((sum, [key, val]) => sum + (val * (enabledWeights[key] / totalWeight)), 0);
      } else {
        scores.overall = 0;
      }

      // Health status (skip for null = not applicable services)
      scores.health = {};
      for (const [key, val] of Object.entries(scores)) {
        if (key === 'overall') {
          scores.health[key] = this.getHealth(val);
        } else {
          scores.health[key] = val === null ? '➖' : this.getHealth(val);
        }
      }

      console.log(`[Scorer] ${runId}: Scores calculated`, scores);

      // Store in DB
      await this.storeScores(clientId, scores);

      // Check for alerts
      await this.checkForAlerts(clientId, scores);

      // Log metrics
      const duration = Date.now() - startTime;
      await this.logScoringRun(clientId, runId, scores, duration);

      console.log(`[Scorer] ${runId}: Complete! Duration: ${duration}ms`);
      return scores;

    } catch (error) {
      console.error(`[Scorer] ${runId}: ERROR`, error.message);
      await this.logScoringError(clientId, runId, error);
      throw error;
    }
  }

  /**
   * Gather data from cache (no new API calls!)
   */
  async gatherData(clientId) {
    return new Promise((resolve) => {
      // Get latest cached data for this client
      db.all(
        `SELECT key, data FROM api_cache 
         WHERE key LIKE ? AND expires_at > datetime('now')
         ORDER BY fetched_at DESC
         LIMIT 20`,
        [`${clientId}-%`],
        (err, rows) => {
          const data = {
            seo: null,
            googleAds: null,
            metaAds: null,
            analytics: null,
            bi: null
          };

          // Parse cached data
          if (rows) {
            rows.forEach(row => {
              try {
                const parsed = JSON.parse(row.data);
                if (row.key.includes('ads')) data.googleAds = parsed;
                if (row.key.includes('meta')) data.metaAds = parsed;
                if (row.key.includes('analytics') || row.key.includes('ga4')) data.analytics = parsed;
                if (row.key.includes('seo') || row.key.includes('gsc')) data.seo = parsed;
                if (row.key.includes('revenue') || row.key.includes('bi')) data.bi = parsed;
              } catch (e) {
                // Skip invalid data
              }
            });
          }

          resolve(data);
        }
      );
    });
  }

  /**
   * SEO Score (0-100)
   * Based on: indexing %, ranking position, content velocity
   */
  calculateSEOScore(data) {
    if (!data) return 0;

    // Indexed pages percentage
    const indexed = Math.min(100, (data.indexed || 0) / (data.target || 1) * 100);

    // Ranking position (lower is better)
    // Avg position 1-5 = 100pts, 5-10 = 50pts, 10+ = 0pts
    const avgRank = data.avg_rank || 50;
    const ranking = Math.max(0, 100 - (avgRank * 5));

    // Content velocity (articles per week)
    const velocity = Math.min(100, (data.articles_per_week || 0) * 20);

    return (indexed * 0.4) + (ranking * 0.4) + (velocity * 0.2);
  }

  /**
   * Google Ads Score (0-100)
   * Based on: ROAS, CPA efficiency, consistency
   */
  calculateGoogleAdsScore(data) {
    if (!data) return 0;

    // ROAS (Return on Ad Spend)
    // Target: 2.0x, so 2.0 = 100pts
    const roasScore = Math.min(100, ((data.roas || 0) / 2.0) * 100);

    // CPA efficiency
    // Lower CPA is better, compared to target CPA
    const targetCPA = data.target_cpa || data.cpa || 1;
    const efficiency = Math.min(100, (targetCPA / (data.cpa || targetCPA)) * 100);

    // Consistency (std dev of daily ROAS)
    const consistency = Math.min(100, ((data.consistency || 0) * 100));

    return (roasScore * 0.5) + (efficiency * 0.3) + (consistency * 0.2);
  }

  /**
   * Meta Ads Score (0-100)
   * Based on: CTR, ROAS, audience quality
   */
  calculateMetaAdsScore(data) {
    if (!data || !data.roas) return 0;  // No data = 0

    // CTR (Click-Through Rate)
    // 0.1% CTR = 100pts, 0.01% = 10pts
    const ctrScore = Math.min(100, ((data.ctr || 0) * 1000));

    // ROAS
    const roasScore = Math.min(100, ((data.roas || 0) / 2.0) * 100);

    // Audience quality (1 - overlap %)
    const quality = Math.min(100, ((1 - (data.audience_overlap || 0)) * 100));

    return (ctrScore * 0.3) + (roasScore * 0.5) + (quality * 0.2);
  }

  /**
   * Analytics Score (0-100)
   * Based on: bounce rate, conversion rate, traffic growth
   */
  calculateAnalyticsScore(data) {
    if (!data) return 0;

    // Bounce rate (lower is better)
    // 50% bounce = 50pts, 30% bounce = 70pts
    const bounceScore = Math.min(100, 100 - (data.bounce_rate || 100));

    // Conversion rate
    // 1% conversion = 100pts, 0.1% = 10pts
    const conversionScore = Math.min(100, ((data.conversion_rate || 0) * 100));

    // Traffic (users)
    // 1000 users = 100pts
    const trafficScore = Math.min(100, ((data.users || 0) / 1000) * 100);

    return (bounceScore * 0.35) + (conversionScore * 0.5) + (trafficScore * 0.15);
  }

  /**
   * BI Score (0-100)
   * Based on: revenue growth, margin, LTV
   */
  calculateBIScore(data) {
    if (!data || !data.revenue) return 0;

    // Growth rate (month-over-month)
    // 10% growth = 100pts
    const growthScore = Math.min(100, ((data.growth_rate || 0) * 10));

    // Profit margin
    // 50% margin = 100pts
    const marginScore = Math.min(100, ((data.margin || 0) * 2));

    // LTV (Customer Lifetime Value)
    // Rp 10M LTV = 100pts
    const ltv = data.ltv || data.avg_ltv || 0;
    const ltvScore = Math.min(100, (ltv / 10000000) * 100);

    return (growthScore * 0.4) + (marginScore * 0.3) + (ltvScore * 0.3);
  }

  /**
   * Get health status emoji
   */
  getHealth(score) {
    if (score >= 70) return '🟢';  // Green: Healthy
    if (score >= 40) return '🟡';  // Yellow: At risk
    return '🔴';                    // Red: Critical
  }

  /**
   * Store scores in DB
   */
  async storeScores(clientId, scores) {
    return new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO division_scores 
         (client_id, seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [
          clientId,
          scores.seo,
          scores.googleAds,
          scores.metaAds,
          scores.analytics,
          scores.bi,
          scores.overall
        ],
        (err) => {
          if (err) reject(err);
          else resolve();
        }
      );
    });
  }

  /**
   * Check for alerts (score drop, critical threshold)
   */
  async checkForAlerts(clientId, scores) {
    return new Promise((resolve) => {
      // Get previous score
      db.get(
        `SELECT overall_score FROM division_scores 
         WHERE client_id = ? AND created_at < datetime('now')
         ORDER BY created_at DESC LIMIT 1`,
        [clientId],
        async (err, row) => {
          if (!row) {
            resolve();  // First run
            return;
          }

          const previousScore = row.overall_score || 0;
          const delta = scores.overall - previousScore;

          // Alert if drop > 10 points
          if (delta < -10) {
            console.warn(`[Scorer] ALERT: Score drop for ${clientId}: ${previousScore} → ${scores.overall}`);
            await this.logAlert('WARNING', `Score drop for ${clientId}`, {
              previousScore,
              currentScore: scores.overall,
              delta
            });
          }

          // Critical alert if score < 20
          if (scores.overall < 20) {
            console.error(`[Scorer] ALERT: Critical score for ${clientId}: ${scores.overall}`);
            await this.logAlert('CRITICAL', `Critical score for ${clientId}`, scores);
          }

          resolve();
        }
      );
    });
  }

  /**
   * Log scoring run
   */
  async logScoringRun(clientId, runId, scores, duration) {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO scoring_runs (client_id, run_id, scores_json, duration_ms, run_at)
         VALUES (?, ?, ?, ?, datetime('now'))`,
        [clientId, runId, JSON.stringify(scores), duration],
        () => resolve()
      );
    });
  }

  /**
   * Log scoring error
   */
  async logScoringError(clientId, runId, error) {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO watchdog_events (event_type, severity, component, message, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        ['scoring_error', 'error', 'division-scorer', error.message, JSON.stringify({ clientId, runId })],
        () => resolve()
      );
    });
  }

  /**
   * Log alert
   */
  async logAlert(severity, title, data) {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO watchdog_events (event_type, severity, component, message, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        ['score_alert', severity.toLowerCase(), 'division-scorer', title, JSON.stringify(data)],
        () => resolve()
      );
    });
  }
}

module.exports = { DivisionScorer };

// ============= TESTING =============
if (require.main === module) {
  (async () => {
    const scorer = new DivisionScorer();

    console.log('\n=== DIVISION SCORER TEST ===\n');

    // Test 1: Score calculations with sample data
    console.log('Test 1: Individual Score Calculations');

    const seoScore = scorer.calculateSEOScore({
      indexed: 1500,
      target: 2000,
      avg_rank: 8,
      articles_per_week: 2
    });
    console.log(`  SEO Score: ${seoScore.toFixed(1)}/100`);

    const adsScore = scorer.calculateGoogleAdsScore({
      roas: 2.5,
      cpa: 50000,
      target_cpa: 60000,
      consistency: 0.85
    });
    console.log(`  Google Ads Score: ${adsScore.toFixed(1)}/100`);

    const metaScore = scorer.calculateMetaAdsScore({
      ctr: 0.008,
      roas: 1.8,
      audience_overlap: 0.2
    });
    console.log(`  Meta Ads Score: ${metaScore.toFixed(1)}/100`);

    const analyticsScore = scorer.calculateAnalyticsScore({
      bounce_rate: 0.35,
      conversion_rate: 0.025,
      users: 5000
    });
    console.log(`  Analytics Score: ${analyticsScore.toFixed(1)}/100`);

    const biScore = scorer.calculateBIScore({
      revenue: 100000000,
      growth_rate: 0.15,
      margin: 0.3,
      ltv: 5000000
    });
    console.log(`  BI Score: ${biScore.toFixed(1)}/100`);

    // Test 2: Overall score calculation
    console.log('\nTest 2: Overall Score Calculation');
    const testScores = {
      seo: seoScore,
      googleAds: adsScore,
      metaAds: metaScore,
      analytics: analyticsScore,
      bi: biScore
    };

    const overall = (
      (testScores.seo * 0.20) +
      (testScores.googleAds * 0.25) +
      (testScores.metaAds * 0.15) +
      (testScores.analytics * 0.25) +
      (testScores.bi * 0.15)
    );
    console.log(`  Overall Score: ${overall.toFixed(1)}/100`);

    // Test 3: Health status
    console.log('\nTest 3: Health Status');
    console.log(`  SEO: ${scorer.getHealth(seoScore)}`);
    console.log(`  Ads: ${scorer.getHealth(adsScore)}`);
    console.log(`  Meta: ${scorer.getHealth(metaScore)}`);
    console.log(`  Analytics: ${scorer.getHealth(analyticsScore)}`);
    console.log(`  BI: ${scorer.getHealth(biScore)}`);
    console.log(`  Overall: ${scorer.getHealth(overall)}`);

    console.log('\n✅ Scorer tests complete!');
    process.exit(0);
  })();
}
