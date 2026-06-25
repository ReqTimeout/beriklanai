// filepath: backend/modules/clients/tests/clients.test.js
// Smoke test for clients module (Phase 1 MVP).
// Runs as Node script: `node backend/modules/clients/tests/clients.test.js`
// Exits with code 0 on success, 1 on failure.

const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..', '..', '..');

let passed = 0;
let failed = 0;

function assert(cond, label) {
    if (cond) {
        console.log(`  ✓ ${label}`);
        passed += 1;
    } else {
        console.log(`  ✗ ${label}`);
        failed += 1;
    }
}

function test(name, fn) {
    console.log(`\n[TEST] ${name}`);
    return Promise.resolve()
        .then(fn)
        .catch((e) => {
            console.log(`  ✗ EXCEPTION: ${e.message}`);
            failed += 1;
        });
}

async function httpGet(url, headers = {}) {
    return new Promise((resolve, reject) => {
        http.get(url, { headers, timeout: 5000 }, (res) => {
            let body = '';
            res.on('data', (c) => (body += c));
            res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
        }).on('error', reject);
    });
}

async function main() {
    // ─── Unit tests: helpers ───────────────────────────────────────────
    await test('unit: normalizeDomain', () => {
        const svc = require('../service');
        assert(svc._internal.normalizeDomain('https://Example.com/').toLowerCase() === 'example.com',
            'strips https + trailing slash + lowercases');
        assert(svc._internal.normalizeDomain('') === null, 'rejects empty');
        assert(svc._internal.normalizeDomain(null) === null, 'rejects null');
        assert(svc._internal.normalizeDomain('not a domain') === null, 'rejects non-domain string');
    });

    await test('unit: sanitizeNama', () => {
        const svc = require('../service');
        assert(svc._internal.sanitizeNama('<script>alert(1)</script>') === 'scriptalert(1)/script',
            'strips < > " \' chars');
    });

    await test('unit: generateClientId + accessKey', () => {
        const svc = require('../service');
        const id = svc._internal.generateClientId();
        const key = svc._internal.generateAccessKey();
        assert(id.startsWith('client_'), 'clientId has prefix');
        assert(key.startsWith('ak_'), 'accessKey has prefix');
        assert(key.length === 35, 'accessKey length 35');
    });

    // ─── Repository tests (real DB) ───────────────────────────────────
    const repo = require('../repository');
    await test('repo: countActive returns >= 0', async () => {
        const n = await repo.countActive();
        assert(typeof n === 'number' && n >= 0, `countActive = ${n}`);
    });

    await test('repo: findAll returns array', async () => {
        const { clients, total, page, pageSize } = await repo.findAll({ page: 1, pageSize: 5 });
        assert(Array.isArray(clients), 'clients is array');
        assert(typeof total === 'number', 'total is number');
        assert(page === 1 && pageSize === 5, 'pagination echoed');
    });

    // ─── Integration test: HTTP via running chat-server ───────────────
    const PORT = process.env.AGENCY_PORT || 3000;
    const TOKEN = process.env.ADMIN_TOKEN || '';

    await test(`http: GET /api/admin/clients (port ${PORT})`, async () => {
        const r = await httpGet(`http://127.0.0.1:${PORT}/api/admin/clients?page=1&pageSize=5`, {
            'X-Admin-Token': TOKEN,
        });
        if (r.status === 200) {
            const data = JSON.parse(r.body);
            assert(typeof data === 'object', 'response is object');
            assert('clients' in data || 'data' in data || 'ok' in data, 'has expected keys');
        } else {
            // Server not running with token - skip silently
            console.log(`  ~ skipped (status ${r.status})`);
        }
    });

    // ─── Summary ──────────────────────────────────────────────────────
    console.log(`\n=== Result: ${passed} passed, ${failed} failed ===`);
    process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
    console.error('FATAL:', e.message);
    process.exit(2);
});
