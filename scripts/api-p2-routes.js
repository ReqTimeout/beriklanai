// api-p2-routes.js — Phase 2 API endpoints for admin dashboard
// All routes require admin auth and are mounted under /api/admin/
'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const {
    ensureClientAdsProfileTable,
    showClientAdsProfile,
    upsertClientAdsProfile,
} = require('./client-ads-profile');

const WORKSPACE = '/root/.openclaw/workspace';
const PLAYBOOKS_DIR = path.join(WORKSPACE, 'memory', 'playbooks');

function mountP2Routes(app, { requireAdminAuth, db, dbGet, dbAll, parseJsonSafe }) {

    // ─── 2.2 Strategy History ────────────────────────────────────────────────────
    app.get('/api/admin/strategy/history', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const limit = Math.min(Number(req.query.limit) || 50, 200);
            const offset = Number(req.query.offset) || 0;

            let sql = `SELECT id, client_id, report_type, executive_summary, confidence_score,
                               status, created_at, recommendations_json, metrics_json
                        FROM client_strategy_snapshots`;
            const params = [];
            if (clientId) {
                sql += ` WHERE client_id = ?`;
                params.push(clientId);
            }
            sql += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
            params.push(limit, offset);

            const rows = await dbAll(sql, params);
            const total = await dbGet(
                `SELECT COUNT(*) AS c FROM client_strategy_snapshots${clientId ? ' WHERE client_id = ?' : ''}`,
                clientId ? [clientId] : []
            );

const items = rows.map(r => ({
                ...r,
                recommendations: parseJsonSafe(r.recommendations, []),
                data: parseJsonSafe(r.data, null),
            }));

            res.json({ items, total: total?.c || 0, limit, offset, timestamp: new Date().toISOString() });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 2.3 Playbooks List ──────────────────────────────────────────────────────
    app.get('/api/admin/playbooks', requireAdminAuth, async (_req, res) => {
        try {
            if (!fs.existsSync(PLAYBOOKS_DIR)) {
                fs.mkdirSync(PLAYBOOKS_DIR, { recursive: true });
            }
            const files = fs.readdirSync(PLAYBOOKS_DIR).filter(f => f.endsWith('.json') || f.endsWith('.md'));
            const playbooks = files.map(f => {
                const filePath = path.join(PLAYBOOKS_DIR, f);
                const stat = fs.statSync(filePath);
                const niche = f.replace(/\.(json|md)$/, '');
                let meta = { niche, filename: f, updatedAt: stat.mtime.toISOString(), size: stat.size };
                if (f.endsWith('.json')) {
                    try {
                        const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                        meta.title = data.title || niche;
                        meta.clientCount = data.clientCount || 0;
                        meta.winRate = data.winRate || 0;
                        meta.strategies = Array.isArray(data.strategies) ? data.strategies.length : 0;
                    } catch (_) { /* ignore parse errors */ }
                }
                return meta;
            });
            res.json({ playbooks, timestamp: new Date().toISOString() });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 2.4 Playbook Detail ─────────────────────────────────────────────────────
    app.get('/api/admin/playbooks/:niche', requireAdminAuth, async (req, res) => {
        try {
            const niche = String(req.params.niche || '').replace(/[^a-zA-Z0-9_-]/g, '');
            if (!niche) return res.status(400).json({ error: 'Invalid niche parameter' });

            const jsonPath = path.join(PLAYBOOKS_DIR, `${niche}.json`);
            const mdPath = path.join(PLAYBOOKS_DIR, `${niche}.md`);

            if (fs.existsSync(jsonPath)) {
                const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                return res.json({ niche, format: 'json', data, timestamp: new Date().toISOString() });
            }
            if (fs.existsSync(mdPath)) {
                const content = fs.readFileSync(mdPath, 'utf8');
                return res.json({ niche, format: 'markdown', content, timestamp: new Date().toISOString() });
            }

            res.status(404).json({ error: `Playbook "${niche}" not found` });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 2.5 Market Research per Client ──────────────────────────────────────────
    app.get('/api/admin/market-research/:clientId', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const client = await dbGet('SELECT nama, domain FROM clients WHERE client_id = ?', [clientId]);
            if (!client) return res.status(404).json({ error: 'Client not found' });

            const gaps = await dbAll(
                `SELECT k.*, c.nama as client_name FROM keywords k
                 JOIN clients c ON c.client_id = k.client_id
                 WHERE k.client_id = ?
                 ORDER BY k.created_at DESC
                 LIMIT 50`,
                [clientId]
            );

            const competitorSnaps = await dbAll(
                `SELECT * FROM competitor_snapshots
                 WHERE client_id = ?
                 ORDER BY snapshot_date DESC
                 LIMIT 20`,
                [clientId]
            ).catch(() => []);

            const latestResearch = await dbGet(
                `SELECT id, client_id, niche, research_date, summary, recommendations_json, data_json, created_at
                 FROM competitor_research
                 WHERE client_id = ?
                 ORDER BY datetime(COALESCE(research_date, created_at)) DESC
                 LIMIT 1`,
                [clientId]
            ).catch(() => null);

            const recentResearch = await dbAll(
                `SELECT id, niche, research_date, summary, recommendations_json, created_at
                 FROM competitor_research
                 WHERE client_id = ?
                 ORDER BY datetime(COALESCE(research_date, created_at)) DESC
                 LIMIT 5`,
                [clientId]
            ).catch(() => []);

            const topCompetitors = {};
            for (const row of competitorSnaps) {
                const d = row.competitor_domain;
                if (!d) continue;
                if (!topCompetitors[d]) topCompetitors[d] = { domain: d, keywords: 0, avgPosition: 0, totalGap: 0 };
                topCompetitors[d].keywords += 1;
                topCompetitors[d].avgPosition += Number(row.competitor_position || 0);
                topCompetitors[d].totalGap += Number(row.gap_score || 0);
            }
            for (const d of Object.values(topCompetitors)) {
                d.avgPosition = d.keywords > 0 ? (d.avgPosition / d.keywords).toFixed(1) : 0;
            }

            res.json({
                clientId,
                clientName: client.nama,
                domain: client.domain,
                competitors: Object.values(topCompetitors).sort((a, b) => b.keywords - a.keywords).slice(0, 20),
                keyword_gaps: gaps,
                keywordGaps: gaps,
                competitor_snapshots: competitorSnaps,
                market_research_summary: latestResearch
                    ? {
                        id: latestResearch.id,
                        niche: latestResearch.niche,
                        research_date: latestResearch.research_date || latestResearch.created_at,
                        summary: latestResearch.summary || '',
                        recommendations: parseJsonSafe(latestResearch.recommendations_json, []).slice(0, 5),
                        data_preview: parseJsonSafe(latestResearch.data_json, {}),
                    }
                    : null,
                market_research_recent: recentResearch.map((row) => ({
                    id: row.id,
                    niche: row.niche,
                    research_date: row.research_date || row.created_at,
                    summary: row.summary || '',
                    recommendations_count: parseJsonSafe(row.recommendations_json, []).length,
                })),
                total: competitorSnaps.length,
                timestamp: new Date().toISOString(),
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 2.6-2.9 QUEUE SYSTEM (P4: 3-Queue Architecture) ────────────────────────
    const queueSystem = require('./queue-system');

    // Initialize queue schema on first load
    queueSystem.ensureQueueSchema().catch(e => console.warn('[P2] Queue schema init:', e.message));

    const ACTIONABLE_QUEUE_SOURCES = new Set(['strategy_action', 'report_approval', 'negative_keyword', 'system_event']);

    async function resolveQueueSourceType(itemId, hintedSourceType) {
        const hinted = String(hintedSourceType || '').trim().toLowerCase();
        if (ACTIONABLE_QUEUE_SOURCES.has(hinted)) return hinted;

        // Resolve source from the currently actionable (pending/open) queue rows.
        const checks = [
            {
                sourceType: 'strategy_action',
                sql: `SELECT id FROM strategy_action_queue
                      WHERE id = ? AND approval_status = 'pending' AND status = 'proposed'
                      LIMIT 1`,
            },
            {
                sourceType: 'report_approval',
                sql: `SELECT id FROM report_approval_queue
                      WHERE id = ? AND status = 'pending'
                      LIMIT 1`,
            },
            {
                sourceType: 'negative_keyword',
                sql: `SELECT id FROM negative_keyword_approval_queue
                      WHERE id = ? AND status = 'pending'
                      LIMIT 1`,
            },
            {
                sourceType: 'system_event',
                sql: `SELECT id FROM system_events
                      WHERE id = ? AND status = 'open'
                      LIMIT 1`,
            },
        ];

        for (const check of checks) {
            const row = await dbGet(check.sql, [itemId]).catch(() => null);
            if (row?.id) return check.sourceType;
        }

        return null;
    }

    // Base queues endpoint - returns summary of all queues (brain, human, worker)
    app.get('/api/admin/queues', requireAdminAuth, async (req, res) => {
        try {
            const { client_id, risk_level, limit } = req.query;
            const [brainData, humanData, workerData, stats] = await Promise.all([
                queueSystem.getBrainQueue({ limit }),
                queueSystem.getHumanQueue({ limit }),
                queueSystem.getWorkerQueue({ limit }),
                queueSystem.getQueueStats(),
            ]);

            // Apply filters
            for (const data of [brainData, humanData, workerData]) {
                if (client_id) data.items = (data.items || []).filter(i => String(i.client_id) === String(client_id));
                if (risk_level) data.items = (data.items || []).filter(i => (i.risk_level || 'MEDIUM').toUpperCase() === risk_level.toUpperCase());
            }

            res.json({
                brain: { items: brainData.items, total: brainData.total },
                human: { items: humanData.items, total: humanData.total },
                worker: { items: workerData.items, total: workerData.total },
                stats,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/brain', requireAdminAuth, async (req, res) => {
        try {
            const { client_id, risk_level, limit } = req.query;
            let data = await queueSystem.getBrainQueue({ limit });
            if (client_id) data.items = (data.items||[]).filter(i => String(i.client_id) === String(client_id));
            if (risk_level) data.items = (data.items||[]).filter(i => (i.risk_level||'MEDIUM').toUpperCase() === risk_level.toUpperCase());
            res.json({ ...data, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/human', requireAdminAuth, async (req, res) => {
        try {
            const { client_id, risk_level, limit } = req.query;
            let data = await queueSystem.getHumanQueue({ limit });
            // Filter strategy items only (source_type='strategy_action' have risk_level)
            if (client_id) data.items = (data.items||[]).filter(i => String(i.client_id) === String(client_id));
            if (risk_level) data.items = (data.items||[]).filter(i => !i.source_type || i.source_type !== 'strategy_action' || (i.risk_level||'MEDIUM').toUpperCase() === risk_level.toUpperCase());
            res.json({ ...data, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/worker', requireAdminAuth, async (req, res) => {
        try {
            const { client_id, risk_level, limit } = req.query;
            let data = await queueSystem.getWorkerQueue({ limit });
            if (client_id) data.items = (data.items||[]).filter(i => String(i.client_id) === String(client_id));
            if (risk_level) data.items = (data.items||[]).filter(i => (i.risk_level||'MEDIUM').toUpperCase() === risk_level.toUpperCase());
            res.json({ ...data, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/stats', requireAdminAuth, async (_req, res) => {
        try {
            const stats = await queueSystem.getQueueStats();
            res.json({ stats, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/stale-triage', requireAdminAuth, async (req, res) => {
        try {
            const staleHours = Math.max(24, Number(req.query.staleHours || 72));
            const itemLimit = Math.max(10, Math.min(200, Number(req.query.itemLimit || 100)));
            const clientLimit = Math.max(3, Math.min(30, Number(req.query.clientLimit || 12)));
            const report = await queueSystem.buildStaleApprovalTriageReport({ staleHours, itemLimit, clientLimit });
            res.json({ report, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/queues/:id/approve', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            const { action, note, source_type } = req.body || {};
            if (!itemId) {
                return res.status(400).json({ error: 'Missing queue item id' });
            }

            const normalizedAction = String(action || 'approve').toLowerCase();
            if (!['approve', 'reject'].includes(normalizedAction)) {
                return res.status(400).json({ error: 'Requires action: approve|reject' });
            }

            const sourceType = await resolveQueueSourceType(itemId, source_type);
            if (!sourceType) {
                return res.status(404).json({ error: 'Queue item tidak ditemukan atau tidak actionable lagi.' });
            }

            const result = await queueSystem.processHumanAction(itemId, normalizedAction, sourceType, note);

            let dispatch = null;
            let executor = null;
            if (normalizedAction === 'approve' && sourceType === 'strategy_action') {
                try {
                    dispatch = await queueSystem.dispatchWorkerQueue(10);
                } catch (dispatchErr) {
                    dispatch = { error: dispatchErr.message };
                }

                try {
                    const { runPendingApproved } = require('./strategy-executor');
                    executor = await runPendingApproved({ limit: 10 });
                } catch (executorErr) {
                    executor = { error: executorErr.message };
                }
            }

            res.json({ ...result, dispatch, executor, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/:id/execution-status', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            if (!itemId) {
                return res.status(400).json({ error: 'Missing queue item id' });
            }

            const row = await dbGet(
                `SELECT id, client_id, action_area, priority, risk_level,
                        status, approval_status, queue_type, delegated_worker,
                        worker_assigned_at, worker_completed_at,
                        last_run_at, dispatched_at,
                        approved_at, created_at, updated_at,
                        execution_output, last_result, failure_count, retry_count
                 FROM strategy_action_queue
                 WHERE id = ?
                 LIMIT 1`,
                [itemId]
            );

            if (!row) {
                return res.status(404).json({ error: 'Queue item not found' });
            }

            let phase = 'pending_approval';
            if (row.approval_status === 'rejected') phase = 'rejected';
            else if (row.status === 'done') phase = 'completed';
            else if (row.status === 'failed' || row.status === 'dead_letter') phase = 'failed';
            else if (row.status === 'executing' || row.status === 'running') phase = 'executing';
            else if (row.approval_status === 'approved') phase = 'approved_waiting_execution';

            res.json({
                success: true,
                item: {
                    ...row,
                    worker_started_at: row.last_run_at || row.dispatched_at || null,
                },
                execution_phase: phase,
                timestamp: new Date().toISOString(),
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // Compatibility endpoint for SPA that calls /reject directly.
    app.post('/api/admin/queues/:id/reject', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            const { note, source_type } = req.body || {};
            if (!itemId) {
                return res.status(400).json({ error: 'Missing queue item id' });
            }

            const sourceType = await resolveQueueSourceType(itemId, source_type);
            if (!sourceType) {
                return res.status(404).json({ error: 'Queue item tidak ditemukan atau tidak actionable lagi.' });
            }

            const result = await queueSystem.processHumanAction(itemId, 'reject', sourceType, note);
            res.json({ ...result, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/queues/bulk', requireAdminAuth, async (req, res) => {
        try {
            const { items, ids, action, note, reason } = req.body || {};
            // Support both { items: [{id, source_type}] } and simpler { ids: [1,2,3] } format.
            const rawItems = Array.isArray(items)
                ? items
                : (Array.isArray(ids) ? ids.map(id => ({ id: Number(id) })) : null);

            if (!Array.isArray(rawItems) || !['approve', 'reject'].includes(action)) {
                return res.status(400).json({ error: 'Requires items[] (or ids[]) and action: approve|reject' });
            }

            const failures = [];
            const effectiveItems = [];

            for (const raw of rawItems) {
                const itemId = Number(raw?.id);
                if (!itemId) {
                    failures.push({ id: raw?.id || null, ok: false, error: 'Invalid item id' });
                    continue;
                }

                const sourceType = await resolveQueueSourceType(itemId, raw?.source_type);
                if (!sourceType) {
                    failures.push({ id: itemId, ok: false, error: 'Queue item tidak ditemukan atau tidak actionable lagi.' });
                    continue;
                }

                // Guardrail: bulk approve is only allowed for LOW/MEDIUM strategy actions.
                if (action === 'approve' && sourceType === 'strategy_action') {
                    const strategyRow = await dbGet(
                        `SELECT risk_level, approval_status, status
                         FROM strategy_action_queue
                         WHERE id = ? LIMIT 1`,
                        [itemId]
                    ).catch(() => null);

                    const riskLevel = String(strategyRow?.risk_level || 'MEDIUM').toUpperCase();
                    if (riskLevel === 'HIGH') {
                        failures.push({
                            id: itemId,
                            ok: false,
                            error: 'HIGH risk item requires single approval (bulk blocked).',
                            code: 'HIGH_RISK_BULK_BLOCKED',
                        });
                        continue;
                    }
                }

                effectiveItems.push({ id: itemId, source_type: sourceType });
            }

            const bulkResults = [];
            for (const item of effectiveItems) {
                try {
                    const result = await queueSystem.processHumanAction(item.id, action, item.source_type, note || reason || '');
                    bulkResults.push({
                        id: item.id,
                        source_type: item.source_type,
                        ok: result?.success !== false,
                        ...result,
                    });
                } catch (err) {
                    bulkResults.push({
                        id: item.id,
                        source_type: item.source_type,
                        ok: false,
                        error: err.message,
                    });
                }
            }

            let dispatch = null;
            let executor = null;
            const approvedStrategyCount = bulkResults.filter(r => r.ok !== false && r.source_type === 'strategy_action').length;
            if (action === 'approve' && approvedStrategyCount > 0) {
                try {
                    dispatch = await queueSystem.dispatchWorkerQueue(Math.max(10, approvedStrategyCount));
                } catch (dispatchErr) {
                    dispatch = { error: dispatchErr.message };
                }

                try {
                    const { runPendingApproved } = require('./strategy-executor');
                    executor = await runPendingApproved({ limit: Math.max(10, approvedStrategyCount) });
                } catch (executorErr) {
                    executor = { error: executorErr.message };
                }
            }

            const results = [...bulkResults, ...failures];
            const success = results.filter(r => r.ok !== false).length;
            const failed = results.length - success;
            const blockedHighRisk = failures.filter(f => f.code === 'HIGH_RISK_BULK_BLOCKED').length;

            res.json({
                ok: true,
                success,
                failed,
                blockedHighRisk,
                total: results.length,
                results,
                dispatch,
                executor,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Keyword Intelligence queue
    app.get('/api/admin/queues/keyword-intelligence', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(Number(req.query.limit) || 100, 500);
            const items = await dbAll(
                `SELECT k.id, k.client_id, c.nama AS client_name, k.keyword_text, k.match_type,
                        k.category, k.priority, k.reason, k.status, k.approval_status,
                        k.approved_at, k.approved_by, k.created_at,
                        CAST((julianday('now') - julianday(k.created_at)) * 24 AS INTEGER) AS age_hours,
                        'keyword_intelligence' AS source_type
                 FROM keyword_intelligence k
                 LEFT JOIN clients c ON c.client_id = k.client_id
                 WHERE k.approval_status = 'pending'
                 ORDER BY CASE k.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                          k.created_at ASC
                 LIMIT ?`,
                [limit]
            );
            const stats = await dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN priority = 'critical' THEN 1 ELSE 0 END) AS critical,
                        SUM(CASE WHEN datetime(created_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
                        SUM(CASE WHEN datetime(created_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
                 FROM keyword_intelligence WHERE approval_status = 'pending'`
            );
            res.json({ items: items || [], stats: stats || {}, queue: 'keyword_intelligence', timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Ads Approval Requests queue
    app.get('/api/admin/queues/ads-approvals', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(Number(req.query.limit) || 100, 500);
            const items = await dbAll(
                `SELECT a.id, a.client_id, a.client_name, a.domain, a.type, a.action,
                        a.reason, a.priority, a.expected_impact, a.status, a.created_at,
                        a.approved_at, a.approved_by, a.executed_at, a.execution_result,
                        CAST((julianday('now') - julianday(a.created_at)) * 24 AS INTEGER) AS age_hours,
                        'ads_approval' AS source_type
                 FROM ads_approval_requests a
                 WHERE a.status = 'pending'
                 ORDER BY CASE a.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                          a.created_at ASC
                 LIMIT ?`,
                [limit]
            );
            const stats = await dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN priority = 'critical' THEN 1 ELSE 0 END) AS critical,
                        SUM(CASE WHEN datetime(created_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
                        SUM(CASE WHEN datetime(created_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
                 FROM ads_approval_requests WHERE status = 'pending'`
            );
            res.json({ items: items || [], stats: stats || {}, queue: 'ads_approval', timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Pending Negative Keywords queue (dedicated endpoint)
    app.get('/api/admin/queues/negative-keywords', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(Number(req.query.limit) || 100, 500);
            const items = await dbAll(
                `SELECT n.id, n.client_id, c.nama AS client_name, n.search_term, n.search_term AS negative_type,
                        n.clicks, n.spend, n.reason, n.status, n.requested_at AS created_at,
                        n.approved_at, n.campaign_id, n.campaign_name, n.risk_level, n.risk_reason,
                        CAST((julianday('now') - julianday(n.requested_at)) * 24 AS INTEGER) AS age_hours,
                        'negative_keyword' AS source_type
                 FROM negative_keyword_approval_queue n
                 LEFT JOIN clients c ON c.client_id = n.client_id
                 WHERE n.status = 'pending'
                 ORDER BY n.spend DESC, n.requested_at ASC
                 LIMIT ?`,
                [limit]
            );
            const stats = await dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN datetime(requested_at) < datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale24h,
                        SUM(CASE WHEN datetime(requested_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS stale72h
                 FROM negative_keyword_approval_queue WHERE status = 'pending'`
            );
            res.json({ items: items || [], stats: stats || {}, queue: 'negative_keyword', timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/queues/promote/:id', requireAdminAuth, async (req, res) => {
        try {
            const r = await queueSystem.promoteToBrain(Number(req.params.id));
            res.json({ success: true, changes: r.changes, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/queues/dispatch', requireAdminAuth, async (req, res) => {
        try {
            const result = await queueSystem.dispatchWorkerQueue(Number(req.body?.maxBatch) || 10);
            res.json({ ...result, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/queues/process', requireAdminAuth, async (req, res) => {
        try {
            const result = await queueSystem.processQueues();
            res.json({ ...result, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/ads-profile/:clientRef', requireAdminAuth, async (req, res) => {
        try {
            const clientRef = String(req.params.clientRef || '').trim();
            if (!clientRef) {
                return res.status(400).json({ error: 'Missing clientRef' });
            }

            if (!db) {
                return res.status(500).json({ error: 'DB not initialized' });
            }

            await ensureClientAdsProfileTable(db);
            const profile = await showClientAdsProfile(db, clientRef);
            res.json({ ok: true, profile, timestamp: new Date().toISOString() });
        } catch (e) {
            const status = /not found/i.test(String(e.message || '')) ? 404 : 500;
            res.status(status).json({ error: e.message });
        }
    });

    app.post('/api/admin/ads-profile/:clientRef', requireAdminAuth, async (req, res) => {
        try {
            const clientRef = String(req.params.clientRef || '').trim();
            if (!clientRef) {
                return res.status(400).json({ error: 'Missing clientRef' });
            }

            if (!db) {
                return res.status(500).json({ error: 'DB not initialized' });
            }

            await ensureClientAdsProfileTable(db);
            const profile = await upsertClientAdsProfile(db, clientRef, req.body || {});
            res.json({ ok: true, profile, timestamp: new Date().toISOString() });
        } catch (e) {
            const status = /not found/i.test(String(e.message || '')) ? 404 : 500;
            res.status(status).json({ error: e.message });
        }
    });

    // ─── 2.10 Learning: Monthly scoring history ──────────────────────────────────
    app.get('/api/admin/learning/monthly', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const limit = Math.min(Number(req.query.limit) || 30, 100);

            let scoreSql = `SELECT id, client_id, run_id, scores_json, duration_ms, run_at
                            FROM scoring_runs`;
            const scoreParams = [];
            if (clientId) {
                scoreSql += ` WHERE client_id = ?`;
                scoreParams.push(clientId);
            }
            scoreSql += ` ORDER BY run_at DESC LIMIT ?`;
            scoreParams.push(limit);

            const scores = await dbAll(scoreSql, scoreParams);
            const items = scores.map(r => ({
                ...r,
                scores: parseJsonSafe(r.scores_json, {}),
                scores_json: undefined,
            }));

            let learnSql = `SELECT id, client_id, status, progress, current_step,
                                   result_summary, triggered_by, started_at, completed_at
                            FROM ai_learning_jobs`;
            const learnParams = [];
            if (clientId) {
                learnSql += ` WHERE client_id = ?`;
                learnParams.push(clientId);
            }
            learnSql += ` ORDER BY created_at DESC LIMIT ?`;
            learnParams.push(limit);

            const jobs = await dbAll(learnSql, learnParams).catch(() => []);

            res.json({ scoringRuns: items, learningJobs: jobs, timestamp: new Date().toISOString() });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 2.11 Learning: Patterns & Deep Insights ─────────────────────────────────
    app.get('/api/admin/learning/patterns', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            let sql = `SELECT client_id, insight_data, updated_at FROM client_deep_insights`;
            const params = [];
            if (clientId) {
                sql += ` WHERE client_id = ?`;
                params.push(clientId);
            }
            sql += ` ORDER BY updated_at DESC LIMIT 50`;

            const rows = await dbAll(sql, params);
            const items = rows.map(r => ({
                clientId: r.client_id,
                insights: parseJsonSafe(r.insight_data, {}),
                updatedAt: r.updated_at,
            }));

            const patternSql = `SELECT action_area, division, COUNT(*) as count,
                                       AVG(metric_delta_pct) as avg_delta,
                                       SUM(CASE WHEN metric_status = 'improved' THEN 1 ELSE 0 END) as wins
                                FROM strategy_action_queue
                                WHERE metric_status IS NOT NULL${clientId ? ' AND client_id = ?' : ''}
                                GROUP BY action_area, division
                                ORDER BY wins DESC, avg_delta DESC
                                LIMIT 20`;
            const patterns = await dbAll(patternSql, clientId ? [clientId] : []).catch(() => []);

            // playbookPatterns: global playbook_bank entries for learning.js pattern cards
            const playbookRows = await dbAll(`
                SELECT id, name, industry, geography, success_rate,
                       times_applied, status, created_at, updated_at,
                       winning_patterns_json, failed_patterns_json
                FROM playbook_bank
                WHERE status = 'active'
                ORDER BY success_rate DESC, updated_at DESC
            `).catch(() => []);
            const playbookPatterns = playbookRows.map(r => {
                const winning = parseJsonSafe(r.winning_patterns_json, []);
                const failed  = parseJsonSafe(r.failed_patterns_json,  []);
                const allP = [...winning, ...failed];
                const avgConf = allP.length > 0
                    ? Math.round(allP.reduce((s, p) => {
                        const c = p.confidence || 0;
                        return s + (c > 1 ? c : c * 100); // normalize: fraction (0-1) → pct, or already pct (0-100)
                    }, 0) / allP.length)
                    : 0;
                const sr = r.success_rate || 0;
                return {
                    id: r.id,
                    name: r.name,
                    industry: r.industry,
                    geography: r.geography,
                    success_rate: Math.round(sr * 100),
                    times_applied: r.times_applied,
                    status: sr >= 0.7 ? 'winning' : sr > 0.3 ? 'learning' : 'failed',
                    total_patterns: allP.length,
                    avg_confidence: avgConf,
                    winning_count: winning.length,
                    failed_count: failed.length,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                };
            });

            res.json({ items, patterns, playbookPatterns, source: 'combined', timestamp: new Date().toISOString() });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 2.12 Dashboard Overview (aggregate of everything) ───────────────────────
    app.get('/api/admin/dashboard/overview', requireAdminAuth, async (_req, res) => {
        try {
            const [clientCount, activeWorkers, pendingActions, openEvents, recentScores, spend30d] = await Promise.all([
                dbGet('SELECT COUNT(*) AS c FROM clients WHERE status = ?', ['active']).catch(() => ({ c: 0 })),
                dbGet(`SELECT COUNT(*) AS c FROM worker_status WHERE status NOT LIKE '%error%'`).catch(() => ({ c: 0 })),
                dbGet(`SELECT COUNT(*) AS c FROM strategy_action_queue WHERE approval_status = 'pending'`).catch(() => ({ c: 0 })),
                dbGet(`SELECT COUNT(*) AS c FROM system_events WHERE status = 'open'`).catch(() => ({ c: 0 })),
                dbGet(`SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, created_at
                       FROM division_scores ORDER BY created_at DESC LIMIT 1`).catch(() => null),
                dbGet(`SELECT COALESCE(SUM(spend),0) AS total_spend, COALESCE(SUM(conversions),0) AS total_conv,
                              COALESCE(SUM(clicks),0) AS total_clicks, COALESCE(SUM(impressions),0) AS total_impressions
                       FROM ads_snapshots WHERE timestamp >= datetime('now','-30 day')`).catch(() => ({})),
            ]);

            const s = recentScores || {};
            res.json({
                clients: { active: clientCount?.c || 0 },
                workers: { healthy: activeWorkers?.c || 0 },
                queues: {
                    brain: pendingActions?.c || 0,
                    human: openEvents?.c || 0,
                },
                divisionScores: {
                    seo: Number(s.seo_score || 0),
                    googleAds: Number(s.google_ads_score || 0),
                    metaAds: Number(s.meta_ads_score || 0),
                    analytics: Number(s.analytics_score || 0),
                    bi: Number(s.bi_score || 0),
                    lastUpdated: s.created_at || null,
                },
                spend30d: {
                    total: Number(spend30d?.total_spend || 0),
                    conversions: Number(spend30d?.total_conv || 0),
                    clicks: Number(spend30d?.total_clicks || 0),
                    impressions: Number(spend30d?.total_impressions || 0),
                },
                timestamp: new Date().toISOString(),
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Workers Status ────────────────────────────────────────────────────────────
    app.get('/api/admin/workers', requireAdminAuth, async (req, res) => {
        try {
            const { division, status: statusFilter } = req.query;
            const limit = Math.min(Number(req.query.limit) || 100, 500);

            let sql = `SELECT * FROM worker_status`;
            const params = [];
            const conditions = [];

            if (division) {
                conditions.push('key LIKE ?');
                params.push(`%${division}%`);
            }
            if (statusFilter) {
                conditions.push('status = ?');
                params.push(statusFilter);
            }

            if (conditions.length > 0) {
                sql += ' WHERE ' + conditions.join(' AND ');
            }
            sql += ' ORDER BY last_run DESC LIMIT ?';
            params.push(limit);

            const workers = await dbAll(sql, params);

            // Enrich each worker with live cron gateway state (best-effort, non-blocking on failure).
            // jobs.json on disk is often stale (state is held in-memory by the OpenClaw daemon),
            // so we prefer the live `openclaw cron list --all --json` command which carries the
            // current state.consecutiveErrors / lastStatus. Fall back to jobs.json if exec fails.
            let cronByName = {};
            try {
                const { execSync } = require('child_process');
                const liveRaw = execSync(
                    `openclaw cron list --all --json 2>/dev/null || cat /root/.openclaw/cron/jobs.json`,
                    { encoding: 'utf8', timeout: 6000 }
                );
                const livePayload = JSON.parse(liveRaw);
                const jobs = Array.isArray(livePayload?.jobs) ? livePayload.jobs : [];
                for (const job of jobs) {
                    if (job && job.name) cronByName[job.name] = job;
                }
            } catch (cronErr) {
                // best-effort: if both live and file sources fail, just skip enrichment
            }

            const enriched = workers.map((w) => {
                const name = w.worker_name || w.workerName;
                const cron = name ? cronByName[name] : null;
                return {
                    ...w,
                    cron_enabled: cron ? Boolean(cron.enabled) : null,
                    cron_consecutive_errors: cron?.state?.consecutiveErrors ?? null,
                    cron_last_status: cron?.state?.lastStatus ?? null,
                    cron_last_run_at_ms: cron?.state?.lastRunAtMs ?? null,
                    cron_next_run_at_ms: cron?.state?.nextRunAtMs ?? null,
                };
            });

            // Get summary stats
            const summary = await dbAll(`
                SELECT status, COUNT(*) as count
                FROM worker_status
                GROUP BY status
            `).catch(() => []);

            const stats = {};
            summary.forEach(s => {
                stats[s.status] = s.count;
            });

            res.json({
                items: enriched,
                stats,
                total: enriched.length,
                timestamp: new Date().toISOString(),
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── 11.12 Supervision Dashboard ─────────────────────────────────────────────
    app.get('/api/admin/supervision', requireAdminAuth, async (_req, res) => {
        try {
            const { getSupervisionStatus, ensureSupervisionTables } = require('./supervision-layer');
            await ensureSupervisionTables();
            const status = await getSupervisionStatus();
            res.json(status);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // Reset circuit breaker via API
    app.post('/api/admin/supervision/reset/:worker', requireAdminAuth, async (req, res) => {
        try {
            const { resetCircuitBreaker, ensureSupervisionTables } = require('./supervision-layer');
            await ensureSupervisionTables();
            const result = await resetCircuitBreaker(req.params.worker);
            res.json(result);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // ─── P5: STRATEGY & LEARNING PAGES ───────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════════

    // ─── 5A.1 Division Scores with trends & per-client filter ────────────────
    app.get('/api/admin/division-scores', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const days = Math.min(Number(req.query.days) || 90, 365);

            // Latest scores per client
            let latestSql, latestParams;
            if (clientId) {
                latestSql = `SELECT d.*, c.nama as client_name FROM division_scores d
                             LEFT JOIN clients c ON d.client_id = c.client_id
                             WHERE d.client_id = ? ORDER BY d.created_at DESC LIMIT 1`;
                latestParams = [clientId];
            } else {
                // Aggregate: avg across all clients from latest score per client
                latestSql = `SELECT AVG(seo_score) as seo_score, AVG(google_ads_score) as google_ads_score,
                                    AVG(meta_ads_score) as meta_ads_score, AVG(analytics_score) as analytics_score,
                                    AVG(bi_score) as bi_score, AVG(overall_score) as overall_score,
                                    MAX(created_at) as created_at
                             FROM (
                               SELECT d.* FROM division_scores d
                               INNER JOIN (SELECT client_id, MAX(id) as max_id FROM division_scores GROUP BY client_id) latest
                               ON d.id = latest.max_id
                             )`;
                latestParams = [];
            }
            const latest = await dbGet(latestSql, latestParams) || {};

            // Historical for trend chart (per-week aggregation)
            let trendSql, trendParams;
            if (clientId) {
                trendSql = `SELECT strftime('%Y-%W', created_at) as week,
                                   AVG(seo_score) as seo, AVG(google_ads_score) as googleAds,
                                   AVG(meta_ads_score) as metaAds, AVG(analytics_score) as analytics,
                                   AVG(bi_score) as bi, AVG(overall_score) as overall,
                                   MAX(created_at) as date
                            FROM division_scores
                            WHERE client_id = ? AND created_at >= datetime('now', '-' || ? || ' day')
                            GROUP BY week ORDER BY week`;
                trendParams = [clientId, days];
            } else {
                trendSql = `SELECT strftime('%Y-%W', created_at) as week,
                                   AVG(seo_score) as seo, AVG(google_ads_score) as googleAds,
                                   AVG(meta_ads_score) as metaAds, AVG(analytics_score) as analytics,
                                   AVG(bi_score) as bi, AVG(overall_score) as overall,
                                   MAX(created_at) as date
                            FROM division_scores
                            WHERE created_at >= datetime('now', '-' || ? || ' day')
                            GROUP BY week ORDER BY week`;
                trendParams = [days];
            }
            const trends = await dbAll(trendSql, trendParams).catch(() => []);

            // Per-client breakdown
            const perClient = await dbAll(`
                SELECT d.client_id, c.nama as client_name,
                       d.seo_score, d.google_ads_score, d.meta_ads_score,
                       d.analytics_score, d.bi_score, d.overall_score, d.created_at
                FROM division_scores d
                INNER JOIN (SELECT client_id, MAX(id) as max_id FROM division_scores GROUP BY client_id) latest
                ON d.id = latest.max_id
                LEFT JOIN clients c ON d.client_id = c.client_id
                ORDER BY d.overall_score DESC
            `).catch(() => []);

            // Client list for filter dropdown
            const clients = await dbAll(`SELECT client_id, nama FROM clients WHERE status = 'active' ORDER BY nama`).catch(() => []);

            res.json({
                scores: {
                    seo: Math.round(Number(latest.seo_score || 0)),
                    googleAds: Math.round(Number(latest.google_ads_score || 0)),
                    metaAds: Math.round(Number(latest.meta_ads_score || 0)),
                    analytics: Math.round(Number(latest.analytics_score || 0)),
                    bi: Math.round(Number(latest.bi_score || 0)),
                    overall: Math.round(Number(latest.overall_score || 0)),
                },
                trends: trends.map(t => ({
                    week: t.week, date: t.date,
                    seo: Math.round(Number(t.seo || 0)), googleAds: Math.round(Number(t.googleAds || 0)),
                    metaAds: Math.round(Number(t.metaAds || 0)), analytics: Math.round(Number(t.analytics || 0)),
                    bi: Math.round(Number(t.bi || 0)), overall: Math.round(Number(t.overall || 0)),
                })),
                perClient,
                clients,
                lastUpdated: latest.created_at || null,
                timestamp: new Date().toISOString(),
                // History for strategy trend chart (per-division, monthly)
                history: trends.map(t => [
                    { date: t.date || t.week,  division: 'SEO',       score: Math.round(Number(t.seo||0)) },
                    { date: t.date || t.week,  division: 'Ads',       score: Math.round(Number(t.googleAds||0)) },
                    { date: t.date || t.week,  division: 'Meta',      score: Math.round(Number(t.metaAds||0)) },
                    { date: t.date || t.week,  division: 'Analytics', score: Math.round(Number(t.analytics||0)) },
                    { date: t.date || t.week,  division: 'Strategy',  score: Math.round(Number(t.bi||0)) },
                ]).flat().filter(h => h.score > 0),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── 5B.1 Strategy History Enhanced (monthly timeline + winning) ─────────
    app.get('/api/admin/strategy/timeline', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const limit = Math.min(Number(req.query.limit) || 100, 500);

            let sql = `SELECT id, client_id, report_type, executive_summary, confidence_score,
                              status, created_at, recommendations_json, metrics_json
                       FROM client_strategy_snapshots`;
            const params = [];
            if (clientId) { sql += ` WHERE client_id = ?`; params.push(clientId); }
            sql += ` ORDER BY created_at DESC LIMIT ?`;
            params.push(limit);

            const rows = await dbAll(sql, params);
            const items = rows.map(r => ({
                id: r.id, clientId: r.client_id, reportType: r.report_type,
                summary: r.executive_summary, confidence: r.confidence_score,
                status: r.status, createdAt: r.created_at,
                recommendations: parseJsonSafe(r.recommendations_json, {}),
                metrics: parseJsonSafe(r.metrics_json, {}),
            }));

            // Group by month
            const byMonth = {};
            for (const item of items) {
                const key = item.createdAt ? item.createdAt.substring(0, 7) : 'unknown';
                if (!byMonth[key]) byMonth[key] = [];
                byMonth[key].push(item);
            }

            // Find "winning" strategies — highest confidence in each month
            const winning = [];
            for (const [month, strats] of Object.entries(byMonth)) {
                const best = strats.reduce((a, b) => (b.confidence || 0) > (a.confidence || 0) ? b : a, strats[0]);
                if (best && best.confidence >= 0.7) winning.push({ month, ...best });
            }

            // Client names
            const clientNames = {};
            const clientIds = [...new Set(items.map(i => i.clientId))];
            for (const cid of clientIds) {
                const c = await dbGet('SELECT nama FROM clients WHERE client_id = ?', [cid]);
                clientNames[cid] = c?.nama || cid;
            }

            // Client list for filter
            const clients = await dbAll(`SELECT client_id, nama FROM clients WHERE status = 'active' ORDER BY nama`).catch(() => []);

            res.json({
                items: items.map(i => ({ ...i, clientName: clientNames[i.clientId] || i.clientId })),
                byMonth,
                winning: winning.map(w => ({ ...w, clientName: clientNames[w.clientId] || w.clientId })),
                clients,
                total: items.length,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── 5B.2 Strategy Compare ───────────────────────────────────────────────
    app.get('/api/admin/strategy/compare', requireAdminAuth, async (req, res) => {
        try {
            const id1 = Number(req.query.id1);
            const id2 = Number(req.query.id2);
            if (!id1 || !id2) return res.status(400).json({ error: 'Requires id1 and id2' });

            const [s1, s2] = await Promise.all([
                dbGet(`SELECT s.*, c.nama as client_name FROM client_strategy_snapshots s
                       LEFT JOIN clients c ON s.client_id = c.client_id WHERE s.id = ?`, [id1]),
                dbGet(`SELECT s.*, c.nama as client_name FROM client_strategy_snapshots s
                       LEFT JOIN clients c ON s.client_id = c.client_id WHERE s.id = ?`, [id2]),
            ]);
            if (!s1 || !s2) return res.status(404).json({ error: 'Snapshot not found' });

            const format = s => ({
                id: s.id, clientId: s.client_id, clientName: s.client_name,
                reportType: s.report_type, summary: s.executive_summary,
                confidence: s.confidence_score, status: s.status, createdAt: s.created_at,
                recommendations: parseJsonSafe(s.recommendations_json, {}),
                metrics: parseJsonSafe(s.metrics_json, {}),
            });

            res.json({ snapshot1: format(s1), snapshot2: format(s2), timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── 5C.1 Auto-generate Playbook from client data ───────────────────────
    app.post('/api/admin/playbooks/generate', requireAdminAuth, async (req, res) => {
        try {
            const { niche, client_id } = req.body || {};
            const nicheName = String(niche || 'general').replace(/[^a-zA-Z0-9_-]/g, '');

            // Gather winning strategies for this niche/client
            let strategies = [];
            if (client_id) {
                strategies = await dbAll(`
                    SELECT recommendations_json, metrics_json, confidence_score, executive_summary, created_at
                    FROM client_strategy_snapshots WHERE client_id = ? AND confidence_score >= 0.6
                    ORDER BY confidence_score DESC LIMIT 20
                `, [client_id]);
            } else {
                strategies = await dbAll(`
                    SELECT recommendations_json, metrics_json, confidence_score, executive_summary, created_at
                    FROM client_strategy_snapshots WHERE confidence_score >= 0.6
                    ORDER BY confidence_score DESC LIMIT 50
                `);
            }

            // Extract all recommendations
            const allRecs = {};
            let totalStrats = 0;
            for (const s of strategies) {
                const recs = parseJsonSafe(s.recommendations_json, {});
                if (Array.isArray(recs)) {
                    // Flat array of recommendations
                    if (!allRecs['general']) allRecs['general'] = [];
                    allRecs['general'].push(...recs.filter(r => typeof r === 'string'));
                    totalStrats += recs.length;
                } else if (recs && typeof recs === 'object') {
                    for (const [channel, items] of Object.entries(recs)) {
                        if (!allRecs[channel]) allRecs[channel] = [];
                        const arr = Array.isArray(items) ? items.filter(r => typeof r === 'string') : [];
                        allRecs[channel].push(...arr);
                        totalStrats += arr.length;
                    }
                }
            }

            // Build playbook
            const playbook = {
                title: `${nicheName.charAt(0).toUpperCase() + nicheName.slice(1)} Playbook — Auto-Generated`,
                niche: nicheName,
                clientCount: client_id ? 1 : strategies.length,
                winRate: strategies.length > 0 ? Math.round((strategies.filter(s => s.confidence_score >= 0.7).length / strategies.length) * 100) : 0,
                updatedAt: new Date().toISOString(),
                generatedFrom: { totalSnapshots: strategies.length, totalStrategies: totalStrats },
                strategies: Object.entries(allRecs).map(([channel, recs]) => ({
                    name: channel.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
                    channel,
                    recommendations: [...new Set(recs)].slice(0, 10),
                    count: recs.length,
                    priority: recs.length >= 10 ? 'high' : recs.length >= 5 ? 'medium' : 'low',
                })),
            };

            // Save to disk
            if (!fs.existsSync(PLAYBOOKS_DIR)) fs.mkdirSync(PLAYBOOKS_DIR, { recursive: true });
            const filePath = path.join(PLAYBOOKS_DIR, `${nicheName}.json`);
            fs.writeFileSync(filePath, JSON.stringify(playbook, null, 2), 'utf8');

            res.json({ success: true, playbook, filePath: `memory/playbooks/${nicheName}.json`, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── 5D.1 Learning Confidence Scores Timeline ────────────────────────────
    app.get('/api/admin/learning/confidence', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const limit = Math.min(Number(req.query.limit) || 50, 200);

            let sql = `SELECT s.id, s.client_id, c.nama as client_name, s.report_type,
                              s.confidence_score, s.status, s.created_at
                       FROM client_strategy_snapshots s
                       LEFT JOIN clients c ON s.client_id = c.client_id
                       WHERE s.confidence_score IS NOT NULL`;
            const params = [];
            if (clientId) { sql += ` AND s.client_id = ?`; params.push(clientId); }
            sql += ` ORDER BY s.created_at DESC LIMIT ?`;
            params.push(limit);

            const rows = await dbAll(sql, params);

            // Avg confidence over time (by week)
            let trendSql = `SELECT strftime('%Y-%W', created_at) as week,
                                   AVG(confidence_score) as avg_confidence,
                                   COUNT(*) as count,
                                   MAX(created_at) as date
                            FROM client_strategy_snapshots
                            WHERE confidence_score IS NOT NULL`;
            const trendParams = [];
            if (clientId) { trendSql += ` AND client_id = ?`; trendParams.push(clientId); }
            trendSql += ` GROUP BY week ORDER BY week`;
            const trends = await dbAll(trendSql, trendParams).catch(() => []);

            const latestDivisionScores = await dbGet(
                `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, created_at
                 FROM division_scores
                 ${clientId ? 'WHERE client_id = ?' : ''}
                 ORDER BY created_at DESC
                 LIMIT 1`,
                clientId ? [clientId] : []
            ).catch(() => null);

            const confidence = [
                { division: 'seo', score: Math.round(Number(latestDivisionScores?.seo_score || 0)) },
                { division: 'google_ads', score: Math.round(Number(latestDivisionScores?.google_ads_score || 0)) },
                { division: 'meta_ads', score: Math.round(Number(latestDivisionScores?.meta_ads_score || 0)) },
                { division: 'analytics', score: Math.round(Number(latestDivisionScores?.analytics_score || 0)) },
                { division: 'bi', score: Math.round(Number(latestDivisionScores?.bi_score || 0)) },
            ];

            res.json({
                items: rows,
                trends: trends.map(t => ({ week: t.week, date: t.date, avgConfidence: Number((t.avg_confidence || 0).toFixed(2)), count: t.count })),
                confidence,
                avgOverall: rows.length > 0 ? Number((rows.reduce((s, r) => s + (r.confidence_score || 0), 0) / rows.length).toFixed(2)) : 0,
                latest_run: rows[0]?.created_at || latestDivisionScores?.created_at || null,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── 5D.2 Trigger AI Learning for a client ──────────────────────────────
    app.post('/api/admin/learning/trigger/:clientId', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const client = await dbGet('SELECT nama FROM clients WHERE client_id = ?', [clientId]);
            if (!client) return res.status(404).json({ error: 'Client not found' });

            // Try to load learning engine
            let engine;
            try { engine = require('./middleware/ai-learning-engine'); } catch (_) {}

            if (engine && typeof engine.runClientAILearning === 'function') {
                // Run async — don't block
                engine.runClientAILearning(clientId, 'manual-admin').catch(e => console.error('[P5] Learning trigger error:', e.message));
                res.json({ success: true, message: `Learning triggered for ${client.nama}`, clientId, timestamp: new Date().toISOString() });
            } else {
                res.status(501).json({ error: 'AI Learning Engine not available' });
            }
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // ─── P8: COMPETITOR & MARKET INTELLIGENCE ────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════════
    const compIntel = require('./competitor-intelligence');
    compIntel.ensureCompetitorSchema().catch(e => console.warn('[P8] Schema init:', e.message));

    // 8.3: Competitor overview per client
    app.get('/api/admin/competitors/:clientId', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const client = await dbGet('SELECT nama, domain FROM clients WHERE client_id = ?', [clientId]);
            const competitors = await compIntel.getCompetitorOverview(clientId);

            res.json({ clientId, clientName: client?.nama, domain: client?.domain, competitors, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // 8.3: Competitor trends (time series for charts)
    app.get('/api/admin/competitors/:clientId/trends', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId);
            const domain = String(req.query.domain || '');
            const days = Math.min(Number(req.query.days) || 30, 365);
            if (!domain) return res.status(400).json({ error: 'Requires ?domain= parameter' });

            const trends = await compIntel.getCompetitorTrends(clientId, domain, days);
            res.json({ clientId, domain, trends, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // 8.5: Competitive alerts
    app.get('/api/admin/competitive-alerts', requireAdminAuth, async (req, res) => {
        try {
            const data = await compIntel.getCompetitiveAlerts(req.query.client_id || null, {
                limit: req.query.limit, unread_only: req.query.unread_only
            });
            res.json({ ...data, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Mark alert read
    app.post('/api/admin/competitive-alerts/:id/read', requireAdminAuth, async (req, res) => {
        try {
            await compIntel.markAlertRead(Number(req.params.id));
            res.json({ success: true, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Mark all alerts read
    app.post('/api/admin/competitive-alerts/read-all', requireAdminAuth, async (req, res) => {
        try {
            await compIntel.markAllAlertsRead(req.body?.client_id || null);
            res.json({ success: true, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // 8.4: Niche benchmarks
    app.get('/api/admin/niche-benchmarks', requireAdminAuth, async (req, res) => {
        try {
            const benchmarks = await compIntel.getNicheBenchmarks(req.query.niche || null);
            res.json({ benchmarks, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // 8.4: Niche comparison for a specific client
    app.get('/api/admin/niche-comparison/:clientId', requireAdminAuth, async (req, res) => {
        try {
            const data = await compIntel.getNicheComparison(String(req.params.clientId));
            res.json({ ...data, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Add competitor
    app.post('/api/admin/competitors/:clientId/add', requireAdminAuth, async (req, res) => {
        try {
            const { domain, name, notes } = req.body || {};
            if (!domain) return res.status(400).json({ error: 'Requires domain' });
            await compIntel.addCompetitor(String(req.params.clientId), domain, name, notes);
            res.json({ success: true, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Remove competitor
    app.post('/api/admin/competitors/:clientId/remove', requireAdminAuth, async (req, res) => {
        try {
            const { domain } = req.body || {};
            if (!domain) return res.status(400).json({ error: 'Requires domain' });
            await compIntel.removeCompetitor(String(req.params.clientId), domain);
            res.json({ success: true, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Run competitor intelligence manually
    app.post('/api/admin/competitor-intelligence/run', requireAdminAuth, async (req, res) => {
        try {
            const result = await compIntel.runCompetitorIntelligence();
            res.json({ ...result, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // ─── AI LEARNING ROUTES ───────────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════════

    // GET /api/admin/ai-learning/result/:jobId - Get AI learning job result
    app.get('/api/admin/ai-learning/result/:jobId', requireAdminAuth, async (req, res) => {
        try {
            const jobId = String(req.params.jobId || '').trim();
            if (!jobId) return res.status(400).json({ error: 'Missing jobId' });

            const job = await dbGet(
                `SELECT id, client_id, status, progress, current_step, result_summary,
                        result_data_json, error_message, triggered_by, started_at,
                        completed_at, created_at, updated_at
                 FROM ai_learning_jobs
                 WHERE id = ? OR job_id = ?
                 LIMIT 1`,
                [jobId, jobId]
            );

            if (!job) {
                return res.status(404).json({ error: 'AI learning job not found' });
            }

            res.json({
                success: true,
                job: {
                    ...job,
                    resultData: parseJsonSafe(job.result_data_json, null),
                    result_data_json: undefined,
                },
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // POST /api/admin/ai-learning/action/:action - Trigger AI learning action (pause/resume/trigger)
    app.post('/api/admin/ai-learning/action/:action', requireAdminAuth, async (req, res) => {
        try {
            const action = String(req.params.action || '').toLowerCase();
            const { client_id, job_id } = req.body || {};

            if (!['pause', 'resume', 'trigger'].includes(action)) {
                return res.status(400).json({ error: 'Invalid action. Use: pause, resume, trigger' });
            }

            let result = { success: false };

            if (action === 'trigger') {
                if (!client_id) {
                    return res.status(400).json({ error: 'Missing client_id for trigger action' });
                }
                const client = await dbGet('SELECT nama FROM clients WHERE client_id = ?', [client_id]);
                if (!client) return res.status(404).json({ error: 'Client not found' });

                let engine;
                try { engine = require('./middleware/ai-learning-engine'); } catch (_) {}

                if (engine && typeof engine.runClientAILearning === 'function') {
                    engine.runClientAILearning(client_id, 'manual-admin').catch(e => console.error('[AI Learning] Trigger error:', e.message));
                    result = { success: true, message: `AI learning triggered for ${client.nama}`, clientId: client_id };
                } else {
                    return res.status(501).json({ error: 'AI Learning Engine not available' });
                }
            } else if (action === 'pause' || action === 'resume') {
                const targetId = job_id || null;
                if (targetId) {
                    const updateResult = await db.run(
                        `UPDATE ai_learning_jobs SET status = ?, updated_at = ? WHERE id = ? OR job_id = ?`,
                        [action === 'pause' ? 'paused' : 'running', new Date().toISOString(), targetId, targetId]
                    );
                    result = { success: true, action, jobId: targetId, changes: updateResult?.changes || 0 };
                } else {
                    const updateResult = await db.run(
                        `UPDATE ai_learning_jobs SET status = ?, updated_at = ? WHERE status NOT IN ('completed', 'failed')`,
                        [action === 'pause' ? 'paused' : 'running', new Date().toISOString()]
                    );
                    result = { success: true, action, changes: updateResult?.changes || 0 };
                }
            }

            res.json({ ...result, action, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // ─── AI RESEARCH ROUTES ───────────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════════

    // GET /api/admin/ai-research - List all AI research
    app.get('/api/admin/ai-research', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const limit = Math.min(Number(req.query.limit) || 50, 200);
            const offset = Number(req.query.offset) || 0;

            let sql = `SELECT id, client_id, research_type, summary, status,
                              recommendations, data, created_at, updated_at
                       FROM ai_research`;
            const params = [];
            if (clientId) {
                sql += ` WHERE client_id = ?`;
                params.push(clientId);
            }
            sql += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
            params.push(limit, offset);

            const rows = await dbAll(sql, params);
            const total = await dbGet(
                `SELECT COUNT(*) AS c FROM ai_research${clientId ? ' WHERE client_id = ?' : ''}`,
                clientId ? [clientId] : []
            );

            const items = rows.map(r => ({
                ...r,
                recommendations: parseJsonSafe(r.recommendations_json, []),
                data: parseJsonSafe(r.data_json, null),
                recommendations_json: undefined,
                data_json: undefined,
            }));

            res.json({ items, total: total?.c || 0, limit, offset, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // GET /api/admin/ai-research/:clientId - Get client AI research
    app.get('/api/admin/ai-research/:clientId', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const client = await dbGet('SELECT nama, domain FROM clients WHERE client_id = ?', [clientId]);
            if (!client) return res.status(404).json({ error: 'Client not found' });

            const rows = await dbAll(
                `SELECT id, research_type, summary, status, recommendations,
                        data, created_at, updated_at
                 FROM ai_research
                 WHERE client_id = ?
                 ORDER BY created_at DESC
                 LIMIT 50`,
                [clientId]
            );

            const items = rows.map(r => ({
                ...r,
                recommendations: parseJsonSafe(r.recommendations, []),
                data: parseJsonSafe(r.data, null),
            }));

            res.json({
                clientId,
                clientName: client.nama,
                items,
                total: items.length,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // POST /api/admin/ai-research/:clientId/refresh - Refresh AI research
    app.post('/api/admin/ai-research/:clientId/refresh', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const client = await dbGet('SELECT nama FROM clients WHERE client_id = ?', [clientId]);
            if (!client) return res.status(404).json({ error: 'Client not found' });

            let engine;
            try { engine = require('./middleware/ai-research-engine'); } catch (_) {}

            if (engine && typeof engine.runClientAIResearch === 'function') {
                engine.runClientAIResearch(clientId, 'manual-admin').catch(e => console.error('[AI Research] Refresh error:', e.message));
                res.json({ success: true, message: `AI research refresh triggered for ${client.nama}`, clientId, timestamp: new Date().toISOString() });
            } else {
                res.status(501).json({ error: 'AI Research Engine not available' });
            }
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // GET /api/admin/ai-research/:clientId/export - Export research
    app.get('/api/admin/ai-research/:clientId/export', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            const format = String(req.query.format || 'json').toLowerCase();

            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });
            if (!['json', 'csv'].includes(format)) {
                return res.status(400).json({ error: 'Invalid format. Use: json or csv' });
            }

            const rows = await dbAll(
                `SELECT id, research_type, summary, status, recommendations,
                        data, created_at, updated_at
                 FROM ai_research
                 WHERE client_id = ?
                 ORDER BY created_at DESC`,
                [clientId]
            );

            if (format === 'csv') {
                const header = 'id,research_type,summary,status,created_at,updated_at\n';
                const csvRows = rows.map(r =>
                    `"${r.id}","${r.research_type || ''}","${(r.summary || '').replace(/"/g, '""')}","${r.status}","${r.created_at || ''}","${r.updated_at || ''}"`
                ).join('\n');
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename="ai-research-${clientId}.csv"`);
                return res.send(header + csvRows);
            }

            const items = rows.map(r => ({
                ...r,
                recommendations: parseJsonSafe(r.recommendations, []),
                data: parseJsonSafe(r.data, null),
            }));

            res.json({ clientId, items, total: items.length, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // POST /api/admin/ai-research/:clientId/import - Import research
    app.post('/api/admin/ai-research/:clientId/import', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const client = await dbGet('SELECT nama FROM clients WHERE client_id = ?', [clientId]);
            if (!client) return res.status(404).json({ error: 'Client not found' });

            const { research_type, summary, recommendations, data } = req.body || {};
            if (!research_type) return res.status(400).json({ error: 'Missing research_type' });

            const recommendationsJson = JSON.stringify(Array.isArray(recommendations) ? recommendations : []);
            const dataJson = JSON.stringify(data || {});

            const result = await dbRun(
                `INSERT INTO ai_research (client_id, research_type, summary, status, recommendations, data, created_at, updated_at)
                 VALUES (?, ?, ?, 'completed', ?, ?, ?, ?)`,
                [clientId, research_type, summary || '', recommendationsJson, dataJson, new Date().toISOString(), new Date().toISOString()]
            );

            res.json({
                success: true,
                message: `Research imported for ${client.nama}`,
                id: result?.lastInsertRowid || result?.insertId || null,
                clientId,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // ─── APPROVAL QUEUE ROUTES ────────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════════

    // GET /api/admin/approvals - List pending approvals
    app.get('/api/admin/approvals', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.query.client_id || null;
            const sourceType = req.query.source_type || null;
            const status = req.query.status || 'pending';
            const limit = Math.min(Number(req.query.limit) || 50, 200);
            const offset = Number(req.query.offset) || 0;

            const statusCondition = status === 'all' ? '' : ` AND status = '${status}'`;
            const clientCondition = clientId ? ` AND client_id = '${clientId}'` : '';
            const sourceCondition = sourceType ? ` AND source_type = '${sourceType}'` : '';

            const strategyItems = await dbAll(
                `SELECT id, client_id, action_area, priority, risk_level, status, approval_status,
                        source_type, created_at, updated_at
                 FROM strategy_action_queue
                 WHERE approval_status = 'pending' ${statusCondition} ${clientCondition} ${sourceCondition}
                 ORDER BY created_at ASC LIMIT ? OFFSET ?`,
                [limit, offset]
            ).catch(() => []);

            const reportItems = await dbAll(
                `SELECT id, client_id, report_type as action_area, priority, 'report_approval' as source_type,
                        status, created_at, updated_at
                 FROM report_approval_queue
                 WHERE status = 'pending' ${clientCondition}
                 ORDER BY created_at ASC LIMIT ? OFFSET ?`,
                [limit, offset]
            ).catch(() => []);

            const negativeKeywordItems = await dbAll(
                `SELECT id, client_id, search_term as action_area, search_term as priority, risk_level,
                        status, 'negative_keyword' as source_type, created_at, updated_at
                 FROM negative_keyword_approval_queue
                 WHERE status = 'pending' ${clientCondition}
                 ORDER BY created_at ASC LIMIT ? OFFSET ?`,
                [limit, offset]
            ).catch(() => []);

            const systemItems = await dbAll(
                `SELECT id, client_id, event_type as action_area, priority, risk_level, status,
                        'system_event' as source_type, created_at, updated_at
                 FROM system_events
                 WHERE status = 'open' ${clientCondition}
                 ORDER BY created_at ASC LIMIT ? OFFSET ?`,
                [limit, offset]
            ).catch(() => []);

            const strategyTotal = await dbGet(
                `SELECT COUNT(*) AS c FROM strategy_action_queue WHERE approval_status = 'pending'${clientCondition}${sourceCondition}`
            ).catch(() => ({ c: 0 }));

            const items = [
                ...strategyItems.map(i => ({ ...i, item_type: 'strategy_action' })),
                ...reportItems.map(i => ({ ...i, item_type: 'report_approval' })),
                ...negativeKeywordItems.map(i => ({ ...i, item_type: 'negative_keyword' })),
                ...systemItems.map(i => ({ ...i, item_type: 'system_event' })),
            ].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

            res.json({
                items,
                total: items.length,
                breakdown: {
                    strategy_action: strategyTotal?.c || 0,
                    report_approval: reportItems.length,
                    negative_keyword: negativeKeywordItems.length,
                    system_event: systemItems.length,
                },
                limit,
                offset,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // POST /api/admin/approvals/:id/approve - Approve an item
    app.post('/api/admin/approvals/:id/approve', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            const { note, source_type } = req.body || {};

            if (!itemId) {
                return res.status(400).json({ error: 'Missing item id' });
            }

            const sourceType = await resolveQueueSourceType(itemId, source_type);
            if (!sourceType) {
                return res.status(404).json({ error: 'Approval item not found or not actionable' });
            }

            const result = await queueSystem.processHumanAction(itemId, 'approve', sourceType, note || '');

            let dispatch = null;
            let executor = null;
            if (sourceType === 'strategy_action') {
                try {
                    dispatch = await queueSystem.dispatchWorkerQueue(10);
                } catch (dispatchErr) {
                    dispatch = { error: dispatchErr.message };
                }

                try {
                    const { runPendingApproved } = require('./strategy-executor');
                    executor = await runPendingApproved({ limit: 10 });
                } catch (executorErr) {
                    executor = { error: executorErr.message };
                }
            }

            res.json({ ...result, dispatch, executor, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // POST /api/admin/approvals/:id/reject - Reject an item
    app.post('/api/admin/approvals/:id/reject', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            const { note, source_type } = req.body || {};

            if (!itemId) {
                return res.status(400).json({ error: 'Missing item id' });
            }

            const sourceType = await resolveQueueSourceType(itemId, source_type);
            if (!sourceType) {
                return res.status(404).json({ error: 'Approval item not found or not actionable' });
            }

            const result = await queueSystem.processHumanAction(itemId, 'reject', sourceType, note || '');

            res.json({ ...result, timestamp: new Date().toISOString() });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Notifications API ──────────────────────────────────────────────────

    app.get('/api/admin/notifications', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query?.limit || '50'), 10) || 50));
            const offset = Math.max(0, Number.parseInt(String(req.query?.offset || '0'), 10) || 0);
            const rows = await dbAll(
                `SELECT id, client_name, message, status, sent_at, error_msg, created_at, queued_at, dispatched_at, delivered_at
                 FROM notification_queue ORDER BY created_at DESC LIMIT ? OFFSET ?`,
                [limit, offset]
            );
            const total = (await dbGet(`SELECT COUNT(*) as cnt FROM notification_queue`))?.cnt || 0;
            res.json({ notifications: rows, total, limit, offset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/notifications/stats', requireAdminAuth, async (_req, res) => {
        try {
            const stats = await dbAll(
                `SELECT status, COUNT(*) as count FROM notification_queue GROUP BY status`
            );
            const total = (await dbGet(`SELECT COUNT(*) as cnt FROM notification_queue`))?.cnt || 0;
            res.json({ stats, total });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/notifications/by-source', requireAdminAuth, async (_req, res) => {
        try {
            const rows = await dbAll(
                `SELECT client_name, COUNT(*) as count, status
                 FROM notification_queue GROUP BY client_name, status ORDER BY count DESC`
            );
            res.json({ bySource: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.patch('/api/admin/notifications/:id/read', requireAdminAuth, async (req, res) => {
        try {
            const id = req.params.id;
            await dbRun(`UPDATE notification_queue SET status='sent', sent_at=CURRENT_TIMESTAMP WHERE id=?`, [id]);
            res.json({ ok: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/notifications/read-all', requireAdminAuth, async (_req, res) => {
        try {
            const result = await dbRun(`UPDATE notification_queue SET status='sent', sent_at=CURRENT_TIMESTAMP WHERE status='pending'`);
            res.json({ ok: true, updated: result?.changes || 0 });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/notifications/test', requireAdminAuth, async (req, res) => {
        try {
            const { channel = 'telegram', message = 'Test notifikasi dari OpenClaw' } = req.body || {};
            await dbRun(
                `INSERT INTO notification_queue (client_name, message, status, created_at) VALUES (?, ?, 'pending', CURRENT_TIMESTAMP)`,
                ['system', `[TEST ${channel}] ${message}`]
            );
            res.json({ ok: true, message: 'Test notifikasi ditambahkan ke queue' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Supervision API ────────────────────────────────────────────────────

    app.get('/api/admin/supervision/health', requireAdminAuth, async (_req, res) => {
        try {
            const workers = await dbAll(
                `SELECT worker_name, status, last_run, last_success, consecutive_failures, error_message
                 FROM worker_status ORDER BY worker_name`
            );
            const totalWorkers = workers.length;
            const healthy = workers.filter(w => w.status === 'success' && (w.consecutive_failures || 0) === 0).length;
            const warning = workers.filter(w => w.status === 'warning' || (w.consecutive_failures || 0) > 0).length;
            const critical = workers.filter(w => w.status === 'error' || (w.consecutive_failures || 0) >= 3).length;
            res.json({ workers, totalWorkers, healthy, warning, critical });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/supervision/dead-letters', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query?.limit || '50'), 10) || 50));
            const rows = await dbAll(
                `SELECT id, client_id, action_area, status, approval_status, queue_type, priority, risk_level, created_at, updated_at
                 FROM strategy_action_queue WHERE status='dead_letter' OR (status='failed' AND approval_status='rejected')
                 ORDER BY updated_at DESC LIMIT ?`,
                [limit]
            );
            res.json({ items: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Queues count + dead-letter ─────────────────────────────────────────

    app.get('/api/admin/queues/count', requireAdminAuth, async (req, res) => {
        try {
            const status = req.query?.status || 'pending';
            const result = await dbGet(
                `SELECT COUNT(*) as count FROM strategy_action_queue WHERE approval_status=?`,
                [status]
            );
            res.json({ count: result?.count || 0 });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/queues/dead-letter', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query?.limit || '50'), 10) || 50));
            // Fixed: removed phantom `client_name` column from SELECT. Use LEFT JOIN
            // to clients to get the display name (matches supervision/dead-letters
            // but adds recommendation + dead_letter_reason for richer UI).
            const rows = await dbAll(
                `SELECT saq.id, saq.client_id, c.nama AS client_name,
                        saq.action_area, saq.recommendation, saq.priority,
                        saq.risk_level, saq.status, saq.approval_status,
                        saq.queue_type, saq.dead_letter_reason,
                        saq.created_at, saq.updated_at, saq.failure_count,
                        saq.last_result
                 FROM strategy_action_queue saq
                 LEFT JOIN clients c ON c.client_id = saq.client_id
                 WHERE saq.status='dead_letter'
                 ORDER BY saq.updated_at DESC LIMIT ?`,
                [limit]
            );
            res.json({ items: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Dead-Letter Mutation Endpoints (P0-10b) ──────────────────────────
    // These power the inline Retry/Requeue/Dismiss buttons in /admin/dead-letter.
    // All mutations audit-log via last_result JSON so the action is traceable.

    /**
     * Helper: build the audit blob written to last_result on every DLQ mutation.
     */
    function _dlqAuditBlob(action, itemId, source, extra) {
        return JSON.stringify({
            action,
            item_id: itemId,
            source,
            actor: 'admin',
            at: new Date().toISOString(),
            ...(extra || {}),
        });
    }

    /**
     * POST /api/admin/queues/dead-letter/:id/retry
     * Resets a dead-letter item back to "proposed" so queue-processor picks it up.
     * Clears dead_letter_reason and resets failure_count.
     * Body: { note?: string }
     */
    app.post('/api/admin/queues/dead-letter/:id/retry', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            if (!itemId) return res.status(400).json({ error: 'Missing item id' });
            const { note } = req.body || {};

            const row = await dbGet(
                `SELECT id, status, failure_count FROM strategy_action_queue WHERE id=? LIMIT 1`,
                [itemId]
            );
            if (!row) return res.status(404).json({ error: 'DLQ item tidak ditemukan.' });
            if (row.status !== 'dead_letter' && row.status !== 'failed') {
                return res.status(409).json({
                    error: `Item berstatus '${row.status}', tidak bisa di-retry dari DLQ.`,
                });
            }

            const audit = _dlqAuditBlob('retry', itemId, 'p2-routes', { note: note || null });
            await db.run(
                `UPDATE strategy_action_queue
                 SET status='proposed',
                     approval_status='pending',
                     dead_letter_reason=NULL,
                     failure_count=0,
                     last_result=?,
                     updated_at=datetime('now')
                 WHERE id=?`,
                [audit, itemId]
            );

            res.json({ ok: true, itemId, action: 'retry', audit });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    /**
     * POST /api/admin/queues/dead-letter/:id/requeue-human
     * Routes the item to the human review queue (queue_type='human').
     * Useful for high-risk items that need boss approval before retry.
     * Body: { note?: string }
     */
    app.post('/api/admin/queues/dead-letter/:id/requeue-human', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            if (!itemId) return res.status(400).json({ error: 'Missing item id' });
            const { note } = req.body || {};

            const row = await dbGet(
                `SELECT id, status FROM strategy_action_queue WHERE id=? LIMIT 1`,
                [itemId]
            );
            if (!row) return res.status(404).json({ error: 'DLQ item tidak ditemukan.' });
            if (row.status !== 'dead_letter' && row.status !== 'failed') {
                return res.status(409).json({
                    error: `Item berstatus '${row.status}', tidak bisa di-requeue dari DLQ.`,
                });
            }

            const audit = _dlqAuditBlob('requeue_human', itemId, 'p2-routes', { note: note || null });
            await db.run(
                `UPDATE strategy_action_queue
                 SET status='proposed',
                     queue_type='human',
                     approval_status='pending',
                     dead_letter_reason=NULL,
                     failure_count=0,
                     last_result=?,
                     updated_at=datetime('now')
                 WHERE id=?`,
                [audit, itemId]
            );

            res.json({ ok: true, itemId, action: 'requeue_human', queue_type: 'human', audit });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    /**
     * POST /api/admin/queues/dead-letter/:id/requeue-brain
     * Routes the item back to the brain auto-approve path. Only allowed for
     * LOW risk items — HIGH/CRITICAL risk must go through human review.
     * Body: { note?: string }
     */
    app.post('/api/admin/queues/dead-letter/:id/requeue-brain', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            if (!itemId) return res.status(400).json({ error: 'Missing item id' });
            const { note } = req.body || {};

            const row = await dbGet(
                `SELECT id, status, risk_level FROM strategy_action_queue WHERE id=? LIMIT 1`,
                [itemId]
            );
            if (!row) return res.status(404).json({ error: 'DLQ item tidak ditemukan.' });
            if (row.status !== 'dead_letter' && row.status !== 'failed') {
                return res.status(409).json({
                    error: `Item berstatus '${row.status}', tidak bisa di-requeue dari DLQ.`,
                });
            }
            const risk = String(row.risk_level || '').toUpperCase();
            if (risk === 'HIGH' || risk === 'CRITICAL') {
                return res.status(422).json({
                    error: `${risk} risk item harus melalui human review. Pakai 'To human'.`,
                    code: 'BRAIN_REQUEUE_RISK_BLOCKED',
                });
            }

            const audit = _dlqAuditBlob('requeue_brain', itemId, 'p2-routes', { note: note || null });
            await db.run(
                `UPDATE strategy_action_queue
                 SET status='proposed',
                     queue_type='brain',
                     approval_status='pending',
                     auto_approve_eligible=1,
                     dead_letter_reason=NULL,
                     failure_count=0,
                     last_result=?,
                     updated_at=datetime('now')
                 WHERE id=?`,
                [audit, itemId]
            );

            res.json({ ok: true, itemId, action: 'requeue_brain', queue_type: 'brain', audit });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    /**
     * POST /api/admin/queues/dead-letter/:id/dismiss
     * Marks the item as resolved without requeue. Sets approval_status='rejected'
     * with note in approval_note so it's clearly distinguished from regular rejects.
     * Body: { note?: string }
     */
    app.post('/api/admin/queues/dead-letter/:id/dismiss', requireAdminAuth, async (req, res) => {
        try {
            const itemId = Number(req.params.id);
            if (!itemId) return res.status(400).json({ error: 'Missing item id' });
            const { note } = req.body || {};

            const row = await dbGet(
                `SELECT id, status FROM strategy_action_queue WHERE id=? LIMIT 1`,
                [itemId]
            );
            if (!row) return res.status(404).json({ error: 'DLQ item tidak ditemukan.' });
            if (row.status !== 'dead_letter' && row.status !== 'failed') {
                return res.status(409).json({
                    error: `Item berstatus '${row.status}', tidak bisa di-dismiss dari DLQ.`,
                });
            }

            const audit = _dlqAuditBlob('dismiss', itemId, 'p2-routes', { note: note || null });
            await db.run(
                `UPDATE strategy_action_queue
                 SET status='resolved',
                     approval_status='rejected',
                     approval_note=COALESCE(approval_note,'') || ?,
                     last_result=?,
                     updated_at=datetime('now')
                 WHERE id=?`,
                [`[dismissed ${new Date().toISOString()}] ${note || 'admin dismiss'}\n`, audit, itemId]
            );

            res.json({ ok: true, itemId, action: 'dismiss', audit });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    /**
     * POST /api/admin/queues/dead-letter/bulk
     * Apply one DLQ action to many items. Per-item failures are surfaced in
     * `failures[]` so partial success is visible.
     *
     * Body: { action: 'retry'|'requeue_human'|'requeue_brain'|'dismiss',
     *         items: [{id}], note?: string }
     */
    app.post('/api/admin/queues/dead-letter/bulk', requireAdminAuth, async (req, res) => {
        try {
            const { action, items: rawItems, ids, note } = req.body || {};
            const arr = Array.isArray(rawItems)
                ? rawItems
                : (Array.isArray(ids) ? ids.map((id) => ({ id: Number(id) })) : null);

            const validActions = ['retry', 'requeue_human', 'requeue_brain', 'dismiss'];
            if (!Array.isArray(arr) || !validActions.includes(action)) {
                return res.status(400).json({
                    error: `Requires items[] (or ids[]) and action: ${validActions.join('|')}`,
                });
            }

            const results = [];
            const failures = [];
            for (const raw of arr) {
                const itemId = Number(raw?.id);
                if (!itemId) {
                    failures.push({ id: raw?.id ?? null, ok: false, error: 'Invalid item id' });
                    continue;
                }
                try {
                    // Inline the per-action logic so we don't make HTTP self-calls.
                    const row = await dbGet(
                        `SELECT id, status, risk_level FROM strategy_action_queue WHERE id=? LIMIT 1`,
                        [itemId]
                    );
                    if (!row) {
                        failures.push({ id: itemId, ok: false, error: 'Item tidak ditemukan.' });
                        continue;
                    }
                    if (row.status !== 'dead_letter' && row.status !== 'failed') {
                        failures.push({
                            id: itemId, ok: false,
                            error: `Status '${row.status}' bukan DLQ/failed.`,
                        });
                        continue;
                    }
                    if (action === 'requeue_brain') {
                        const risk = String(row.risk_level || '').toUpperCase();
                        if (risk === 'HIGH' || risk === 'CRITICAL') {
                            failures.push({
                                id: itemId, ok: false,
                                error: `${risk} risk → human only.`,
                                code: 'BRAIN_REQUEUE_RISK_BLOCKED',
                            });
                            continue;
                        }
                    }

                    const audit = _dlqAuditBlob(`bulk_${action}`, itemId, 'p2-routes', { note: note || null });
                    if (action === 'retry') {
                        await db.run(
                            `UPDATE strategy_action_queue
                             SET status='proposed', approval_status='pending',
                                 dead_letter_reason=NULL, failure_count=0,
                                 last_result=?, updated_at=datetime('now')
                             WHERE id=?`, [audit, itemId]);
                    } else if (action === 'requeue_human') {
                        await db.run(
                            `UPDATE strategy_action_queue
                             SET status='proposed', queue_type='human', approval_status='pending',
                                 dead_letter_reason=NULL, failure_count=0,
                                 last_result=?, updated_at=datetime('now')
                             WHERE id=?`, [audit, itemId]);
                    } else if (action === 'requeue_brain') {
                        await db.run(
                            `UPDATE strategy_action_queue
                             SET status='proposed', queue_type='brain', approval_status='pending',
                                 auto_approve_eligible=1,
                                 dead_letter_reason=NULL, failure_count=0,
                                 last_result=?, updated_at=datetime('now')
                             WHERE id=?`, [audit, itemId]);
                    } else { // dismiss
                        await db.run(
                            `UPDATE strategy_action_queue
                             SET status='resolved', approval_status='rejected',
                                 approval_note=COALESCE(approval_note,'') || ?,
                                 last_result=?, updated_at=datetime('now')
                             WHERE id=?`,
                            [`[bulk-dismissed ${new Date().toISOString()}] ${note || 'admin bulk dismiss'}\n`, audit, itemId]);
                    }
                    results.push({ id: itemId, ok: true, action });
                } catch (perItemErr) {
                    failures.push({ id: itemId, ok: false, error: perItemErr.message });
                }
            }

            res.json({
                ok: failures.length === 0,
                action,
                success: results.length,
                failed: failures.length,
                results,
                failures,
                timestamp: new Date().toISOString(),
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Strategy Actions ───────────────────────────────────────────────────

    app.get('/api/admin/strategy-actions', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query?.limit || '50'), 10) || 50));
            const status = req.query?.status || 'done';
            const rows = await dbAll(
                `SELECT id, client_id, client_name, action_area, recommendation, priority, status, approval_status, queue_type, created_at, updated_at
                 FROM strategy_action_queue WHERE status=? ORDER BY updated_at DESC LIMIT ?`,
                [status, limit]
            );
            res.json({ items: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Alerts count + summary ─────────────────────────────────────────────

    app.get('/api/admin/alerts/count', requireAdminAuth, async (_req, res) => {
        try {
            const result = await dbGet(`SELECT COUNT(*) as count FROM cns_alerts WHERE resolved_at IS NULL`);
            res.json({ count: result?.count || 0 });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/alerts/summary', requireAdminAuth, async (_req, res) => {
        try {
            const rows = await dbAll(
                `SELECT level, COUNT(*) as count FROM cns_alerts WHERE resolved_at IS NULL GROUP BY level`
            );
            res.json({ summary: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Credentials test per-item ──────────────────────────────────────────

    app.post('/api/admin/credentials/:id/test', requireAdminAuth, async (req, res) => {
        try {
            const id = req.params.id;
            const cred = await dbGet(`SELECT * FROM client_credentials WHERE id=?`, [id]);
            if (!cred) return res.status(404).json({ error: 'Credential not found' });
            await dbRun(
                `UPDATE client_credentials SET last_checked_at=CURRENT_TIMESTAMP WHERE id=?`,
                [id]
            );
            res.json({ ok: true, message: 'Credential check recorded' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── External API health ────────────────────────────────────────────────

    app.get('/api/admin/external-api-health', requireAdminAuth, async (_req, res) => {
        try {
            const rows = await dbAll(
                `SELECT credential_name, is_valid, last_error, last_checked_at FROM credential_status`
            );
            res.json({ credentials: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Divisional data alias (admin prefix) ──────────────────────────────

    app.get('/api/admin/clients/:id/divisional-data', requireAdminAuth, async (req, res) => {
        try {
            const clientId = req.params.id;
            const client = await dbGet(`SELECT * FROM clients WHERE client_id=?`, [clientId]);
            if (!client) return res.status(404).json({ error: 'Client not found' });
            const scores = await dbGet(
                `SELECT * FROM division_scores WHERE client_id=? ORDER BY updated_at DESC LIMIT 1`,
                [clientId]
            );
            res.json({ client, scores: scores || {} });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Action aliases (admin prefix → backend /api/action/) ──────────────

    app.post('/api/admin/action/run-task', requireAdminAuth, async (req, res) => {
        try {
            const { exec: execChild } = require('child_process');
            const { task } = req.body || {};
            if (!task) return res.status(400).json({ error: 'task name required' });
            const output = await new Promise((resolve, reject) => {
                execChild(`cd ${WORKSPACE} && node scripts/executor.js ${task}`, { timeout: 120000 }, (err, stdout, stderr) => {
                    if (err && !stdout) return reject(err);
                    resolve(stdout + (stderr || ''));
                });
            });
            res.json({ ok: true, output: output.slice(0, 2000) });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/action/run-cron-job', requireAdminAuth, async (req, res) => {
        try {
            const { exec: execChild } = require('child_process');
            const { jobName } = req.body || {};
            if (!jobName) return res.status(400).json({ error: 'jobName required' });
            const output = await new Promise((resolve, reject) => {
                execChild(`cd ${WORKSPACE} && node scripts/executor.js ${jobName}`, { timeout: 120000 }, (err, stdout, stderr) => {
                    if (err && !stdout) return reject(err);
                    resolve(stdout + (stderr || ''));
                });
            });
            res.json({ ok: true, output: output.slice(0, 2000) });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── History (execution history alias) ──────────────────────────────────

    app.get('/api/admin/history', requireAdminAuth, async (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query?.limit || '50'), 10) || 50));
            const rows = await dbAll(
                `SELECT id, client_id, client_name, action_area, status, recommendation, priority, created_at, updated_at
                 FROM strategy_action_queue ORDER BY updated_at DESC LIMIT ?`,
                [limit]
            );
            res.json({ items: rows });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // ─── ACTION CENTER ────────────────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════════

    app.get('/api/admin/action-center', requireAdminAuth, async (_req, res) => {
        try {
            const [
                staleApprovals,
                workerErrors,
                staleWorkers,
                credFailures,
                staleClients,
                pendingReports,
            ] = await Promise.all([
                dbAll(
                    `SELECT id, client_id, action_area, priority, recommendation, created_at
                     FROM strategy_action_queue
                     WHERE approval_status='pending' AND status='proposed'
                     ORDER BY created_at ASC LIMIT 15`
                ),
                dbAll(
                    `SELECT worker_name, status, consecutive_failures, error_message
                     FROM worker_status
                     WHERE status='error' AND COALESCE(disabled_at,'')=''
                     ORDER BY consecutive_failures DESC LIMIT 10`
                ),
                dbAll(
                    `SELECT worker_name, status, last_run, last_success, consecutive_failures
                     FROM worker_status
                     WHERE last_run IS NOT NULL
                       AND (last_success IS NULL OR last_success < last_run)
                       AND status != 'error'
                       AND status != 'disabled'
                     ORDER BY last_run DESC LIMIT 10`
                ),
                dbAll(
                    `SELECT credential_name, error, checked_at
                     FROM credential_status
                     WHERE is_valid=0
                     ORDER BY checked_at DESC LIMIT 10`
                ),
                dbAll(
                    `SELECT c.client_id, c.nama,
                            ROUND((julianday('now')-julianday(MAX(a.timestamp)))*24, 1) AS hours_stale
                     FROM clients c
                     LEFT JOIN ads_snapshots a ON a.client_id=c.client_id
                     WHERE c.status='active'
                     GROUP BY c.client_id
                     HAVING hours_stale > 24
                     ORDER BY hours_stale DESC LIMIT 10`
                ),
                dbGet(
                    `SELECT COUNT(*) AS count FROM report_approval_queue WHERE status='pending'`
                ),
            ]);

            const items = [];

            // 1. Stale approvals → CRITICAL jika >48h, WARNING jika >24h
            for (const a of staleApprovals) {
                const hoursOld = (Date.now() - new Date(a.created_at).getTime()) / 3600000;
                items.push({
                    id: `approval-${a.id}`,
                    priority: hoursOld > 48 ? 'critical' : 'warning',
                    category: 'approval',
                    title: `Approve ${a.action_area}`,
                    description: `${a.client_id} — ${a.recommendation?.slice(0, 120) || a.action_area} (${Math.round(hoursOld)}j)`,
                    cta_label: 'Approve',
                    cta_url: `/admin/queues?highlight=${a.id}`,
                });
            }

            // 2. Worker errors → CRITICAL
            for (const w of workerErrors) {
                items.push({
                    id: `worker-err-${w.worker_name}`,
                    priority: 'critical',
                    category: 'worker',
                    title: `Worker error: ${w.worker_name}`,
                    description: w.error_message?.slice(0, 200) || `${w.consecutive_failures}x failures`,
                    cta_label: 'Diagnose',
                    cta_url: `/admin/workers?highlight=${w.worker_name}`,
                });
            }

            // 3. Stale workers (ran but no recent success) → WARNING
            for (const w of staleWorkers) {
                items.push({
                    id: `worker-stale-${w.worker_name}`,
                    priority: 'warning',
                    category: 'worker',
                    title: `Worker stale: ${w.worker_name}`,
                    description: `Last run: ${w.last_run || 'never'}, last success: ${w.last_success || 'never'}`,
                    cta_label: 'Check',
                    cta_url: `/admin/workers?highlight=${w.worker_name}`,
                });
            }

            // 4. Credential failures → CRITICAL
            for (const c of credFailures) {
                items.push({
                    id: `cred-${c.credential_name}`,
                    priority: 'critical',
                    category: 'credential',
                    title: `Credential invalid: ${c.credential_name}`,
                    description: c.error?.slice(0, 200) || 'Unknown error',
                    cta_label: 'Fix',
                    cta_url: `/admin/ops/credentials?highlight=${encodeURIComponent(c.credential_name)}`,
                });
            }

            // 5. Stale data per client → WARNING
            for (const s of staleClients) {
                items.push({
                    id: `stale-${s.client_id}`,
                    priority: s.hours_stale > 72 ? 'critical' : 'warning',
                    category: 'data',
                    title: `Data stale: ${s.nama || s.client_id}`,
                    description: `${s.hours_stale}j since last ads snapshot`,
                    cta_label: 'Sync',
                    cta_url: `/admin/clients/${s.client_id}`,
                });
            }

            // 6. Pending reports → INFO
            if (pendingReports && pendingReports.count > 0) {
                items.push({
                    id: 'reports-pending',
                    priority: 'info',
                    category: 'report',
                    title: `${pendingReports.count} pending report${pendingReports.count > 1 ? 's' : ''}`,
                    description: 'Reports waiting for approval before sending',
                    cta_label: 'Review',
                    cta_url: '/admin/reports',
                });
            }

            // Sort: critical first, then warning, then info
            const priorityOrder = { critical: 0, warning: 1, info: 2 };
            items.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

            // Limit to top 15
            const top = items.slice(0, 15);

            res.json({
                items: top,
                total: items.length,
                timestamp: new Date().toISOString(),
                summary: {
                    stale_approvals: staleApprovals.length,
                    worker_errors: workerErrors.length,
                    stale_workers: staleWorkers.length,
                    credential_failures: credFailures.length,
                    stale_clients: staleClients.length,
                    pending_reports: pendingReports?.count || 0,
                },
            });
        } catch (e) {
            console.error('[ActionCenter] Error:', e.message);
            res.status(500).json({ error: e.message });
        }
    });

    // ── P6: Health Score ──────────────────────────────────────────────────────
    app.get('/api/admin/health-score', requireAdminAuth, async (req, res) => {
        try {
            // Dimension 1: Data Freshness (25pts) — clients with data < 24h old
            const freshRows = await dbAll(`
                SELECT c.client_id, MAX(a.timestamp) as last_data
                FROM clients c LEFT JOIN ads_snapshots a ON a.client_id = c.client_id
                WHERE c.status = 'active'
                GROUP BY c.client_id
            `, []);
            const totalActive = freshRows.length;
            const freshCount = freshRows.filter(r => {
                if (!r.last_data) return false;
                const hours = (Date.now() - new Date(r.last_data + 'Z').getTime()) / 3600000;
                return hours < 24;
            }).length;
            const dataFreshnessScore = totalActive > 0 ? Math.round((freshCount / totalActive) * 100) : 0;

            // Dimension 2: Queue SLA (25pts) — pending items < 72h old
            const pendingRows = await dbAll(`
                SELECT created_at FROM strategy_action_queue
                WHERE approval_status = 'pending' AND status = 'proposed'
            `, []);
            const totalPending = pendingRows.length;
            const slaLimit = 72; // hours
            const slaPassCount = pendingRows.filter(r => {
                const hours = (Date.now() - new Date(r.created_at + 'Z').getTime()) / 3600000;
                return hours < slaLimit;
            }).length;
            const queueSlaScore = totalPending > 0 ? Math.round((slaPassCount / totalPending) * 100) : 100;

            // Dimension 3: Worker Health (25pts) — workers without consecutive failures
            const workerRows = await dbAll(`SELECT worker_name, consecutive_failures FROM worker_status`, []);
            const totalWorkers = workerRows.length;
            const healthyWorkers = workerRows.filter(r => (r.consecutive_failures || 0) === 0).length;
            const workerHealthScore = totalWorkers > 0 ? Math.round((healthyWorkers / totalWorkers) * 100) : 0;

            // Dimension 4: Credential Validity (25pts) — valid credentials
            const credRows = await dbAll(`SELECT credential_name, is_valid FROM credential_status`, []);
            const totalCreds = credRows.length;
            const validCreds = credRows.filter(r => r.is_valid === 1 || r.is_valid === '1').length;
            const credentialScore = totalCreds > 0 ? Math.round((validCreds / totalCreds) * 100) : 0;

            // Weighted overall: each dimension = 25pts
            const overall = Math.round((dataFreshnessScore + queueSlaScore + workerHealthScore + credentialScore) / 4);

            const dimensions = {
                data_freshness: { score: dataFreshnessScore, max: 100, weight: 25, label: 'Data Freshness' },
                queue_sla: { score: queueSlaScore, max: 100, weight: 25, label: 'Queue SLA' },
                worker_health: { score: workerHealthScore, max: 100, weight: 25, label: 'Worker Health' },
                credential_validity: { score: credentialScore, max: 100, weight: 25, label: 'Credential Validity' },
            };

            res.json({
                overall,
                dimensions,
                raw: {
                    total_active_clients: totalActive,
                    fresh_clients: freshCount,
                    total_pending_approvals: totalPending,
                    sla_pass_count: slaPassCount,
                    total_workers: totalWorkers,
                    healthy_workers: healthyWorkers,
                    total_credentials: totalCreds,
                    valid_credentials: validCreds,
                },
                timestamp: new Date().toISOString(),
            });
        } catch (e) {
            console.error('[HealthScore] Error:', e.message);
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Sidebar Live Counts ────────────────────────────────────────
    app.get('/api/admin/sidebar-counts', async (req, res) => {
        try {
            const [
                actionRows, queueRows, alertRows, clientRows,
                workerRows, reportRows, briefingRows,
            ] = await Promise.all([
                dbAll(`SELECT COUNT(*) as n FROM strategy_action_queue WHERE approval_status='pending' AND status='proposed' AND queue_type='human'`, []),
                dbAll(`SELECT COUNT(*) as n FROM strategy_action_queue WHERE approval_status='pending' AND status IN ('proposed','pending')`, []),
                dbAll(`SELECT COUNT(*) as n FROM cns_alerts WHERE resolved_at IS NULL AND level IN ('critical','urgent')`, []),
                dbAll(`SELECT COUNT(*) as n FROM clients WHERE status='active'`, []),
                dbAll(`SELECT COUNT(*) as n FROM worker_status WHERE consecutive_failures > 0 OR (status='error')`, []),
                dbAll(`SELECT COUNT(*) as n FROM report_approval_queue WHERE status='pending'`, []),
                dbAll(`SELECT COUNT(*) as n FROM cns_alerts WHERE resolved_at IS NULL AND source LIKE '%briefing%' AND level IN ('critical','warning')`, []),
            ]);
            res.json({
                counts: {
                    action: actionRows[0]?.n || 0,
                    queue: queueRows[0]?.n || 0,
                    alert: alertRows[0]?.n || 0,
                    client: clientRows[0]?.n || 0,
                    worker: workerRows[0]?.n || 0,
                    report: reportRows[0]?.n || 0,
                    briefing: briefingRows[0]?.n || 0,
                },
                timestamp: new Date().toISOString(),
            });
        } catch (e) {
            console.error('[SidebarCounts] Error:', e.message);
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Winning Patterns Library (google_ads_patterns) ─────────────────────────
    // GET /api/admin/winning-patterns
    //   query: industry? success_rate_min? evidence_min? limit?
    app.get('/api/admin/winning-patterns', requireAdminAuth, async (req, res) => {
        try {
            const industry = String(req.query.industry || '').trim();
            const successRateMin = Number(req.query.success_rate_min ?? 0.67);
            const evidenceMin = Number(req.query.evidence_min ?? 3);
            const limit = Math.min(Number(req.query.limit) || 50, 200);

            const where = ['status = ?'];
            const params = ['winning'];
            if (industry) { where.push('industry = ?'); params.push(industry); }
            if (!Number.isNaN(successRateMin)) { where.push('success_rate >= ?'); params.push(successRateMin); }
            if (!Number.isNaN(evidenceMin)) { where.push('evidence_count >= ?'); params.push(evidenceMin); }

            const rows = await dbAll(
                `SELECT id, industry, pattern_signature, pattern_label, pattern_family,
                        status, evidence_count, success_count, failure_count,
                        success_rate, avg_ctr, avg_cvr, avg_cpa, avg_spend, impact_score,
                        promoted_to_playbook, playbook_id, last_seen_at, updated_at
                 FROM google_ads_patterns
                 WHERE ${where.join(' AND ')}
                 ORDER BY success_rate DESC, evidence_count DESC, impact_score DESC
                 LIMIT ?`,
                [...params, limit],
            ).catch(() => []);

            const industries = await dbAll(
                `SELECT industry, COUNT(*) AS c
                 FROM google_ads_patterns
                 WHERE status = 'winning'
                 GROUP BY industry
                 ORDER BY c DESC
                 LIMIT 20`,
            ).catch(() => []);

            res.json({
                patterns: rows.map((r) => ({
                    id: Number(r.id),
                    industry: r.industry,
                    pattern_signature: r.pattern_signature,
                    pattern_label: r.pattern_label,
                    pattern_family: r.pattern_family,
                    status: r.status,
                    evidence_count: Number(r.evidence_count || 0),
                    success_count: Number(r.success_count || 0),
                    failure_count: Number(r.failure_count || 0),
                    success_rate: Number(r.success_rate || 0),
                    avg_ctr: Number(r.avg_ctr || 0),
                    avg_cvr: Number(r.avg_cvr || 0),
                    avg_cpa: Number(r.avg_cpa || 0),
                    avg_spend: Number(r.avg_spend || 0),
                    impact_score: Number(r.impact_score || 0),
                    promoted_to_playbook: Number(r.promoted_to_playbook || 0) === 1,
                    playbook_id: r.playbook_id ? Number(r.playbook_id) : null,
                    last_seen_at: r.last_seen_at || null,
                    updated_at: r.updated_at || null,
                })),
                industries: industries.map((r) => ({ industry: r.industry, count: Number(r.c || 0) })),
                filter: {
                    industry: industry || null,
                    success_rate_min: successRateMin,
                    evidence_min: evidenceMin,
                    limit,
                },
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    console.log('[P2-Routes] P2(11) + P4(9) + P5(6) + P8(10) + AI Learning(2) + AI Research(5) + Approvals(3) + Supervision(2) + Notifications(6) + Queries(3) + Alerts(2) + History(1) + ActionCenter(1) + HealthScore(1) + SidebarCounts(1) + WinningPatterns(1) endpoints mounted.');
}

module.exports = { mountP2Routes };
