# Queues Module (Phase 1, Slice 3)

Modular replacement for the 10 main queue-related endpoints in `scripts/api-p2-routes.js`.

## Endpoints (Strangler-fig takeover)

| # | Method | Path | Source | Notes |
|---|--------|------|--------|-------|
| 1 | GET | `/api/admin/queues` | api-p2-routes.js:247 | Summary: brain+human+worker+stats + filters |
| 2 | GET | `/api/admin/queues/brain` | :273 | Brain queue (proactive, low risk) |
| 3 | GET | `/api/admin/queues/human` | :283 | Human approval queue |
| 4 | GET | `/api/admin/queues/worker` | :294 | Worker queue (post-approval) |
| 5 | GET | `/api/admin/queues/stats` | :304 | Counts per status |
| 6 | GET | `/api/admin/queues/stale-triage` | :311 | Stale approval report |
| 7 | POST | `/api/admin/queues/:id/approve` | :321 | Approve single (auto-dispatches worker if strategy) |
| 8 | GET | `/api/admin/queues/:id/execution-status` | :362 | Per-item execution phase |
| 9 | POST | `/api/admin/queues/:id/reject` | :408 | Reject single |
| 10 | POST | `/api/admin/queues/bulk` | :426 | Bulk approve/reject with HIGH-risk guardrail |

## Architecture

```
backend/modules/queues/
├── index.js       # public exports
├── repository.js  # DB queries (read-only, prepared statements)
├── service.js     # business logic, wraps scripts/queue-system.js
├── routes.js      # Express router + factory + diagnostic header
├── schemas.js     # input validation (no joi; same pattern as clients/ads)
├── README.md
└── tests/queues.test.js
```

## Design choices

- **Wraps proven `scripts/queue-system.js`** — that module owns the canonical logic
  (`processHumanAction`, `dispatchWorkerQueue`, `getBrainQueue`, `getHumanQueue`,
  `getWorkerQueue`, `getQueueStats`, `buildStaleApprovalTriageReport`). We re-use it
  as a black box; no logic duplication.
- **`resolveQueueSourceType`** is reproduced in `service.js` so the module is
  self-contained (no need to export internal helpers from `queue-system.js`).
- **Guardrail preserved**: `bulkAction` blocks HIGH-risk strategy items in bulk
  approve mode (returns per-item `code: HIGH_RISK_BULK_BLOCKED`).
- **Auto-dispatch on approve**: single approve of a strategy item triggers
  `dispatchWorkerQueue(10)` + `runPendingApproved({ limit: 10 })` so the worker
  pipeline keeps moving without cron delay.
- **Diagnostic header** `X-Module-Version: queues-1.0.0-phase1` on every response.
- **Factory pattern** `createRouter({ adminAuthMw })` — caller (chat-server.js)
  injects its local `requireAdminAuth` middleware.

## Out of scope (kept in monolith for now)

- Legacy `chat-server.js` queue routes: `/queues/keyword-intelligence`,
  `/queues/ads-approvals`, `/queues/negative-keywords`, `/queues/reject/:id`,
  `/queues/count`, `/queues/dead-letter`, `/queues/promote/:id`,
  `/queues/dispatch`, `/queues/process`. These can be added in a future slice.
- Approvals routes: `/api/admin/approvals/*` (separate sub-system).

## Mount

In `scripts/chat-server.js` (after ads mount, before legacy routes):

```js
try {
    const queuesModule = require('../backend/modules/queues');
    app.use('/api/admin/queues', queuesModule.createRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[queues-module] Mounted at /api/admin/queues (Phase 1 slice 3)');
} catch (mErr) { console.error('[queues-module] FAILED to mount:', mErr.message); }
```

## Tests

```bash
node backend/modules/queues/tests/queues.test.js
```

Covers: schema validation, factory, header, repository exports.

## Rollback

Comment out the `app.use` line in `scripts/chat-server.js` and restart `agency-web`.
