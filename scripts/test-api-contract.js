#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

function readEnvVar(filePath, key) {
  const text = fs.readFileSync(filePath, 'utf8');
  const line = text
    .split(/\r?\n/)
    .find((row) => row.trim().startsWith(`${key}=`));
  if (!line) return '';
  return line.slice(key.length + 1).trim();
}

async function main() {
  const root = process.cwd();
  const envPath = path.join(root, '.env');
  const apiBase = process.env.CONTRACT_API_BASE || 'http://localhost:3000';
  const adminKey = process.env.ADMIN_ACCESS_KEY || readEnvVar(envPath, 'ADMIN_ACCESS_KEY');

  if (!adminKey) {
    throw new Error('ADMIN_ACCESS_KEY tidak ditemukan di environment atau .env');
  }

  const failures = [];
  const passes = [];

  function pass(name, detail) {
    passes.push({ name, detail });
    console.log(`PASS  ${name} -> ${detail}`);
  }

  function fail(name, detail) {
    failures.push({ name, detail });
    console.error(`FAIL  ${name} -> ${detail}`);
  }

  async function request(name, method, endpoint, token, acceptedStatuses) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${apiBase}${endpoint}`, { method, headers });
    const body = await res.text();

    if (acceptedStatuses.includes(res.status)) {
      pass(name, `${method} ${endpoint} => ${res.status}`);
      return { ok: true, status: res.status, body };
    }

    fail(name, `${method} ${endpoint} => ${res.status}; body=${body.slice(0, 180)}`);
    return { ok: false, status: res.status, body };
  }

  const loginRes = await fetch(`${apiBase}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_key: adminKey }),
  });

  const loginBody = await loginRes.json().catch(() => ({}));
  if (!loginRes.ok || !loginBody.token) {
    throw new Error(`Gagal login admin: status=${loginRes.status}, body=${JSON.stringify(loginBody)}`);
  }
  pass('admin-login', `POST /api/admin/auth/login => ${loginRes.status}`);

  const token = loginBody.token;

  const clientsRes = await fetch(`${apiBase}/api/admin/clients`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const clientsBody = await clientsRes.json().catch(() => ({}));
  if (!clientsRes.ok || !Array.isArray(clientsBody.clients) || clientsBody.clients.length === 0) {
    throw new Error('Tidak bisa mengambil client aktif untuk contract test');
  }

  const clientId = clientsBody.clients[0].client_id;

  const alertsRes = await fetch(`${apiBase}/api/admin/alerts`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const alertsBody = await alertsRes.json().catch(() => ({}));
  const alertId = (alertsBody.alerts && alertsBody.alerts[0] && alertsBody.alerts[0].id) || 1;

  const positiveCases = [
    // ── /clients page ────────────────────────────────────────────────
    ['clients-list', 'GET', '/api/admin/clients', [200]],
    ['clients-completeness', 'GET', '/api/admin/clients-completeness', [200]],
    ['clients-data-status', 'GET', '/api/admin/clients-data-status', [200]],
    ['clients-sync-matrix', 'GET', '/api/admin/clients-sync-matrix', [200]],
    // ── /clients/[id] page ───────────────────────────────────────────
    ['client-detail', 'GET', `/api/admin/clients/${clientId}`, [200]],
    ['client-dashboard', 'GET', `/api/admin/clients/${clientId}/dashboard`, [200]],
    ['client-ads-detail', 'GET', `/api/admin/clients/${clientId}/ads-detail`, [200]],
    ['client-seo-detail', 'GET', `/api/admin/clients/${clientId}/seo-detail`, [200]],
    ['client-learning', 'GET', `/api/admin/clients/${clientId}/learning`, [200]],
    ['client-playbooks', 'GET', `/api/admin/clients/${clientId}/playbooks`, [200]],
    ['client-completeness', 'GET', `/api/admin/clients/${clientId}/completeness`, [200]],
    ['client-data-status', 'GET', `/api/admin/clients/${clientId}/data-status`, [200]],
    ['client-ai-insights', 'GET', `/api/admin/clients/${clientId}/ai-insights`, [200]],
    ['client-ai-learn-status', 'GET', `/api/admin/clients/${clientId}/ai-learn-status`, [200]],
    // ── /divisions page ───────────────────────────────────────────────
    ['division-health', 'GET', '/api/admin/division-health', [200]],
    // ── /queues page ──────────────────────────────────────────────────
    ['queues-human', 'GET', '/api/admin/queues/human', [200]],
    ['queues-stats', 'GET', '/api/admin/queues/stats', [200]],
    // ── /workers page ─────────────────────────────────────────────────
    ['supervision', 'GET', '/api/admin/supervision', [200]],
    ['supervision-health', 'GET', '/api/admin/supervision/health', [200]],
    ['supervision-dead-letters', 'GET', '/api/admin/supervision/dead-letters', [200]],
    // ── /alerts page ──────────────────────────────────────────────────
    ['alerts-list', 'GET', '/api/admin/alerts', [200]],
    ['alert-suppression', 'GET', `/api/admin/alert-suppression?clientId=${encodeURIComponent(clientId)}`, [200]],
    ['alerts-ack-post', 'POST', `/api/admin/alerts/${alertId}/ack`, [200]],
    ['alerts-read-post', 'POST', `/api/admin/alerts/${alertId}/read`, [200]],
    // ── /credentials page ─────────────────────────────────────────────
    ['credentials-list', 'GET', '/api/admin/credentials', [200]],
    ['credentials-quota', 'GET', '/api/admin/credentials/quota', [200]],
    // ── /skills page ──────────────────────────────────────────────────
    ['skills-list', 'GET', '/api/admin/skills', [200]],
    // ── /logs page ────────────────────────────────────────────────────
    ['logs-list', 'GET', '/api/admin/logs', [200]],
    // ── /settings page ────────────────────────────────────────────────
    ['settings', 'GET', '/api/admin/settings', [200]],
    // ── /lp-audit page ────────────────────────────────────────────────
    ['lp-audit-summary', 'GET', '/api/admin/lp-audit/summary', [200]],
    ['lp-audit-pages', 'GET', `/api/admin/lp-audit/pages?clientId=${encodeURIComponent(clientId)}`, [200]],
    // ── /strategy page ────────────────────────────────────────────────
    ['strategy-evolve', 'GET', '/api/admin/strategy/evolve', [200]],
    ['strategy-proof', 'GET', '/api/admin/strategy/proof', [200]],
    // ── /market page ──────────────────────────────────────────────────
    ['market-research', 'GET', `/api/admin/market-research/${clientId}`, [200]],
    // ── /ai-learning division page ────────────────────────────────────
    ['ai-learning-jobs', 'GET', '/api/admin/ai-learning/jobs', [200, 404]],
    // ── /dashboard ────────────────────────────────────────────────────
    ['system-context', 'GET', '/api/ai/system-context', [200]],
  ];

  const negativeMethodCases = [
    ['alerts-read-get-should-fail', 'GET', `/api/admin/alerts/${alertId}/read`, [404, 405]],
    ['alerts-ack-get-should-fail', 'GET', `/api/admin/alerts/${alertId}/ack`, [404, 405]],
  ];

  for (const [name, method, endpoint, okStatuses] of positiveCases) {
    await request(name, method, endpoint, token, okStatuses);
  }

  for (const [name, method, endpoint, okStatuses] of negativeMethodCases) {
    await request(name, method, endpoint, token, okStatuses);
  }

  console.log('\n--- Summary ---');
  console.log(`Passed: ${passes.length}`);
  console.log(`Failed: ${failures.length}`);

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`FATAL  ${err.message}`);
  process.exit(1);
});
