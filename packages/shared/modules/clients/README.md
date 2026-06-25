# clients module

Module migrasi pertama (Phase 1) dari `master.md` rebuild.

## Tujuan

Pecah logic clients dari monolith `scripts/chat-server.js` (10,798 baris) jadi
module terpisah dengan 5-file pattern: `repository`, `service`, `routes`,
`schemas`, `index`. Tujuannya:

- Testable per-layer
- Bisa di-mount tanpa break old routes (strangler fig)
- Response format backward-compatible (dual-run safety)

## Scope (Phase 1 MVP)

10 core endpoint dimigrasikan dulu:

| # | Method | Path | Source |
|---|--------|------|--------|
| 1 | GET    | `/api/admin/clients` | chat-server.js:5036 |
| 2 | GET    | `/api/admin/clients/:id` | chat-server.js:6322 |
| 3 | POST   | `/api/admin/clients/onboard` | chat-server.js:6564 |
| 4 | PUT    | `/api/admin/clients/:id` | chat-server.js:6417 |
| 5 | DELETE | `/api/admin/clients/:id` | chat-server.js:6520 |
| 6 | GET    | `/api/admin/clients/:id/dashboard` | chat-server.js:5828 (basic) |
| 7 | GET    | `/api/admin/clients/:id/completeness` | chat-server.js:4157 |
| 8 | GET    | `/api/admin/clients-completeness` | chat-server.js:4169 |
| 9 | GET    | `/api/client/dashboard` | chat-server.js:1898 |
| 10 | GET    | `/api/admin/clients-completeness` (alias) | chat-server.js:4169 |

Sisa ~28 endpoint di-iterasi per session berikutnya.

## Response Format

Phase 1 MVP pakai format LAMA (`{clients: [...], pagination: {...}}`)
untuk dual-run safety. Migrasi ke format baru `{ok, data, meta}` di Phase 3
(Frontend Contract Lock).

## File Layout

```
modules/clients/
├── index.js          Module exports
├── repository.js     DB queries (prepared statements)
├── service.js        Business logic + helpers
├── routes.js         Express routes (10 MVP endpoints)
├── schemas.js        Joi input validation
├── README.md         This file
└── tests/
    └── clients.test.js   Unit + smoke test
```

## Standar (master.md §5)

- File: `kebab-case.js` ✓
- Function: `camelCase` verb-noun ✓
- DB: prepared statement, explicit columns, LIMIT wajib ✓
- Error: typed dengan `code` + `status` ✓

## Mounting (di chat-server.js)

```js
const clientsModule = require('./backend/modules/clients');
// Mount SEBELUM old routes agar new wins:
app.use('/api/admin/clients', clientsModule.routes);
```

Lokasi mount harus SEBELUM `app.get('/api/admin/clients', ...)` di line 5036.

## Test

```bash
# Unit + smoke test
node backend/modules/clients/tests/clients.test.js

# Manual smoke
curl -H "X-Admin-Token: $ADMIN_TOKEN" \
  http://127.0.0.1:3000/api/admin/clients?page=1&pageSize=5
```

## Status

- [x] Module skeleton created
- [x] 10 core endpoints migrated
- [ ] Mounted in chat-server.js
- [ ] Smoke test passed
- [ ] Old routes removed (after 1 week dual-run)
- [ ] All 30 endpoints migrated
