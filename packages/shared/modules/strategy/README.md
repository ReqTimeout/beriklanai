# Strategy Module (Phase 1, Slice 4)

Module ini adalah **strangler-fig replacement** untuk 16 endpoint strategy + playbook
yang sebelumnya tercecer di `scripts/chat-server.js` dan `scripts/api-p2-routes.js`.

## Files

| File | Lines | Role |
|------|------:|------|
| `schemas.js` | 227 | Validasi query/body + 13 schemas |
| `repository.js` | 191 | 18 DB query functions (raw + prepared) |
| `service.js` | ~280 | Business logic, calls into scripts/strategy-executor + queue-system |
| `routes.js` | ~140 | 16 Express routes |
| `index.js` | 12 | Public `createRouter` export |
| `README.md` | this | Architecture + design |
| `tests/strategy.test.js` | ~110 | Unit tests (16+ tests) |

## Endpoints (16 total)

### Strategy (10 routes)
| Method | Path | Schema | Service |
|--------|------|--------|---------|
| GET | `/api/admin/strategy/history` | `listHistoryQuery` | `getHistory` |
| GET | `/api/admin/strategy/timeline` | `listTimelineQuery` | `getTimeline` |
| GET | `/api/admin/strategy/compare` | `compareQuery` | `getCompare` |
| GET | `/api/admin/strategy/evolve` | `evolveQuery` | `getEvolve` |
| GET | `/api/admin/strategy/proof` | `proofQuery` | `getProof` |
| POST | `/api/admin/strategy/advance` | `advanceBody` | `advancePhase` |
| POST | `/api/admin/strategy/execute` | `executeBody` | `executeItems` |
| POST | `/api/admin/strategy/parse` | `parseBody` | `parseRecommendation` |
| POST | `/api/admin/strategy/playbook-to-queue` | `playbookToQueueBody` | `playbookToQueue` |
| GET | `/api/admin/strategy-actions` | `actionsListQuery` | `getStrategyActions` |

### Playbooks (6 routes)
| Method | Path | Schema | Service |
|--------|------|--------|---------|
| GET | `/api/admin/playbooks` | – | `listPlaybooksService` |
| GET | `/api/admin/playbooks/:niche` | – | `getPlaybookByNicheService` |
| PUT | `/api/admin/playbooks/:niche` | `playbookUpsertBody` | `upsertPlaybookService` |
| DELETE | `/api/admin/playbooks/:niche` | – | `deletePlaybookService` |
| POST | `/api/admin/playbooks/generate` | `playbookGenerateBody` | `schedulePlaybookService` |
| POST | `/api/admin/playbooks/apply` | `playbookApplyBody` | `applyPlaybookService` |

## Design

### Mount strategy + playbooks + actions in 1 router
Tiga prefix dipasang dengan router yang sama (single factory), supaya auth + diagnostic
header + error handling seragam:

```js
app.use('/api/admin/strategy', strategyModule.createRouter({ adminAuthMw }));
app.use('/api/admin/strategy-actions', strategyModule.createRouter({ adminAuthMw }));
app.use('/api/admin/playbooks', strategyModule.createRouter({ adminAuthMw }));
```

### Service delegates to existing scripts
- `executeItems` → `scripts/queue-system.js#processQueues` (canonical eksekutor)
- `parseRecommendation` → `scripts/strategy-executor.js#parseRecommendationToOp`
- `playbookToQueue` → bulk insert ke `strategy_action_queue`

Tidak duplikasi business logic. Module hanya nge-wrap + validasi.

### DB access via shared/db
Semua query pakai `dbGet`, `dbAll`, `dbRun` dari `backend/shared/db`. Tidak
hard-code column list di route handler.

### Diagnostic header
Setiap response (200/400/404/500) menyertakan:
```
X-Module-Version: strategy-1.0.0-phase1
```
Untuk verifikasi strangle yang aktif.

## Mount order di chat-server.js

```js
// Setelah queues module mount (~line 1930)
try {
    const strategyModule = require('../backend/modules/strategy');
    app.use('/api/admin/strategy', strategyModule.createRouter({ adminAuthMw: requireAdminAuth }));
    app.use('/api/admin/strategy-actions', strategyModule.createRouter({ adminAuthMw: requireAdminAuth }));
    app.use('/api/admin/playbooks', strategyModule.createRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[strategy-module] Mounted at /api/admin/strategy + strategy-actions + playbooks (Phase 1 slice 4)');
} catch (mErr) {
    console.error('[strategy-module] FAILED to mount:', mErr.message);
}
```

Route order di `routes.js` penting: `playbooks/generate` dan `playbooks/apply`
diregistrasi **sebelum** `playbooks/:niche` agar tidak ke-capture sebagai niche.

## Tests

```bash
node --test /root/.openclaw/workspace/backend/modules/strategy/tests/strategy.test.js
```

Cakupan:
- Semua 13 validation schemas
- Factory `createRouter` returns valid Express Router
- Mount order: `generate`/`apply` not captured as niche

## Smoke test manual

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:3000/api/admin/auth/login \
    -H "Content-Type: application/json" \
    -d '{"access_key":"<ACCESS_KEY>"}' | jq -r .token)

curl -si -H "X-Admin-Token: $TOKEN" \
    "http://127.0.0.1:3000/api/admin/strategy/history?limit=5" | head -1
# Expect: HTTP/1.1 200
# Expect header: X-Module-Version: strategy-1.0.0-phase1
```

## Rollback

Module dimount di chat-server.js di `try/catch`. Bila `require` gagal, hanya log error —
server tetap hidup dengan route lama. Untuk full rollback:

```bash
# Revert mount block di chat-server.js, lalu:
pm2 restart agency-web
```

## Dependencies

- `backend/shared/db` — DB helpers (dbGet, dbAll, dbRun)
- `backend/shared/auth` — re-export of admin auth
- `scripts/strategy-executor.js` — `parseRecommendationToOp`
- `scripts/queue-system.js` — `processQueues`
- `scripts/middleware/auth-check.js` — `requireAdminAuth`
