/**
 * CNS NOTIFIER — Telegram Alert System
 * Proactive notifications dengan format emoji (no brackets, no asterisks)
 */

const { sendAlert } = require('./middleware/alert');

// Alert level mapping ke emoji
const ALERT_EMOJIS = {
  urgent: '🔴',   // Critical - immediate action needed
  warning: '🟡',  // Warning - monitor closely
  info: '🔵',     // Info - FYI
  success: '🟢'   // Success - all good
};

function normalizeLevel(level) {
  const key = String(level || '').toLowerCase();
  if (key === 'urgent') return 'URGENT';
  if (key === 'warning') return 'WARNING';
  if (key === 'success') return 'INFO';
  return 'INFO';
}

function mapAlertIdToEvent(alertId, level) {
  const id = String(alertId || '').toLowerCase();
  if (id.startsWith('cred_missing:')) return 'API_KEY_EXPIRED';
  if (id.startsWith('cron_missing:')) return 'SCHEDULER_DOWN';
  if (id.startsWith('cron_error:')) return 'WORKER_CRASH';
  if (id.startsWith('cron_late:')) return 'WORKER_NOT_RUNNING';
  if (id === 'cns_heartbeat') return 'SYSTEM_HEALTH_DAILY';
  return normalizeLevel(level) === 'URGENT' ? 'SYSTEM_CRITICAL' : 'SYSTEM_NOTICE';
}

// Format alert message tanpa [] atau *
function formatAlertMessage(alertId, details) {
  const emoji = ALERT_EMOJIS[details.level] || details.emoji || '⚪';
  const level = details.level?.toUpperCase() || 'ALERT';

  let message = `${emoji} ${level}\n`;
  message += `━━━━━━━━━━━━━━━━━━━\n\n`;

  if (details.title) {
    message += `🧩 Ringkasan\n${details.title}\n`;
  }

  if (details.detail) {
    message += `\n📊 Detail\n${details.detail}\n`;
  }

  if (details.gap) {
    message += `\n⏱️ Gap\n${details.gap}`;
  }

  if (details.expected) {
    message += `\n📌 Ekspektasi\n${details.expected}`;
  }

  if (details.impact) {
    message += `\n⚠️ Dampak\n${details.impact}`;
  }

  if (details.message) {
    message += `\n🛠️ Catatan\n${details.message}`;
  }

  message += `\n\n━━━━━━━━━━━━━━━━━━━\n`;
  message += `🕐 ${new Date().toLocaleTimeString('id-ID')}\n`;
  message += `🔖 ID: ${alertId}`;

  return message;
}

// Format status dashboard
function formatStatusDashboard(status) {
  let message = `🏥 SYSTEM STATUS\n`;
  message += `━━━━━━━━━━━━━━━━━━━\n`;
  message += `🕐 ${new Date().toLocaleString('id-ID')}\n\n`;

  // Workers status
  message += `👷 WORKERS\n`;
  for (const [name, workerState] of Object.entries(status.workers || {})) {
    const icon = workerState.includes('⚫') ? '⚫' : workerState.includes('🟢') ? '🟢' : workerState.includes('🟡') ? '🟡' : '🔴';
    message += `${icon} ${name}\n`;
  }

  // Credentials status
  message += `\n🔐 CREDENTIALS\n`;
  for (const [name, credState] of Object.entries(status.credentials || {})) {
    const icon = credState || '⚫';
    message += `${icon} ${name}\n`;
  }

  // Alert count
  const alerts = status.alert_count || 0;
  const alertIcon = alerts > 0 ? '⚠️' : '✅';
  message += `\n${alertIcon} Active Alerts: ${alerts}`;

  const recap = status.sheet_recap || {};
  const recapRows = Array.isArray(recap.rows) ? recap.rows : [];
  if (recapRows.length > 0) {
    const dayKey = recap.day_key || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    message += `\n\n🧾 SHEET RECAP (${dayKey})`;
    message += `\n✅ OK: ${Number(recap.ok || 0)} | ❌ FAIL: ${Number(recap.fail || 0)}`;
    for (const row of recapRows.slice(0, 8)) {
      message += `\n• ${row.client_name} | ${row.service}: ok=${row.ok_count || 0}, fail=${row.fail_count || 0}`;
    }
    if (recapRows.length > 8) {
      message += `\n• ... ${recapRows.length - 8} row lainnya`;
    }
  }

  message += `\n━━━━━━━━━━━━━━━━━━━\n`;
  message += `Updated: ${status.timestamp || new Date().toISOString()}`;

  return message;
}

// Kirim notifikasi ke Telegram (blocking - immediate)
async function notifyTelegramProactive(alertId, details) {
  try {
    const level = normalizeLevel(details?.level);
    const event = mapAlertIdToEvent(alertId, details?.level);
    const summary = details?.title || `CNS alert: ${alertId}`;
    const detailParts = [];
    if (details?.detail) detailParts.push(details.detail);
    if (details?.expected) detailParts.push(`Ekspektasi: ${details.expected}`);
    if (details?.gap) detailParts.push(`Gap: ${details.gap}`);
    if (details?.impact) detailParts.push(`Dampak: ${details.impact}`);
    if (details?.message) detailParts.push(`Catatan: ${details.message}`);

    await sendAlert(
      level,
      event,
      'System',
      summary,
      detailParts.join('\n'),
      `CNS alert id: ${alertId}`
    );

    console.log(`✅ Notification routed via sendAlert: ${alertId}`);
    return {
      sent: true,
      routed: true,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    console.error(`❌ Failed to route notification ${alertId}:`, err.message);
    return {
      sent: false,
      reason: err.message
    };
  }
}

// Send status dashboard ke Telegram
async function sendStatusDashboard(status) {
  try {
    const message = formatStatusDashboard(status);
    await sendAlert('INFO', 'SYSTEM_HEALTH_DAILY', 'System', 'CNS status dashboard', message, 'Monitoring ringkasan harian CNS.');
    return { sent: true, routed: true };
  } catch (err) {
    console.error('Failed to send status dashboard:', err.message);
    return { sent: false, error: err.message };
  }
}

// Batch notifications (untuk efficiency)
async function notifyBatch(alerts) {
  const results = [];
  for (const { id, details } of alerts) {
    const result = await notifyTelegramProactive(id, details);
    results.push(result);
    // Delay antar notif
    await new Promise(r => setTimeout(r, 500));
  }
  return results;
}

function formatGroupedDigest(alerts = []) {
  const urgent = alerts.filter((a) => String(a.level || '').toLowerCase() === 'urgent');
  const warning = alerts.filter((a) => String(a.level || '').toLowerCase() === 'warning');

  const toLines = (items) => items
    .slice(0, 12)
    .map((item, idx) => {
      const title = item.title || item.alertId || 'Alert tanpa judul';
      const detail = item.detail ? `\n  ${item.detail}` : '';
      return `${idx + 1}. ${title}${detail}`;
    })
    .join('\n\n');

  let msg = '🚨 RINGKASAN ALERT AKTIF\n';
  msg += '━━━━━━━━━━━━━━━━━━━\n\n';

  if (urgent.length > 0) {
    msg += `🔴 URGENT ${urgent.length}\n`;
    msg += `${toLines(urgent)}\n\n`;
  }

  if (warning.length > 0) {
    msg += `⚠️ WARNING ${warning.length}\n`;
    msg += `${toLines(warning)}\n\n`;
  }

  msg += '🛠️ Aksi Disarankan\n';
  msg += '1. Prioritaskan perbaikan item URGENT.\n';
  msg += '2. Validasi credential dan status cron worker.\n';
  msg += '3. Jalankan ulang worker yang terlambat/error.\n\n';
  msg += '━━━━━━━━━━━━━━━━━━━\n';
  msg += `🕐 ${new Date().toLocaleString('id-ID')}`;
  return msg;
}

async function sendGroupedCriticalDigest(alerts = [], alertId = 'cns_incident_digest') {
  if (alerts.length === 0) {
    return { sent: false, reason: 'no_data_or_credentials' };
  }

  try {
    const message = formatGroupedDigest(alerts);
    const hasUrgent = alerts.some((a) => String(a.level || '').toLowerCase() === 'urgent');
    await sendAlert(
      hasUrgent ? 'URGENT' : 'WARNING',
      hasUrgent ? 'WORKER_CRASH' : 'WORKER_NOT_RUNNING',
      'System',
      'CNS incident digest',
      message,
      `Digest id: ${alertId}`
    );

    console.log(`✅ Grouped digest routed via sendAlert: ${alertId}`);
    return { sent: true, routed: true };
  } catch (err) {
    console.error(`❌ Failed grouped digest ${alertId}:`, err.message);
    return { sent: false, reason: err.message };
  }
}

module.exports = {
  notifyTelegramProactive,
  sendStatusDashboard,
  notifyBatch,
  formatAlertMessage,
  formatStatusDashboard,
  sendGroupedCriticalDigest
};
