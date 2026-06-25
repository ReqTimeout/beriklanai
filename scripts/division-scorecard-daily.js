const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');

const WORKSPACE = '/root/.openclaw/workspace';
const READINESS_LATEST_PATH = path.join(WORKSPACE, 'memory', 'runtime-readiness-latest.json');
const db = new sqlite3.Database(path.join(WORKSPACE, 'agency.db'));

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function scoreRatio(good, total) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(good || 0) / Number(total || 1)) * 100)));
}

async function buildCoreScore() {
  const coreWorkers = [
    'openclaw-controller',
    'cns-watcher',
    'queue-processor',
    'dashboard-gen',
    'memory-indexer',
  ];

  const placeholders = coreWorkers.map(() => '?').join(',');
  const row = await dbGet(
    `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN (COALESCE(consecutive_failures,0)=0 AND LOWER(COALESCE(status,'')) NOT LIKE '%error%') THEN 1 ELSE 0 END) AS healthy
     FROM worker_status
     WHERE worker_name IN (${placeholders})`,
    coreWorkers
  );

  const healthy = Number(row?.healthy || 0);
  const total = Number(row?.total || 0) || coreWorkers.length;
  return { healthy, total, score: scoreRatio(healthy, total) };
}

async function buildSeoScore() {
  const runs = await dbGet(
    `SELECT
        SUM(CASE WHEN worker_name IN ('seo-writer','gsc-indexer','backlink-processor')
                  AND COALESCE(consecutive_failures,0)=0
                  AND LOWER(COALESCE(status,'')) NOT LIKE '%error%'
             THEN 1 ELSE 0 END) AS healthy,
        SUM(CASE WHEN worker_name IN ('seo-writer','gsc-indexer','backlink-processor') THEN 1 ELSE 0 END) AS total
     FROM worker_status`
  );

  const articles = await dbGet(
    `SELECT COUNT(*) AS c
     FROM article_publications
     WHERE julianday('now') - julianday(COALESCE(published_at, created_at)) <= 1`
  ).catch(() => ({ c: 0 }));

  const healthy = Number(runs?.healthy || 0);
  const total = Number(runs?.total || 0) || 3;
  const publishBoost = Number(articles?.c || 0) > 0 ? 10 : 0;
  const base = scoreRatio(healthy, total);
  return { healthy, total, articles24h: Number(articles?.c || 0), score: Math.min(100, base + publishBoost) };
}

async function buildAdsScore() {
  const activeClients = await dbGet(`SELECT COUNT(*) AS c FROM clients WHERE status='active'`);
  const freshAds = await dbGet(
    `SELECT COUNT(*) AS c
     FROM (
       SELECT c.client_id, MAX(a.timestamp) AS last_ts
       FROM clients c
       LEFT JOIN ads_snapshots a ON a.client_id = c.client_id
       WHERE c.status='active'
       GROUP BY c.client_id
     ) t
     WHERE t.last_ts IS NOT NULL
       AND julianday('now') - julianday(t.last_ts) <= 2`
  );

  const total = Number(activeClients?.c || 0);
  const fresh = Number(freshAds?.c || 0);
  return { fresh, total, score: scoreRatio(fresh, total) };
}

async function buildAnalyticsReportingScore() {
  const activeClients = await dbGet(`SELECT COUNT(*) AS c FROM clients WHERE status='active'`);
  const artifacts = await dbGet(
    `SELECT
        COUNT(DISTINCT client_id) AS covered,
        SUM(CASE WHEN status='ok' THEN 1 ELSE 0 END) AS ok_count,
        SUM(CASE WHEN status!='ok' THEN 1 ELSE 0 END) AS fallback_count
     FROM reporting_artifacts_log
     WHERE report_type='daily'
       AND julianday('now') - julianday(created_at) <= 1.5`
  ).catch(() => ({ covered: 0, ok_count: 0, fallback_count: 0 }));

  const total = Number(activeClients?.c || 0);
  const covered = Number(artifacts?.covered || 0);
  const coverageScore = scoreRatio(covered, total);
  const penalty = Number(artifacts?.fallback_count || 0) > 0 ? 20 : 0;

  return {
    covered,
    total,
    okCount: Number(artifacts?.ok_count || 0),
    fallbackCount: Number(artifacts?.fallback_count || 0),
    score: Math.max(0, coverageScore - penalty),
  };
}

async function buildOutboundScore() {
  const activeCampaigns = await dbGet(
    `SELECT COUNT(*) AS c
     FROM outbound_campaigns
     WHERE status='active' AND approval_status='approved'`
  ).catch(() => ({ c: 0 }));

  const workerRuns = await dbGet(
    `SELECT COUNT(*) AS c
     FROM outbound_campaign_events
     WHERE event_type='worker_run'
       AND status='success'
       AND julianday('now') - julianday(created_at) <= 1`
  ).catch(() => ({ c: 0 }));

  const campaigns = Number(activeCampaigns?.c || 0);
  const runs24h = Number(workerRuns?.c || 0);

  let score = 100;
  if (campaigns > 0 && runs24h === 0) score = 40;
  if (campaigns === 0) score = 70;

  return { campaigns, runs24h, score };
}

async function buildMemoryScore() {
  const row = await dbGet(
    `SELECT
       CASE WHEN COALESCE(consecutive_failures,0)=0 AND LOWER(COALESCE(status,'')) NOT LIKE '%error%' THEN 1 ELSE 0 END AS healthy
     FROM worker_status
     WHERE worker_name='memory-indexer'
     ORDER BY datetime(last_run) DESC
     LIMIT 1`
  );

  const healthy = Number(row?.healthy || 0);
  return { healthy, score: healthy ? 100 : 50 };
}

function grade(score) {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  return 'D';
}

function readReadinessSummary() {
  try {
    const payload = JSON.parse(fs.readFileSync(READINESS_LATEST_PATH, 'utf8'));
    return {
      status: String(payload?.status || 'unknown'),
      passed: Number(payload?.passed || 0),
      total: Number(payload?.total || 0),
      generatedAt: payload?.generatedAt || null,
    };
  } catch {
    return {
      status: 'unknown',
      passed: 0,
      total: 0,
      generatedAt: null,
    };
  }
}

async function runDivisionScorecardDaily() {
  const core = await buildCoreScore();
  const seo = await buildSeoScore();
  const ads = await buildAdsScore();
  const analytics = await buildAnalyticsReportingScore();
  const outbound = await buildOutboundScore();
  const memory = await buildMemoryScore();

  const divisions = {
    core,
    seo,
    ads,
    analytics_reporting: analytics,
    outbound,
    memory,
  };

  const scores = Object.values(divisions).map((v) => Number(v.score || 0));
  const overall = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);

  const payload = {
    generatedAt: new Date().toISOString(),
    overall,
    grade: grade(overall),
    readiness: readReadinessSummary(),
    divisions,
  };

  const outPath = path.join(WORKSPACE, 'memory', 'division-scorecard-latest.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));

  const msg = [
    `Scorecard Divisi Harian`,
    `Overall: ${overall}/100 (Grade ${payload.grade})`,
    `Core: ${core.score} | SEO: ${seo.score} | Ads: ${ads.score}`,
    `Analytics/Reporting: ${analytics.score} | Outbound: ${outbound.score} | Memory: ${memory.score}`,
    `Readiness: ${payload.readiness.status} (${payload.readiness.passed}/${payload.readiness.total})`,
    `SEO articles 24h: ${seo.articles24h}`,
    `Artifact fallback 36h: ${analytics.fallbackCount}`,
    `Outbound campaigns aktif: ${outbound.campaigns}, worker run 24h: ${outbound.runs24h}`,
  ].join('\n');

  await sendAlert('INFO', 'SYSTEM_NOTICE', 'System', msg, 'Laporan scorecard harian per divisi.', 'Jika grade < B, jalankan incident/fix per divisi sebelum briefing.', null, null);

  console.log('[DivisionScorecard] Generated:', JSON.stringify(payload));
  return payload;
}

module.exports = { runDivisionScorecardDaily };

if (require.main === module) {
  runDivisionScorecardDaily()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[DivisionScorecard] failed:', err.message);
      process.exit(1);
    })
    .finally(() => db.close());
}
