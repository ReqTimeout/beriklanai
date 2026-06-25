// filepath: backend/modules/queues/service.js
// Business logic for queues module.
// Phase 1 of master.md rebuild, slice 3.
// Wraps the proven scripts/queue-system.js helpers to keep the modular layer thin.

const queueSystem = require('../../../scripts/queue-system');
const { dbGet } = require('../../shared/db');
const repository = require('./repository');

const ACTIONABLE_QUEUE_SOURCES = new Set([
    'strategy_action', 'report_approval', 'negative_keyword', 'system_event',
]);

async function resolveQueueSourceType(itemId, hintedSourceType) {
    const hinted = String(hintedSourceType || '').trim().toLowerCase();
    if (ACTIONABLE_QUEUE_SOURCES.has(hinted)) return hinted;
    const checks = [
        { sourceType: 'strategy_action',
          sql: `SELECT id FROM strategy_action_queue WHERE id = ? AND approval_status='pending' AND status='proposed' LIMIT 1` },
        { sourceType: 'report_approval',
          sql: `SELECT id FROM report_approval_queue WHERE id = ? AND status='pending' LIMIT 1` },
        { sourceType: 'negative_keyword',
          sql: `SELECT id FROM negative_keyword_approval_queue WHERE id = ? AND status='pending' LIMIT 1` },
        { sourceType: 'system_event',
          sql: `SELECT id FROM system_events WHERE id = ? AND status='open' LIMIT 1` },
    ];
    for (const check of checks) {
        const row = await dbGet(check.sql, [Number(itemId)]).catch(() => null);
        if (row?.id) return check.sourceType;
    }
    return null;
}

function _applyFilters(items, { client_id, risk_level }) {
    let out = items || [];
    if (client_id) out = out.filter((i) => String(i.client_id) === String(client_id));
    if (risk_level) {
        out = out.filter((i) => (i.risk_level || 'MEDIUM').toUpperCase() === risk_level.toUpperCase());
    }
    return out;
}

async function getSummary({ client_id, risk_level, limit }) {
    const [brainData, humanData, workerData, stats] = await Promise.all([
        queueSystem.getBrainQueue({ limit }),
        queueSystem.getHumanQueue({ limit }),
        queueSystem.getWorkerQueue({ limit }),
        queueSystem.getQueueStats(),
    ]);
    return {
        brain: { items: _applyFilters(brainData.items, { client_id, risk_level }), total: brainData.total },
        human: { items: _applyFilters(humanData.items, { client_id, risk_level }), total: humanData.total },
        worker: { items: _applyFilters(workerData.items, { client_id, risk_level }), total: workerData.total },
        stats,
    };
}

async function getBrain({ client_id, risk_level, limit }) {
    const data = await queueSystem.getBrainQueue({ limit });
    return { ...data, items: _applyFilters(data.items, { client_id, risk_level }) };
}

async function getHuman({ client_id, risk_level, limit }) {
    const data = await queueSystem.getHumanQueue({ limit });
    // For non-strategy source_types, risk_level filter is not applicable (matches legacy).
    let items = data.items || [];
    if (client_id) items = items.filter((i) => String(i.client_id) === String(client_id));
    if (risk_level) {
        items = items.filter(
            (i) => !i.source_type || i.source_type !== 'strategy_action' ||
                   (i.risk_level || 'MEDIUM').toUpperCase() === risk_level.toUpperCase()
        );
    }
    return { ...data, items };
}

async function getWorker({ client_id, risk_level, limit }) {
    const data = await queueSystem.getWorkerQueue({ limit });
    return { ...data, items: _applyFilters(data.items, { client_id, risk_level }) };
}

async function getStats() {
    return queueSystem.getQueueStats();
}

async function getStaleTriage({ staleHours, itemLimit, clientLimit }) {
    return queueSystem.buildStaleApprovalTriageReport({
        staleHours, itemLimit, clientLimit,
    });
}

async function getExecutionStatus(itemId) {
    const row = await repository.findStrategyItem(itemId);
    if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: `Queue item ${itemId} not found` } };

    let phase = 'pending_approval';
    if (row.approval_status === 'rejected') phase = 'rejected';
    else if (row.status === 'done') phase = 'completed';
    else if (row.status === 'failed' || row.status === 'dead_letter') phase = 'failed';
    else if (row.status === 'executing' || row.status === 'running') phase = 'executing';
    else if (row.approval_status === 'approved') phase = 'approved_waiting_execution';

    return {
        ok: true,
        data: {
            item: { ...row, worker_started_at: row.last_run_at || row.dispatched_at || null },
            execution_phase: phase,
        },
    };
}

async function approveItem(itemId, { note, source_type }) {
    const sourceType = await resolveQueueSourceType(itemId, source_type);
    if (!sourceType) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'Queue item tidak ditemukan atau tidak actionable lagi.' } };
    }
    const result = await queueSystem.processHumanAction(itemId, 'approve', sourceType, note);
    let dispatch = null;
    let executor = null;
    if (sourceType === 'strategy_action') {
        try { dispatch = await queueSystem.dispatchWorkerQueue(10); }
        catch (e) { dispatch = { error: e.message }; }
        try {
            const { runPendingApproved } = require('../../../scripts/strategy-executor');
            executor = await runPendingApproved({ limit: 10 });
        } catch (e) { executor = { error: e.message }; }
    }
    return { ok: true, data: { ...result, dispatch, executor } };
}

async function rejectItem(itemId, { note, source_type }) {
    const sourceType = await resolveQueueSourceType(itemId, source_type);
    if (!sourceType) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'Queue item tidak ditemukan atau tidak actionable lagi.' } };
    }
    const result = await queueSystem.processHumanAction(itemId, 'reject', sourceType, note);
    return { ok: true, data: result };
}

async function bulkAction(payload) {
    const { items, ids, action, note, reason } = payload;
    const rawItems = Array.isArray(items)
        ? items
        : (Array.isArray(ids) ? ids.map((id) => ({ id: Number(id) })) : null);

    if (!Array.isArray(rawItems) || !['approve', 'reject'].includes(action)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Requires items[] (or ids[]) and action: approve|reject' } };
    }

    const failures = [];
    const effectiveItems = [];
    for (const raw of rawItems) {
        const itemId = Number(raw?.id);
        if (!itemId) { failures.push({ id: raw?.id || null, ok: false, error: 'Invalid item id' }); continue; }
        const sourceType = await resolveQueueSourceType(itemId, raw?.source_type);
        if (!sourceType) { failures.push({ id: itemId, ok: false, error: 'Queue item tidak ditemukan atau tidak actionable lagi.' }); continue; }
        // Guardrail: bulk approve blocked for HIGH risk strategy items.
        if (action === 'approve' && sourceType === 'strategy_action') {
            const strategyRow = await dbGet(
                `SELECT risk_level FROM strategy_action_queue WHERE id = ? LIMIT 1`,
                [itemId]
            ).catch(() => null);
            const riskLevel = String(strategyRow?.risk_level || 'MEDIUM').toUpperCase();
            if (riskLevel === 'HIGH') {
                failures.push({
                    id: itemId, ok: false,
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
            bulkResults.push({ id: item.id, source_type: item.source_type, ok: result?.success !== false, ...result });
        } catch (e) {
            bulkResults.push({ id: item.id, source_type: item.source_type, ok: false, error: e.message });
        }
    }

    let dispatch = null;
    let executor = null;
    const approvedStrategyCount = bulkResults.filter((r) => r.ok !== false && r.source_type === 'strategy_action').length;
    if (action === 'approve' && approvedStrategyCount > 0) {
        try { dispatch = await queueSystem.dispatchWorkerQueue(Math.max(10, approvedStrategyCount)); }
        catch (e) { dispatch = { error: e.message }; }
        try {
            const { runPendingApproved } = require('../../../scripts/strategy-executor');
            executor = await runPendingApproved({ limit: Math.max(10, approvedStrategyCount) });
        } catch (e) { executor = { error: e.message }; }
    }

    const results = [...bulkResults, ...failures];
    const success = results.filter((r) => r.ok !== false).length;
    const failed = results.length - success;
    const blockedHighRisk = failures.filter((f) => f.code === 'HIGH_RISK_BULK_BLOCKED').length;
    return {
        ok: true,
        data: { success, failed, blockedHighRisk, total: results.length, results, dispatch, executor },
    };
}

module.exports = {
    getSummary,
    getBrain,
    getHuman,
    getWorker,
    getStats,
    getStaleTriage,
    getExecutionStatus,
    approveItem,
    rejectItem,
    bulkAction,
    resolveQueueSourceType,
};
