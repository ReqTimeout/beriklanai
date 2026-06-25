// scripts/metric-monitor.js
// Post-execution metric monitoring — Track if actions actually improve KPIs
// Runs every 6 hours to check metric_before vs metric_after

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const db = new sqlite3.Database(path.join(process.env.WORKSPACE || '/root/.openclaw/workspace', 'agency.db'));
const { sendAlert } = require('./middleware/alert');

const dbAll = (sql, params = []) => new Promise((res, rej) => {
  db.all(sql, params, (err, rows) => err ? rej(err) : res(rows || []));
});

const dbGet = (sql, params = []) => new Promise((res, rej) => {
  db.get(sql, params, (err, row) => err ? rej(err) : res(row || null));
});

const dbRun = (sql, params = []) => new Promise((res, rej) => {
  db.run(sql, params, function(err) {
    if (err) return rej(err);
    res(this);
  });
});

const tableColumnsCache = new Map();

async function getTableColumns(tableName) {
  const key = String(tableName || '').trim();
  if (!key) return new Set();
  if (tableColumnsCache.has(key)) return tableColumnsCache.get(key);

  try {
    const rows = await dbAll(`PRAGMA table_info(${key})`);
    const cols = new Set(rows.map((row) => String(row.name || '').toLowerCase()).filter(Boolean));
    tableColumnsCache.set(key, cols);
    return cols;
  } catch {
    const empty = new Set();
    tableColumnsCache.set(key, empty);
    return empty;
  }
}

async function resolveAdsSchema() {
  const cols = await getTableColumns('ads_snapshots');
  if (cols.size === 0) return null;
  return {
    spendCol: cols.has('spend') ? 'spend' : (cols.has('cost') ? 'cost' : null),
    revenueCol: cols.has('revenue') ? 'revenue' : (cols.has('conversion_value') ? 'conversion_value' : null),
    conversionsCol: cols.has('conversions') ? 'conversions' : null,
    clicksCol: cols.has('clicks') ? 'clicks' : null,
    impressionsCol: cols.has('impressions') ? 'impressions' : null,
    cpaCol: cols.has('cpa') ? 'cpa' : null,
    timeCol: cols.has('timestamp') ? 'timestamp' : (cols.has('date') ? 'date' : null),
  };
}

function buildRecentWhereClause(timeCol) {
  if (!timeCol) return '';
  if (timeCol === 'date') {
    return ` AND date(${timeCol}) >= date('now', '-1 day')`;
  }
  return ` AND datetime(${timeCol}) >= datetime('now', '-1 day')`;
}

async function resolveFunnelSchema() {
  const candidates = ['daily_funnel_audit', 'funnel_audit', 'conversion_funnel_snapshots'];
  for (const table of candidates) {
    const cols = await getTableColumns(table);
    if (cols.size === 0) continue;
    if (!cols.has('client_id')) continue;

    const bounceCol = cols.has('bounce_rate') ? 'bounce_rate' : null;
    const sessionsCol = cols.has('sessions') ? 'sessions' : null;
    const conversionsCol = cols.has('conversions') ? 'conversions' : null;
    const timeCol = cols.has('created_at')
      ? 'created_at'
      : (cols.has('audit_date') ? 'audit_date' : (cols.has('timestamp') ? 'timestamp' : null));

    if (bounceCol || (sessionsCol && conversionsCol)) {
      return { table, bounceCol, sessionsCol, conversionsCol, timeCol };
    }
  }
  return null;
}

async function getLatestFunnelBounce(clientId) {
  const schema = await resolveFunnelSchema();
  if (!schema || !schema.bounceCol) return null;
  const orderClause = schema.timeCol ? ` ORDER BY datetime(${schema.timeCol}) DESC` : '';
  const row = await dbGet(
    `SELECT ${schema.bounceCol} AS bounce_rate
     FROM ${schema.table}
     WHERE client_id = ?${orderClause}
     LIMIT 1`,
    [clientId]
  );
  return row?.bounce_rate ?? null;
}

async function getFunnelConversionRate(clientId) {
  const schema = await resolveFunnelSchema();
  if (!schema || !schema.sessionsCol || !schema.conversionsCol) return null;
  const recentClause = schema.timeCol ? ` AND datetime(${schema.timeCol}) >= datetime('now', '-1 day')` : '';
  const row = await dbGet(
    `SELECT (SUM(${schema.conversionsCol}) / NULLIF(SUM(${schema.sessionsCol}), 0)) AS conv_rate
     FROM ${schema.table}
     WHERE client_id = ?${recentClause}
     LIMIT 1`,
    [clientId]
  );
  return row?.conv_rate ?? null;
}

// ──────────────────────────────────────────────────────────────
// Extract metric value from metric name (e.g., 'conversion / CPA' → get CPA)
// ──────────────────────────────────────────────────────────────
async function getMetricValue(clientId, metricName) {
  const metric = String(metricName || '').toLowerCase().trim();

  try {
    const adsSchema = await resolveAdsSchema();

    // CPA: Cost Per Acquisition
    if (metric.includes('cpa')) {
      if (adsSchema?.spendCol && adsSchema?.conversionsCol) {
        const row = await dbGet(
          `SELECT (SUM(${adsSchema.spendCol}) / NULLIF(SUM(${adsSchema.conversionsCol}), 0)) AS cpa
           FROM ads_snapshots
           WHERE client_id = ?${buildRecentWhereClause(adsSchema.timeCol)}
           LIMIT 1`,
          [clientId]
        );
        return row?.cpa ?? null;
      }
      if (adsSchema?.cpaCol) {
        const row = await dbGet(
          `SELECT AVG(${adsSchema.cpaCol}) AS cpa
           FROM ads_snapshots
           WHERE client_id = ?${buildRecentWhereClause(adsSchema.timeCol)}
           LIMIT 1`,
          [clientId]
        );
        return row?.cpa ?? null;
      }
      return null;
    }

    // ROAS: Return on Ad Spend
    if (metric.includes('roas')) {
      if (adsSchema?.revenueCol && adsSchema?.spendCol) {
        const row = await dbGet(
          `SELECT (SUM(${adsSchema.revenueCol}) / NULLIF(SUM(${adsSchema.spendCol}), 0)) AS roas
           FROM ads_snapshots
           WHERE client_id = ?${buildRecentWhereClause(adsSchema.timeCol)}
           LIMIT 1`,
          [clientId]
        );
        return row?.roas ?? null;
      }
      return null;
    }

    // Bounce Rate
    if (metric.includes('bounce')) {
      return getLatestFunnelBounce(clientId);
    }

    // Conversion Rate
    if (metric.includes('conversion')) {
      return getFunnelConversionRate(clientId);
    }

    // CTR: Click Through Rate
    if (metric.includes('ctr')) {
      if (adsSchema?.clicksCol && adsSchema?.impressionsCol) {
        const row = await dbGet(
          `SELECT (SUM(${adsSchema.clicksCol}) / NULLIF(SUM(${adsSchema.impressionsCol}), 0)) AS ctr
           FROM ads_snapshots
           WHERE client_id = ?${buildRecentWhereClause(adsSchema.timeCol)}
           LIMIT 1`,
          [clientId]
        );
        return row?.ctr ?? null;
      }
      return null;
    }

    // Indexed Keywords (SEO)
    if (metric.includes('indexed') || metric.includes('keyword')) {
      const keywordCols = await getTableColumns('keywords');
      if (keywordCols.size > 0) {
        const hasGscSubmitted = keywordCols.has('gsc_submitted');
        const hasGscVerdict = keywordCols.has('gsc_verdict');
        if (hasGscSubmitted || hasGscVerdict) {
          const submittedClause = hasGscSubmitted ? 'COALESCE(gsc_submitted, 0) = 1' : '0';
          const verdictClause = hasGscVerdict ? "LOWER(COALESCE(gsc_verdict, '')) LIKE '%index%'" : '0';
          const row = await dbGet(
            `SELECT COUNT(*) AS indexed_count
             FROM keywords
             WHERE client_id = ?
               AND (${submittedClause} OR ${verdictClause})`,
            [clientId]
          );
          return row?.indexed_count ?? null;
        }
      }

      const seoCols = await getTableColumns('seo_snapshots');
      if (seoCols.has('indexed_count')) {
        const timeCol = seoCols.has('timestamp') ? 'timestamp' : (seoCols.has('created_at') ? 'created_at' : null);
        const orderClause = timeCol ? ` ORDER BY datetime(${timeCol}) DESC` : '';
        const row = await dbGet(
          `SELECT indexed_count
           FROM seo_snapshots
           WHERE client_id = ?${orderClause}
           LIMIT 1`,
          [clientId]
        );
        return row?.indexed_count ?? null;
      }
      return null;
    }

    // Google Rank (SEO)
    if (metric.includes('rank')) {
      const keywordCols = await getTableColumns('keywords');
      if (keywordCols.has('gsc_position')) {
        const row = await dbGet(
          `SELECT AVG(gsc_position) AS avg_position
           FROM keywords
           WHERE client_id = ? AND gsc_position > 0`,
          [clientId]
        );
        return row?.avg_position ?? null;
      }

      const seoCols = await getTableColumns('seo_snapshots');
      if (seoCols.has('avg_position')) {
        const timeCol = seoCols.has('timestamp') ? 'timestamp' : (seoCols.has('created_at') ? 'created_at' : null);
        const orderClause = timeCol ? ` ORDER BY datetime(${timeCol}) DESC` : '';
        const row = await dbGet(
          `SELECT avg_position
           FROM seo_snapshots
           WHERE client_id = ?${orderClause}
           LIMIT 1`,
          [clientId]
        );
        return row?.avg_position ?? null;
      }
      return null;
    }

    // Objective fit score — use overall_score from division_scores
    if (metric.includes('objective') || metric.includes('fit score') || metric.includes('overall')) {
      const dsCols = await getTableColumns('division_scores');
      if (dsCols.has('overall_score')) {
        const row = await dbGet(
          `SELECT overall_score FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`,
          [clientId]
        );
        return row?.overall_score ?? null;
      }
      return null;
    }

    // Multi-metric fallback: "conversion / CPA", "CPA / CTR / Conversion Rate", etc.
    // Split by "/" and try each sub-metric in order; return first non-null result
    if (metric.includes('/')) {
      const parts = metric.split('/').map(p => p.trim()).filter(Boolean);
      for (const part of parts) {
        const partResult = await getMetricValue(clientId, part).catch(() => null);
        if (partResult !== null) return partResult;
      }
      return null;
    }

    return null;
  } catch (err) {
    console.warn(`[Metric Monitor] getMetricValue fallback for ${clientId}/${metricName}: ${err.message}`);
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// Calculate impact: improved (+), degraded (-), no change (=)
// ──────────────────────────────────────────────────────────────
function calculateImpact(metricName, valueBefore, valueAfter) {
  if (valueBefore === null || valueBefore === undefined || valueAfter === null || valueAfter === undefined) {
    return null;
  }

  const delta = valueAfter - valueBefore;
  const deltaPct = (delta / Math.abs(valueBefore || 1)) * 100;

  // For metrics where LOWER is better (CPA, bounce rate, rank)
  const lowerIsBetter = ['cpa', 'bounce', 'rank'].some(m => metricName.toLowerCase().includes(m));

  let status = 'no_change';
  if (lowerIsBetter) {
    status = delta < 0 ? 'improved' : delta > 0 ? 'degraded' : 'no_change';
  } else {
    // For metrics where HIGHER is better (ROAS, conversion rate, CTR, indexed keywords)
    status = delta > 0 ? 'improved' : delta < 0 ? 'degraded' : 'no_change';
  }

  return { status, delta, deltaPct };
}

// ──────────────────────────────────────────────────────────────
// Main monitoring function
// ──────────────────────────────────────────────────────────────
async function trackExecutionMetrics() {
  console.log('[Metric Monitor] Starting tracking...');

  // Query actions that finished execution 24+ hours ago but not yet tracked
  const pending = await dbAll(
    `SELECT id, client_id, action_area, recommendation, delegated_worker,
            primary_metric, metric_value_before, status, last_run_at
     FROM strategy_action_queue
     WHERE status = 'done' 
       AND (metric_status IS NULL OR metric_status IN ('pending', 'tracking', 'pending_evaluation'))
       AND metric_value_before IS NOT NULL
       AND last_run_at < datetime('now', '-24 hours')
     ORDER BY last_run_at DESC
     LIMIT 50`
  );

  console.log(`[Metric Monitor] Found ${pending.length} actions to track`);

  let tracked = 0;
  let improved = 0;
  let degraded = 0;
  let zeroBaselineClosed = 0;
  let sourceUnavailable = 0;
  const degradedAlerts = [];

  for (const action of pending) {
    try {
      // Get current metric value
      const metricAfterRaw = await getMetricValue(action.client_id, action.primary_metric);
      let metricAfter = metricAfterRaw;

      if (metricAfter === null || metricAfter === undefined || Number.isNaN(Number(metricAfter))) {
        const beforeValue = Number(action.metric_value_before);

        if (beforeValue === 0) {
          await dbRun(
            `UPDATE strategy_action_queue
             SET metric_value_after = 0,
                 metric_delta = 0,
                 metric_delta_pct = 0,
                 metric_status = 'completed_zero_baseline',
                 metric_checked_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [action.id]
          );

          tracked++;
          zeroBaselineClosed++;
          console.log(`[Metric Monitor] Action ${action.id}: completed_zero_baseline (before=0, source unavailable)`);
        } else {
          await dbRun(
            `UPDATE strategy_action_queue
             SET metric_status = 'metric_source_unavailable',
                 metric_checked_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [action.id]
          );

          sourceUnavailable++;
          console.warn(`[Metric Monitor] Metric source unavailable for action ${action.id}`);
        }
        continue;
      }

      metricAfter = Number(metricAfter);

      // Calculate impact
      const impact = calculateImpact(action.primary_metric, Number(action.metric_value_before), metricAfter);

      if (!impact) continue;

      // Update DB
      await dbRun(
        `UPDATE strategy_action_queue
         SET metric_value_after = ?,
             metric_delta = ?,
             metric_delta_pct = ?,
             metric_status = ?,
             metric_checked_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [metricAfter, impact.delta, impact.deltaPct, impact.status, action.id]
      );

      tracked++;

      // Track by status
      if (impact.status === 'improved') improved++;
      if (impact.status === 'degraded') degraded++;

      // Alert if degraded
      if (impact.status === 'degraded') {
        degradedAlerts.push({
          actionId: action.id,
          client: action.client_id,
          area: action.action_area,
          metric: action.primary_metric,
          before: Number(action.metric_value_before),
          after: metricAfter,
          delta: impact.delta,
          deltaPct: impact.deltaPct,
          worker: action.delegated_worker,
        });
      }

      console.log(`[Metric Monitor] Action ${action.id}: ${impact.status} (${impact.deltaPct.toFixed(1)}%)`);
    } catch (err) {
      console.error(`[Metric Monitor] Error tracking action ${action.id}:`, err.message);
    }
  }

  // Send summary alert
  const summary = `🔍 Metric Tracking Complete\nTracked: ${tracked} | ✅ Improved: ${improved} | ⚠️ Degraded: ${degraded} | ⚪ ZeroBaseline: ${zeroBaselineClosed} | ❔ SourceUnavailable: ${sourceUnavailable}`;
  console.log(`[Metric Monitor] ${summary}`);
  await sendAlert('INFO', 'METRIC_MONITOR', 'System', summary);

  // Send degradation alerts
  for (const alert of degradedAlerts) {
    const alertMsg = `🚨 <b>METRIC DEGRADED</b>\n\n` +
      `Action: ${alert.area} (${alert.worker})\n` +
      `Client: ${alert.client}\n` +
      `Metric: ${alert.metric}\n` +
      `Before: ${alert.before.toFixed(2)}\n` +
      `After: ${alert.after.toFixed(2)}\n` +
      `Change: ${alert.deltaPct > 0 ? '+' : ''}${alert.deltaPct.toFixed(1)}%\n\n` +
      `⚠️ Action may need review or rollback.`;

    await sendAlert('WARNING', 'METRIC_DEGRADED', `Action ${alert.actionId}`, alertMsg);
  }

  return {
    success: true,
    tracked,
    improved,
    degraded,
    zeroBaselineClosed,
    sourceUnavailable,
    degradedCount: degradedAlerts.length,
  };
}

// ──────────────────────────────────────────────────────────────
// CLI Entry
// ──────────────────────────────────────────────────────────────
if (require.main === module) {
  trackExecutionMetrics()
    .then((result) => {
      console.log('[Metric Monitor] Result:', result);
      db.close();
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Metric Monitor] Fatal error:', err.message);
      db.close();
      process.exit(1);
    });
}

module.exports = { trackExecutionMetrics, getMetricValue };
