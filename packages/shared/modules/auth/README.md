# Auth Module (Phase 1, slice 5)

Stateless admin authentication module for OpenClaw Agency OS.

## Endpoints (3)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/admin/auth/login` | Validate `access_key`, return HMAC-signed JWT token + set HttpOnly cookie |
| POST | `/api/admin/auth/logout` | Clear HttpOnly cookie |
| GET  | `/api/admin/auth/status` | Return `{ authenticated, role, expiresAt }` from cookie or `X-Admin-Token` header |

## Files (7)

| File | Lines | Purpose |
|------|-------|---------|
| `index.js` | ~10 | Module entry point — exports `createRouter` + `MODULE_VERSION` |
| `routes.js` | ~110 | Express router — 3 routes + shared middleware (validation, version header, asyncHandler) |
| `service.js` | ~95 | Business logic — `login`, `logout`, `status`, `statusFromRequest`, `getClientIp` |
| `repository.js` | ~45 | Optional audit-log DB queries (login attempts) — best-effort, doesn't block login |
| `schemas.js` | ~55 | Body/query validation (`loginBody`, `tokenQuery`) |
| `README.md` | this | Module documentation |
| `tests/auth.test.js` | ~280 | Unit + integration tests via `node --test` |

## Architecture

- **Stateless**: tokens are HMAC-SHA256 signed (`payload.exp.signature`), no DB session table.
- **TTL**: 12h (matches existing `chat-server.js` behavior — `60 * 60 * 12` seconds).
- **Cookie**: HttpOnly, SameSite=Lax, Path=/, Max-Age=12h. Browser admin UI auto-uses cookie.
- **Header**: `X-Admin-Token: <token>` (preferred for curl / API clients, NOT `Authorization: Bearer`).
- **Rate limiting**: handled by `chat-server.js` at `app.use('/api/admin/auth', authLimiter)` — mounted BEFORE the auth module. Default 30 requests per 15 min window.

## Mount (strangler-fig)

In `scripts/chat-server.js`, immediately after the queues/strategy mount block (~line 1943):

```js
try {
    const authModule = require('../backend/modules/auth');
    app.use('/api/admin/auth', authModule.createRouter());
    console.log('[auth-module] Mounted at /api/admin/auth (Phase 1 slice 5)');
} catch (mErr) {
    console.error('[auth-module] FAILED to mount:', mErr.message);
}
```

The mount happens BEFORE the inline `app.post('/api/admin/auth/login', ...)` etc. routes, so the new module wins on every request. The inline routes become dead code (kept as fallback during transition).

## Shared helpers

The module uses `backend/shared/auth/admin.js` for:
- `createAdminToken()` — generates HMAC-signed JWT
- `verifyAdminToken()` — verifies token + checks exp + role
- `extractToken(req)` — reads cookie OR X-Admin-Token header
- `requireAdminAuth()` — Express middleware factory (used by all admin routes)
- `validateAccessKey(key)` — constant-time compare against `ADMIN_ACCESS_KEY`
- `buildLoginCookie(token)` / `buildLogoutCookie()` — Set-Cookie header values

Tokens created by the new module are **interoperable** with the existing inline `requireAdminAuth` in `chat-server.js` (both use the same `ADMIN_TOKEN_SECRET`).

## Environment

Required (already set in `.env`):
- `ADMIN_ACCESS_KEY` — the access key admins enter on the login form
- `ADMIN_TOKEN_SECRET` — HMAC signing secret for tokens

Optional:
- `API_RATE_LIMIT_WINDOW_MS` — default `15 * 60 * 1000`
- `AUTH_RATE_LIMIT_MAX` — default `30` (auth attempts per window)

## Tests

```bash
node --test backend/modules/auth/tests/auth.test.js
```

Coverage:
- Schemas: `loginBody` (valid + 3 invalid cases), `tokenQuery` (valid + 1 invalid)
- Shared helpers: `createAdminToken`, `verifyAdminToken`, `validateAccessKey`, `extractToken`
- Integration: 3 routes respond with `X-Module-Version: auth-1.0.0-phase1`

## Migration safety

- Token format identical to existing inline code → no invalidation of existing sessions.
- Mounted BEFORE inline routes → new module always wins.
- Rate limiter still applied via `app.use('/api/admin/auth', authLimiter)` in chat-server.js.
- `requireAdminAuth` in chat-server.js untouched (used by 100+ routes) — refactoring it is out of scope for this slice.
