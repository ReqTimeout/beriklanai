// filepath: backend/modules/queues/tests/queues.test.js
// Unit tests for queues module (Phase 1, slice 3).
// No external test runner; uses node:assert. Run with: `node backend/modules/queues/tests/queues.test.js`

const assert = require('node:assert/strict');
const { _validate, approveAction, rejectAction, bulkAction, listQuery, ALLOWED_SOURCES, validateBody, validateQuery } = require('../schemas');
const { createRouter, MODULE_VERSION } = require('../routes');
const repository = require('../repository');

let pass = 0, fail = 0;
function test(name, fn) {
    try {
        fn();
        pass++;
        console.log(`  ✓ ${name}`);
    } catch (e) {
        fail++;
        console.error(`  ✗ ${name}\n    ${e.message}`);
    }
}

console.log('queues module tests');

test('MODULE_VERSION is set', () => {
    assert.equal(MODULE_VERSION, 'queues-1.0.0-phase1');
});

test('ALLOWED_SOURCES has the 4 source types', () => {
    assert.equal(ALLOWED_SOURCES.length, 4);
    assert.ok(ALLOWED_SOURCES.includes('strategy_action'));
    assert.ok(ALLOWED_SOURCES.includes('report_approval'));
    assert.ok(ALLOWED_SOURCES.includes('negative_keyword'));
    assert.ok(ALLOWED_SOURCES.includes('system_event'));
});

test('approveAction schema: invalid action rejected', () => {
    const { errors } = _validate(approveAction, { action: 'delete' });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, 'action');
});

test('approveAction schema: valid action + source_type passes', () => {
    const { errors } = _validate(approveAction, { action: 'approve', source_type: 'strategy_action', note: 'looks good' });
    assert.equal(errors.length, 0);
});

test('rejectAction schema: source_type enum enforced', () => {
    const { errors } = _validate(rejectAction, { source_type: 'invalid_source' });
    assert.equal(errors.length, 1);
});

test('bulkAction schema: action is required', () => {
    const { errors } = _validate(bulkAction, { items: [] });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, 'action');
});

test('bulkAction schema: items array accepted', () => {
    const { errors } = _validate(bulkAction, { items: [{ id: 1 }, { id: 2 }], action: 'approve' });
    assert.equal(errors.length, 0);
});

test('bulkAction schema: ids array accepted', () => {
    const { errors } = _validate(bulkAction, { ids: [1, 2, 3], action: 'reject' });
    assert.equal(errors.length, 0);
});

test('listQuery schema: invalid risk_level rejected', () => {
    const { errors } = _validate(listQuery, { risk_level: 'CRITICAL' });
    assert.equal(errors.length, 1);
});

test('listQuery schema: valid filters pass', () => {
    const { errors } = _validate(listQuery, { client_id: 'client-1', risk_level: 'HIGH', limit: 50 });
    assert.equal(errors.length, 0);
});

test('validateBody middleware returns 400 on invalid input', () => {
    const mw = validateBody(bulkAction);
    const req = { body: {} };
    const res = { status(c) { this._s = c; return this; }, json(b) { this._b = b; return this; } };
    mw(req, res, () => {});
    assert.equal(res._s, 400);
    assert.equal(res._b.error.code, 'VALIDATION_ERROR');
});

test('validateQuery middleware passes through valid input', () => {
    const mw = validateQuery(listQuery);
    const req = { query: { limit: '10' } };
    let nextCalled = false;
    const res = { status() { return this; }, json() { return this; } };
    mw(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
});

test('createRouter returns a router function', () => {
    const router = createRouter({ adminAuthMw: (req, res, next) => next() });
    assert.equal(typeof router, 'function');
});

test('createRouter sets X-Module-Version on every response', () => {
    const router = createRouter({ adminAuthMw: (req, res, next) => next() });
    let captured = null;
    const res = { setHeader(k, v) { captured = v; } };
    const req = {};
    const layer = router.stack[0];
    assert.equal(typeof layer.handle, 'function');
    let nextCalled = false;
    layer.handle(req, res, () => { nextCalled = true; });
    assert.equal(captured, 'queues-1.0.0-phase1');
    assert.equal(nextCalled, true);
});

test('createRouter registers 10 routes (4 GET list + 6 write/status)', () => {
    const router = createRouter({ adminAuthMw: (req, res, next) => next() });
    // count layers that have a route regex (i.e. registered endpoints, not the global withModuleVersion)
    const routeLayers = router.stack.filter((l) => l.route);
    assert.equal(routeLayers.length, 10);
});

test('repository.STRATEGY_COLUMNS is non-empty and has key fields', () => {
    assert.ok(repository.STRATEGY_COLUMNS.length > 0);
    assert.ok(repository.STRATEGY_COLUMNS.includes('id'));
    assert.ok(repository.STRATEGY_COLUMNS.includes('approval_status'));
    assert.ok(repository.STRATEGY_COLUMNS.includes('risk_level'));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
