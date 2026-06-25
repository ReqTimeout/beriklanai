// filepath: backend/modules/ads/tests/ads.test.js
// Unit tests for ads module (Phase 1, slice 2).
// No external test runner; uses node:assert. Run with: `node backend/modules/ads/tests/ads.test.js`

const assert = require('node:assert/strict');
const { _validate, generateCreative, upsertProfile, ALLOWED_PROFILE_FIELDS, validateBody } = require('../schemas');
const { createAdsRouter, createProfileRouter, MODULE_VERSION } = require('../routes');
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

console.log('ads module tests');

test('MODULE_VERSION is set', () => {
    assert.equal(MODULE_VERSION, 'ads-1.0.0-phase1');
});

test('ALLOWED_PROFILE_FIELDS has expected keys', () => {
    assert.ok(ALLOWED_PROFILE_FIELDS.includes('domain'));
    assert.ok(ALLOWED_PROFILE_FIELDS.includes('produk'));
    assert.ok(ALLOWED_PROFILE_FIELDS.includes('daily_budget'));
    assert.ok(ALLOWED_PROFILE_FIELDS.includes('phase'));
    assert.ok(ALLOWED_PROFILE_FIELDS.includes('budget_change_policy'));
});

test('generateCreative schema: missing clientId → error', () => {
    const { errors } = _validate(generateCreative, {});
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, 'clientId');
});

test('generateCreative schema: valid input passes', () => {
    const { errors } = _validate(generateCreative, { clientId: 'client-1', product: 'laptop', tone: 'professional' });
    assert.equal(errors.length, 0);
});

test('generateCreative schema: clientId too long → trimmed', () => {
    const long = 'x'.repeat(300);
    const { errors, value } = _validate(generateCreative, { clientId: long });
    assert.equal(errors.length, 0);
    assert.equal(value.clientId.length, 200);
});

test('upsertProfile schema: invalid phase rejected', () => {
    const { errors } = _validate(upsertProfile, { phase: 'invalid-phase' });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, 'phase');
});

test('upsertProfile schema: valid phase accepted', () => {
    const { errors } = _validate(upsertProfile, { phase: 'scaling', daily_budget: 100000 });
    assert.equal(errors.length, 0);
});

test('upsertProfile schema: use_competitor_kw must be 0 or 1', () => {
    const { errors } = _validate(upsertProfile, { use_competitor_kw: 2 });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, 'use_competitor_kw');
});

test('validateBody middleware returns 400 on invalid input', () => {
    const mw = validateBody(generateCreative);
    const req = { body: {} };
    let nextCalled = false;
    const res = {
        status(code) { this._status = code; return this; },
        json(body) { this._body = body; return this; },
    };
    mw(req, res, () => { nextCalled = true; });
    assert.equal(res._status, 400);
    assert.equal(res._body.error.code, 'VALIDATION_ERROR');
    assert.equal(nextCalled, false);
});

test('validateBody middleware passes through valid input', () => {
    const mw = validateBody(generateCreative);
    const req = { body: { clientId: 'c1' } };
    let nextCalled = false;
    const res = { status() { return this; }, json() { return this; } };
    mw(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
});

test('createAdsRouter returns a router function', () => {
    const router = createAdsRouter({ adminAuthMw: (req, res, next) => next() });
    assert.equal(typeof router, 'function');
});

test('createProfileRouter returns a router function', () => {
    const router = createProfileRouter({ adminAuthMw: (req, res, next) => next() });
    assert.equal(typeof router, 'function');
});

test('createProfileRouter sets X-Module-Version on all responses', () => {
    const router = createProfileRouter({ adminAuthMw: (req, res, next) => next() });
    let capturedHeader = null;
    const fakeRes = { setHeader(k, v) { capturedHeader = v; } };
    const fakeReq = {};
    let nextCalled = false;
    const layer = router.stack[0]; // first middleware is withModuleVersion
    assert.equal(typeof layer.handle, 'function');
    layer.handle(fakeReq, fakeRes, () => { nextCalled = true; });
    assert.equal(capturedHeader, 'ads-1.0.0-phase1');
    assert.equal(nextCalled, true);
});

test('createAdsRouter sets X-Module-Version on all responses', () => {
    const router = createAdsRouter({ adminAuthMw: (req, res, next) => next() });
    let capturedHeader = null;
    const fakeRes = { setHeader(k, v) { capturedHeader = v; } };
    const fakeReq = {};
    let nextCalled = false;
    const layer = router.stack[0];
    assert.equal(typeof layer.handle, 'function');
    layer.handle(fakeReq, fakeRes, () => { nextCalled = true; });
    assert.equal(capturedHeader, 'ads-1.0.0-phase1');
    assert.equal(nextCalled, true);
});

test('repository.PROFILE_COLUMNS is non-empty', () => {
    assert.ok(repository.PROFILE_COLUMNS.length > 0);
    assert.ok(repository.PROFILE_COLUMNS.includes('client_id'));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
