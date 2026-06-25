// filepath: backend/modules/observability/tests/observability.test.js
// Phase 2 — Unit + integration tests for observability module.
// Run: node --test backend/modules/observability/tests/observability.test.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const schemas = require('../schemas');
const routes = require('../routes');
const service = require('../service');
const sharedMetrics = require('../../../shared/metrics');
const sharedLogger = require('../../../shared/logger');

const EXPECTED_VERSION = 'observability-1.0.0-phase2';

// ─── 1. Module version + exports ─────────────────────────────────────
test('MODULE_VERSION is set to observability-1.0.0-phase2', () => {
    assert.equal(schemas.MODULE_VERSION, EXPECTED_VERSION);
});

test('routes.createRouter is a function returning an express router', () => {
    const r = routes.createRouter();
    assert.equal(typeof r, 'function');
    assert.equal(typeof r.get, 'function');
});

// ─── 2. Schemas ──────────────────────────────────────────────────────
test('metricsQuery: defaults to prom format', () => {
    assert.deepEqual(schemas.metricsQuery({}).value, { format: 'prom' });
    assert.equal(schemas.metricsQuery({}).ok, true);
});

test('metricsQuery: accepts prom and json', () => {
    assert.equal(schemas.metricsQuery({ format: 'prom' }).ok, true);
    assert.equal(schemas.metricsQuery({ format: 'json' }).ok, true);
});

test('metricsQuery: rejects unknown formats', () => {
    assert.equal(schemas.metricsQuery({ format: 'xml' }).ok, false);
    assert.equal(schemas.metricsQuery({ format: 123 }).ok, false);
});

test('systemHealthQuery: defaults verbose=false', () => {
    assert.deepEqual(schemas.systemHealthQuery({}).value, { verbose: false });
});

test('systemHealthQuery: parses verbose=true/1', () => {
    assert.equal(schemas.systemHealthQuery({ verbose: 'true' }).value.verbose, true);
    assert.equal(schemas.systemHealthQuery({ verbose: '1' }).value.verbose, true);
});

test('systemHealthQuery: parses verbose=false/0', () => {
    assert.equal(schemas.systemHealthQuery({ verbose: 'false' }).value.verbose, false);
    assert.equal(schemas.systemHealthQuery({ verbose: '0' }).value.verbose, false);
});

test('systemHealthQuery: rejects garbage verbose', () => {
    assert.equal(schemas.systemHealthQuery({ verbose: 'maybe' }).ok, false);
});

// ─── 3. Shared logger + metrics ─────────────────────────────────────
test('logger emits single-line JSON with required fields', () => {
    const orig = process.stdout.write.bind(process.stdout);
    const captured = [];
    process.stdout.write = (s) => { captured.push(s); return true; };
    try {
        sharedLogger.logger.info('test.event', { foo: 'bar' });
    } finally {
        process.stdout.write = orig;
    }
    assert.equal(captured.length, 1);
    const line = captured[0].replace(/\n$/, '');
    const parsed = JSON.parse(line);
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.event, 'test.event');
    assert.equal(parsed.foo, 'bar');
    assert.ok(parsed.ts);
});

test('logger includes request_id when inside AsyncLocalStorage context', () => {
    const orig = process.stdout.write.bind(process.stdout);
    const captured = [];
    process.stdout.write = (s) => { captured.push(s); return true; };
    try {
        sharedLogger.als.run({ request_id: 'req-123' }, () => {
            sharedLogger.logger.info('inside.context');
        });
    } finally {
        process.stdout.write = orig;
    }
    const parsed = JSON.parse(captured[0].replace(/\n$/, ''));
    assert.equal(parsed.request_id, 'req-123');
});

test('metrics: inc/observe/set work and toPrometheus() returns text', () => {
    const reg = new sharedMetrics.MetricsRegistry();
    reg.inc('test_counter_total', { route: '/x' }, 3, 'help text');
    reg.set('test_gauge', { route: '/x' }, 42, 'help text');
    reg.observe('test_histogram_ms', { route: '/x' }, 17, 'help text', [10, 50, 100]);
    const text = reg.toPrometheus();
    assert.ok(text.includes('# TYPE test_counter_total counter'));
    assert.ok(text.includes('# TYPE test_gauge gauge'));
    assert.ok(text.includes('# TYPE test_histogram_ms histogram'));
    assert.ok(text.includes('test_counter_total{route="/x"} 3'));
    assert.ok(text.includes('test_gauge{route="/x"} 42'));
    assert.ok(text.includes('test_histogram_ms_count{route="/x"} 1'));
    assert.ok(text.includes('test_histogram_ms_sum{route="/x"} 17'));
});

test('metrics: histogram buckets are cumulative', () => {
    const reg = new sharedMetrics.MetricsRegistry();
    reg.observe('h', {}, 3, '', [5, 10]);
    reg.observe('h', {}, 8, '', [5, 10]);
    reg.observe('h', {}, 12, '', [5, 10]);
    const text = reg.toPrometheus();
    // 3 <= 5 yes, 8 <= 5 no but <= 10 yes, 12 <= 5 no, 12 <= 10 no
    assert.ok(text.includes('h_bucket{le="5"} 1'));
    assert.ok(text.includes('h_bucket{le="10"} 2'));
    assert.ok(text.includes('h_bucket{le="+Inf"} 3'));
});

// ─── 4. Service layer ───────────────────────────────────────────────
test('service.processStats: returns pid + uptime + memory + system', () => {
    const s = service.processStats();
    assert.equal(typeof s.pid, 'number');
    assert.equal(typeof s.uptime_seconds, 'number');
    assert.ok(s.uptime_seconds >= 0);
    assert.ok(s.node_version.startsWith('v'));
    assert.ok(s.memory_mb.rss > 0);
    assert.ok(s.memory_mb.heap_total > 0);
    assert.ok(s.system.hostname);
    assert.ok(s.system.cpus > 0);
});

test('service.getSystemHealth: returns expected shape (db down if no real db)', async () => {
    const h = await service.getSystemHealth({ verbose: false });
    assert.ok(['healthy', 'degraded', 'down'].includes(h.overall));
    assert.ok(h.checked_at);
    assert.ok(h.elapsed_ms >= 0);
    assert.equal(typeof h.database.ok, 'boolean');
    assert.equal(typeof h.database.latency_ms, 'number');
    assert.equal(typeof h.database.size_mb, 'number');
    assert.equal(typeof h.system_events.critical, 'number');
    assert.equal(typeof h.system_events.warning, 'number');
    assert.equal(typeof h.system_events.total, 'number');
    assert.equal(typeof h.notification_queue.pending, 'number');
    assert.equal(typeof h.workers.total, 'number');
    assert.equal(typeof h.process.uptime_seconds, 'number');
    // verbose=false => no stale_workers
    assert.equal(h.stale_workers, undefined);
});

test('service.getSystemHealth: verbose=true returns stale_workers array', async () => {
    const h = await service.getSystemHealth({ verbose: true });
    assert.ok(Array.isArray(h.stale_workers));
});

test('service.getPrometheusMetrics: returns text', () => {
    const text = service.getPrometheusMetrics();
    assert.equal(typeof text, 'string');
    assert.ok(text.includes('# HELP'));
    assert.ok(text.includes('# TYPE'));
});

test('service.getJsonMetrics: returns object with counters/gauges/histograms', () => {
    const j = service.getJsonMetrics();
    assert.ok(Array.isArray(j.counters));
    assert.ok(Array.isArray(j.gauges));
    assert.ok(Array.isArray(j.histograms));
});

// ─── 5. End-to-end: routers respond with X-Module-Version ────────────
function startApp() {
    const app = express();
    app.use(express.json());
    // Inject a fake admin-auth middleware that always passes.
    const fakeAuth = (_req, _res, next) => next();
    app.use('/api/admin', routes.createRouter({ adminAuthMw: fakeAuth }));
    return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, () => resolve({ server, port: server.address().port }));
    });
}

test('GET /api/admin/system-health returns 200 + version header + expected shape', async () => {
    const { server, port } = await startApp();
    try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/system-health`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
        const body = await response.json();
        assert.equal(body.ok, true);
        assert.ok(body.data.database);
        assert.ok(body.data.process);
    } finally {
        server.close();
    }
});

test('GET /api/admin/system-health?verbose=true returns 200 + stale_workers', async () => {
    const { server, port } = await startApp();
    try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/system-health?verbose=true`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.ok(Array.isArray(body.data.stale_workers));
    } finally {
        server.close();
    }
});

test('GET /api/admin/system-health?verbose=garbage returns 400', async () => {
    const { server, port } = await startApp();
    try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/system-health?verbose=maybe`);
        assert.equal(response.status, 400);
        assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
        const body = await response.json();
        assert.equal(body.error.code, 'VALIDATION_ERROR');
    } finally {
        server.close();
    }
});

test('GET /api/admin/metrics returns Prometheus text by default', async () => {
    const { server, port } = await startApp();
    try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/metrics`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
        assert.ok(response.headers.get('content-type').includes('text/plain'));
        const text = await response.text();
        assert.ok(text.includes('# HELP'));
        assert.ok(text.includes('# TYPE'));
    } finally {
        server.close();
    }
});

test('GET /api/admin/metrics?format=json returns JSON', async () => {
    const { server, port } = await startApp();
    try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/metrics?format=json`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.ok, true);
        assert.ok(Array.isArray(body.data.counters));
    } finally {
        server.close();
    }
});

test('GET /api/admin/metrics?format=xml returns 400', async () => {
    const { server, port } = await startApp();
    try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/metrics?format=xml`);
        assert.equal(response.status, 400);
    } finally {
        server.close();
    }
});
