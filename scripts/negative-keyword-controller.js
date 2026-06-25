'use strict';

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { ensureDecisionLogTable, logNegativeKeywordDecision } = require('./negative-keyword-log');
const { ensureQueueTable } = require('./negative-keyword-approval');
const {
  buildClientNegativeKeywordContext,
  classifyNegativeKeywordRows,
  normalizeTerm,
} = require('./utils/negative-keyword-policy');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const adsApi = new GoogleAdsApi();
const OWNER_CHAT_ID = getOwnerTelegramChatId();

function formatCurrency(num) {
    return Math.round(Number(num || 0)).toLocaleString('id-ID');
}

function escapeHTML(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

async function sendNegativeKeywordAppliedNotification(clientId, clientName, applied, terms, totalSpend) {
    if (!clientId || applied <= 0) return;
    const termsList = terms.slice(0, 5).map(t => `• ${escapeHTML(t)}`).join('\n');
    const moreText = terms.length > 5 ? `\n• ...dan ${terms.length - 5} lainnya` : '';

    const message = `🔕 <b>Negative Keywords Applied</b>

🏢 <b>${escapeHTML(clientName)}</b>
⏰ ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB

✅ <b>${applied} keyword</b> di-negative kan:

${termsList}${moreText}

💰 Hemat diperkirakan: <b>Rp ${formatCurrency(totalSpend)}</b>`;

    try {
        const { sendAlertToChat } = require('./middleware/alert');
        await sendAlertToChat(OWNER_CHAT_ID, message);
    } catch(e) {
        console.warn('[NegativeKeyword] Notification failed:', e.message);
    }
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function asArrayRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.results)) return payload.results;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

function parseMetricNumber(value) {
  const raw = value && typeof value === 'object' && value.value != null ? value.value : value;
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? numeric : 0;
}

function toJakartaYmd(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function mergeDecisionNotes(...parts) {
  return parts
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' | ')
    .slice(0, 1000);
}

async function wasNegativeAppliedRecently(clientId, searchTerm, lookbackDays = 30) {
  const normalized = normalizeTerm(searchTerm);
  if (!clientId || !normalized) return false;

  const row = await dbGet(
    `SELECT id
     FROM negative_keyword_decision_log
     WHERE client_id = ?
       AND lower(search_term) = ?
       AND decision = 'applied_campaign_negative'
       AND datetime(created_at) >= datetime('now', ?)
     ORDER BY id DESC
     LIMIT 1`,
    [clientId, normalized, `-${Math.max(1, Number(lookbackDays || 30))} days`]
  ).catch(() => null);

  return Boolean(row?.id);
}

async function fetchConvertedSearchTermsWindow(customerId, lookbackDays = 90) {
  try {
    const rows = await adsApi.query(
      customerId,
      `SELECT search_term_view.search_term, metrics.conversions
       FROM search_term_view
       WHERE segments.date DURING LAST_${Math.max(7, Number(lookbackDays || 90))}_DAYS
       AND metrics.conversions > 0
       ORDER BY metrics.conversions DESC
       LIMIT 2000`
    );

    const set = new Set();
    for (const row of asArrayRows(rows)) {
      const term = row.searchTermView?.searchTerm || row.search_term_view?.search_term || row.searchTerm || row.search_term || '';
      const conv = parseMetricNumber(row.metrics?.conversions ?? row.conversions);
      const normalized = normalizeTerm(term);
      if (normalized && conv > 0) set.add(normalized);
    }
    return set;
  } catch {
    return new Set();
  }
}

async function fetchNegativeSearchTermsForDate(customerId, dateYmd) {
  const convertedTerms = await fetchConvertedSearchTermsWindow(customerId, 90);
  const rows = await adsApi.query(
    customerId,
    `SELECT campaign.id, campaign.name, search_term_view.search_term, metrics.clicks, metrics.cost_micros, metrics.conversions
     FROM search_term_view
     WHERE segments.date = '${dateYmd}'
     AND metrics.clicks > 0
     ORDER BY metrics.cost_micros DESC
     LIMIT 100`
  );

  return asArrayRows(rows)
    .map((row) => {
      const campaignId = String(row.campaign?.id || row.campaignId || '').trim();
      const campaignName = row.campaign?.name || row.campaignName || '';
      const searchTerm = row.searchTermView?.searchTerm || row.search_term_view?.search_term || row.searchTerm || row.search_term || '';
      const clicks = parseMetricNumber(row.metrics?.clicks ?? row.clicks);
      const spend = parseMetricNumber(row.metrics?.costMicros ?? row.metrics?.cost_micros ?? row.spend) / 1000000;
      const conversions = parseMetricNumber(row.metrics?.conversions ?? row.conversions);
      const normalized = normalizeTerm(searchTerm);

      if (!searchTerm || clicks <= 0) return null;
      if (conversions > 0) return null;
      if (normalized && convertedTerms.has(normalized)) return null;
      if (spend < 15000) return null;

      return {
        campaignId,
        campaignName,
        searchTerm,
        clicks,
        spend,
        reason: 'Waste: clicks/spend tanpa konversi',
      };
    })
    .filter(Boolean)
    .slice(0, 30);
}

async function getClientNegativeKeywordRiskContext(client = {}) {
  const clientId = String(client.client_id || client.clientId || '').trim();
  const profile = clientId
    ? await dbGet(
        `SELECT protected_keywords, competitor_domains, produk
         FROM client_ads_profile
         WHERE client_id = ?
         LIMIT 1`,
        [clientId]
      ).catch(() => null)
    : null;

  return buildClientNegativeKeywordContext({
    clientName: client.nama || client.clientName || '',
    clientDomain: client.domain || '',
    product: profile?.produk || '',
    protectedKeywords: profile?.protected_keywords || '',
    competitorDomains: profile?.competitor_domains || '',
  });
}

async function queueHighRiskNegativeKeywords(clientId, dayYmd, rows) {
  if (!clientId || !Array.isArray(rows) || rows.length === 0) return [];
  await ensureQueueTable(db);

  const insertedItems = [];
  for (const item of rows) {
    const campaignId = String(item.campaignId || '').trim();
    const existing = await dbGet(
      `SELECT id
       FROM negative_keyword_approval_queue
       WHERE client_id = ?
         AND date_ymd = ?
         AND search_term = ?
         AND COALESCE(campaign_id, '') = COALESCE(?, '')
         AND status IN ('pending', 'approved', 'applied')
       LIMIT 1`,
      [clientId, dayYmd, item.searchTerm, campaignId]
    );
    if (existing?.id) continue;

    const result = await dbRun(
      `INSERT INTO negative_keyword_approval_queue
       (client_id, date_ymd, campaign_id, campaign_name, search_term, clicks, spend, reason, risk_level, risk_reason, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        clientId,
        dayYmd,
        campaignId || null,
        String(item.campaignName || '').trim() || null,
        item.searchTerm,
        Math.round(Number(item.clicks || 0)),
        Number(item.spend || 0),
        String(item.reason || ''),
        String(item.riskLevel || 'high'),
        String(item.riskReason || ''),
      ]
    );

    if (result?.lastID) insertedItems.push({ id: result.lastID, item });
  }

  return insertedItems;
}

async function applyCampaignNegativeKeywords(customerId, clientId, rows, source = 'ads-controller-auto-apply') {
  if (!Array.isArray(rows) || rows.length === 0) return { applied: 0, skipped: 0, failed: 0 };

  const cleanCustomerId = String(customerId || '').replace(/-/g, '');
  if (!cleanCustomerId) return { applied: 0, skipped: rows.length, failed: 0 };

  const grouped = new Map();
  for (const row of rows) {
    const campaignId = String(row.campaignId || '').trim();
    if (!campaignId) continue;
    if (!grouped.has(campaignId)) grouped.set(campaignId, []);
    grouped.get(campaignId).push(row);
  }

  let applied = 0;
  let skipped = 0;
  let failed = 0;

  for (const [campaignId, campaignRows] of grouped.entries()) {
    const ready = [];
    for (const row of campaignRows) {
      const duplicate = await wasNegativeAppliedRecently(clientId, row.searchTerm, 30);
      if (duplicate) {
        skipped += 1;
        continue;
      }
      ready.push(row);
    }

    if (ready.length === 0) continue;
    const terms = [...new Set(ready.map((row) => String(row.searchTerm || '').trim()).filter(Boolean))];
    if (terms.length === 0) continue;

    try {
      await adsApi.addNegativeKeywords(
        cleanCustomerId,
        `customers/${cleanCustomerId}/campaigns/${campaignId}`,
        terms
      );

      applied += terms.length;
      await Promise.all(
        ready.map((item) =>
          logNegativeKeywordDecision({
            clientId,
            dateYmd: toJakartaYmd(new Date()),
            searchTerm: item.searchTerm,
            decision: 'applied_campaign_negative',
            reason: `${item.reason}; auto-apply campaign=${campaignId}`,
            source,
            clicks: item.clicks,
            spend: item.spend,
            note: `campaignId=${campaignId}`,
          }).catch(() => null)
        )
      );
    } catch (err) {
      failed += terms.length;
    }
  }

  return { applied, skipped, failed };
}

async function resolveQueuedNegativeKeywordCampaignId(clientId, row) {
  const directCampaignId = String(row?.campaign_id || '').trim();
  if (directCampaignId) return directCampaignId;

  const campaignName = String(row?.campaign_name || '').trim();
  if (!clientId || !campaignName) return '';

  const snapshot = await dbGet(
    `SELECT campaign_id
     FROM ads_snapshots
     WHERE client_id = ?
       AND campaign_name = ?
       AND COALESCE(campaign_id, '') <> ''
     ORDER BY timestamp DESC
     LIMIT 1`,
    [clientId, campaignName]
  ).catch(() => null);

  return String(snapshot?.campaign_id || '').trim();
}

async function applyApprovedQueuedNegativeKeywords(customerId, clientId) {
  if (!clientId) return { processed: 0, applied: 0, skipped: 0, failed: 0 };
  await ensureQueueTable(db);

  const approvedRows = await dbAll(
    `SELECT *
     FROM negative_keyword_approval_queue
     WHERE client_id = ? AND status = 'approved'
     ORDER BY COALESCE(approved_at, requested_at) ASC, id ASC
     LIMIT 50`,
    [clientId]
  );

  if (approvedRows.length === 0) return { processed: 0, applied: 0, skipped: 0, failed: 0 };

  const cleanCustomerId = String(customerId || '').replace(/-/g, '');
  if (!cleanCustomerId) {
    return { processed: approvedRows.length, applied: 0, skipped: approvedRows.length, failed: 0 };
  }

  let applied = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of approvedRows) {
    const queueId = Number(row.id || 0);
    const searchTerm = String(row.search_term || '').trim();
    const campaignId = await resolveQueuedNegativeKeywordCampaignId(clientId, row);
    if (!campaignId || !searchTerm) {
      failed += 1;
      await dbRun(
        `UPDATE negative_keyword_approval_queue
         SET apply_error = ?, decision_note = ?
         WHERE id = ?`,
        ['campaign_id_missing', mergeDecisionNotes(row.decision_note, 'Retry pending: missing campaign_id'), queueId]
      );
      continue;
    }

    const duplicate = await wasNegativeAppliedRecently(clientId, searchTerm, 30);
    if (duplicate) {
      skipped += 1;
      await dbRun(
        `UPDATE negative_keyword_approval_queue
         SET status = 'applied',
             campaign_id = COALESCE(campaign_id, ?),
             applied_at = CURRENT_TIMESTAMP,
             resolved_at = CURRENT_TIMESTAMP,
             apply_error = NULL,
             decision_note = ?
         WHERE id = ?`,
        [campaignId, mergeDecisionNotes(row.decision_note, 'Skipped duplicate apply: already applied recently'), queueId]
      );
      continue;
    }

    try {
      await adsApi.addNegativeKeywords(
        cleanCustomerId,
        `customers/${cleanCustomerId}/campaigns/${campaignId}`,
        [searchTerm]
      );

      applied += 1;
      await dbRun(
        `UPDATE negative_keyword_approval_queue
         SET status = 'applied',
             campaign_id = COALESCE(campaign_id, ?),
             applied_at = CURRENT_TIMESTAMP,
             resolved_at = CURRENT_TIMESTAMP,
             apply_error = NULL,
             decision_note = ?
         WHERE id = ?`,
        [campaignId, mergeDecisionNotes(row.decision_note, 'Applied automatically by hourly controller'), queueId]
      );

      await logNegativeKeywordDecision({
        clientId,
        dateYmd: row.date_ymd,
        searchTerm,
        decision: 'applied_campaign_negative',
        reason: row.reason,
        source: 'ads-approved-queue-auto-apply',
        queueId,
        clicks: row.clicks,
        spend: row.spend,
        byChatId: row.approved_by_chat_id || '',
        note: `campaignId=${campaignId}; approvedQueue=1`,
      }).catch(() => null);
    } catch (err) {
      failed += 1;
      await dbRun(
        `UPDATE negative_keyword_approval_queue
         SET campaign_id = COALESCE(campaign_id, ?),
             apply_error = ?,
             decision_note = ?
         WHERE id = ?`,
        [campaignId, String(err.message || 'apply_failed').slice(0, 500), mergeDecisionNotes(row.decision_note, 'Retry pending after apply failure'), queueId]
      );
    }
  }

  return { processed: approvedRows.length, applied, skipped, failed };
}

async function processNegativeKeywordControlForClient(client, options = {}) {
  const clientId = String(client?.client_id || client?.clientId || '').trim();
  const customerId = String(options.customerId || client?.google_ads_customer_id || '').replace(/-/g, '');
  const sheetId = options.sheetId || client?.sheet_id || '';
  const clientName = client?.nama || client?.clientName || client?.domain || clientId;
  const dayYmd = String(options.dateYmd || toJakartaYmd(new Date()));
  const dryRun = Boolean(options.dryRun);
  const skipExecution = Boolean(options.skipExecution);

  const summary = {
    clientId,
    dayYmd,
    detected: 0,
    autoApplyCandidates: 0,
    highRiskQueued: 0,
    monitorOnly: 0,
    applied: 0,
    skipped: 0,
    failed: 0,
    approvedProcessed: 0,
    approvedApplied: 0,
    approvedSkipped: 0,
    approvedFailed: 0,
  };

  if (!clientId || !customerId) return summary;

  await ensureQueueTable(db);
  await ensureDecisionLogTable();

  const rows = await fetchNegativeSearchTermsForDate(customerId, dayYmd);
  summary.detected = rows.length;

  const riskContext = await getClientNegativeKeywordRiskContext(client);
  const { autoApplyRows, approvalRows, observeRows } = classifyNegativeKeywordRows(rows, riskContext);
  summary.autoApplyCandidates = autoApplyRows.length;
  summary.monitorOnly = observeRows.length;

  if (dryRun || skipExecution) {
    summary.highRiskQueued = approvalRows.length;
    return summary;
  }

  const queuedItems = await queueHighRiskNegativeKeywords(clientId, dayYmd, approvalRows);
  summary.highRiskQueued = queuedItems.length;

  if (queuedItems.length > 0) {
    const queuedIds = queuedItems.map((item) => item.id);
    const preview = approvalRows.slice(0, 3).map((item) => item.searchTerm).join(' | ');
    await sendAlert(
      'WARNING',
      'NEGATIVE_KW_APPROVAL_REQUIRED',
      clientName,
      `Negative keyword high-risk butuh approval manual (${queuedIds.length} item).`,
      `Date: ${dayYmd}\nQueue IDs: ${queuedIds.join(', ')}\nTerms: ${preview}`,
      'Review queue high-risk sebelum term di-apply ke campaign.'
    );

    await Promise.all(
      queuedItems.map((queued) =>
        logNegativeKeywordDecision({
          clientId,
          dateYmd: dayYmd,
          searchTerm: queued.item.searchTerm,
          decision: 'queued_approval',
          reason: queued.item.reason,
          source: 'negative-keyword-controller',
          queueId: queued.id,
          clicks: queued.item.clicks,
          spend: queued.item.spend,
          note: `campaignId=${queued.item.campaignId || ''}; risk=${queued.item.riskLevel || 'high'}`,
        }).catch(() => null)
      )
    );

    if (typeof options.recordSheetWriteAudit === 'function') {
      await options.recordSheetWriteAudit(
        clientId,
        'ads-negative-keyword-approval-queue',
        sheetId,
        'success',
        `queued=${queuedIds.length}; ids=${queuedIds.join(',')}`
      );
    }
  }

  if (autoApplyRows.length > 0) {
    await Promise.all(
      autoApplyRows.map((item) =>
        logNegativeKeywordDecision({
          clientId,
          dateYmd: dayYmd,
          searchTerm: item.searchTerm,
          decision: 'auto_listed',
          reason: item.reason,
          source: 'negative-keyword-controller',
          clicks: item.clicks,
          spend: item.spend,
          note: `campaignId=${item.campaignId || ''}`,
        }).catch(() => null)
      )
    );

    if (typeof options.upsertNegativeKeywordRows === 'function') {
      await options.upsertNegativeKeywordRows(sheetId, dayYmd, autoApplyRows);
    }

    const applyResult = await applyCampaignNegativeKeywords(customerId, clientId, autoApplyRows);
    summary.applied = Number(applyResult.applied || 0);
    summary.skipped = Number(applyResult.skipped || 0);
    summary.failed = Number(applyResult.failed || 0);
  }

  const approvedApplyResult = await applyApprovedQueuedNegativeKeywords(customerId, clientId);
  summary.approvedProcessed = Number(approvedApplyResult.processed || 0);
  summary.approvedApplied = Number(approvedApplyResult.applied || 0);
  summary.approvedSkipped = Number(approvedApplyResult.skipped || 0);
  summary.approvedFailed = Number(approvedApplyResult.failed || 0);

  return summary;
}

module.exports = {
  processNegativeKeywordControlForClient,
};