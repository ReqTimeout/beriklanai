/**
 * openclaw-controller Admin Routes
 *
 * Read-only + trigger endpoints for the central OpenClaw controller.
 * The controller runs every 4h via cron and orchestrates 5 stages:
 *   1) AI Learning       (per-client learning job)
 *   2) Strategy          (compose strategy snapshot + push delegations)
 *   3) Ads Loop          (google-ads-control-loop unified patrol)
 *   4) Queue Dispatch    (process approved queues via queue-system)
 *   5) Memory Index      (memory-indexer for RAG sync)
 *
 * Endpoints (all admin-auth):
 *   GET  /api/admin/openclaw-controller/status        - latest worker_status snapshot + aggregates
 *   GET  /api/admin/openclaw-controller/recent-runs   - worker_status row + recent related events
 *   GET  /api/admin/openclaw-controller/stages        - hardcoded 5-stage manifest
 *   GET  /api/admin/openclaw-controller/clients       - per-active-client impact (queue items, last strategy)
 *   GET  /api/admin/openclaw-controller/queue-impact  - 7-day queue breakdown by type/area/approval
 *   POST /api/admin/openclaw-controller/run           - spawn executor.js detached (admin only)
 *
 * Pattern follows keyword-routes / tags-routes: dbAll/dbGet with explicit params + try/catch + 500 fallback.
 */

const { exec } = require('child_process');

const WORKSPACE = '/root/.openclaw/workspace';

const STAGE_MANIFEST = [
    {
        id: 'ai-learning',
        name: 'AI Learning',
        description: 'Jalankan runClientAILearning per client (skip jika data stale >24h).',
        duration_estimate_sec: 180,
        timeout_ms: 180000,
        depends_on: [],
        skip_flag: '--skip-learning',
    },
    {
        id: 'strategy',
        name: 'Strategy',
        description: 'prepareStrategyForClient -> push delegations ke strategy_action_queue.',
        duration_estimate_sec: 120,
        timeout_ms: 120000,
        depends_on: ['ai-learning'],
        skip_flag: '--skip-strategy',
    },
    {
        id: 'ads-loop',
        name: 'Ads Loop',
        description: 'google-ads-control-loop terpadu (ads patrol -> strategist batch -> action runner).',
        duration_estimate_sec: 240,
        timeout_ms: 240000,
        depends_on: ['strategy'],
        skip_flag: '--skip-ads-loop',
        env_control: 'OPENCLAW_CONTROLLER_INCLUDE_ADS_LOOP',
    },
    {
        id: 'queue-dispatch',
        name: 'Queue Dispatch',
        description: 'processQueues() untuk action approved lintas divisi.',
        duration_estimate_sec: 90,
        timeout_ms: 90000,
        depends_on: ['strategy'],
        skip_flag: '--skip-queue',
    },
    {
        id: 'memory-index',
        name: 'Memory Index',
        description: 'runMemoryIndexer() untuk sinkronisasi RAG/memory.',
        duration_estimate_sec: 120,
        timeout_ms: 120000,
        depends_on: ['queue-dispatch'],
        skip_flag: '--skip-memory',
    },
];

const STAGE_IDS = new Set(STAGE_MANIFEST.map((s) => s.id));

module.exports = function registerOpenClawControllerRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth) {
    // ── 1) STATUS ────────────────────────────────────────────────────────────
    app.get('/api/admin/openclaw-controller/status', requireAdminAuth, async (req, res) => {
        try {
            const worker = await dbGet(
                `SELECT key, worker_name, last_run, last_success, consecutive_failures,
                        status, error_message, updated_at, work_marker, last_stale_marked_at,
                        disabled_at, disabled_reason
                 FROM worker_status
                 WHERE worker_name = 'openclaw-controller'
                 ORDER BY updated_at DESC
                 LIMIT 1`,
                []
            );

            const summaryRow = await dbGet(
                `SELECT COUNT(*) AS total
                 FROM worker_status
                 WHERE worker_name = 'openclaw-controller'`,
                []
            );

            const queueAdded30d = await dbGet(
                `SELECT COUNT(*) AS c
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now','-30 days')`,
                []
            );

            const queueAddedByController30d = await dbGet(
                `SELECT COUNT(*) AS c
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now','-30 days')
                   AND (
                     report_type = 'ai-learning'
                     OR source_ref LIKE 'ai_learning:%'
                     OR source_ref LIKE 'strategy_action:%'
                   )`,
                []
            );

            const cnsOpen = await dbGet(
                `SELECT COUNT(*) AS c
                 FROM cns_alerts
                 WHERE resolved_at IS NULL
                   AND (worker_name = 'openclaw-controller' OR message LIKE '%openclaw-controller%' OR message LIKE '%openclaw_controller%')`,
                []
            );

            const systemEventsOpen = await dbGet(
                `SELECT COUNT(*) AS c
                 FROM system_events
                 WHERE resolved_at IS NULL
                   AND (source = 'openclaw-controller' OR summary LIKE '%openclaw-controller%' OR summary LIKE '%OPENCLAW_CONTROLLER%')`,
                []
            );

            let avgDurationSec = null;
            const marker = worker?.work_marker ? String(worker.work_marker) : '';
            const durMatch = marker.match(/duration_sec=([0-9.]+)/i);
            if (durMatch) {
                avgDurationSec = Number(durMatch[1]);
            }

            const isStale = worker?.last_run
                ? (Date.now() - new Date(worker.last_run).getTime()) > 5 * 60 * 60 * 1000
                : true;
            const gapMinutes = worker?.last_run
                ? Math.floor((Date.now() - new Date(worker.last_run).getTime()) / 60000)
                : null;

            res.json({
                worker: worker || null,
                total_runs_known: summaryRow?.total || 0,
                last_run_at: worker?.last_run || null,
                last_success_at: worker?.last_success || null,
                consecutive_failures: worker?.consecutive_failures ?? 0,
                status: worker?.status || 'unknown',
                error_message: worker?.error_message || null,
                avg_duration_sec: avgDurationSec,
                is_stale: isStale,
                gap_minutes_since_last_run: gapMinutes,
                queue_items_added_30d: queueAdded30d?.c || 0,
                queue_items_added_by_controller_30d: queueAddedByController30d?.c || 0,
                cns_alerts_open: cnsOpen?.c || 0,
                system_events_open: systemEventsOpen?.c || 0,
                disabled: Boolean(worker?.disabled_at),
                disabled_reason: worker?.disabled_reason || null,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[openclaw-controller-routes] /status failed:', err);
            res.status(500).json({ error: err.message, code: 'OPENCLAW_STATUS_FAILED' });
        }
    });

    // ── 2) RECENT RUNS ───────────────────────────────────────────────────────
    app.get('/api/admin/openclaw-controller/recent-runs', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(parseInt(String(req.query.limit || '10'), 10) || 10, 50);

            const worker = await dbGet(
                `SELECT last_run, last_success, status, consecutive_failures, error_message,
                        work_marker, updated_at
                 FROM worker_status
                 WHERE worker_name = 'openclaw-controller'
                 ORDER BY updated_at DESC
                 LIMIT 1`,
                []
            );

            const sysEvents = await dbAll(
                `SELECT id, event_id, event_type, severity, source, summary, status, detected_at, last_seen_at
                 FROM system_events
                 WHERE (source = 'openclaw-controller'
                        OR summary LIKE '%openclaw-controller%'
                        OR summary LIKE '%OPENCLAW_CONTROLLER%'
                        OR summary LIKE '%OPENCLAW_CONTROLLER_PARTIAL_FAIL%')
                 ORDER BY COALESCE(detected_at, last_seen_at) DESC
                 LIMIT ?`,
                [limit]
            );

            const supervisions = await dbAll(
                `SELECT id, layer, check_type, target, status, detail, auto_fixed, created_at
                 FROM supervision_log
                 WHERE (target LIKE '%openclaw-controller%' OR detail LIKE '%openclaw-controller%' OR detail LIKE '%openclaw_controller%')
                 ORDER BY created_at DESC
                 LIMIT ?`,
                [limit]
            ).catch(() => []);

            const merged = [];
            if (worker?.last_run) {
                merged.push({
                    kind: 'worker_status',
                    ts: worker.last_run,
                    status: worker.status,
                    consecutive_failures: worker.consecutive_failures || 0,
                    error: worker.error_message,
                    work_marker: worker.work_marker || null,
                    source: 'worker_status',
                });
            }
            for (const ev of sysEvents) {
                merged.push({
                    kind: 'system_event',
                    ts: ev.detected_at || ev.last_seen_at,
                    status: ev.status,
                    severity: ev.severity,
                    event_type: ev.event_type,
                    summary: ev.summary,
                    source: ev.source,
                });
            }
            for (const sv of supervisions) {
                merged.push({
                    kind: 'supervision',
                    ts: sv.created_at,
                    status: sv.status,
                    layer: sv.layer,
                    check_type: sv.check_type,
                    target: sv.target,
                    detail: sv.detail,
                    auto_fixed: Boolean(sv.auto_fixed),
                });
            }
            merged.sort((a, b) => {
                const at = a.ts ? new Date(a.ts).getTime() : 0;
                const bt = b.ts ? new Date(b.ts).getTime() : 0;
                return bt - at;
            });

            const runs = merged.slice(0, limit).map((r, idx) => ({
                index: idx,
                timestamp: r.ts,
                status: r.status || 'unknown',
                duration_sec: null,
                error: r.error || null,
                kind: r.kind,
                meta: { ...r, ts: undefined, status: undefined, error: undefined },
            }));

            res.json({
                runs,
                count: runs.length,
                worker_status: worker || null,
                system_events_count: sysEvents.length,
                supervisions_count: supervisions.length,
                limit,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[openclaw-controller-routes] /recent-runs failed:', err);
            res.status(500).json({ error: err.message, code: 'OPENCLAW_RECENT_RUNS_FAILED' });
        }
    });

    // ── 3) STAGES ────────────────────────────────────────────────────────────
    app.get('/api/admin/openclaw-controller/stages', requireAdminAuth, async (req, res) => {
        try {
            let worker = null;
            try {
                worker = await dbGet(
                    `SELECT last_run, last_success, status, error_message, work_marker
                     FROM worker_status
                     WHERE worker_name = 'openclaw-controller'
                     LIMIT 1`,
                    []
                );
            } catch (_) {
                worker = null;
            }

            const totalEstimated = STAGE_MANIFEST.reduce(
                (sum, s) => sum + (s.duration_estimate_sec || 0),
                0
            );

            const queueByReportType = await dbAll(
                `SELECT report_type, COUNT(*) AS c
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now','-7 days')
                 GROUP BY report_type`,
                []
            );

            const stages = STAGE_MANIFEST.map((stage) => {
                const envKey = stage.env_control;
                const envValue = envKey ? process.env[envKey] : undefined;
                const configured = envKey ? envValue !== 'false' && envValue !== '0' : true;
                return {
                    ...stage,
                    configured,
                    env_key: envKey || null,
                    env_value: envValue !== undefined ? envValue : null,
                    skipped_default: false,
                };
            });

            res.json({
                stages,
                total_estimated_duration_sec: totalEstimated,
                queue_recent_7d: queueByReportType,
                last_run: worker?.last_run || null,
                last_success: worker?.last_success || null,
                last_status: worker?.status || null,
                last_work_marker: worker?.work_marker || null,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[openclaw-controller-routes] /stages failed:', err);
            res.status(500).json({ error: err.message, code: 'OPENCLAW_STAGES_FAILED' });
        }
    });

    // ── 4) CLIENTS ───────────────────────────────────────────────────────────
    app.get('/api/admin/openclaw-controller/clients', requireAdminAuth, async (req, res) => {
        try {
            const clients = await dbAll(
                `SELECT client_id, nama, domain, status, layanan, created_at
                 FROM clients
                 WHERE status IN ('active','pending-data')
                 ORDER BY nama ASC`,
                []
            );

            const now = Date.now();
            const STALE_THRESHOLD_HOURS = 24;

            const out = [];
            for (const c of clients) {
                const queue30d = await dbGet(
                    `SELECT COUNT(*) AS c
                     FROM strategy_action_queue
                     WHERE client_id = ?
                       AND created_at >= datetime('now','-30 days')`,
                    [c.client_id]
                );

                const queue7d = await dbGet(
                    `SELECT COUNT(*) AS c
                     FROM strategy_action_queue
                     WHERE client_id = ?
                       AND created_at >= datetime('now','-7 days')`,
                    [c.client_id]
                );

                const pendingApproval = await dbGet(
                    `SELECT COUNT(*) AS c
                     FROM strategy_action_queue
                     WHERE client_id = ?
                       AND approval_status = 'pending'
                       AND status = 'proposed'
                       AND queue_type = 'human'`,
                    [c.client_id]
                );

                let lastAiLearningAt = null;
                let lastStrategyAt = null;
                try {
                    const aiLearningEvents = await dbAll(
                        `SELECT detected_at
                         FROM system_events
                         WHERE client_id = ?
                           AND (event_type LIKE '%ai-learning%' OR summary LIKE '%AI Learning%' OR summary LIKE '%ai-learning%')
                         ORDER BY detected_at DESC
                         LIMIT 1`,
                        [c.client_id]
                    );
                    if (aiLearningEvents && aiLearningEvents[0]?.detected_at) {
                        lastAiLearningAt = aiLearningEvents[0].detected_at;
                    }
                } catch (_) {
                    lastAiLearningAt = null;
                }

                try {
                    const stratEvents = await dbAll(
                        `SELECT detected_at
                         FROM system_events
                         WHERE client_id = ?
                           AND (event_type LIKE '%strategy%' OR summary LIKE '%strategy snapshot%' OR summary LIKE '%Strategi%')
                         ORDER BY detected_at DESC
                         LIMIT 1`,
                        [c.client_id]
                    );
                    if (stratEvents && stratEvents[0]?.detected_at) {
                        lastStrategyAt = stratEvents[0].detected_at;
                    }
                } catch (_) {
                    lastStrategyAt = null;
                }

                let adsFresh = null;
                try {
                    const adsRow = await dbGet(
                        `SELECT MAX(timestamp) AS latest FROM ads_snapshots WHERE client_id = ?`,
                        [c.client_id]
                    );
                    if (adsRow?.latest) {
                        const ageH = (now - new Date(adsRow.latest).getTime()) / 3600000;
                        adsFresh = {
                            last_ads_at: adsRow.latest,
                            age_hours: Math.round(ageH * 10) / 10,
                            is_stale: ageH > STALE_THRESHOLD_HOURS,
                        };
                    }
                } catch (_) {
                    adsFresh = null;
                }

                out.push({
                    client_id: c.client_id,
                    nama: c.nama,
                    domain: c.domain,
                    status: c.status,
                    layanan: c.layanan ? safeParseJson(c.layanan, []) : [],
                    last_ai_learning_at: lastAiLearningAt,
                    last_strategy_at: lastStrategyAt,
                    queue_items_added_30d: queue30d?.c || 0,
                    queue_items_added_7d: queue7d?.c || 0,
                    pending_approval: pendingApproval?.c || 0,
                    ads_fresh: adsFresh,
                });
            }

            out.sort((a, b) => b.queue_items_added_30d - a.queue_items_added_30d);

            res.json({
                clients: out,
                total: out.length,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[openclaw-controller-routes] /clients failed:', err);
            res.status(500).json({ error: err.message, code: 'OPENCLAW_CLIENTS_FAILED' });
        }
    });

    // ── 5) QUEUE IMPACT (7 days) ─────────────────────────────────────────────
    app.get('/api/admin/openclaw-controller/queue-impact', requireAdminAuth, async (req, res) => {
        try {
            const days = Math.min(Math.max(parseInt(String(req.query.days || '7'), 10) || 7, 1), 90);

            const totals = await dbGet(
                `SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status='proposed' THEN 1 ELSE 0 END) AS proposed,
                    SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
                    SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
                    SUM(CASE WHEN status IN ('running','executing','delegated') THEN 1 ELSE 0 END) AS in_flight
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now', ?)`,
                [`-${days} days`]
            );

            const byQueueType = await dbAll(
                `SELECT queue_type, COUNT(*) AS total,
                        SUM(CASE WHEN approval_status='pending' THEN 1 ELSE 0 END) AS pending,
                        SUM(CASE WHEN approval_status='approved' THEN 1 ELSE 0 END) AS approved,
                        SUM(CASE WHEN approval_status='rejected' THEN 1 ELSE 0 END) AS rejected
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now', ?)
                 GROUP BY queue_type
                 ORDER BY total DESC`,
                [`-${days} days`]
            );

            const byActionArea = await dbAll(
                `SELECT action_area, COUNT(*) AS total,
                        SUM(CASE WHEN approval_status='pending' THEN 1 ELSE 0 END) AS pending,
                        SUM(CASE WHEN approval_status='approved' THEN 1 ELSE 0 END) AS approved,
                        SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
                        SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now', ?)
                 GROUP BY action_area
                 ORDER BY total DESC`,
                [`-${days} days`]
            );

            const byApprovalStatus = await dbAll(
                `SELECT approval_status, COUNT(*) AS total
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now', ?)
                 GROUP BY approval_status
                 ORDER BY total DESC`,
                [`-${days} days`]
            );

            const byReportType = await dbAll(
                `SELECT report_type, COUNT(*) AS total
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now', ?)
                 GROUP BY report_type
                 ORDER BY total DESC`,
                [`-${days} days`]
            );

            const byDay = await dbAll(
                `SELECT date(created_at) AS day, COUNT(*) AS total
                 FROM strategy_action_queue
                 WHERE created_at >= datetime('now', ?)
                 GROUP BY date(created_at)
                 ORDER BY day ASC`,
                [`-${days} days`]
            );

            res.json({
                window_days: days,
                totals: {
                    total: totals?.total || 0,
                    proposed: totals?.proposed || 0,
                    done: totals?.done || 0,
                    failed: totals?.failed || 0,
                    in_flight: totals?.in_flight || 0,
                },
                by_queue_type: byQueueType,
                by_action_area: byActionArea,
                by_approval_status: byApprovalStatus,
                by_report_type: byReportType,
                by_day: byDay,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[openclaw-controller-routes] /queue-impact failed:', err);
            res.status(500).json({ error: err.message, code: 'OPENCLAW_QUEUE_IMPACT_FAILED' });
        }
    });

    // ── 6) RUN (POST, admin only) ────────────────────────────────────────────
    app.post('/api/admin/openclaw-controller/run', requireAdminAuth, async (req, res) => {
        try {
            const body = req.body || {};
            const dryRun = body.dry_run === true || body.dry_run === 'true' || body.dry_run === 1 || body.dry_run === '1';
            const requestedStages = Array.isArray(body.stages) ? body.stages.map((s) => String(s || '').trim()).filter(Boolean) : null;

            const args = ['openclaw-controller'];
            if (dryRun) args.push('--dry-run');

            const skipFlagsByStage = {
                'ai-learning': '--skip-learning',
                'strategy': '--skip-strategy',
                'ads-loop': '--skip-ads-loop',
                'queue-dispatch': '--skip-queue',
                'memory-index': '--skip-memory',
            };

            if (requestedStages && requestedStages.length > 0) {
                for (const stage of STAGE_MANIFEST) {
                    if (!requestedStages.includes(stage.id) && skipFlagsByStage[stage.id]) {
                        args.push(skipFlagsByStage[stage.id]);
                    }
                }
            }

            for (const stageId of requestedStages || []) {
                if (!STAGE_IDS.has(stageId)) {
                    return res.status(400).json({
                        error: `Unknown stage: ${stageId}`,
                        valid_stages: Array.from(STAGE_IDS),
                    });
                }
            }

            const command = `node scripts/executor.js ${args.join(' ')}`;
            const estimatedDurationSec = (requestedStages && requestedStages.length > 0)
                ? STAGE_MANIFEST
                    .filter((s) => requestedStages.includes(s.id))
                    .reduce((sum, s) => sum + (s.duration_estimate_sec || 0), 0)
                : STAGE_MANIFEST.reduce((sum, s) => sum + (s.duration_estimate_sec || 0), 0);

            try {
                await dbRun(
                    `INSERT INTO system_events
                        (event_id, event_type, severity, source, summary, payload_json, detected_at, last_seen_at, status)
                     VALUES (?, ?, 'info', 'openclaw-controller', ?, ?, datetime('now'), datetime('now'), 'open')`,
                    [
                        `occ_run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                        'openclaw_controller_run_triggered',
                        `Admin triggered openclaw-controller (dry_run=${dryRun}, stages=${requestedStages ? requestedStages.join(',') : 'all'})`,
                        JSON.stringify({ dry_run: dryRun, stages: requestedStages || 'all', args }),
                    ]
                );
            } catch (eventErr) {
                console.warn('[openclaw-controller-routes] failed to record system_event for run:', eventErr.message);
            }

            exec(`cd ${WORKSPACE} && ${command} > /tmp/openclaw-controller-run.log 2>&1 &`, { timeout: 5000 }, (err) => {
                if (err) {
                    console.error('[openclaw-controller-routes] spawn failed:', err.message);
                    return res.status(500).json({
                        started: false,
                        error: err.message,
                        code: 'SPAWN_FAILED',
                    });
                }
                res.json({
                    started: true,
                    dry_run: dryRun,
                    stages: requestedStages || STAGE_MANIFEST.map((s) => s.id),
                    args,
                    command,
                    estimated_duration_sec: estimatedDurationSec,
                    log_file: '/tmp/openclaw-controller-run.log',
                    timestamp: new Date().toISOString(),
                });
            });
        } catch (err) {
            console.error('[openclaw-controller-routes] /run failed:', err);
            res.status(500).json({ error: err.message, code: 'OPENCLAW_RUN_FAILED' });
        }
    });
};

function safeParseJson(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback;
    try {
        const parsed = JSON.parse(String(value));
        return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (_) {
        return fallback;
    }
}