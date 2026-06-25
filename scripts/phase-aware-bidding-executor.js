#!/usr/bin/env node
'use strict';
/**
 * phase-aware-bidding-executor.js
 * Cron wrapper for `google-ads-phase-aware-bidding` job.
 *
 * 1. Updates worker_status (success/error).
 * 2. Generates bidding recommendations from latest campaign_phase_tracking
 *    + last-7d ads_snapshots and writes to bidding_recommendations.
 * 3. Records notification on critical failures (e.g. OAuth expired).
 */

require('dotenv').config({ override: true, path: '/root/.openclaw/workspace/.env' });

const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const { choosePhaseAwareBiddingPlan } = require('/root/.openclaw/workspace/scripts/phase-aware-bidding');

const DB = '/root/.openclaw/workspace/agency.db';
const WORKER_KEY = 'cron:google-ads-phase-aware-bidding';
const SCRIPT_PATH = '/root/.openclaw/workspace/scripts/google-ads-phase-aware-bidding.js';
const NOTIF_LOG = '/root/.openclaw/workspace/scripts/ads-notification-logger';

const log = (...a) => console.log('[' + new Date().toISOString() + '] [PhaseBidExec]', ...a);

function db() {
  return new sqlite3.Database(DB);
db.configure('busyTimeout', 5000);
}

function run(sql, params = []) {
  return new Promise((res, rej) => {
    const d = db();
    d.run(sql, params, function (e) { d.close(); if (e) rej(e); else res(this); });
  });
}
function all(sql, params = []) {
  return new Promise((res, rej) => {
    const d = db();
    d.all(sql, params, (e, rows) => { d.close(); if (e) rej(e); else res(rows || []); });
  });
}
function get(sql, params = []) {
  return new Promise((res, rej) => {
    const d = db();
    d.get(sql, params, (e, row) => { d.close(); if (e) rej(e); else res(row || null); });
  });
}

async function setWorker(status, errMsg) {
  const now = new Date().toISOString();
  await run(`
    INSERT INTO worker_status(key, worker_name, last_run, last_success, consecutive_failures, status, error_message, updated_at)
    VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET
      last_run=excluded.last_run,
      last_success=CASE WHEN excluded.status='success' THEN excluded.last_run ELSE last_success END,
      consecutive_failures=CASE WHEN excluded.status='success' THEN 0 ELSE consecutive_failures+1 END,
      status=excluded.status,
      error_message=excluded.error_message,
      updated_at=excluded.updated_at
  `, [WORKER_KEY, 'google-ads-phase-aware-bidding', now, status === 'success' ? now : null, 0,
      status, errMsg || null, now]);
}

async function logNotif({ clientId = null, clientName = 'SYSTEM', type = 'info', level = 'info', title, message, data = null, source = 'phase-aware-bidding-daily' }) {
  try {
    const mod = require(NOTIF_LOG);
    const notifType = mod.NOTIF_TYPES?.[type.toUpperCase()] || type;
    // For system-level alerts, attribute to the first active google-ads client so the FK rule passes
    let finalClientId = clientId;
    if (!finalClientId) {
      const sysClient = await get(`SELECT client_id FROM clients WHERE status='active' AND layanan LIKE '%google-ads%' ORDER BY client_id LIMIT 1`);
      finalClientId = sysClient?.client_id || 'system';
      if (finalClientId === 'system') {
        // Direct insert (no FK on client_id in this table; safe)
        const now = new Date().toISOString();
        await run(`INSERT INTO ads_notifications_log(client_id, client_name, notification_type, level, title, message, data_json, source_script, created_at)
                   VALUES(?,?,?,?,?,?,?,?,?)`,
          [finalClientId, 'SYSTEM', notifType, level, title, message, JSON.stringify(data || {}), source, now]);
        return;
      }
    }
    await mod.logNotification({
      clientId: finalClientId, clientName, notificationType: notifType,
      level: mod.LEVELS?.[level.toUpperCase()] || level,
      title, message, data, sourceScript: source
    });
  } catch (e) {
    log('notif log failed:', e.message);
  }
}

async function runScript() {
  // Run the canonical script and capture stderr
  const { spawn } = require('child_process');
  return new Promise((resolve) => {
    const child = spawn('node', [SCRIPT_PATH], { cwd: '/root/.openclaw/workspace', env: process.env });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => stdout += d.toString());
    child.stderr.on('data', d => stderr += d.toString());
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

function detectCriticalFailure(stdout, stderr) {
  const text = (stdout + '\n' + stderr).toLowerCase();
  if (text.includes('invalid_grant') || text.includes('refresh_token invalid')) {
    return { type: 'oauth_expired', message: 'Google Ads OAuth refresh_token expired/revoked' };
  }
  if (text.includes('econnrefused') || text.includes('enotfound')) {
    return { type: 'network', message: 'Network error reaching Google Ads API' };
  }
  if (text.includes('quota') || text.includes('rate limit') || text.includes('rate_limit_exceeded')) {
    return { type: 'rate_limit', message: 'Google Ads API quota/rate limit hit' };
  }
  return null;
}

async function getClientProfile(clientId) {
  // target_cpa lives in clients.kpi_targets (JSON). Try a few shapes.
  const adsClient = await get(`SELECT nama, kpi_targets FROM clients WHERE client_id = ?`, [clientId]);
  let target_cpa = 50000, target_roas = null;
  if (adsClient) {
    try {
      const kt = JSON.parse(adsClient.kpi_targets || '{}');
      target_cpa = Number(kt.cpa_target || kt.target_cpa || 50000);
      target_roas = Number(kt.roas_target || kt.target_roas || 0) || null;
    } catch (_) { /* keep defaults */ }
  }
  return { target_cpa, target_roas, nama: adsClient?.nama };
}

async function getLatestSnapshots(clientId) {
  // Aggregate last 7d from ads_snapshots if available
  return all(`
    SELECT campaign_id, campaign_name,
           SUM(clicks) AS clicks, SUM(impressions) AS impressions,
           SUM(spend) AS spend, SUM(conversions) AS conversions
    FROM ads_snapshots
    WHERE client_id = ? AND timestamp >= datetime('now','-7 days')
    GROUP BY campaign_id
  `, [clientId]);
}

async function getAllTimeConv(clientId, campaignId) {
  const row = await get(`SELECT COALESCE(SUM(conversions),0) AS total FROM ads_snapshots WHERE client_id = ? AND campaign_id = ?`,
    [clientId, String(campaignId)]);
  return Number(row?.total || 0);
}

async function generateRecommendations() {
  const phases = await all(`
    SELECT client_id, campaign_id, campaign_name, current_phase, readiness, next_phase,
           conversions, cost, clicks, updated_at
    FROM campaign_phase_tracking
  `);

  if (phases.length === 0) return { written: 0, plans: [] };

  const plans = [];
  for (const p of phases) {
    const profile = await getClientProfile(p.client_id);
    const snaps = await getLatestSnapshots(p.client_id);
    const snap = snaps.find(s => String(s.campaign_id) === String(p.campaign_id)) || {};
    const allTimeConv = await getAllTimeConv(p.client_id, p.campaign_id);

    const plan = choosePhaseAwareBiddingPlan({
      adsProfile: { target_cpa: profile?.target_cpa || 50000, target_roas: profile?.target_roas || null, phase: p.current_phase, budget_change_policy: profile?.target_roas ? 'flexible' : 'no-change' },
      phase: p.current_phase,
      spend: Number(snap.spend || p.cost || 0),
      conversions: Number(snap.conversions ?? p.conversions ?? 0),
      clicks: Number(snap.clicks ?? p.clicks ?? 0),
      impressions: Number(snap.impressions || 0),
      targetCpa: profile?.target_cpa || 50000,
      allTimeConversions: allTimeConv
    });

    const readinessPct = p.readiness || 0;
    await run(`
      INSERT INTO bidding_recommendations(client_id, campaign_name, phase, readiness, bid_mode, target_cpa, cpa_actual, ctr, can_budget_change, recommendations, created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,datetime('now'))
    `, [
      p.client_id, p.campaign_name, plan.phase, readinessPct,
      plan.mode, plan.targetCpa || null, plan.cpa || null,
      plan.ctr || 0, plan.canSuggestBudgetChange ? 1 : 0,
      JSON.stringify(plan)
    ]);

    plans.push({
      client_id: p.client_id, campaign_name: p.campaign_name,
      phase: plan.phase, mode: plan.mode, cpa: Math.round(plan.cpa), ctr: Number(plan.ctr.toFixed(4)),
      readiness: readinessPct, next_phase: p.next_phase, target_cpa: plan.targetCpa,
      can_budget_change: plan.canSuggestBudgetChange
    });
  }
  return { written: plans.length, plans };
}

async function main() {
  log('Starting phase-aware-bidding daily execution');

  let critical = null;
  let stdout = '', stderr = '', exitCode = 0;
  try {
    const r = await runScript();
    exitCode = r.code; stdout = r.stdout; stderr = r.stderr;
    log(`script exit=${r.code}`);
    log(stdout.split('\n').filter(Boolean).slice(-20).join('\n'));
    if (stderr) log('STDERR:', stderr.split('\n').filter(Boolean).slice(-5).join('\n'));

    critical = detectCriticalFailure(stdout, stderr);

    if (r.code === 0 && !critical) {
      // Healthy run: produce bidding recommendations and report success
      const result = await generateRecommendations();
      log(`Generated ${result.written} bidding recommendations`);
      await setWorker('success', null);

      const summary = result.plans.map(p => `• ${p.campaign_name} [${p.phase}/${p.readiness}%→${p.next_phase}] → ${p.mode} | CPA ${p.cpa} | budget_change=${p.can_budget_change}`).join('\n');
      return {
        ok: true,
        recommendations_written: result.written,
        plans: result.plans,
        summary
      };
    }

    // Either non-zero exit OR a critical warning detected
    const errMsg = critical?.message || ('script exit=' + r.code);
    await setWorker('error', errMsg);

    if (critical && critical.type === 'oauth_expired') {
      // Recommendations can still be generated from cached tracking data, but the live source is broken.
      try {
        const result = await generateRecommendations();
        log(`Generated ${result.written} bidding recommendations (from cached phase data, OAuth broken)`);
        const summary = result.plans.map(p => `• ${p.campaign_name} [${p.phase}/${p.readiness}%→${p.next_phase}] → ${p.mode} | CPA ${p.cpa} | budget_change=${p.can_budget_change}`).join('\n');
        await logNotif({
          type: 'error', level: 'error',
          title: '🚨 Google Ads OAuth EXPIRED — phase tracking stale',
          message: 'GOOGLE_ADS_REFRESH_TOKEN rejected (invalid_grant).\n'
            + 'Effect: `google-ads-phase-aware-bidding` cannot refresh campaign_phase_tracking.\n'
            + 'Mitigation: bidding_recommendations still generated from cached tracking data.\n'
            + 'Action required: re-authorize at https://developers.google.com/oauthplayground/ and update .env GOOGLE_ADS_REFRESH_TOKEN.\n'
            + 'STDERR:\n' + (stderr.split('\n').filter(Boolean).slice(0, 3).join('\n')),
          data: { exitCode: r.code, recommendations_written: result.written }
        });
        return { ok: false, critical, exitCode: r.code, recommendations_written: result.written, plans: result.plans, summary };
      } catch (e) {
        log('Failed to generate cached recommendations:', e.message);
      }
    }

    if (critical) {
      await logNotif({ type: 'error', level: 'error', title: 'Phase Bidding blocked: ' + critical.type,
        message: critical.message + '\n' + (stderr.split('\n').filter(Boolean).slice(0, 3).join('\n')) });
    } else {
      await logNotif({ type: 'error', level: 'error', title: 'Phase Bidding failed',
        message: 'exit=' + r.code + ' — ' + (stderr.split('\n').filter(Boolean).slice(0, 3).join(' | ') || 'no stderr') });
    }
    return { ok: false, exitCode: r.code, critical, stdout, stderr };
  } catch (e) {
    log('Fatal:', e.message);
    await setWorker('error', e.message).catch(() => {});
    return { ok: false, error: e.message };
  }
}

if (require.main === module) {
  main().then(r => {
    console.log('---RESULT---');
    console.log(JSON.stringify({ ok: r.ok, exitCode: r.exitCode, critical: r.critical, recs: r.recommendations_written, error: r.error, plans: r.plans, summary: r.summary }, null, 2));
    process.exit(r.ok ? 0 : 1);
  });
}

module.exports = { main };
