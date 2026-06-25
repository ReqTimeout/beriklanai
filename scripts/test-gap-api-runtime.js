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

  const results = [];

  async function login() {
    const res = await fetch(`${apiBase}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_key: adminKey }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.token) {
      throw new Error(`Gagal login admin: status=${res.status}, body=${JSON.stringify(body)}`);
    }
    return body.token;
  }

  async function call(token, endpoint, acceptedStatuses) {
    const res = await fetch(`${apiBase}${endpoint}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const bodyText = await res.text();
    const ok = acceptedStatuses.includes(res.status);
    return {
      ok,
      status: res.status,
      bodyText,
      body: (() => {
        try {
          return JSON.parse(bodyText);
        } catch {
          return null;
        }
      })(),
    };
  }

  function addResult(feature, endpoint, expected, actual, note) {
    results.push({ feature, endpoint, expected, actual, note });
  }

  const token = await login();

  const clientsRes = await call(token, '/api/admin/clients', [200]);
  if (!clientsRes.ok || !Array.isArray(clientsRes.body?.clients) || !clientsRes.body.clients.length) {
    throw new Error('Tidak bisa ambil clientId untuk gap runtime test.');
  }
  const clientId = clientsRes.body.clients[0].client_id;

  const checks = [
    {
      feature: 'Memory Browser (HOT/WARM/COLD viewer)',
      endpoint: '/api/admin/brain/memory?limit=20',
      expected: '200',
      accepted: [200],
      note: 'API memory conversation history tersedia; bisa jadi source untuk page /memory.',
    },
    {
      feature: 'Negative Keyword Manager',
      endpoint: '/api/admin/supervision/dead-letters?limit=20',
      expected: '200',
      accepted: [200],
      note: 'Ada data negative keyword dead-letters via by_source.negative_keyword.',
    },
    {
      feature: 'Division Scoring Dashboard',
      endpoint: `/api/admin/division-scores?clientId=${encodeURIComponent(clientId)}`,
      expected: '200',
      accepted: [200],
      note: 'Division scores API tersedia lengkap (scores, aggregates, history).',
    },
    {
      feature: 'Feature Proposals Viewer',
      endpoint: '/api/admin/feature-proposals',
      expected: '404/405 (missing endpoint)',
      accepted: [404, 405],
      note: 'Belum ada endpoint proposal di backend.',
    },
    {
      feature: 'Business Context Editor per-client',
      endpoint: `/api/admin/clients/${encodeURIComponent(clientId)}/diagnosis`,
      expected: '200/404 (data-dependent)',
      accepted: [200, 404],
      note: 'Endpoint diagnosis ada; 404 berarti context belum dibuat untuk client ini.',
    },
    {
      feature: 'Execution Feedback / metric_delta',
      endpoint: `/api/admin/strategy/proof?clientId=${encodeURIComponent(clientId)}`,
      expected: '200',
      accepted: [200],
      note: 'Metric proof endpoint tersedia untuk before/after delta.',
    },
  ];

  for (const item of checks) {
    const res = await call(token, item.endpoint, item.accepted);
    addResult(
      item.feature,
      item.endpoint,
      item.expected,
      String(res.status),
      `${item.note}${res.ok ? '' : ` Body: ${(res.bodyText || '').slice(0, 140)}`}`
    );
  }

  console.log('\n=== GAP BACKEND API RUNTIME CHECK ===');
  for (const row of results) {
    const ok = row.expected.includes(row.actual)
      || (row.expected.includes('404/405') && (row.actual === '404' || row.actual === '405'))
      || (row.expected.includes('200/404') && (row.actual === '200' || row.actual === '404'));
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${row.feature}`);
    console.log(`  endpoint: ${row.endpoint}`);
    console.log(`  expected: ${row.expected}`);
    console.log(`  actual:   ${row.actual}`);
    console.log(`  note:     ${row.note}`);
  }

  const failed = results.filter((row) => {
    if (row.expected.includes('404/405')) return !(row.actual === '404' || row.actual === '405');
    if (row.expected.includes('200/404')) return !(row.actual === '200' || row.actual === '404');
    return row.actual !== row.expected;
  });

  console.log('\n--- Summary ---');
  console.log(`Total: ${results.length}`);
  console.log(`Failed: ${failed.length}`);

  if (failed.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`FATAL  ${err.message}`);
  process.exit(1);
});
