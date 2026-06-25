// filepath: backend/modules/queues/repository.js
// DB queries for queues module.
// Phase 1 of master.md rebuild, slice 3.
// Self-contained: prepared statements, explicit columns, LIMIT on lists.
// The bulk of queue logic lives in scripts/queue-system.js (proven); the module
// is a thin DB+HTTP adapter that ALSO exposes a small set of direct reads so the
// legacy routes that weren't part of queue-system stay reachable.

const { dbGet, dbAll, dbRun } = require('../../shared/db');

const STRATEGY_COLUMNS = `
    id, client_id, action_area, recommendation, priority, risk_level,
    status, approval_status, queue_type, delegated_worker,
    worker_assigned_at, worker_completed_at,
    last_run_at, dispatched_at,
    approved_at, approved_by_chat_id, created_at, updated_at,
    execution_output, last_result, failure_count, retry_count
`;

async function findStrategyItem(id) {
    return dbGet(
        `SELECT ${STRATEGY_COLUMNS} FROM strategy_action_queue WHERE id = ? LIMIT 1`,
        [Number(id)]
    );
}

async function countStrategyByRisk(id) {
    return dbGet(
        `SELECT risk_level, approval_status, status
         FROM strategy_action_queue WHERE id = ? LIMIT 1`,
        [Number(id)]
    );
}

async function findKeywordIntel({ limit = 100 } = {}) {
    return dbAll(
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
        [Number(limit) || 100]
    );
}

async function findAdsApprovals({ limit = 100 } = {}) {
    return dbAll(
        `SELECT a.id, a.client_id, a.client_name, a.domain, a.type, a.action,
                a.reason, a.priority, a.expected_impact, a.command, a.command_args,
                a.risk_level, a.status, a.created_at, a.approved_at,
                a.approved_by, 'ads_approval' AS source_type
         FROM ads_approval_requests a
         WHERE a.status = 'pending'
         ORDER BY a.created_at ASC
         LIMIT ?`,
        [Number(limit) || 100]
    );
}

async function findNegativeKeywords({ limit = 100 } = {}) {
    return dbAll(
        `SELECT n.id, n.client_id, c.nama AS client_name, n.keyword, n.match_type,
                n.reason, n.status, n.created_at, n.approved_at, n.approved_by_chat_id,
                'negative_keyword' AS source_type
         FROM negative_keyword_approval_queue n
         LEFT JOIN clients c ON c.client_id = n.client_id
         WHERE n.status = 'pending'
         ORDER BY n.created_at ASC
         LIMIT ?`,
        [Number(limit) || 100]
    );
}

module.exports = {
    findStrategyItem,
    countStrategyByRisk,
    findKeywordIntel,
    findAdsApprovals,
    findNegativeKeywords,
    STRATEGY_COLUMNS,
};
