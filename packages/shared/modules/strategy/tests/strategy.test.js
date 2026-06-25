// filepath: backend/modules/strategy/tests/strategy.test.js
// Unit tests for strategy module (Phase 1, slice 4).
// Run: node --test /root/.openclaw/workspace/backend/modules/strategy/tests/strategy.test.js

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');

const schemas = require('../schemas');
const repository = require('../repository');
const service = require('../service');
const routes = require('../routes');
const indexExports = require('../index');

const EXPECTED_VERSION = 'strategy-1.0.0-phase1';

// ─── 1. Module version + exports ─────────────────────────────────────
test('MODULE_VERSION is set to strategy-1.0.0-phase1', () => {
    assert.equal(schemas.MODULE_VERSION, EXPECTED_VERSION);
    assert.equal(routes.MODULE_VERSION, EXPECTED_VERSION);
    assert.equal(indexExports.MODULE_VERSION, EXPECTED_VERSION);
});

test('module name is "strategy"', () => {
    assert.equal(indexExports.name, 'strategy');
});

test('exports 3 router factories', () => {
    assert.equal(typeof indexExports.createStrategyRouter, 'function');
    assert.equal(typeof indexExports.createStrategyActionsRouter, 'function');
    assert.equal(typeof indexExports.createPlaybooksRouter, 'function');
});

// ─── 2. Validation schemas ────────────────────────────────────────────
test('listHistoryQuery: empty body is valid (all optional)', () => {
    const r = schemas.listHistoryQuery({});
    assert.equal(r.ok, true);
    assert.equal(r.value.limit, 50);
    assert.equal(r.value.offset, 0);
    assert.equal(r.value.clientId, null);
});

test('listHistoryQuery: client_id snake_case -> clientId camelCase', () => {
    const r = schemas.listHistoryQuery({ client_id: 'c1', limit: '20' });
    assert.equal(r.ok, true);
    assert.equal(r.value.clientId, 'c1');
    assert.equal(r.value.limit, 20);
});

test('listHistoryQuery: limit > 200 is silently clamped (no error)', () => {
    const r = schemas.listHistoryQuery({ limit: '999' });
    assert.equal(r.ok, true);
    assert.equal(r.value.limit, 200);
});

test('listHistoryQuery: rejects non-string client_id', () => {
    const r = schemas.listHistoryQuery({ client_id: 12345 });
    assert.equal(r.ok, false);
});

test('listTimelineQuery: defaults limit=100', () => {
    assert.equal(schemas.listTimelineQuery({}).value.limit, 100);
    const r = schemas.listTimelineQuery({ limit: '5' });
    assert.equal(r.value.limit, 5);
});

test('compareQuery: requires id1 and id2 positive integers', () => {
    const r1 = schemas.compareQuery({});
    assert.equal(r1.ok, false);
    const r2 = schemas.compareQuery({ id1: '1', id2: '2' });
    assert.equal(r2.ok, true);
    assert.equal(r2.value.id1, 1);
    assert.equal(r2.value.id2, 2);
    const r3 = schemas.compareQuery({ id1: '0', id2: '2' });
    assert.equal(r3.ok, false);
});

test('evolveQuery: clientId is optional', () => {
    assert.equal(schemas.evolveQuery({}).ok, true);
    assert.equal(schemas.evolveQuery({ clientId: 'c1' }).ok, true);
});

test('proofQuery: clientId/division/outcome all optional', () => {
    assert.equal(schemas.proofQuery({}).ok, true);
    assert.equal(schemas.proofQuery({ clientId: 'c1', division: 'ads', outcome: 'win' }).ok, true);
    assert.equal(schemas.proofQuery({ outcome: 'invalid' }).ok, false);
});

test('actionsListQuery: requires status, default done', () => {
    const r = schemas.actionsListQuery({});
    assert.equal(r.ok, true);
    assert.equal(r.value.status, 'done');
    assert.equal(r.value.limit, 50);
    const bad = schemas.actionsListQuery({ status: { obj: true } });
    assert.equal(bad.ok, false);
});

test('executeBody: requires id or ids (at least one)', () => {
    assert.equal(schemas.executeBody({}).ok, false);
    assert.equal(schemas.executeBody({ id: 0, ids: [] }).ok, false);
    assert.equal(schemas.executeBody({ id: 5 }).ok, true);
    assert.equal(schemas.executeBody({ ids: [1, 2, 3] }).ok, true);
});

test('parseBody: requires non-empty recommendation', () => {
    assert.equal(schemas.parseBody({}).ok, false);
    assert.equal(schemas.parseBody({ recommendation: '' }).ok, false);
    assert.equal(schemas.parseBody({ recommendation: '  ' }).ok, false);
    assert.equal(schemas.parseBody({ recommendation: 'Naikkan bid keyword A' }).ok, true);
});

test('advanceBody: requires strategyId + phase', () => {
    assert.equal(schemas.advanceBody({}).ok, false);
    assert.equal(schemas.advanceBody({ strategyId: '1' }).ok, false);
    assert.equal(schemas.advanceBody({ strategyId: '1', phase: 'measure' }).ok, true);
    assert.equal(schemas.advanceBody({ strategyId: '1', phase: 'invalid' }).ok, false);
});

test('playbookUpsertBody: validates strategies array + win_rate range', () => {
    assert.equal(schemas.playbookUpsertBody({}).ok, true);
    assert.equal(schemas.playbookUpsertBody({ strategies: 'not array' }).ok, false);
    assert.equal(schemas.playbookUpsertBody({ win_rate: '200' }).ok, false);
    assert.equal(schemas.playbookUpsertBody({ win_rate: '85.5' }).ok, true);
});

test('playbookGenerateBody: requires niche + client_id', () => {
    assert.equal(schemas.playbookGenerateBody({}).ok, false);
    assert.equal(schemas.playbookGenerateBody({ niche: 'klinik' }).ok, false);
    assert.equal(schemas.playbookGenerateBody({ niche: 'klinik', client_id: 'c1' }).ok, true);
});

test('playbookApplyBody: requires playbook_id + client_id + strategy_idx', () => {
    assert.equal(schemas.playbookApplyBody({}).ok, false);
    assert.equal(schemas.playbookApplyBody({ playbook_id: '5' }).ok, false);
    assert.equal(schemas.playbookApplyBody({ playbook_id: '5', client_id: 'c1' }).ok, false);
    assert.equal(schemas.playbookApplyBody({ playbook_id: '5', client_id: 'c1', strategy_idx: 0 }).ok, true);
});

test('playbookToQueueBody: requires playbookId + clientId', () => {
    assert.equal(schemas.playbookToQueueBody({}).ok, false);
    assert.equal(schemas.playbookToQueueBody({ playbookId: '5' }).ok, false);
    assert.equal(schemas.playbookToQueueBody({ playbookId: '5', clientId: 'c1' }).ok, true);
});

test('sanitizeNiche: blocks path traversal and empty', () => {
    assert.equal(schemas.sanitizeNiche(''), '');
    assert.equal(schemas.sanitizeNiche('   '), '');
    assert.equal(schemas.sanitizeNiche('../etc'), 'etc');
    assert.equal(schemas.sanitizeNiche('klinik-gigi'), 'klinik-gigi');
});

// ─── 3. Repository — function shape ───────────────────────────────────
test('repository exports all required query functions', () => {
    const expected = [
        'listHistory', 'listTimeline', 'getClientNames', 'listActiveClients',
        'getSnapshotById', 'listEvolve', 'listProof', 'insertPhaseAdvance',
        'listStrategyActions', 'approveAndMarkQueue',
        'listPlaybooks', 'getPlaybookByNiche', 'getPlaybookByIdOrNiche',
        'upsertPlaybook', 'deletePlaybookByNiche', 'schedulePlaybook',
        'getLatestSnapshotIdForClient', 'insertPlaybookApplyAction',
        'getPlaybookStrategies', 'insertPlaybookToQueue',
    ];
    for (const name of expected) {
        assert.equal(typeof repository[name], 'function', `repository.${name} should be a function`);
    }
});

// ─── 4. Service — function shape ──────────────────────────────────────
test('service exports all 16 business functions', () => {
    const expected = [
        'getHistory', 'getTimeline', 'getCompare', 'getEvolve', 'getProof',
        'getStrategyActions', 'advancePhase', 'executeItems',
        'parseRecommendation', 'playbookToQueue',
        'listPlaybooksService', 'getPlaybookByNicheService',
        'upsertPlaybookService', 'deletePlaybookService',
        'schedulePlaybookService', 'applyPlaybookService',
    ];
    for (const name of expected) {
        assert.equal(typeof service[name], 'function', `service.${name} should be a function`);
    }
});

// ─── 5. Router factory ────────────────────────────────────────────────
test('createStrategyRouter returns a function (Express middleware)', () => {
    const router = routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() });
    assert.equal(typeof router, 'function');
    assert.equal(typeof router.use, 'function');
    assert.equal(typeof router.get, 'function');
    assert.equal(typeof router.post, 'function');
});

test('createPlaybooksRouter returns a function', () => {
    const router = routes.createPlaybooksRouter({ adminAuthMw: (_req, _res, next) => next() });
    assert.equal(typeof router, 'function');
    assert.equal(typeof router.put, 'function');
    assert.equal(typeof router.delete, 'function');
});

// ─── 6. End-to-end: routers respond with X-Module-Version ────────────
test('GET /api/admin/strategy/history returns X-Module-Version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy', routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() }));
    app.use((err, _req, res, _next) => {
        res.status(500).json({ ok: false, error: { code: 'TEST_ERR', message: err.message } });
    });
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();

    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy/history?limit=2`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    const body = await response.json();
    assert.ok(Array.isArray(body.items), 'body.items must be an array');
    assert.ok(typeof body.total === 'number', 'body.total must be a number');

    server.close();
});

test('GET /api/admin/strategy/timeline returns 200 with version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy', routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy/timeline`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    server.close();
});

test('GET /api/admin/strategy/evolve returns 200 with version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy', routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy/evolve`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    server.close();
});

test('GET /api/admin/strategy/proof returns 200 with version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy', routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy/proof`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    server.close();
});

test('GET /api/admin/strategy/compare with missing ids returns 400', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy', routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy/compare`);
    assert.equal(response.status, 400);
    server.close();
});

test('POST /api/admin/strategy/parse with empty recommendation returns 400', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy', routes.createStrategyRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy/parse`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recommendation: '' }),
    });
    assert.equal(response.status, 400);
    server.close();
});

test('GET /api/admin/strategy-actions returns 200 with version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/strategy-actions', routes.createStrategyActionsRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/strategy-actions?status=done`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    server.close();
});

test('GET /api/admin/playbooks returns 200 with version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/playbooks', routes.createPlaybooksRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/playbooks`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    server.close();
});

test('POST /api/admin/playbooks/generate with invalid body returns 400', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/playbooks', routes.createPlaybooksRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/playbooks/generate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    server.close();
});

test('GET /api/admin/playbooks/:niche with non-existent returns 404', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/playbooks', routes.createPlaybooksRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/playbooks/nonexistent-niche-zzz`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    const body = await response.json();
    assert.equal(body.error.code, 'NOT_FOUND');
    server.close();
});

test('GET /api/admin/playbooks/generate returns 405 (use POST)', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/playbooks', routes.createPlaybooksRouter({ adminAuthMw: (_req, _res, next) => next() }));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, r));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/playbooks/generate`);
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    server.close();
});
