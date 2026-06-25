# Ads Module (Phase 1, Slice 2)

Modular replacement for ads-related endpoints from `scripts/chat-server.js` and `scripts/api-p2-routes.js`.

## Endpoints (Strangler-fig takeover)

| Method | Path | Source | Notes |
|--------|------|--------|-------|
| POST | `/api/admin/ads/generate` | chat-server.js:10577 | Wraps `ads-creative-generator.generateForClient` |
| GET | `/api/admin/ads-profile/list` | NEW (alias for compatibility) | Lists all `client_ads_profile` rows |
| GET | `/api/admin/ads-profile/:clientRef` | api-p2-routes.js:640 | Wraps `client-ads-profile.showClientAdsProfile` |
| POST | `/api/admin/ads-profile/:clientRef` | api-p2-routes.js:660 | Wraps `client-ads-profile.upsertClientAdsProfile` |

## Architecture

```
backend/modules/ads/
├── index.js       # public exports
├── repository.js  # DB queries (client_ads_profile table)
├── service.js     # business logic (wraps scripts/* helpers)
├── routes.js      # Express router + factory + diagnostic header
├── schemas.js     # input validation (no joi; same pattern as clients module)
├── README.md
└── tests/ads.test.js
```

## Design choices

- **Self-contained validation**: same inline pattern as `backend/modules/clients/schemas.js` (no external lib, no shared helper file to avoid cross-module coupling).
- **Wraps proven scripts/ helpers** (no logic duplication): `ads-creative-generator.js` and `client-ads-profile.js` continue to own their internals; the module just exposes them via thin HTTP+DB adapters.
- **Explicit columns** in SELECT, LIMIT on lists, prepared statements.
- **Diagnostic header** `X-Module-Version: ads-1.0.0-phase1` on every response (proves which module served the call).
- **Factory pattern** `createRouter({ adminAuthMw })` — caller (chat-server.js) injects its local `requireAdminAuth` middleware.

## Mount

In `scripts/chat-server.js` (after clients mount, before legacy routes):

```js
const adsModule = require('../backend/modules/ads');
app.use('/api/admin/ads', adsModule.createRouter({ adminAuthMw: requireAdminAuth }));
app.use('/api/admin/ads-profile', adsModule.createRouter({ adminAuthMw: requireAdminAuth }));
```

> Note: two `app.use` mount points are used because the original endpoints are split across two prefixes (`/api/admin/ads` and `/api/admin/ads-profile`). The same router instance is mounted under each.

## Tests

```bash
node backend/modules/ads/tests/ads.test.js
```

Covers: schema validation (positive + negative), repository smoke (when DB present), route factory (header present).

## Rollback

Comment out the two `app.use` lines in `scripts/chat-server.js` and restart `agency-web`. Legacy routes will resume serving.
