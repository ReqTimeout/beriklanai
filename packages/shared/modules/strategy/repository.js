// filepath: backend/modules/strategy/repository.js
// DB queries for strategy + playbook module.
// Phase 1 of master.md rebuild, slice 4.
// Self-contained: explicit columns, prepared statements via shared/db helpers.

const { dbGet, dbAll, dbRun } = require('../../shared/db');

const SNAPSHOT_COLUMNS = `
    id, client_id, report_type, executive_summary, confidence_score,
    status, created_at, recommendations_json, metrics_json
`;

async function listHistory({ clientId, limit, offset }) {
    let sql = `SELECT ${SNAPSHOT_COLUMNS} FROM client_strategy_snapshots`;
    const params = [];
    if (clientId) { sql += ` WHERE client_id = ?`; params.push(clientId); }
    sql += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);
    const rows = await dbAll(sql, params);
    const totalRow = await dbGet(
        `SELECT COUNT(*) AS c FROM client_strategy_snapshots${clientId ? ' WHERE client_id = ?' : ''}`,
        clientId ? [clientId] : []
    );
    return { rows, total: totalRow?.c || 0 };
}

async function listTimeline({ clientId, limit }) {
    let sql = `SELECT ${SNAPSHOT_COLUMNS} FROM client_strategy_snapshots`;
    const params = [];
    if (clientId) { sql += ` WHERE client_id = ?`; params.push(clientId); }
    sql += ` ORDER BY created_at DESC LIMIT ?`;
    params.push(limit);
    return dbAll(sql, params);
}

async function getClientNames(clientIds) {
    const map = {};
    for (const cid of [...new Set(clientIds)].filter(Boolean)) {
        const row = await dbGet('SELECT nama FROM clients WHERE client_id = ?', [cid]);
        map[cid] = row?.nama || cid;
    }
    return map;
}

async function listActiveClients() {
    return dbAll(`SELECT client_id, nama FROM clients WHERE status = 'active' ORDER BY nama`).catch(() => []);
}

async function getSnapshotById(id) {
    return dbGet(
        `SELECT s.*, c.nama as client_name
         FROM client_strategy_snapshots s
         LEFT JOIN clients c ON s.client_id = c.client_id
         WHERE s.id = ?`,
        [Number(id)]
    );
}

async function listEvolve({ clientId }) {
    const where = clientId ? 'WHERE css.client_id=?' : '';
    const params = clientId ? [clientId] : [];
    return dbAll(`
        SELECT css.id, css.client_id, css.report_type, css.division, css.executive_summary, css.created_at,
               c.nama as client_name,
               COALESCE(COUNT(saq.id),0) as total_actions,
               COALESCE(SUM(CASE WHEN saq.status='done' THEN 1 ELSE 0 END),0) as done_actions,
               COALESCE(SUM(CASE WHEN saq.status='failed' THEN 1 ELSE 0 END),0) as failed_actions,
               COALESCE(SUM(CASE WHEN saq.approval_status='pending' THEN 1 ELSE 0 END),0) as pending_approvals
        FROM client_strategy_snapshots css
        JOIN clients c ON c.client_id = css.client_id
        LEFT JOIN strategy_action_queue saq ON saq.snapshot_id = css.id
        ${where}
        GROUP BY css.id
        ORDER BY css.created_at DESC
        LIMIT 20`, params);
}

async function listProof({ clientId, division }) {
    let q = `SELECT saq.*, c.nama as client_name
             FROM strategy_action_queue saq
             JOIN clients c ON c.client_id = saq.client_id
             WHERE saq.metric_value_before IS NOT NULL`;
    const params = [];
    if (clientId) { q += ' AND saq.client_id=?'; params.push(clientId); }
    if (division)  { q += ' AND saq.division=?'; params.push(division); }
    q += ' ORDER BY saq.metric_checked_at DESC, saq.updated_at DESC LIMIT 50';
    return dbAll(q, params);
}

async function insertPhaseAdvance({ snapId, clientId, reportType, phase }) {
    return dbRun(
        `INSERT INTO strategy_action_audit_log
         (action_id, client_id, report_type, event_type, risk_level, status_before, status_after, created_at)
         VALUES (?,?,?,'phase_advance','low','auto',?,datetime('now'))`,
        [snapId, clientId, reportType, phase]
    );
}

async function listStrategyActions({ status, limit }) {
    return dbAll(
        `SELECT saq.id, saq.client_id, c.nama AS client_name, saq.action_area, saq.recommendation,
                saq.priority, saq.status, saq.approval_status, saq.queue_type, saq.created_at, saq.updated_at
         FROM strategy_action_queue saq
         LEFT JOIN clients c ON c.client_id = saq.client_id
         WHERE saq.status=? ORDER BY saq.updated_at DESC LIMIT ?`,
        [status, limit]
    );
}

async function approveAndMarkQueue(ids) {
    const placeholders = ids.map(() => '?').join(',');
    return dbRun(
        `UPDATE strategy_action_queue
         SET approval_status='approved',
             queue_type='worker',
             status='proposed',
             approved_at=datetime('now'),
             approval_note=COALESCE(approval_note, 'approved via /api/admin/strategy/execute')
         WHERE id IN (${placeholders})`,
        ids
    );
}

// ─── Playbooks (DB-based) ─────────────────────────────────────────────
async function listPlaybooks() {
    return dbAll(`SELECT * FROM playbooks ORDER BY win_rate DESC, updated_at DESC`);
}

async function getPlaybookByNiche(niche) {
    return dbGet(`SELECT * FROM playbooks WHERE niche = ?`, [niche]);
}

async function getPlaybookByIdOrNiche(idOrNiche) {
    const n = Number(idOrNiche);
    if (Number.isInteger(n) && n > 0) {
        return dbGet(`SELECT * FROM playbooks WHERE id = ?`, [n]);
    }
    return dbGet(`SELECT * FROM playbooks WHERE niche = ?`, [String(idOrNiche)]);
}

async function upsertPlaybook(niche, { title, division, client_count, win_rate, strategies, metadata }) {
    return dbRun(
        `INSERT INTO playbooks (niche, title, division, client_count, win_rate, strategies_json, metadata_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(niche) DO UPDATE SET title=excluded.title, division=excluded.division,
         client_count=excluded.client_count, win_rate=excluded.win_rate,
         strategies_json=excluded.strategies_json, metadata_json=excluded.metadata_json,
         updated_at=excluded.updated_at`,
        [niche, title || niche, division || 'general', client_count || 0, win_rate || 0,
         JSON.stringify(strategies || []), JSON.stringify(metadata || {})]
    );
}

async function deletePlaybookByNiche(niche) {
    return dbRun(`DELETE FROM playbooks WHERE niche = ?`, [niche]);
}

async function schedulePlaybook({ niche, client_id, division = 'bi' }) {
    return dbRun(
        `INSERT OR IGNORE INTO playbooks (niche, title, division, strategies_json) VALUES (?,?,?,?)`,
        [niche, `Playbook: ${niche}`, division, '[]']
    );
}

async function getLatestSnapshotIdForClient(clientId) {
    const row = await dbGet(`SELECT id FROM client_strategy_snapshots WHERE client_id=? ORDER BY id DESC LIMIT 1`, [clientId]);
    return row?.id || 0;
}

async function insertPlaybookApplyAction({ snapId, clientId, division, recommendation, expectedOutcome }) {
    return dbRun(
        `INSERT INTO strategy_action_queue
         (snapshot_id, client_id, report_type, action_area, priority, recommendation, expected_outcome, division, approval_status, queue_type)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [snapId, clientId, 'playbook_apply', division || 'bi', 'high',
         recommendation.slice(0, 500), expectedOutcome || '', division || 'bi', 'pending', 'brain']
    );
}

async function getPlaybookStrategies(playbookId) {
    const row = await dbGet(`SELECT * FROM playbooks WHERE id=?`, [playbookId]);
    if (!row) return null;
    return {
        playbook: row,
        strategies: parseStrategiesJson(row.strategies_json),
    };
}

function parseStrategiesJson(raw) {
    if (!raw) return [];
    try { return JSON.parse(raw); } catch { return []; }
}

async function insertPlaybookToQueue({ clientId, recommendation, snapshotId = 0, reportType = 'playbook' }) {
    return dbRun(
        `INSERT INTO strategy_action_queue (snapshot_id, client_id, report_type, action_area, recommendation, priority, approval_status, created_at)
         VALUES (?,?,?,'strategy',?,'medium','pending',datetime('now'))`,
        [snapshotId, clientId, reportType, recommendation]
    );
}

module.exports = {
    listHistory,
    listTimeline,
    getClientNames,
    listActiveClients,
    getSnapshotById,
    listEvolve,
    listProof,
    insertPhaseAdvance,
    listStrategyActions,
    approveAndMarkQueue,
    listPlaybooks,
    getPlaybookByNiche,
    getPlaybookByIdOrNiche,
    upsertPlaybook,
    deletePlaybookByNiche,
    schedulePlaybook,
    getLatestSnapshotIdForClient,
    insertPlaybookApplyAction,
    getPlaybookStrategies,
    insertPlaybookToQueue,
};
