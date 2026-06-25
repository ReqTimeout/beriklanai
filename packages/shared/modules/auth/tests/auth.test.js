// filepath: backend/modules/auth/tests/auth.test.js
// Unit + integration tests for auth module.
// Phase 1 of master.md rebuild, slice 5.
// Run: node --test backend/modules/auth/tests/auth.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const schemas = require('../schemas');
const sharedAdmin = require('../../../shared/auth/admin');
const routes = require('../routes');
const service = require('../service');

const EXPECTED_VERSION = 'auth-1.0.0-phase1';

// ─── 1. Module version + exports ─────────────────────────────────────
test('MODULE_VERSION is set to auth-1.0.0-phase1', () => {
    assert.equal(schemas.MODULE_VERSION, EXPECTED_VERSION);
    assert.equal(routes.MODULE_VERSION, EXPECTED_VERSION);
    assert.equal(sharedAdmin.MODULE_VERSION, EXPECTED_VERSION);
});

test('routes.createRouter is a function returning an express Router', () => {
    const r = routes.createRouter();
    assert.equal(typeof r, 'function');
    assert.equal(typeof r.post, 'function');
    assert.equal(typeof r.get, 'function');
});

// ─── 2. Schemas ──────────────────────────────────────────────────────
test('loginBody: requires non-empty access_key', () => {
    assert.equal(schemas.loginBody({}).ok, false);
    assert.equal(schemas.loginBody({ access_key: '' }).ok, false);
    assert.equal(schemas.loginBody({ access_key: '   ' }).ok, false);
    assert.equal(schemas.loginBody({ access_key: 123 }).ok, false);
    assert.equal(schemas.loginBody({ access_key: 'valid-key' }).ok, true);
});

test('loginBody: rejects access_key > 512 chars', () => {
    const long = 'a'.repeat(513);
    assert.equal(schemas.loginBody({ access_key: long }).ok, false);
    const exact = 'a'.repeat(512);
    assert.equal(schemas.loginBody({ access_key: exact }).ok, true);
});

test('tokenQuery: empty query is valid', () => {
    assert.equal(schemas.tokenQuery({}).ok, true);
    assert.equal(schemas.tokenQuery({ token: '' }).ok, true);
    assert.equal(schemas.tokenQuery({ token: 'some.jwt' }).ok, true);
});

test('tokenQuery: rejects non-string token', () => {
    assert.equal(schemas.tokenQuery({ token: 123 }).ok, false);
});

// ─── 3. Shared helpers ───────────────────────────────────────────────
test('createAdminToken: returns <encoded>.<sig> format', () => {
    const token = sharedAdmin.createAdminToken();
    assert.equal(typeof token, 'string');
    assert.ok(token.includes('.'));
    const [encoded, sig] = token.split('.');
    assert.ok(encoded.length > 0);
    assert.equal(sig.length, 64); // sha256 hex = 64 chars
});

test('verifyAdminToken: roundtrip succeeds', () => {
    const token = sharedAdmin.createAdminToken();
    const payload = sharedAdmin.verifyAdminToken(token);
    assert.ok(payload);
    assert.equal(payload.role, 'admin');
    assert.ok(payload.exp > Math.floor(Date.now() / 1000));
});

test('verifyAdminToken: rejects garbage', () => {
    assert.equal(sharedAdmin.verifyAdminToken(''), null);
    assert.equal(sharedAdmin.verifyAdminToken('garbage'), null);
    assert.equal(sharedAdmin.verifyAdminToken('a.b'), null);
    assert.equal(sharedAdmin.verifyAdminToken('a.b.c'), null);
    assert.equal(sharedAdmin.verifyAdminToken('invalid.signature'), null);
});

test('verifyAdminToken: rejects tampered signature', () => {
    const token = sharedAdmin.createAdminToken();
    const [encoded] = token.split('.');
    const tampered = `${encoded}.${'0'.repeat(64)}`;
    assert.equal(sharedAdmin.verifyAdminToken(tampered), null);
});

test('validateAccessKey: rejects empty + wrong key', () => {
    assert.equal(sharedAdmin.validateAccessKey(''), false);
    assert.equal(sharedAdmin.validateAccessKey(null), false);
    assert.equal(sharedAdmin.validateAccessKey(undefined), false);
    assert.equal(sharedAdmin.validateAccessKey('wrong-key'), false);
});

test('extractToken: reads from X-Admin-Token header', () => {
    const req = { headers: { 'x-admin-token': 'test.jwt' }, get(name) { return this.headers[name.toLowerCase()]; } };
    assert.equal(sharedAdmin.extractToken(req), 'test.jwt');
});

test('extractToken: reads from cookie', () => {
    const req = { headers: { cookie: 'admin_token=cookie.jwt; other=foo' }, get(name) { return this.headers[name.toLowerCase()]; } };
    assert.equal(sharedAdmin.extractToken(req), 'cookie.jwt');
});

test('extractToken: returns empty when neither present', () => {
    const req = { headers: {}, get() { return ''; } };
    assert.equal(sharedAdmin.extractToken(req), '');
});

test('buildLoginCookie + buildLogoutCookie: produce correct Set-Cookie', () => {
    const login = sharedAdmin.buildLoginCookie('tok');
    assert.ok(login.startsWith('admin_token=tok'));
    assert.ok(login.includes('HttpOnly'));
    assert.ok(login.includes('SameSite=Lax'));
    assert.ok(login.includes('Path=/'));
    assert.ok(login.includes('Max-Age='));

    const logout = sharedAdmin.buildLogoutCookie();
    assert.ok(logout.includes('Max-Age=0'));
});

// ─── 4. Service layer ────────────────────────────────────────────────
test('service.login: invalid key returns INVALID_CREDENTIALS', async () => {
    const result = await service.login({ access_key: 'wrong', req: null, skipAudit: true });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_CREDENTIALS');
});

test('service.login: empty key returns INVALID_CREDENTIALS', async () => {
    const result = await service.login({ access_key: '', req: null, skipAudit: true });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_CREDENTIALS');
});

test('service.logout: returns success', async () => {
    const result = await service.logout();
    assert.equal(result.ok, true);
    assert.equal(result.data.success, true);
});

test('service.status: invalid token returns authenticated=false', async () => {
    const result = await service.status({ token: 'garbage' });
    assert.equal(result.ok, true);
    assert.equal(result.data.authenticated, false);
});

test('service.statusFromRequest: returns authenticated=false for no token', async () => {
    const req = { headers: {}, get() { return ''; } };
    const result = await service.statusFromRequest(req);
    assert.equal(result.ok, true);
    assert.equal(result.data.authenticated, false);
});

test('service.statusFromRequest: returns authenticated=true for valid token in header', async () => {
    const token = sharedAdmin.createAdminToken();
    const req = { headers: { 'x-admin-token': token }, get(name) { return this.headers[name.toLowerCase()]; } };
    const result = await service.statusFromRequest(req);
    assert.equal(result.ok, true);
    assert.equal(result.data.authenticated, true);
    assert.equal(result.data.role, 'admin');
    assert.ok(result.data.expiresAt);
});

// ─── 5. End-to-end: routers respond with X-Module-Version ────────────
test('POST /api/admin/auth/login (no body) returns 400 + version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/auth', routes.createRouter());
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();

    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'VALIDATION_ERROR');

    server.close();
});

test('POST /api/admin/auth/login (wrong key) returns 401 + version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/auth', routes.createRouter());
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();

    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_key: 'wrong' }),
    });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'INVALID_CREDENTIALS');

    server.close();
});

test('POST /api/admin/auth/logout returns 200 + version header + Set-Cookie clear', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/auth', routes.createRouter());
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();

    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/logout`, {
        method: 'POST',
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    const cookieHeader = response.headers.get('set-cookie') || '';
    assert.ok(cookieHeader.includes('Max-Age=0'));
    const body = await response.json();
    assert.equal(body.ok, undefined); // service unwraps data
    assert.equal(body.success, true);

    server.close();
});

test('GET /api/admin/auth/status (no token) returns authenticated=false + version header', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/auth', routes.createRouter());
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();

    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/status`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-module-version'), EXPECTED_VERSION);
    const body = await response.json();
    assert.equal(body.authenticated, false);

    server.close();
});

test('GET /api/admin/auth/status (invalid token in query) returns authenticated=false', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/auth', routes.createRouter());
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();

    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/status?token=garbage`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.authenticated, false);

    server.close();
});

test('GET /api/admin/auth/status (valid token in query) returns authenticated=true', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/auth', routes.createRouter());
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();

    const token = sharedAdmin.createAdminToken();
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/status?token=${encodeURIComponent(token)}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.authenticated, true);
    assert.equal(body.role, 'admin');

    server.close();
});
