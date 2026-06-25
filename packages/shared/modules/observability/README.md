# Observability Module (Phase 2, slice 1)

System-wide health and metrics endpoints. First deliverable of Phase 2 from `master.md` §20.

## Endpoints (2)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/admin/system-health` | Aggregated health: DB, workers, system events, notifications, process stats |
| GET | `/api/admin/metrics` | Prometheus text exposition (or `?format=json` for JSON) |

Both require `X-Admin-Token` (mounted under `requireAdminAuth`).

## Files (7)

| File | Purpose |
|------|---------|
| `index.js` | Module entry point — exports `createRouter` + `MODULE_VERSION` |
| `routes.js` | Express router — 2 routes + validation + version header |
| `service.js` | Business logic — `getSystemHealth`, `getPrometheusMetrics`, `getJsonMetrics` |
| `repository.js` | DB queries — `pingDb`, `getDbSize`, `countOpenSystemEvents`, `countNotificationQueue`, `countWorkers`, `listStaleWorkers` |
| `schemas.js` | Query validators — `metricsQuery`, `systemHealthQuery` |
| `README.md` | This file |
| `tests/observability.test.js` | Unit + integration tests via `node --test` |

## Shared helpers (Phase 2 — built alongside)

- `backend/shared/logger.js` — structured JSON logger with AsyncLocalStorage (request_id propagation)
- `backend/shared/metrics.js` — in-memory Counter/Gauge/Histogram store + Prometheus text exposition
- `backend/shared/middleware/request-id.js` — sets `req.id` + `X-Request-Id` header
- `backend/shared/middleware/latency.js` — measures duration, records histogram, adds `X-Response-Time`
- `backend/shared/middleware/index.js` — barrel export

## Response shape — `GET /api/admin/system-health`

```json
{
  "ok": true,
  "data": {
    "overall": "healthy | degraded | down",
    "checked_at": "2026-06-16T13:00:00.000Z",
    "elapsed_ms": 12,
    "database": { "ok": true, "latency_ms": 1, "size_bytes": 41943040, "size_mb": 40.0 },
    "system_events": { "critical": 0, "warning": 2, "info": 5, "total": 7 },
    "notification_queue": { "pending": 0, "failed": 0, "sent": 12, "total": 12 },
    "workers": { "healthy": 4, "warning": 1, "error": 0, "unknown": 0, "total": 5 },
    "process": {
      "pid": 246963,
      "uptime_seconds": 10800,
      "node_version": "v20.x.x",
      "memory_mb": { "rss": 67, "heap_used": 22, "heap_total": 28, "external": 5 },
      "system": { "hostname": "...", "platform": "linux", "arch": "x64", "cpus": 4, "loadavg": [...] }
    },
    "stale_workers": [...]   // only when ?verbose=true
  }
}
```

## Response shape — `GET /api/admin/metrics` (Prometheus text)

```
# HELP http_request_duration_ms HTTP request duration in ms
# TYPE http_request_duration_ms histogram
http_request_duration_ms_bucket{method="GET",route="/api/admin/queues",status="200",le="5"} 12
http_request_duration_ms_bucket{method="GET",route="/api/admin/queues",status="200",le="10"} 18
...
http_request_duration_ms_count{method="GET",route="/api/admin/queues",status="200"} 20
http_request_duration_ms_sum{method="GET",route="/api/admin/queues",status="200"} 245

# HELP system_overall_health 1=current overall health, 0=other
# TYPE system_overall_health gauge
system_overall_health{status="healthy"} 1
...
```

## Mount (strangler-fig)

In `scripts/chat-server.js`, immediately after the auth module mount block:

```js
try {
    const obsModule = require('../backend/modules/observability');
    app.use('/api/admin', obsModule.createRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[observability-module] Mounted at /api/admin/system-health + /api/admin/metrics (Phase 2 slice 1)');
} catch (mErr) {
    console.error('[observability-module] FAILED to mount:', mErr.message);
}
```

## Global middleware (also in chat-server.js)

The two global middlewares (request-id + latency) should be mounted early,
right after `express.json()` / `bodyParser`, before any route:

```js
const shared = require('../backend/shared');
app.use(shared.requestIdMiddleware);
app.use(shared.latencyMiddleware);
```

## Tests

```bash
node --test backend/modules/observability/tests/observability.test.js
```

Coverage:
- Schemas: `metricsQuery` (prom default, json, invalid), `systemHealthQuery` (default, true, false, invalid)
- Service: `getSystemHealth` returns expected shape, `getPrometheusMetrics` returns text, `getJsonMetrics` returns object
- Routes: 2 endpoints respond with `X-Module-Version: observability-1.0.0-phase2` header
- Integration: Prometheus text format is parseable
