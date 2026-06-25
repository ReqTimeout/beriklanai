/**
 * DATA STALE ALERT SYSTEM
 * Checks data freshness across all tables per client
 * Alerts if any data type > 24 hours old
 *
 * Run via Linux cron or standalone
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const WORKSPACE = '/root/.openclaw/workspace';

// Thresholds (hours)
const WARNING_THRESHOLD = 24;
const CRITICAL_THRESHOLD = 48;

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => (err ? reject(err) : resolve()));
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

/**
 * Get last data timestamp per client per data type
 */
async function getDataFreshness() {
  const results = [];

  const activeClients = await dbAll(`
    SELECT client_id, nama, COALESCE(ads_paused, 0) AS ads_paused
    FROM clients
    WHERE status = 'active'
  `);
  const activeClientMap = new Map(
    activeClients.map((row) => [row.client_id, {
      name: row.nama,
      adsPaused: Number(row.ads_paused || 0) === 1,
    }])
  );

  // Google Ads Snapshots
  const adsData = await dbAll(`
    SELECT
      client_id,
      MAX(timestamp) as last_ads,
      COUNT(*) as row_count
    FROM ads_snapshots
    GROUP BY client_id
  `);

  for (const row of adsData) {
    const clientMeta = activeClientMap.get(row.client_id);
    if (!clientMeta) continue;

    const hours = (Date.now() - new Date(row.last_ads).getTime()) / 3600000;
    results.push({
      clientId: row.client_id,
      dataType: 'Google Ads',
      lastData: row.last_ads,
      hoursAgo: Math.round(hours),
      rowCount: row.row_count,
      adsPaused: clientMeta.adsPaused
    });
  }

  // Analytics Metrics
  try {
    const analyticsData = await dbAll(`
      SELECT
        client_id,
        MAX(created_at) as last_analytics,
        COUNT(*) as row_count
      FROM analytics_metrics
      GROUP BY client_id
    `);

    for (const row of analyticsData) {
      if (!activeClientMap.has(row.client_id)) continue;

      const hours = (Date.now() - new Date(row.last_analytics).getTime()) / 3600000;
      results.push({
        clientId: row.client_id,
        dataType: 'Analytics',
        lastData: row.last_analytics,
        hoursAgo: Math.round(hours),
        rowCount: row.row_count
      });
    }
  } catch (e) {
    // Table might not exist
  }

  // GSC Data
  try {
    const gscData = await dbAll(`
      SELECT
        client_id,
        MAX(created_at) as last_gsc,
        COUNT(*) as row_count
      FROM gsc_data
      GROUP BY client_id
    `);

    for (const row of gscData) {
      if (!activeClientMap.has(row.client_id)) continue;

      const hours = (Date.now() - new Date(row.last_gsc).getTime()) / 3600000;
      results.push({
        clientId: row.client_id,
        dataType: 'GSC',
        lastData: row.last_gsc,
        hoursAgo: Math.round(hours),
        rowCount: row.row_count
      });
    }
  } catch (e) {
    // Table might not exist
  }

  // Meta Ads Data
  try {
    const metaData = await dbAll(`
      SELECT
        client_id,
        MAX(timestamp) as last_meta,
        COUNT(*) as row_count
      FROM meta_ads_data
      GROUP BY client_id
    `);

    for (const row of metaData) {
      if (!activeClientMap.has(row.client_id)) continue;

      const hours = (Date.now() - new Date(row.last_meta).getTime()) / 3600000;
      results.push({
        clientId: row.client_id,
        dataType: 'Meta Ads',
        lastData: row.last_meta,
        hoursAgo: Math.round(hours),
        rowCount: row.row_count
      });
    }
  } catch (e) {
    // Table might not exist
  }

  return results;
}

/**
 * Get client name from client_id
 */
async function getClientName(clientId) {
  const row = await dbGet(
    'SELECT nama FROM clients WHERE client_id = ?',
    [clientId]
  );
  return row ? row.nama : clientId;
}

/**
 * Send data stale alert via Telegram
 */
async function sendStaleAlert(clientName, clientId, dataType, hoursAgo, level) {
  const alertId = `data_stale_${clientId}_${Date.now()}`;

  try {
    const { sendAlert } = require('./middleware/alert');

    const emoji = level === 'critical' ? '🔴' : '🟡';
    const title = level === 'critical' ? 'CRITICAL' : 'WARNING';

    const message = `${emoji} Data Stale Alert [${title}]\n\n` +
      `📊 Client: ${clientName}\n` +
      `📈 Data Type: ${dataType}\n` +
      `⏱️ Age: ${hoursAgo} jam (threshold: ${WARNING_THRESHOLD}h)\n` +
      `🆔 Client ID: ${clientId}\n\n` +
      `💡 Action: Check data collector for ${clientName}\n\n` +
      `🕐 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;

    await sendAlert('1474849212', message);

    await dbRun(
      `INSERT INTO cns_alerts (alert_id, worker_name, level, message, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`,
      [alertId, `data-stale-${dataType.toLowerCase().replace(' ', '-')}`, level, message]
    );

    return true;
  } catch (e) {
    console.error(`[DataStaleAlert] Failed to send alert for ${clientName}/${dataType}:`, e.message);
    return false;
  }
}

/**
 * Check all data and send alerts
 */
async function checkAllDataFreshness() {
  console.log('[DataStale] Starting freshness check...');

  const freshness = await getDataFreshness();
  const alerts = [];

  for (const item of freshness) {
    const clientName = await getClientName(item.clientId);

    if (item.dataType === 'Google Ads' && item.adsPaused) {
      console.log(`[DataStale] INFO: ${clientName} Google Ads stale (${item.hoursAgo}h) ignored because ads_paused=1`);
      continue;
    }

    if (item.hoursAgo >= CRITICAL_THRESHOLD) {
      alerts.push({
        clientName,
        clientId: item.clientId,
        dataType: item.dataType,
        hoursAgo: item.hoursAgo,
        level: 'critical',
        message: `${item.dataType} data for ${clientName} is ${item.hoursAgo}h old (CRITICAL)`
      });
    } else if (item.hoursAgo >= WARNING_THRESHOLD) {
      alerts.push({
        clientName,
        clientId: item.clientId,
        dataType: item.dataType,
        hoursAgo: item.hoursAgo,
        level: 'warning',
        message: `${item.dataType} data for ${clientName} is ${item.hoursAgo}h old (WARNING)`
      });
    }
  }

  // Send alerts
  for (const alert of alerts) {
    console.log(`[DataStale] ${alert.level.toUpperCase()}: ${alert.message}`);
    await sendStaleAlert(alert.clientName, alert.clientId, alert.dataType, alert.hoursAgo, alert.level);
  }

  // Log summary
  const summary = {
    total: freshness.length,
    stale: alerts.length,
    critical: alerts.filter(a => a.level === 'critical').length,
    warning: alerts.filter(a => a.level === 'warning').length,
    checkedAt: new Date().toISOString()
  };

  await dbRun(
    `INSERT INTO worker_status (key, worker_name, status, last_run, updated_at)
     VALUES (?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(key) DO UPDATE SET
       status = excluded.status,
       last_run = excluded.last_run,
       updated_at = datetime('now')`,
    ['data-stale-check', 'data-stale-monitor', JSON.stringify(summary)]
  );

  console.log(`[DataStale] Summary: ${summary.stale}/${summary.total} data sources stale (${summary.critical} critical, ${summary.warning} warning)`);

  return { freshness, alerts, summary };
}

/**
 * Quick status to console
 */
async function quickStatus() {
  console.log('\n=== DATA FRESHNESS CHECK ===\n');

  const freshness = await getDataFreshness();
  const clientData = {};

  // Group by client
  for (const item of freshness) {
    if (!clientData[item.clientId]) {
      clientData[item.clientId] = {
        clientName: await getClientName(item.clientId),
        dataTypes: []
      };
    }
    clientData[item.clientId].dataTypes.push(item);
  }

  // Display
  for (const [clientId, client] of Object.entries(clientData)) {
    const problems = client.dataTypes.filter(
      (d) => d.hoursAgo >= WARNING_THRESHOLD && !(d.dataType === 'Google Ads' && d.adsPaused)
    );
    const expectedPausedAds = client.dataTypes.filter(
      (d) => d.hoursAgo >= WARNING_THRESHOLD && d.dataType === 'Google Ads' && d.adsPaused
    );

    if (problems.length > 0) {
      console.log(`❌ ${client.clientName} (${clientId})`);
      for (const d of problems) {
        const emoji = d.hoursAgo >= CRITICAL_THRESHOLD ? '🔴' : '🟡';
        const level = d.hoursAgo >= CRITICAL_THRESHOLD ? 'CRITICAL' : 'WARNING';
        console.log(`   ${emoji} ${d.dataType}: ${d.hoursAgo}h old [${level}]`);
      }
      for (const d of expectedPausedAds) {
        console.log(`   ⚪ ${d.dataType}: ${d.hoursAgo}h old [EXPECTED: ads_paused=1]`);
      }
    } else if (expectedPausedAds.length > 0) {
      console.log(`⚪ ${client.clientName} (${clientId})`);
      for (const d of expectedPausedAds) {
        console.log(`   ⚪ ${d.dataType}: ${d.hoursAgo}h old [EXPECTED: ads_paused=1]`);
      }
    } else {
      console.log(`✅ ${client.clientName} - all data fresh`);
    }
  }

  return clientData;
}

// Main execution
async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--check')) {
    await checkAllDataFreshness();
  } else if (args.includes('--status')) {
    await quickStatus();
  } else {
    await quickStatus();
    console.log('\nUsage:');
    console.log('  node data-stale-alert.js        - Show status');
    console.log('  node data-stale-alert.js --check - Full check with alerts');
    console.log('  node data-stale-alert.js --status - Quick status');
  }
}

// Run if called directly
if (require.main === module) {
  main().catch(console.error);
}

module.exports = { checkAllDataFreshness, getDataFreshness, quickStatus };