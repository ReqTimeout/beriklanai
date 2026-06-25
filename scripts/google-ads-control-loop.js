'use strict';

const sqlite3 = require('sqlite3').verbose();
const { runAdsPatrol, runAdsDailyReport, runAdsWeeklyInsight } = require('./ads-monitor');
const { runStrategistBatch, runStrategyActionQueue, executeApprovedRollbackJobs } = require('./pipeline-strategist');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {
    reportType: 'daily',
    runWeeklyInsight: false,
    runDailyReport: true,
    runRollbacks: true,
    rollbackLimit: Number(process.env.OPENCLAW_ROLLBACK_EXEC_LIMIT || 5),
    dryRun: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--client-id' && args[i + 1]) {
      options.clientId = String(args[i + 1]).trim();
      i += 1;
      continue;
    }
    if (token === '--report-type' && args[i + 1]) {
      options.reportType = String(args[i + 1]).trim() || 'daily';
      i += 1;
      continue;
    }
    if (token === '--weekly-insight') {
      options.runWeeklyInsight = true;
      continue;
    }
    if (token === '--skip-daily-report') {
      options.runDailyReport = false;
      continue;
    }
    if (token === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (token === '--skip-rollbacks') {
      options.runRollbacks = false;
      continue;
    }
    if (token === '--rollback-limit' && args[i + 1]) {
      const limit = Number(args[i + 1]);
      if (Number.isFinite(limit) && limit > 0) {
        options.rollbackLimit = Math.round(limit);
      }
      i += 1;
      continue;
    }
  }

  return options;
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

async function summarizeGoogleAdsState(clientId = '') {
  const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
  try {
    const filterSql = clientId ? 'AND s.client_id = ?' : '';
    const params = clientId ? [clientId] : [];

    const perf = await dbAll(
      db,
      `SELECT s.client_id,
              c.nama AS client_name,
              ROUND(SUM(s.spend), 0) AS spend_7d,
              ROUND(SUM(s.conversions), 2) AS conv_7d,
              ROUND(CASE WHEN SUM(s.conversions) > 0 THEN SUM(s.spend) / SUM(s.conversions) ELSE 0 END, 0) AS cpa_7d,
              MAX(s.timestamp) AS last_ts
       FROM ads_snapshots s
       LEFT JOIN clients c ON c.client_id = s.client_id
       WHERE s.platform = 'google_ads'
         AND s.timestamp >= datetime('now','-7 day')
         ${filterSql}
       GROUP BY s.client_id, c.nama
       ORDER BY spend_7d DESC`,
      params
    );

    const queueFilterSql = clientId ? 'AND q.client_id = ?' : '';
    const queueParams = clientId ? [clientId] : [];
    const queue = await dbAll(
      db,
      `SELECT q.client_id,
              c.nama AS client_name,
              q.approval_status || '/' || q.status AS state,
              COUNT(*) AS count
       FROM strategy_action_queue q
       LEFT JOIN clients c ON c.client_id = q.client_id
       WHERE q.action_area = 'Google Ads'
         ${queueFilterSql}
       GROUP BY q.client_id, c.nama, state
       ORDER BY q.client_id, count DESC`,
      queueParams
    );

    const negative = await dbAll(
      db,
      `SELECT n.client_id,
              c.nama AS client_name,
              n.status,
              COUNT(*) AS count
       FROM negative_keyword_approval_queue n
       LEFT JOIN clients c ON c.client_id = n.client_id
       WHERE n.status = 'pending'
         ${clientId ? 'AND n.client_id = ?' : ''}
       GROUP BY n.client_id, c.nama, n.status
       ORDER BY count DESC`,
      clientId ? [clientId] : []
    );

    const rollback = await dbAll(
      db,
      `SELECT status, COUNT(*) AS count
       FROM strategy_rollback_jobs
       ${clientId ? 'WHERE client_id = ?' : ''}
       GROUP BY status
       ORDER BY status ASC`,
      clientId ? [clientId] : []
    ).catch(() => []);

    return { perf, queue, negativePending: negative, rollback };
  } finally {
    db.close();
  }
}

async function runGoogleAdsControlLoop(opts = {}) {
  const startedAt = new Date().toISOString();
  const reportType = String(opts.reportType || 'daily');
  const dryRun = Boolean(opts.dryRun);

  const summary = {
    startedAt,
    reportType,
    dryRun,
    steps: [],
    state: {},
  };

  const markStep = (name, ok, note = '') => {
    summary.steps.push({ name, ok: Boolean(ok), note: String(note || '') });
  };

  if (dryRun) {
    markStep('ads-patrol', true, 'dry-run skip');
    markStep('strategist-batch', true, 'dry-run skip');
    markStep('strategy-action-runner', true, 'dry-run skip');
    markStep('rollback-orchestrator', true, 'dry-run skip');
    markStep('ads-daily-report', true, 'dry-run skip');
  } else {
    await runAdsPatrol();
    markStep('ads-patrol', true, 'completed');

    await runStrategistBatch(reportType);
    markStep('strategist-batch', true, `reportType=${reportType}`);

    const queueResult = await runStrategyActionQueue();
    markStep('strategy-action-runner', true, `actionsDone=${Number(queueResult?.actionsDone || 0)}, actionsFailed=${Number(queueResult?.actionsFailed || 0)}`);

    if (opts.runRollbacks !== false) {
      const rollbackResult = await executeApprovedRollbackJobs({ limit: Number(opts.rollbackLimit || 5) });
      markStep('rollback-orchestrator', true, `done=${Number(rollbackResult?.done || 0)}, failed=${Number(rollbackResult?.failed || 0)}, skipped=${Number(rollbackResult?.skipped || 0)}`);
    } else {
      markStep('rollback-orchestrator', true, 'skipped by option');
    }

    if (opts.runDailyReport !== false) {
      await runAdsDailyReport();
      markStep('ads-daily-report', true, 'completed');
    } else {
      markStep('ads-daily-report', true, 'skipped by option');
    }

    if (opts.runWeeklyInsight) {
      await runAdsWeeklyInsight();
      markStep('ads-weekly-insight', true, 'completed');
    }
  }

  summary.state = await summarizeGoogleAdsState(opts.clientId || '');
  summary.finishedAt = new Date().toISOString();
  return summary;
}

module.exports = {
  runGoogleAdsControlLoop,
  summarizeGoogleAdsState,
};

if (require.main === module) {
  const opts = parseArgs(process.argv);
  runGoogleAdsControlLoop(opts)
    .then((result) => {
      console.log(JSON.stringify({ ok: true, mode: 'google-ads-control-loop', result }, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(`[google-ads-control-loop] ${err.message}`);
      process.exit(1);
    });
}
