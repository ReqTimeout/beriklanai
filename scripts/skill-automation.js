/**
 * SKILL AUTOMATION — Leverages OpenClaw workspace skills via cron
 * 
 * 4 skill integrations:
 * 1. experimentation-skill → A/B testing cycle (weekly)
 * 2. executive-narrative-skill → Executive reports (weekly)
 * 3. portfolio-strategy-skill → Cross-client optimization (weekly)
 * 4. policy-compliance-skill → Compliance audit (weekly)
 * 
 * Created: 6 April 2026
 */

const sqlite3 = require('sqlite3').verbose();
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { sendAlert } = require('./middleware/alert');
const { optimizeRequest } = require('./middleware/token-optimizer');

const WORKSPACE = '/root/.openclaw/workspace';
const db = new sqlite3.Database(`${WORKSPACE}/agency.db`);
db.configure('busyTimeout', 5000);

function dbAll(sql, p = []) { return new Promise((res, rej) => db.all(sql, p, (e, r) => e ? rej(e) : res(r || []))); }
function dbGet(sql, p = []) { return new Promise((res, rej) => db.get(sql, p, (e, r) => e ? rej(e) : res(r))); }
function dbRun(sql, p = []) { return new Promise((res, rej) => db.run(sql, p, function (e) { e ? rej(e) : res(this); })); }

async function ensureSkillAutomationSchema() {
  await dbRun(`CREATE TABLE IF NOT EXISTS skill_automation_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    skill_name TEXT NOT NULL,
    client_id TEXT,
    result_summary TEXT,
    actions_proposed INTEGER DEFAULT 0,
    status TEXT DEFAULT 'ok',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
}

// ====================================================
// 1. EXPERIMENTATION SKILL — Weekly A/B Testing Cycle
// ====================================================
async function runExperimentationCycle() {
  console.log('[Skill-Experiment] Running A/B experimentation cycle...');
  await ensureSkillAutomationSchema();

  const clients = await dbAll(`SELECT client_id, nama, domain FROM clients WHERE status = 'active'`);
  let proposed = 0;

  for (const client of clients) {
    try {
      // Get recent ads data for experiment candidates
      // PRIMARY: ads_search_terms has REAL keywords (search_term field)
      // FALLBACK: ads_snapshots.keyword is NULL for most clients
      const searchTerms = await dbAll(`
        SELECT search_term, campaign_name, SUM(clicks) as clicks, SUM(impressions) as impressions,
               SUM(conversions) as conversions, SUM(spend) as spend,
               CASE WHEN SUM(conversions) > 0 THEN SUM(spend)/SUM(conversions) ELSE SUM(spend) END as cpa
        FROM ads_search_terms WHERE client_id = ? AND date_ymd >= datetime('now', '-14 day')
        GROUP BY search_term, campaign_name
        ORDER BY spend DESC LIMIT 20`, [client.client_id]);

      const ads = await dbAll(`
        SELECT 'google_ads' as source, campaign_name as name,
               COALESCE(
                 (SELECT search_term FROM ads_search_terms st WHERE st.client_id = ads_snapshots.client_id AND st.campaign_name = ads_snapshots.campaign_name ORDER BY st.spend DESC LIMIT 1),
                 campaign_name
               ) as keyword,
               clicks, impressions, conversions, spend, cpa
        FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-14 day')
        ORDER BY spend DESC LIMIT 20`, [client.client_id]);

      const meta = await dbAll(`
        SELECT 'meta_ads' as source, campaign_name as name, '' as keyword, clicks, impressions, conversions, spend, 0 as cpa
        FROM meta_ads_snapshots WHERE client_id = ? AND created_at >= datetime('now', '-14 day')
        ORDER BY spend DESC LIMIT 10`, [client.client_id]);

      // Get GA4 analytics data
      const analytics = await dbAll(`
        SELECT 'ga4' as source, 'analytics' as name, '' as keyword,
               SUM(clicks) as clicks, 0 as impressions, SUM(conversions) as conversions, 0 as spend, 0 as cpa
        FROM hourly_metrics WHERE client_id = ? AND recorded_at >= datetime('now', '-14 day')
        GROUP BY source`, [client.client_id]);

      // Get GSC data (search console)
      const gsc = await dbAll(`
        SELECT 'gsc' as source, keyword as name, keyword, clicks, impressions, 0 as conversions, 0 as spend, 0 as cpa
        FROM gsc_data WHERE client_id = ? AND date >= datetime('now', '-14 day')
        ORDER BY clicks DESC LIMIT 10`, [client.client_id]);

      // Use search_terms as primary data source if available, otherwise fall back to ads snapshots
      const experimentData = searchTerms.length > 0 ? searchTerms : ads;

      const allData = [...ads, ...meta, ...analytics, ...gsc];

      if (experimentData.length === 0 && meta.length === 0 && analytics.length === 0 && gsc.length === 0) continue;

      // Use LLM with experimentation skill context to propose experiments
      const prompt = `You are an A/B testing expert for advertising campaigns.

Client: ${client.nama} (${client.domain})
Data (${experimentData.length} search terms, 14 days):
${experimentData.slice(0, 12).map(a => `- "${a.search_term || a.keyword || a.name}": ${a.clicks} clicks, ${a.conversions} conv, CPA=Rp${Math.round(a.cpa || 0).toLocaleString()}`).join('\n')}
${meta.length > 0 ? `\nMeta (${meta.length}):\n${meta.slice(0, 3).map(m => `- "${m.campaign_name}": ${m.clicks}clicks`).join('\n')}` : ''}

TASK: Identify TOP 2 experiments (high spend + zero/low conversion = opportunity).

OUTPUT FORMAT — EXACT JSON, no markdown:
[{"experiment_name":"string","test_variant":"string","control_variant":"string","metric":"string","expected_uplift_pct":number,"priority":"string"}]

Examples:
- High spend + 0 conv → test_variant="pause keyword", control="continue current"
- Low spend + some conv → test_variant="increase bid 20%", control="maintain bid"
- High CTR + no conv → test_variant="new landing page", control="current landing page"

Start with [ and end with ]. No explanation. No markdown. Just JSON.`

      const { prompt: llmResult } = await optimizeRequest(prompt, { ads: experimentData, meta }, 'experimentation');
      const result = llmResult || '';

      // Parse experiments — try JSON first, then fallback to markdown table parsing
      let experiments = [];
      try {
        const raw = result || '';
        // METHOD 1: Extract JSON array (robust extraction)
        const jsonMatch = raw.match(/\[\s*\{[\s\S]*?\}\s*\]/);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[0]);
            if (Array.isArray(parsed) && parsed.length > 0) experiments = parsed;
          } catch { /* invalid JSON, try next method */ }
        }
        // METHOD 2: Markdown table fallback parser
        if (experiments.length === 0) {
          const tableMatch = raw.match(/\|\s*[^|]+\|.*\n\|\s*[-:\s|]+\|/);
          if (tableMatch) {
            const lines = raw.split('\n').filter(l => l.trim().startsWith('|') && !l.trim().startsWith('|-') && !l.trim().startsWith(':'));
            for (const line of lines.slice(1)) { // skip header
              const cells = line.split('|').map(c => c.trim()).filter(Boolean);
              if (cells.length >= 3) {
                const name = cells[0].replace(/^#+\s*/, '').replace(/\*\*/g, '').replace(/\*/g, '').trim();
                const clicks = parseFloat(cells[1]) || 0;
                const conv = parseFloat(cells[2]) || 0;
                const cpa = cells[3] ? parseFloat(String(cells[3]).replace(/[^0-9.]/g, '')) || 0 : 0;
                if (name && clicks > 0) {
                  experiments.push({
                    experiment_name: `exp_${name.replace(/\s+/g, '_').toLowerCase().substring(0, 40)}`,
                    test_variant: name,
                    control_variant: `current_${name.split(' ')[0]}`,
                    metric: conv > 0 ? 'CPA_improvement' : 'CTR_improvement',
                    expected_uplift_pct: cpa > 0 ? Math.round((1 - (cpa * 0.8) / cpa) * 100) : 15,
                    priority: clicks > 50 ? 'high' : clicks > 10 ? 'medium' : 'low'
                  });
                }
              }
            }
          }
        }
      } catch { /* parse failure */ }

      if (experiments.length > 0) {
        for (const exp of experiments.slice(0, 3)) {
          await dbRun(`INSERT INTO strategy_action_queue
            (snapshot_id, client_id, report_type, action_area, recommendation, priority, approval_status, queue_type, status)
            VALUES (1, ?, 'skill_automation', 'experiment', ?, 'medium', 'pending', 'brain', 'proposed')`,
            [client.client_id, JSON.stringify(exp)]);
          proposed++;
        }
      }

      await dbRun(`INSERT INTO skill_automation_log (skill_name, client_id, result_summary, actions_proposed)
        VALUES ('experimentation', ?, ?, ?)`,
        [client.client_id, (result || '').slice(0, 500), experiments.length]);

      console.log(`[Skill-Experiment] ${client.nama}: ${experiments.length} experiments proposed | raw_len=${result.length}`);
    } catch (e) {
      console.error(`[Skill-Experiment] Error for ${client.nama}:`, e.message);
    }
  }

  console.log(`[Skill-Experiment] Done: ${proposed} total experiments proposed`);
  return { proposed };
}

// ====================================================
// 2. EXECUTIVE NARRATIVE SKILL — Weekly Executive Report
// ====================================================
async function runExecutiveNarrative() {
  console.log('[Skill-Narrative] Generating executive narratives...');
  await ensureSkillAutomationSchema();

  const clients = await dbAll(`SELECT client_id, nama, domain FROM clients WHERE status = 'active'`);

  for (const client of clients) {
    try {
      // Gather last 7 days data
      const scores = await dbGet(`SELECT * FROM division_scores
        WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`, [client.client_id]);

      const ads = await dbGet(`
        SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(conversions), 0) as conv,
               COALESCE(SUM(clicks), 0) as clicks
        FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-7 day')`, [client.client_id]);

      const articles = await dbGet(`SELECT COUNT(*) as count FROM article_publications
        WHERE client_id = ? AND created_at >= datetime('now', '-7 day')`, [client.client_id]);

      const alerts = await dbAll(`SELECT title, severity FROM competitive_alerts
        WHERE client_id = ? AND created_at >= datetime('now', '-7 day')
        ORDER BY severity DESC LIMIT 5`, [client.client_id]);

      const prompt = `You are generating an executive narrative using the executive-narrative-skill framework.
Contract: What happened → Why it matters → What OpenClaw proposes → What needs approval.

Client: ${client.nama} (${client.domain})
Division Scores: SEO=${scores?.seo_score?.toFixed(0) || 'N/A'}, Ads=${scores?.google_ads_score?.toFixed(0) || 'N/A'}, Meta=${scores?.meta_ads_score?.toFixed(0) || 'N/A'}, Analytics=${scores?.analytics_score?.toFixed(0) || 'N/A'}, Overall=${scores?.overall_score?.toFixed(0) || 'N/A'}
Week Spend: Rp${ads?.spend?.toLocaleString() || 0}, Conversions: ${ads?.conv || 0}, Clicks: ${ads?.clicks || 0}
Articles Published: ${articles?.count || 0}
Competitive Alerts: ${alerts.length > 0 ? alerts.map(a => `${a.severity}: ${a.title}`).join('; ') : 'None'}

Generate a 4-part executive narrative (max 300 words):
1. WHAT HAPPENED this week
2. WHY IT MATTERS to the business
3. WHAT WE PROPOSE next
4. WHAT NEEDS YOUR APPROVAL

Use professional tone, data-backed, no jargon. Include confidence level and risk.`;

      const { prompt: narrative } = await optimizeRequest(prompt, {}, 'executive-narrative');

      // Store narrative
      const narrativePath = path.join(WORKSPACE, 'memory', 'narratives');
      fs.mkdirSync(narrativePath, { recursive: true });
      const filename = `${client.domain.replace(/\./g, '-')}-week-${new Date().toISOString().slice(0, 10)}.md`;
      fs.writeFileSync(path.join(narrativePath, filename),
        `# Executive Narrative — ${client.nama}\n**Week of ${new Date().toISOString().slice(0, 10)}**\n\n${narrative || 'No data available.'}\n`);

      await dbRun(`INSERT INTO skill_automation_log (skill_name, client_id, result_summary)
        VALUES ('executive-narrative', ?, ?)`, [client.client_id, (narrative || '').slice(0, 500)]);

      console.log(`[Skill-Narrative] ${client.nama}: narrative generated → ${filename}`);
    } catch (e) {
      console.error(`[Skill-Narrative] Error for ${client.nama}:`, e.message);
    }
  }

  return { status: 'ok' };
}

// ====================================================
// 3. PORTFOLIO STRATEGY SKILL — Cross-Client Optimization
// ====================================================
async function runPortfolioStrategy() {
  console.log('[Skill-Portfolio] Running cross-client portfolio optimization...');
  await ensureSkillAutomationSchema();

  const clients = await dbAll(`SELECT c.client_id, c.nama, c.domain,
    ds.seo_score, ds.google_ads_score, ds.meta_ads_score, ds.analytics_score, ds.bi_score, ds.overall_score
    FROM clients c
    LEFT JOIN division_scores ds ON ds.client_id = c.client_id
      AND ds.created_at = (SELECT MAX(d2.created_at) FROM division_scores d2 WHERE d2.client_id = c.client_id)
    WHERE c.status = 'active'`);

  if (clients.length < 1) { console.log('[Skill-Portfolio] No clients.'); return { status: 'skip' }; }

  // Calculate portfolio priority per skill formula: Priority = 0.45×growth + 0.35×efficiency - 0.20×risk
  const portfolio = [];
  for (const c of clients) {
    const adsPerf = await dbGet(`
      SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(conversions), 0) as conv
      FROM ads_snapshots WHERE client_id = ? AND timestamp >= datetime('now', '-30 day')`, [c.client_id]);

    const growth = (c.overall_score || 0) / 100; // normalized 0-1
    const efficiency = adsPerf.spend > 0 ? Math.min(1, (adsPerf.conv * 100000) / adsPerf.spend / 4) : 0;
    const risk = c.overall_score < 30 ? 0.8 : c.overall_score < 50 ? 0.4 : 0.1;
    const priority = Math.round((0.45 * growth + 0.35 * efficiency - 0.20 * risk) * 100);

    portfolio.push({
      clientId: c.client_id, nama: c.nama, domain: c.domain,
      scores: { seo: c.seo_score, ads: c.google_ads_score, meta: c.meta_ads_score, analytics: c.analytics_score, overall: c.overall_score },
      priority: Math.max(0, Math.min(100, priority)),
      growth: (growth * 100).toFixed(0), efficiency: (efficiency * 100).toFixed(0), risk: (risk * 100).toFixed(0),
      decision: priority >= 75 ? 'SCALE' : priority >= 50 ? 'OPTIMIZE' : 'PROTECT & FIX',
      spend30d: adsPerf.spend, conv30d: adsPerf.conv
    });
  }

  portfolio.sort((a, b) => b.priority - a.priority);

  // Generate portfolio summary with LLM
  const prompt = `You are a portfolio strategist using the portfolio-strategy-skill.
  
Portfolio (${portfolio.length} clients):
${portfolio.map(p => `- ${p.nama}: Priority=${p.priority}, Decision=${p.decision}, Overall=${p.scores.overall?.toFixed(0) || 'N/A'}, Spend=Rp${p.spend30d}, Conv=${p.conv30d}`).join('\n')}

Provide:
1. Budget allocation recommendation (% per client)
2. Top 3 actions per client (24h urgency + 7d plan)
3. Cross-client learnings (what works for one, apply to others)
4. Executive summary (3 sentences max)

Output structured JSON: {allocation: [{client, pct}], actions: [{client, action_24h, action_7d}], learnings: [string], summary: string}`;

  const { prompt: result } = await optimizeRequest(prompt, { portfolio }, 'portfolio-strategy');

  // Store portfolio analysis
  const portfolioPath = path.join(WORKSPACE, 'memory', 'portfolio');
  fs.mkdirSync(portfolioPath, { recursive: true });
  fs.writeFileSync(path.join(portfolioPath, `portfolio-${new Date().toISOString().slice(0, 10)}.json`),
    JSON.stringify({ date: new Date().toISOString(), portfolio, analysis: result }, null, 2));

  await dbRun(`INSERT INTO skill_automation_log (skill_name, result_summary, actions_proposed)
    VALUES ('portfolio-strategy', ?, ?)`, [(result || '').slice(0, 500), portfolio.length]);

  // Send Telegram summary
  if (portfolio.length > 0) {
    await sendAlert('INFO', `📊 Portfolio Strategy Update\n\n${portfolio.map(p =>
      `${p.decision === 'SCALE' ? '🚀' : p.decision === 'OPTIMIZE' ? '⚡' : '🛡️'} ${p.nama}: ${p.decision} (Priority ${p.priority})`
    ).join('\n')}\n\nDetail: memory/portfolio/`);
  }

  console.log(`[Skill-Portfolio] Done: ${portfolio.length} clients analyzed`);
  return { status: 'ok', portfolio };
}

// ====================================================
// 4. POLICY COMPLIANCE SKILL — Automated Compliance Audit
// ====================================================
async function runComplianceAudit() {
  console.log('[Skill-Compliance] Running compliance audit...');
  await ensureSkillAutomationSchema();

  const results = { total: 0, compliant: 0, violations: [], warnings: [] };

  // Check 1: All recent cron executions have required skill
  const recentTasks = await dbAll(`
    SELECT key, worker_name, status, last_run, error_message
    FROM worker_status WHERE last_run >= datetime('now', '-24 hours')
    ORDER BY last_run DESC`);

  for (const task of recentTasks) {
    results.total++;
    if (task.status === 'error') {
      results.violations.push({
        type: 'task_failure', task: task.worker_name,
        detail: task.error_message?.slice(0, 200), severity: 'warning'
      });
    } else {
      results.compliant++;
    }
  }

  // Check 2: Credential health
  const creds = await dbAll(`
    SELECT platform, scope, client_id, is_valid, response_ms
    FROM credential_checks
    WHERE checked_at = (SELECT MAX(checked_at) FROM credential_checks cc WHERE cc.platform = credential_checks.platform AND cc.client_id = credential_checks.client_id)`);

  for (const cred of creds) {
    results.total++;
    if (!cred.is_valid) {
      results.violations.push({
        type: 'credential_invalid', platform: cred.platform,
        client: cred.client_id, severity: 'critical'
      });
    } else if (cred.response_ms > 5000) {
      results.warnings.push({
        type: 'slow_credential', platform: cred.platform,
        response_ms: cred.response_ms, severity: 'info'
      });
      results.compliant++;
    } else {
      results.compliant++;
    }
  }

  // Check 3: Queue items not stale (no items > 72h pending)
  const staleQueue = await dbAll(`
    SELECT COUNT(*) as count FROM strategy_action_queue
    WHERE approval_status = 'pending' AND created_at < datetime('now', '-72 hours')`);

  if (staleQueue[0]?.count > 0) {
    results.violations.push({
      type: 'stale_queue', count: staleQueue[0].count,
      detail: `${staleQueue[0].count} items pending > 72h`, severity: 'warning'
    });
  }

  // Check 4: Data integrity — orphaned records
  const orphans = await dbGet(`
    SELECT COUNT(*) as count FROM keywords k
    LEFT JOIN clients c ON c.client_id = k.client_id
    WHERE c.client_id IS NULL`);

  if (orphans?.count > 0) {
    results.violations.push({
      type: 'orphaned_data', table: 'keywords', count: orphans.count, severity: 'info'
    });
  }

  // Compliance score
  const complianceRate = results.total > 0 ? ((results.compliant / results.total) * 100).toFixed(1) : 100;
  const status = results.violations.filter(v => v.severity === 'critical').length > 0 ? 'FAIL' :
                 results.violations.length > 3 ? 'WARNING' : 'PASS';

  await dbRun(`INSERT INTO skill_automation_log (skill_name, result_summary, actions_proposed, status)
    VALUES ('compliance-audit', ?, ?, ?)`,
    [JSON.stringify({ rate: complianceRate, violations: results.violations.length, status }),
     results.violations.length, status.toLowerCase()]);

  // Alert if critical violations
  if (results.violations.filter(v => v.severity === 'critical').length > 0) {
    await sendAlert('CRITICAL', `🚨 Compliance Audit: ${status}\n\nRate: ${complianceRate}%\nViolations:\n${results.violations
      .filter(v => v.severity === 'critical').map(v => `❌ ${v.type}: ${v.detail || v.platform || ''}`).join('\n')}`);
  }

  console.log(`[Skill-Compliance] Done: ${complianceRate}% compliant, ${results.violations.length} violations, status=${status}`);
  return { complianceRate, status, violations: results.violations, warnings: results.warnings };
}

module.exports = {
  runExperimentationCycle,
  runExecutiveNarrative,
  runPortfolioStrategy,
  runComplianceAudit
};
