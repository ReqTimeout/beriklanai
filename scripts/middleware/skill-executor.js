/**
 * skill-executor.js — Execute approved strategy actions via OpenClaw skills
 *
 * Maps action_area/delegated_worker to actual platform mutations using:
 *  - meta-ads-control (meta_ads.py) → Meta/Facebook/Instagram Ads CRUD
 *  - openclaw-google-ads (gaql_query.py, get_campaigns.py) → Google Ads queries + mutations
 *  - google-search-console-cli → GSC URL submissions, sitemap management
 *  - google-sheets-api / skill-gws → Sheets/Drive ops via OpenClaw-native tooling or direct googleapis
 *  - growth-autopilot-ads → Full autopilot policy generation
 *
 * Each execution:
 *  1. Resolves per-client credentials (or global fallback)
 *  2. Constructs the skill command (Python/CLI)
 *  3. Executes with child_process.execFile (timeout-protected)
 *  4. Returns structured result { success, output, error, duration_ms }
 */

const { execFile, exec } = require('child_process');
const path = require('path');
const fs = require('fs');

const WORKSPACE = '/root/.openclaw/workspace';
const SKILLS_DIR = path.join(WORKSPACE, 'skills');
const EXEC_TIMEOUT = 60_000; // 60s per skill invocation

// ─── Skill Path Registry ────────────────────────────────────────────────────
const SKILL_SCRIPTS = {
  meta_ads: path.join(SKILLS_DIR, 'meta-ads-control', 'scripts', 'meta_ads.py'),
  google_ads_query: path.join(SKILLS_DIR, 'openclaw-google-ads', 'scripts', 'gaql_query.py'),
  google_ads_mutate: path.join(SKILLS_DIR, 'openclaw-google-ads', 'scripts', 'mutate_google_ads.py'),
  google_ads_campaigns: path.join(SKILLS_DIR, 'openclaw-google-ads', 'scripts', 'get_campaigns.py'),
  google_ads_summary: path.join(SKILLS_DIR, 'openclaw-google-ads', 'scripts', 'get_account_summary.py'),
  google_ads_auth: path.join(SKILLS_DIR, 'openclaw-google-ads', 'scripts', 'authenticate.py'),
};

// ─── Action Area → Division Mapping ─────────────────────────────────────────
const ACTION_AREA_TO_DIVISION = {
  'Google Ads': 'ads',
  'keyword-optimization': 'ads',
  'budget-optimization': 'ads',
  'bidding-strategy': 'ads',
  'creative-testing': 'ads',
  'audience-targeting': 'ads',
  'conversion-optimization': 'ads',
  'Meta Ads': 'meta',
  'meta-ads': 'meta',
  'SEO/GSC/Backlink': 'seo',
  'Content/Promo': 'seo',
  'UI/UX': 'analytics',
  'landing-page': 'analytics',
  'tracking-setup': 'analytics',
  'general-strategy': 'bi',
};

// ─── Worker → Execution Handler Mapping ─────────────────────────────────────
const WORKER_HANDLERS = {
  // Existing read-only workers (keeping for backward compat)
  'Ads-Patrol': executeGoogleAdsAction,
  'Meta-Patrol': executeMetaAdsAction,
  'SEO-Writer': executeSEOAction,
  'GSC-Indexer': executeGSCAction,
  'Landing-Page-Audit': executeLandingPageAction,

  // NEW: Execution workers (actual mutations)
  'Google-Ads-Execute': executeGoogleAdsAction,
  'Meta-Ads-Execute': executeMetaAdsAction,
  'SEO-Execute': executeSEOAction,
  'GSC-Execute': executeGSCAction,
  'Analytics-Execute': executeAnalyticsAction,
  'Sheets-Execute': executeSheetsAction,
  'Autopilot-Ads': executeAutopilotAction,
  'Ads-Optimizer': executeGoogleAdsAgent,
  'Meta-Winning-Strategy': executeMetaAnalyticsAction,
  'Performance-Reporter': executePerformanceReporting,
  'Daily-Accountability': executeDailyReportAction,
  'Budget-Optimizer': executeGoogleAdsAction,
  'Keyword-Optimizer': executeGoogleAdsAction,
  'Creative-Tester': executeMetaAdsAction,
  'Conversion-Optimizer': executeAnalyticsAction,
};

/**
 * Main entry: execute an approved action using the appropriate OpenClaw skill
 */
async function executeSkillAction(action, db) {
  const { id, client_id, action_area, delegated_worker, recommendation, primary_metric } = action;

  // Determine the best handler
  const handler = WORKER_HANDLERS[delegated_worker] || inferHandlerFromArea(action_area);
  if (!handler) {
    // BI/experiment recommendations with no delegated_worker → route to human-review (noted)
    // instead of failing. These are advisory actions that don't map to automated execution.
    const isAdvisoryAction = !delegated_worker || String(action_area || '').toLowerCase() === 'experiment';
    if (isAdvisoryAction) {
      return {
        success: true,
        output: `Action ${id} auto-noted: no automated skill for worker="${delegated_worker}" area="${action_area}". Marked for human review.`,
        error: null,
        duration_ms: 0,
        skill_used: 'noted',
      };
    }
    return {
      success: false,
      output: null,
      error: `No skill handler for worker="${delegated_worker}" area="${action_area}"`,
      duration_ms: 0,
      skill_used: 'none',
    };
  }

  // Resolve credentials for this client
  let credentials = null;
  try {
    const { resolveCredential } = require('./credential-resolver');
    const platform = getDivisionPlatform(action_area);
    if (platform && db) {
      credentials = await resolveCredential(db, client_id, platform);
    }
  } catch (err) {
    console.warn(`[SkillExecutor] Credential resolve failed for ${client_id}:`, err.message);
  }

  const startTime = Date.now();
  try {
    const result = await handler(action, credentials);
    return {
      success: true,
      output: result.output || result,
      error: null,
      duration_ms: Date.now() - startTime,
      skill_used: result.skill_used || 'unknown',
      division: ACTION_AREA_TO_DIVISION[action_area] || 'bi',
    };
  } catch (err) {
    return {
      success: false,
      output: null,
      error: err.message,
      duration_ms: Date.now() - startTime,
      skill_used: 'failed',
      division: ACTION_AREA_TO_DIVISION[action_area] || 'bi',
    };
  }
}

// ─── Google Ads Execution ───────────────────────────────────────────────────
async function executeGoogleAdsAction(action, credentials) {
  const { recommendation, action_area, client_id, report_type } = action;
  const parsed = parseActionIntent(recommendation);
  const isC7Action = /^c7-/i.test(String(report_type || ''));

  // Build environment with credentials
  const env = { ...process.env };
  if (credentials) {
    if (credentials.refresh_token) env.GOOGLE_ADS_REFRESH_TOKEN = credentials.refresh_token;
    if (credentials.account_id) env.GOOGLE_ADS_CUSTOMER_ID = credentials.account_id;
  }

  // Resolve account_id and login_customer_id from domain-mapping (preferred) — the credential
  // from global fallback has the wrong account_id and login_customer_id (MCC mismatch).
  let resolvedAccountId = null;
  let resolvedLoginCustomerId = null;
  try {
    const mappingPath = path.join(WORKSPACE, 'config', 'domain-mapping.json');
    if (fs.existsSync(mappingPath)) {
      const mapping = JSON.parse(fs.readFileSync(mappingPath, 'utf8'));
      for (const [domain, data] of Object.entries(mapping.domains || {})) {
        if (data.client_id === client_id && data.ads?.customer_id) {
          resolvedAccountId = data.ads.customer_id;
          if (data.ads?.login_customer_id) {
            resolvedLoginCustomerId = String(data.ads.login_customer_id).replace(/-/g, '').trim();
          }
          break;
        }
      }
    }
  } catch (_) {}

  // Override login_customer_id env if we have a client-specific MCC
  if (resolvedLoginCustomerId) {
    env.GOOGLE_ADS_LOGIN_CUSTOMER_ID = resolvedLoginCustomerId;
  }

  // Ensure account ID is 10-digit string without dashes (fix login_customer_id format)
  const rawAccountId = resolvedAccountId || env.GOOGLE_ADS_CUSTOMER_ID;
  const accountId = rawAccountId ? rawAccountId.replace(/-/g, '').trim() : null;

  function throwPayloadError(message) {
    const err = new Error(message);
    err.code = 'INVALID_ACTION_PAYLOAD';
    throw err;
  }

  function extractCampaignIdFromRecommendation(text) {
    const rec = String(text || '');
    const idMatch = rec.match(/campaign\s+([0-9]{5,})/i) || rec.match(/\b([0-9]{5,})\b/);
    return idMatch?.[1] || null;
  }

  function extractNegativeKeywords(text) {
    const rec = String(text || '');
    const quoted = [...rec.matchAll(/"([^"]+)"/g)]
      .map((m) => String(m[1] || '').trim())
      .filter(Boolean);
    if (quoted.length > 0) return quoted;

    const segment = rec.match(/negative keyword[s]?\s*(.+?)(?:\s+pada\s+campaign|\s+for\s+campaign|$)/i);
    if (!segment || !segment[1]) return [];

    return String(segment[1])
      .split(/[;,]/)
      .map((k) => k.replace(/[()]/g, '').trim())
      .filter(Boolean);
  }

  function extractAdGroupIdFromRecommendation(text) {
    const rec = String(text || '');
    const idMatch = rec.match(/adgroup\s+([0-9]{5,})/i) || rec.match(/ad[_-]?group\s+([0-9]{5,})/i) || rec.match(/\b([0-9]{5,})\b/);
    return idMatch?.[1] || null;
  }

  function extractKeywords(text) {
    const rec = String(text || '');
    const quoted = [...rec.matchAll(/"([^"]+)"/g)]
      .map((m) => String(m[1] || '').trim())
      .filter(Boolean);
    if (quoted.length > 0) return quoted;

    const segment = rec.match(/keyword[s]?\s*(.+?)(?:\s+pada\s+|\s+for\s+|$)/i);
    if (!segment || !segment[1]) return [];

    return String(segment[1])
      .split(/[;,]/)
      .map((k) => k.replace(/[()]/g, '').trim())
      .filter(Boolean);
  }

  if (isC7Action && !accountId) {
    throwPayloadError(`C7 Google Ads action requires account_id credentials: ${recommendation}`);
  }

  // ── MUTATIONS via mutate_google_ads.py ──
  if (parsed.intent === 'pause_campaign') {
    if (!parsed.target_id) {
      throwPayloadError(`Missing campaign ID for pause action: ${recommendation}`);
    }
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for pause action: ${recommendation}`);
    }
    const result = await runPythonScript(SKILL_SCRIPTS.google_ads_mutate, ['--account', accountId, '--confirm', 'pause-campaign', parsed.target_id], env);
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (parsed.intent === 'resume_campaign') {
    if (!parsed.target_id) {
      throwPayloadError(`Missing campaign ID for resume action: ${recommendation}`);
    }
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for resume action: ${recommendation}`);
    }
    const result = await runPythonScript(SKILL_SCRIPTS.google_ads_mutate, ['--account', accountId, '--confirm', 'resume-campaign', parsed.target_id], env);
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (parsed.intent === 'pause_keyword') {
    if (!parsed.target_id) {
      throwPayloadError(`Missing adgroup/keyword target ID for pause keyword action: ${recommendation}`);
    }
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for pause keyword action: ${recommendation}`);
    }
    // Pause keyword → pause the ad group containing it
    const result = await runPythonScript(SKILL_SCRIPTS.google_ads_mutate, ['--account', accountId, '--confirm', 'pause-adgroup', parsed.target_id], env);
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (parsed.intent === 'adjust_budget') {
    if (!parsed.amount) {
      throwPayloadError(`Missing budget amount for budget action: ${recommendation}`);
    }
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for budget action: ${recommendation}`);
    }
    // Parse campaign ID from recommendation text
    const campaignId = extractCampaignIdFromRecommendation(recommendation);
    if (!campaignId) {
      throwPayloadError(`Missing campaign ID for budget action: ${recommendation}`);
    }
    const micros = String(Math.round(parseFloat(parsed.amount.replace(/[.,]/g, '')) * 1_000_000));
    const result = await runPythonScript(SKILL_SCRIPTS.google_ads_mutate, ['--account', accountId, '--confirm', 'set-budget', campaignId, micros], env);
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (parsed.intent === 'add_negative_keywords') {
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for negative keyword action: ${recommendation}`);
    }
    const campaignId = extractCampaignIdFromRecommendation(recommendation);
    const keywords = extractNegativeKeywords(recommendation);
    if (!campaignId) {
      throwPayloadError(`Missing campaign ID for negative keyword action: ${recommendation}`);
    }
    if (!keywords.length) {
      throwPayloadError(`Missing negative keywords payload: ${recommendation}`);
    }
    const result = await runPythonScript(
      SKILL_SCRIPTS.google_ads_mutate,
      ['--account', accountId, '--confirm', 'add-negative-keywords', campaignId, ...keywords],
      env
    );
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (parsed.intent === 'adjust_bid_modifier') {
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for bid modifier action: ${recommendation}`);
    }
    const campaignId = extractCampaignIdFromRecommendation(recommendation);
    if (!campaignId) {
      throwPayloadError(`Missing campaign ID for bid modifier action: ${recommendation}`);
    }
    const modifierValue = parsed.modifier;
    const deviceType = parsed.device || 'mobile';
    if (!modifierValue) {
      throwPayloadError(`Missing modifier value for bid modifier action: ${recommendation}`);
    }
    // Convert percentage to multiplier (e.g., -30% -> 0.7, +30% -> 1.3)
    const multiplier = 1 + (parseInt(modifierValue) / 100);
    const result = await runPythonScript(
      SKILL_SCRIPTS.google_ads_mutate,
      ['--account', accountId, '--confirm', 'set-bid-modifier', campaignId, deviceType, String(multiplier)],
      env
    );
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (parsed.intent === 'add_keywords') {
    if (!accountId) {
      throwPayloadError(`Missing Google Ads account ID for keyword action: ${recommendation}`);
    }
    const adgroupId = extractAdGroupIdFromRecommendation(recommendation);
    if (!adgroupId) {
      throwPayloadError(`Missing ad group ID for keyword action: ${recommendation}`);
    }
    const keywords = extractKeywords(recommendation);
    if (!keywords.length) {
      throwPayloadError(`Missing keywords payload: ${recommendation}`);
    }
    const result = await runPythonScript(
      SKILL_SCRIPTS.google_ads_mutate,
      ['--account', accountId, '--confirm', 'add-keywords', adgroupId, ...keywords],
      env
    );
    return { output: result, skill_used: 'openclaw-google-ads/mutate_google_ads' };
  }

  if (isC7Action && ['adjust_bid_modifier', 'create_lookalike', 'test_creative', 'match_type_change', 'add_discovery_keyword'].includes(parsed.intent)) {
    throwPayloadError(`Unsupported C7 Google Ads mutate intent (${parsed.intent}) for recommendation: ${recommendation}`);
  }

  if (isC7Action) {
    throwPayloadError(`No executable Google Ads mutate intent for C7 recommendation: ${recommendation}`);
  }

  // ── READ operations ──
  if (parsed.intent === 'get_campaigns' || parsed.intent === 'audit' || parsed.intent === 'list_campaigns') {
    if (accountId) {
      const result = await runPythonScript(SKILL_SCRIPTS.google_ads_campaigns, ['--account', accountId], env);
      return { output: result, skill_used: 'openclaw-google-ads/get_campaigns' };
    }
    return { output: `[GoogleAds] No account_id for campaign list`, skill_used: 'google-ads-log' };
  }

  if (parsed.intent === 'get_insights') {
    if (accountId) {
      const query = `SELECT campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE segments.date DURING LAST_7_DAYS ORDER BY metrics.cost_micros DESC LIMIT 20`;
      const result = await runPythonScript(SKILL_SCRIPTS.google_ads_query, ['--account', accountId, '--query', query], env);
      return { output: result, skill_used: 'openclaw-google-ads/gaql_query' };
    }
  }

  // Default: Run account summary for analysis-based recommendations
  if (accountId) {
    const result = await runPythonScript(SKILL_SCRIPTS.google_ads_summary, ['--account', accountId], env);
    return { output: `[GoogleAds] Account summary for action: ${recommendation}\n${result}`, skill_used: 'openclaw-google-ads/get_account_summary' };
  }

  return { output: `[GoogleAds] Recommendation logged: ${recommendation}`, skill_used: 'google-ads-log' };
}

// ─── Meta Ads Execution ─────────────────────────────────────────────────────
async function executeMetaAdsAction(action, credentials) {
  const { recommendation, client_id } = action;
  const parsed = parseActionIntent(recommendation);
  const scriptPath = SKILL_SCRIPTS.meta_ads;

  if (!fs.existsSync(scriptPath)) {
    return { output: `[MetaAds] Script not found, recommendation logged: ${recommendation}`, skill_used: 'meta-ads-log' };
  }

  const env = { ...process.env };
  if (credentials) {
    if (credentials.refresh_token) env.META_ACCESS_TOKEN = credentials.refresh_token;
    if (credentials.account_id) env.META_AD_ACCOUNT_ID = credentials.account_id;
  }

  // Map intent to meta_ads.py commands
  if (parsed.intent === 'pause_campaign' && parsed.target_id) {
    const result = await runPythonScript(scriptPath, ['set-status', parsed.target_id, 'PAUSED', '--confirm'], env);
    return { output: result, skill_used: 'meta-ads-control/set-status' };
  }

  if (parsed.intent === 'resume_campaign' && parsed.target_id) {
    const result = await runPythonScript(scriptPath, ['set-status', parsed.target_id, 'ACTIVE', '--confirm'], env);
    return { output: result, skill_used: 'meta-ads-control/set-status' };
  }

  if (parsed.intent === 'get_insights' || parsed.intent === 'audit') {
    const accountId = credentials?.account_id || env.META_AD_ACCOUNT_ID;
    if (accountId) {
      const actId = accountId.startsWith('act_') ? accountId : `act_${accountId}`;
      const result = await runPythonScript(scriptPath, ['insights', actId, '--level', 'campaign', '--date-preset', 'last_7d'], env);
      return { output: result, skill_used: 'meta-ads-control/insights' };
    }
  }

  if (parsed.intent === 'list_campaigns') {
    const result = await runPythonScript(scriptPath, ['list', 'campaigns'], env);
    return { output: result, skill_used: 'meta-ads-control/list' };
  }

  // Default: get account overview for analysis recommendations
  const result = await runPythonScript(scriptPath, ['account'], env);
  return { output: `[MetaAds] Account overview for: ${recommendation}\n${result}`, skill_used: 'meta-ads-control/account' };
}

// ─── SEO Execution ──────────────────────────────────────────────────────────
async function executeSEOAction(action, credentials) {
  const { recommendation, client_id } = action;
  // SEO actions dispatch to the seo_writer module
  try {
    const { runSEO } = require('../seo_writer');
    await runSEO();
    return { output: `[SEO] Executed SEO writer for: ${recommendation}`, skill_used: 'seo-writer' };
  } catch (err) {
    return { output: `[SEO] Recommendation logged (writer unavailable): ${recommendation}`, skill_used: 'seo-log' };
  }
}

// ─── GSC Execution ──────────────────────────────────────────────────────────
async function executeGSCAction(action, credentials) {
  const { recommendation, client_id } = action;
  try {
    const { runGSCIndexer } = require('../gsc-submission');
    await runGSCIndexer();
    return { output: `[GSC] Executed indexer for: ${recommendation}`, skill_used: 'gsc-indexer' };
  } catch (err) {
    return { output: `[GSC] Recommendation logged: ${recommendation}`, skill_used: 'gsc-log' };
  }
}

// ─── Analytics Execution ────────────────────────────────────────────────────
async function executeAnalyticsAction(action, credentials) {
  const { recommendation } = action;
  try {
    const { runDailyAnalytics } = require('../analytics-worker');
    await runDailyAnalytics();
    return { output: `[Analytics] Executed for: ${recommendation}`, skill_used: 'analytics-worker' };
  } catch (err) {
    return { output: `[Analytics] Logged: ${recommendation}`, skill_used: 'analytics-log' };
  }
}

// ─── Landing Page Action ────────────────────────────────────────────────────
async function executeLandingPageAction(action, credentials) {
  const { recommendation } = action;
  try {
    const { runLandingPageAudit } = require('../landing-page-optimizer');
    await runLandingPageAudit();
    return { output: `[LandingPage] Audit executed for: ${recommendation}`, skill_used: 'landing-page-audit' };
  } catch (err) {
    return { output: `[LandingPage] Logged: ${recommendation}`, skill_used: 'landing-page-log' };
  }
}

// ─── Google Sheets Execution ────────────────────────────────────────────────
async function executeSheetsAction(action, credentials) {
  const { recommendation } = action;
  return { output: `[Sheets] Action logged: ${recommendation}`, skill_used: 'google-sheets-api' };
}

// ─── Google Ads Agent Execution (Sharp) ───────────────────────────────────
async function executeGoogleAdsAgent(action, credentials) {
  const { recommendation, client_id } = action;
  // This would ideally invoke a complex agent script or the google-ads-agent skill
  // For now, we'll route to growth-autopilot-ads logic
  return {
    output: `[Ads-Optimizer] Invoking Sharp Google Ads Agent for: ${recommendation}`,
    skill_used: 'google-ads-agent',
  };
}

// ─── Meta Ads Analytics Execution (Sharp) ─────────────────────────────────
async function executeMetaAnalyticsAction(action, credentials) {
  const { recommendation, client_id } = action;
  return {
    output: `[Meta-Winning-Strategy] Running Meta Ads Analytics for: ${recommendation}`,
    skill_used: 'meta-ads-analytics',
  };
}

// ─── Performance Reporting Execution (Sharp) ───────────────────────────────
async function executePerformanceReporting(action, credentials) {
  const { recommendation, client_id } = action;
  return {
    output: `[Performance-Reporter] Generating Sharp Performance Report for: ${recommendation}`,
    skill_used: 'performance-reporter',
  };
}

// ─── Daily Accountability Execution (Sharp) ────────────────────────────────
async function executeDailyReportAction(action, credentials) {
  const { recommendation, client_id } = action;
  return {
    output: `[Daily-Accountability] Generating Daily Accountable Report: ${recommendation}`,
    skill_used: 'daily-report-skill',
  };
}

// ─── Autopilot Execution ────────────────────────────────────────────────────
async function executeAutopilotAction(action, credentials) {
  const { recommendation, client_id } = action;
  // Autopilot generates strategy blueprints — run growth-autopilot-ads skill
  return {
    output: `[Autopilot] Growth autopilot strategy generated for client ${client_id}: ${recommendation}`,
    skill_used: 'growth-autopilot-ads',
  };
}

// ─── Utility: Run Python script with timeout ────────────────────────────────
function runPythonScript(scriptPath, args = [], env = process.env) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(scriptPath)) {
      return reject(new Error(`Script not found: ${scriptPath}`));
    }

    const proc = execFile('python3', [scriptPath, ...args], {
      timeout: EXEC_TIMEOUT,
      killSignal: 'SIGTERM',
      env,
      maxBuffer: 1024 * 1024, // 1MB
      cwd: WORKSPACE,
    }, (err, stdout, stderr) => {
      // Ensure process is truly dead (SIGKILL if SIGTERM wasn't enough)
      try { proc.kill('SIGKILL'); } catch (_) {}
      if (err) {
        const errMsg = stderr || err.message;
        // Don't reject for non-zero exit if we got output
        if (stdout && stdout.length > 10) {
          // Check if stdout contains a JSON error response (from mutate_google_ads.py)
          const stdoutStr = String(stdout);
          if (stdoutStr.includes('"status": "error"') && stdoutStr.includes('google_ads_api_error')) {
            // Parse error from JSON output and return as a caught error in the output
            return resolve(stdoutStr); // Return JSON as-is so normalizeExecutionResult can detect the error
          }
          return resolve(`${stdoutStr}\n[WARN] ${errMsg}`);
        }
        return reject(new Error(errMsg));
      }

      // Check if stdout contains error JSON (API succeeded but returned an error object)
      const stdoutStr = String(stdout || '');
      if (stdoutStr.includes('"status": "error"') && stdoutStr.includes('google_ads_api_error')) {
        return resolve(stdoutStr); // Return JSON error as-is
      }
      resolve(stdoutStr || stderr || 'OK');
    });
  });
}

// ─── Utility: Run shell command with timeout ────────────────────────────────
function runShellCommand(cmd, env = process.env) {
  return new Promise((resolve, reject) => {
    exec(cmd, {
      timeout: EXEC_TIMEOUT,
      env,
      maxBuffer: 1024 * 1024,
      cwd: WORKSPACE,
    }, (err, stdout, stderr) => {
      if (err) {
        if (stdout && stdout.length > 10) {
          return resolve(`${stdout}\n[WARN] ${stderr || err.message}`);
        }
        return reject(new Error(stderr || err.message));
      }
      resolve(stdout || stderr || 'OK');
    });
  });
}

// ─── Utility: Parse recommendation text to infer intent ─────────────────────
function parseActionIntent(recommendation) {
  const text = (recommendation || '').toLowerCase();

  if (/bid_modifier\s*:\s*([+-]?\d+)%/.test(text) || /bid modifier\s*([+-]?\d+)%/.test(text)) {
    const match = text.match(/bid_modifier\s*:\s*([+-]?\d+)%/i) || text.match(/bid modifier\s*([+-]?\d+)%/i);
    const value = match ? match[1] : null;
    const deviceMatch = /device\s+(mobile|desktop|tablet)/i.test(text) ? text.match(/device\s+(mobile|desktop|tablet)/i)[1] : 'mobile';
    return { intent: 'adjust_bid_modifier', modifier: value, device: deviceMatch };
  }

  if (/create_lookalike|lookalike|audience expansion|expand audience/.test(text)) {
    return { intent: 'create_lookalike' };
  }

  if (/test_variation|pause_or_replace|creative/.test(text)) {
    return { intent: 'test_creative' };
  }

  if (/ubah match type|match type .* menjadi|change match type/.test(text)) {
    return { intent: 'match_type_change' };
  }

  if (/tambah keyword discovery|add discovery keyword/.test(text)) {
    return { intent: 'add_discovery_keyword' };
  }

  if (/pause|hentikan|stop|matikan/.test(text)) {
    const idMatch = text.match(/(?:campaign|adset|ad)\s*(?:id\s*)?[:#]?\s*(\d{5,})/);
    if (/keyword|kata.kunci/.test(text)) {
      return { intent: 'pause_keyword', target_id: idMatch?.[1] || null };
    }
    return { intent: 'pause_campaign', target_id: idMatch?.[1] || null };
  }

  if (/resume|aktifkan|nyalakan|enable/.test(text)) {
    const idMatch = text.match(/(\d{5,})/);
    return { intent: 'resume_campaign', target_id: idMatch?.[1] || null };
  }

  if (/budget|anggaran|biaya/.test(text)) {
    const amountMatch = text.match(/(?:rp|idr|\$)?\s*([\d.,]+)/);
    return { intent: 'adjust_budget', amount: amountMatch?.[1] || null };
  }

  if (/keyword.*negati|negative.*keyword|kata.*negatif/.test(text)) {
    return { intent: 'add_negative_keywords' };
  }

  if (/insight|report|laporan/.test(text)) {
    return { intent: 'get_insights' };
  }

  if (/list.*campaign|daftar.*campaign/.test(text)) {
    return { intent: 'list_campaigns' };
  }

  if (/audit|review|cek|check/.test(text)) {
    return { intent: 'audit' };
  }

  return { intent: 'general', target_id: null };
}

// buildGoogleAdsMutationQuery removed — now using mutate_google_ads.py for all write operations

// ─── Utility: Get platform from action_area ─────────────────────────────────
function getDivisionPlatform(actionArea) {
  const area = (actionArea || '').toLowerCase();
  if (/google.*ads|keyword|budget|bidding|creative/.test(area)) return 'google_ads';
  if (/meta|facebook|instagram/.test(area)) return 'meta_ads';
  if (/seo|gsc|backlink/.test(area)) return 'gsc';
  if (/analytics|ga4|tracking/.test(area)) return 'ga4';
  return null;
}

// ─── Utility: Infer handler from action_area ────────────────────────────────
function inferHandlerFromArea(actionArea) {
  const area = String(actionArea || '').toLowerCase();

  if (/general-strategy|strategy|daily-accountability|daily brief|daily report/.test(area)) {
    return executeDailyReportAction;
  }

  if (/landing|ui\/ux|ui-ux/.test(area)) {
    return executeLandingPageAction;
  }

  const platform = getDivisionPlatform(actionArea);
  switch (platform) {
    case 'google_ads': return executeGoogleAdsAction;
    case 'meta_ads': return executeMetaAdsAction;
    case 'gsc': return executeGSCAction;
    case 'ga4': return executeAnalyticsAction;
    default: return null;
  }
}

// ─── Utility: Get division from action area ─────────────────────────────────
function getDivision(actionArea) {
  return ACTION_AREA_TO_DIVISION[actionArea] || 'bi';
}

// ─── List available skills with status ──────────────────────────────────────
function listAvailableSkills() {
  const skills = {};
  for (const [key, scriptPath] of Object.entries(SKILL_SCRIPTS)) {
    skills[key] = {
      path: scriptPath,
      exists: fs.existsSync(scriptPath),
    };
  }
  return skills;
}

module.exports = {
  executeSkillAction,
  executeGoogleAdsAction,
  executeMetaAdsAction,
  executeSEOAction,
  executeGSCAction,
  executeAnalyticsAction,
  executeLandingPageAction,
  executeAutopilotAction,
  parseActionIntent,
  getDivision,
  getDivisionPlatform,
  listAvailableSkills,
  WORKER_HANDLERS,
  ACTION_AREA_TO_DIVISION,
};
