/**
 * memory-auto-sync.js — Auto-sync HOT memory tier from agency.db
 *
 * Reads live runtime state from DB and overwrites HOT tier files:
 *   - current_work.md  → pending queues, active workers, open alerts
 *   - current_issues.md → critical/warning system events
 *
 * Triggered by:
 *   - POST /api/admin/memory-sync (manual)
 *   - Cron (every 30 min via executor.js memory-sync task)
 *
 * DOES NOT touch WARM or COLD tiers (those require human review).
 */

const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, '..', 'agency.db');
const HOT_DIR = path.join(__dirname, '..', 'memory-tiering', 'HOT');

let sqlite3;
let db;

function getDb() {
  if (!sqlite3) sqlite3 = require('better-sqlite3');
  if (!db) db = new sqlite3(DB_PATH, { readonly: true });
  return db;
}

function dbQ(sql, params = []) {
  return getDb().prepare(sql).all(...params);
}

function dbGet(sql, params = []) {
  return getDb().prepare(sql).get(...params);
}

/**
 * Safe query — returns fallback if table/column doesn't exist.
 * Used to avoid "no such table" errors when schema drifts.
 */
function safeQuery(sql, params = [], source = 'query') {
  try {
    return getDb().prepare(sql).all(...params);
  } catch (e) {
    if (e && /no such (table|column)/i.test(e.message)) {
      console.warn(`[memory-auto-sync] safeQuery fallback for ${source}: ${e.message}`);
      return [];
    }
    throw e;
  }
}

/**
 * Format ISO datetime to human-readable
 */
function fmt(dt) {
  if (!dt) return 'never';
  try {
    const d = new Date(dt);
    return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  } catch { return String(dt); }
}

/**
 * Sync current_work.md — live queue + worker snapshot
 */
function syncCurrentWork() {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

  // Queue snapshot
  const queueStats = dbGet(`
    SELECT
      SUM(CASE WHEN approval_status='pending' AND status='proposed' THEN 1 ELSE 0 END) AS pending_approval,
      SUM(CASE WHEN approval_status='approved' AND status IN ('proposed','pending','running','executing') THEN 1 ELSE 0 END) AS in_flight,
      SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
      SUM(CASE WHEN status='failed' OR status='dead_letter' THEN 1 ELSE 0 END) AS failed
    FROM strategy_action_queue
  `);

  // Pending items (top 5)
  const pendingItems = dbQ(`
    SELECT id, client_id, action_area, priority, risk_level, created_at
    FROM strategy_action_queue
    WHERE approval_status='pending' AND status='proposed'
    ORDER BY priority DESC, created_at ASC
    LIMIT 5
  `);

  // Worker health summary
  const workerSummary = dbGet(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN consecutive_failures=0 AND last_run IS NOT NULL
               AND datetime(last_run) > datetime('now','-24 hours') THEN 1 ELSE 0 END) AS healthy,
      SUM(CASE WHEN consecutive_failures > 0 THEN 1 ELSE 0 END) AS warning,
      SUM(CASE WHEN consecutive_failures >= 3 THEN 1 ELSE 0 END) AS failing
    FROM worker_status
  `);

  // Recent worker failures
  const failingWorkers = dbQ(`
    SELECT worker_name, consecutive_failures, last_run, error_message
    FROM worker_status
    WHERE consecutive_failures >= 1
    ORDER BY consecutive_failures DESC
    LIMIT 5
  `);

  // Active clients
  const clients = dbQ(`SELECT client_id, nama, domain, status FROM clients WHERE status='active' ORDER BY nama`);

  // Notification queue
  const notifStats = dbGet(`
    SELECT
      SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN status='delivered' OR status='sent' THEN 1 ELSE 0 END) AS sent
    FROM notification_queue
    WHERE created_at > datetime('now','-24 hours')
  `);

  // AI skill registry (safe: handle missing table)
  const skills = safeQuery(`SELECT skill_name, worker_name, success_rate, last_result FROM ai_skill_registry WHERE is_active=1 ORDER BY skill_name`, [], 'ai_skill_registry');

  let md = `# Current Work - HOT Tier
## Last Updated: ${now}
*Auto-synced from agency.db by memory-auto-sync.js*

---

## Queue Status
| Metric | Count |
|--------|-------|
| Pending approval | ${queueStats?.pending_approval || 0} |
| In-flight (approved, executing) | ${queueStats?.in_flight || 0} |
| Done | ${queueStats?.done || 0} |
| Failed / Dead Letter | ${queueStats?.failed || 0} |
`;

  if (pendingItems.length > 0) {
    md += `\n### Pending Approval (top ${pendingItems.length})\n`;
    for (const q of pendingItems) {
      md += `- ID ${q.id} | ${q.client_id} | ${q.action_area} | P${q.priority} | ${q.risk_level} | ${fmt(q.created_at)}\n`;
    }
  } else {
    md += `\n### Pending Approval\n- ✅ No items pending approval\n`;
  }

  md += `\n---\n\n## Worker Health\n| Metric | Count |\n|--------|-------|\n`;
  md += `| Total | ${workerSummary?.total || 0} |\n`;
  md += `| Healthy (ran <24h, 0 failures) | ${workerSummary?.healthy || 0} |\n`;
  md += `| Warning (1-2 failures) | ${workerSummary?.warning || 0} |\n`;
  md += `| Failing (3+ failures) | ${workerSummary?.failing || 0} |\n`;

  if (failingWorkers.length > 0) {
    md += `\n### Failing Workers\n`;
    for (const w of failingWorkers) {
      md += `- \`${w.worker_name}\` — ${w.consecutive_failures} failures | last run: ${fmt(w.last_run)}\n`;
      if (w.error_message) md += `  > ${String(w.error_message).slice(0, 100)}\n`;
    }
  }

  md += `\n---\n\n## Active Clients (${clients.length})\n`;
  for (const c of clients) {
    md += `- **${c.nama}** (${c.domain}) — ${c.client_id}\n`;
  }

  md += `\n---\n\n## Notifications (last 24h)\n`;
  md += `- Pending: ${notifStats?.pending || 0} | Sent: ${notifStats?.sent || 0} | Failed: ${notifStats?.failed || 0}\n`;

  md += `\n---\n\n## AI Skill Registry (${skills.length} active skills)\n`;
  md += `| Skill | Worker | Success Rate | Last Result |\n|-------|--------|-------------|-------------|\n`;
  for (const s of skills) {
    const rate = s.success_rate != null ? Math.round(s.success_rate * 100) + '%' : 'N/A';
    md += `| ${s.skill_name} | \`${s.worker_name}\` | ${rate} | ${s.last_result || '-'} |\n`;
  }

  return md;
}

/**
 * Sync current_issues.md — open system events + critical alerts
 */
function syncCurrentIssues() {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

  const events = dbQ(`
    SELECT id, client_id, event_type, severity, summary AS message, status, created_at
    FROM system_events
    WHERE status = 'open'
    ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, created_at ASC
    LIMIT 30
  `) || [];

  const cnsAlerts = dbQ(`
    SELECT worker_name AS alert_type, level AS severity, message, created_at, resolved_at
    FROM cns_alerts
    WHERE resolved_at IS NULL
    ORDER BY created_at DESC
    LIMIT 10
  `) || [];

  const deadLetterCount = dbGet(`SELECT COUNT(*) AS cnt FROM strategy_action_queue WHERE status='dead_letter'`);
  const staleWorkers = dbQ(`
    SELECT worker_name, last_run, consecutive_failures
    FROM worker_status
    WHERE datetime(last_run) < datetime('now','-48 hours') AND last_run IS NOT NULL
    ORDER BY datetime(last_run) ASC
    LIMIT 10
  `);

  let md = `# Current Issues - HOT Tier
## Last Updated: ${now}
*Auto-synced from agency.db by memory-auto-sync.js*

---

## Open System Events (${events.length})
`;

  if (events.length === 0) {
    md += `✅ No open system events\n`;
  } else {
    md += `| ID | Severity | Type | Client | Message | Since |\n`;
    md += `|----|----------|------|--------|---------|-------|\n`;
    for (const e of events) {
      const msg = String(e.message || '').slice(0, 80).replace(/\|/g, '/');
      md += `| ${e.id} | ${e.severity} | ${e.event_type || '-'} | ${e.client_id || 'system'} | ${msg} | ${fmt(e.created_at)} |\n`;
    }
  }

  md += `\n---\n\n## CNS Alerts (unresolved: ${cnsAlerts.length})\n`;
  if (cnsAlerts.length === 0) {
    md += `✅ No unresolved CNS alerts\n`;
  } else {
    for (const a of cnsAlerts) {
      md += `- **[${a.severity}]** ${a.alert_type}: ${String(a.message || '').slice(0, 120)}\n`;
      md += `  Since: ${fmt(a.created_at)}\n`;
    }
  }

  md += `\n---\n\n## Dead Letter Queue\n`;
  md += `- Dead letter items: **${deadLetterCount?.cnt || 0}** (require manual review)\n`;

  md += `\n---\n\n## Stale Workers (>48h without run)\n`;
  if (staleWorkers.length === 0) {
    md += `✅ No workers stale >48h\n`;
  } else {
    for (const w of staleWorkers) {
      md += `- \`${w.worker_name}\` — last run: ${fmt(w.last_run)} | failures: ${w.consecutive_failures}\n`;
    }
  }

  return md;
}

/**
 * Main sync function — called by API endpoint or cron
 */
function runSync() {
  const result = { synced: [], errors: [], ts: new Date().toISOString() };

  const files = [
    { name: 'current_work.md', fn: syncCurrentWork },
    { name: 'current_issues.md', fn: syncCurrentIssues },
  ];

  for (const { name, fn } of files) {
    try {
      const content = fn();
      const filePath = path.join(HOT_DIR, name);
      fs.writeFileSync(filePath, content, 'utf8');
      result.synced.push(name);
    } catch (e) {
      result.errors.push({ file: name, error: e.message });
    }
  }

  // Update ai_skill_registry success_rate from live worker_status
  try {
    const writeDb = require('better-sqlite3')(DB_PATH);
    // Check if ai_skill_registry exists before updating
    const tableExists = writeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ai_skill_registry'").get();
    if (tableExists) {
      writeDb.prepare(`
        UPDATE ai_skill_registry SET
          last_run = (SELECT ws.last_run FROM worker_status ws WHERE ws.worker_name = ai_skill_registry.worker_name LIMIT 1),
          last_result = (SELECT ws.status FROM worker_status ws WHERE ws.worker_name = ai_skill_registry.worker_name LIMIT 1),
          success_rate = (
            SELECT CASE WHEN ws.consecutive_failures = 0 THEN 1.0
                        WHEN ws.consecutive_failures >= 5 THEN 0.0
                        ELSE ROUND(1.0 - (ws.consecutive_failures * 0.2), 2)
                   END
            FROM worker_status ws WHERE ws.worker_name = ai_skill_registry.worker_name LIMIT 1
          ),
          updated_at = datetime('now')
        WHERE EXISTS (SELECT 1 FROM worker_status ws WHERE ws.worker_name = ai_skill_registry.worker_name)
      `).run();
      result.synced.push('ai_skill_registry');
    } else {
      result.skipped = result.skipped || [];
      result.skipped.push({ file: 'ai_skill_registry', reason: 'table not found in schema' });
    }
    writeDb.close();
  } catch (e) {
    result.errors.push({ file: 'ai_skill_registry', error: e.message });
  }

  return result;
}

module.exports = { runSync };

// Run directly if called as script
if (require.main === module) {
  const r = runSync();
  console.log('Memory sync complete:', JSON.stringify(r, null, 2));
  process.exit(r.errors.length > 0 ? 1 : 0);
}
