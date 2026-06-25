// filepath: backend/modules/strategy/service.js
// Business logic for strategy + playbook module.
// Phase 1 of master.md rebuild, slice 4.
// Wraps scripts/strategy-executor.js + scripts/queue-system.js + scripts/ai-strategy-executor-agent.js
// Plus custom logic for playbooks, history, timeline, evolve, proof.

const repository = require('./repository');

let _strategyExecutor;
let _queueSystem;
function loadStrategyExecutor() {
    if (!_strategyExecutor) _strategyExecutor = require('../../../scripts/strategy-executor');
    return _strategyExecutor;
}
function loadQueueSystem() {
    if (!_queueSystem) _queueSystem = require('../../../scripts/queue-system');
    return _queueSystem;
}

// ─── Reads ────────────────────────────────────────────────────────────
async function getHistory(query) {
    try {
        const { rows, total } = await repository.listHistory(query);
        return {
            ok: true,
            data: {
                items: rows,
                total,
                limit: query.limit,
                offset: query.offset,
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function getTimeline(query) {
    try {
        const rows = await repository.listTimeline(query);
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
        const winning = [];
        for (const [month, strats] of Object.entries(byMonth)) {
            const best = strats.reduce((a, b) => (b.confidence || 0) > (a.confidence || 0) ? b : a, strats[0]);
            if (best && best.confidence >= 0.7) winning.push({ month, ...best });
        }
        const clientNames = await repository.getClientNames(items.map(i => i.clientId));
        const clients = await repository.listActiveClients();
        return {
            ok: true,
            data: {
                items: items.map(i => ({ ...i, clientName: clientNames[i.clientId] || i.clientId })),
                byMonth,
                winning: winning.map(w => ({ ...w, clientName: clientNames[w.clientId] || w.clientId })),
                clients,
                total: items.length,
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function getCompare({ id1, id2 }) {
    try {
        const [s1, s2] = await Promise.all([
            repository.getSnapshotById(id1),
            repository.getSnapshotById(id2),
        ]);
        if (!s1 || !s2) {
            return { ok: false, error: { code: 'NOT_FOUND', message: 'Snapshot not found' } };
        }
        const format = (s) => ({
            id: s.id, clientId: s.client_id, clientName: s.client_name,
            reportType: s.report_type, summary: s.executive_summary,
            confidence: s.confidence_score, status: s.status, createdAt: s.created_at,
            recommendations: parseJsonSafe(s.recommendations_json, {}),
            metrics: parseJsonSafe(s.metrics_json, {}),
        });
        return {
            ok: true,
            data: {
                snapshot1: format(s1),
                snapshot2: format(s2),
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function getEvolve(query) {
    try {
        const rows = await repository.listEvolve(query);
        const divLabel = { bi: 'Strategy', analytics: 'Analytics', ads: 'Google Ads', seo: 'SEO', meta: 'Meta Ads' };
        const strategies = rows.map(s => {
            const total = s.total_actions || 0;
            const done = s.done_actions || 0;
            const failed = s.failed_actions || 0;
            const pending = s.pending_approvals || 0;
            let current_phase = 'hypothesize';
            if (total === 0) current_phase = 'hypothesize';
            else if (pending > 0 && done === 0) current_phase = 'test';
            else if (done > 0 && done < total * 0.4) current_phase = 'measure';
            else if (done >= total * 0.4 && done < total * 0.75) current_phase = 'learn';
            else if (done >= total * 0.75 && failed > done * 0.3) current_phase = 'implement';
            else if (done >= total * 0.75) current_phase = 'maintain';
            const outcome = failed >= total * 0.5 ? 'loss' : done >= total * 0.75 ? 'win' : null;
            let current_insight = s.executive_summary || null;
            if (current_insight && current_insight.startsWith('{')) {
                try {
                    const p = JSON.parse(current_insight);
                    current_insight = p.summary || p.text || null;
                } catch { /* keep raw */ }
            }
            if (current_insight) {
                current_insight = current_insight.replace(/[{}"\[\]]/g, '').slice(0, 200).trim();
            }
            return {
                id: s.id, client_id: s.client_id, client_name: s.client_name,
                strategy_name: `${divLabel[s.division] || (s.division || '').toUpperCase()} — ${(s.report_type || '').replace(/_/g, ' ')}`,
                division: s.division || 'bi',
                current_phase, outcome,
                started_at: s.created_at,
                current_insight,
                total_actions: total, done_actions: done,
            };
        });
        return { ok: true, data: { strategies } };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function getProof(query) {
    try {
        const rows = await repository.listProof(query);
        const proofs = rows.map(r => {
            const delta = parseFloat(r.metric_delta_pct || 0);
            const po = delta > 10 ? 'win' : delta < -10 ? 'loss' : 'neutral';
            if (query.outcome && po !== query.outcome) return null;
            const before = r.metric_value_before != null ? Number(r.metric_value_before) : null;
            const after = r.metric_value_after != null ? Number(r.metric_value_after) : null;
            const recText = r.recommendation
                ? String(r.recommendation).replace(/[{}"\[\]]/g, '').slice(0, 120)
                : (r.action_area || '');
            return {
                id: r.id,
                strategy_name: recText,
                division: r.division,
                client_name: r.client_name,
                outcome: po,
                measured_at: r.metric_checked_at || r.updated_at,
                notes: r.last_result ? String(r.last_result).slice(0, 200) : null,
                metrics: [{
                    label: r.primary_metric || r.action_area || 'Metrik Utama',
                    before: before != null ? (Number.isInteger(before) ? before : before.toFixed(2)) : '–',
                    after: after != null ? (Number.isInteger(after) ? after : after.toFixed(2)) : '–',
                    delta_pct: delta.toFixed(1),
                }],
            };
        }).filter(Boolean);
        return { ok: true, data: { proofs } };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function getStrategyActions(query) {
    try {
        const rows = await repository.listStrategyActions(query);
        return { ok: true, data: { items: rows } };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

// ─── Writes (strategy) ────────────────────────────────────────────────
async function advancePhase({ strategyId, phase }) {
    try {
        const { getDb } = require('../../shared/db');
        const db = getDb();
        const snap = await new Promise((resolve, reject) => {
            db.get(`SELECT id, client_id, report_type FROM client_strategy_snapshots WHERE id=?`, [Number(strategyId)], (err, row) => {
                if (err) return reject(err);
                resolve(row);
            });
        });
        if (!snap) return { ok: false, error: { code: 'NOT_FOUND', message: 'Strategi tidak ditemukan' } };
        await repository.insertPhaseAdvance({
            snapId: snap.id, clientId: snap.client_id, reportType: snap.report_type, phase,
        });
        return { ok: true, data: { phase, strategyId: snap.id } };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function executeItems({ id, ids }) {
    try {
        const approvedIds = [];
        if (id > 0) approvedIds.push(id);
        for (const raw of ids) {
            const n = Number(raw);
            if (n > 0 && !approvedIds.includes(n)) approvedIds.push(n);
        }
        if (approvedIds.length > 0) {
            await repository.approveAndMarkQueue(approvedIds);
        }
        const { processQueues } = loadQueueSystem();
        const result = await processQueues();
        const touched = Number(result?.dispatch?.dispatched || 0) + Number(result?.executorResult?.run || 0);
        return {
            ok: true,
            data: {
                success: true,
                runner: 'queue-processor',
                approvedIds,
                touched,
                result,
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function parseRecommendation({ recommendation, platform }) {
    try {
        const { parseRecommendationToOp } = loadStrategyExecutor();
        const op = await parseRecommendationToOp(String(recommendation), { platform });
        return { ok: true, data: { success: true, op } };
    } catch (e) {
        return { ok: false, error: { code: 'PARSE_FAILED', message: e.message } };
    }
}

async function playbookToQueue({ playbookId, clientId }) {
    try {
        const data = await repository.getPlaybookStrategies(playbookId);
        if (!data) return { ok: false, error: { code: 'NOT_FOUND', message: 'Playbook not found' } };
        const strategies = data.strategies || [];
        for (const s of strategies) {
            const rec = (s && s.action) ? s.action : (typeof s === 'string' ? s : JSON.stringify(s));
            await repository.insertPlaybookToQueue({ clientId, recommendation: rec });
        }
        return {
            ok: true,
            data: { ok: true, count: strategies.length, timestamp: new Date().toISOString() },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

// ─── Playbooks (DB-based) ────────────────────────────────────────────
async function listPlaybooksService() {
    try {
        const rows = await repository.listPlaybooks();
        return {
            ok: true,
            data: {
                playbooks: rows.map(r => ({
                    ...r,
                    strategies: parseJsonSafe(r.strategies_json, []),
                    metadata: parseJsonSafe(r.metadata_json, {}),
                })),
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function getPlaybookByNicheService(niche) {
    try {
        const row = await repository.getPlaybookByNiche(niche);
        if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: 'Playbook not found' } };
        return {
            ok: true,
            data: {
                ...row,
                strategies: parseJsonSafe(row.strategies_json, []),
                metadata: parseJsonSafe(row.metadata_json, {}),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function upsertPlaybookService(niche, body) {
    try {
        const result = await repository.upsertPlaybook(niche, body);
        return {
            ok: true,
            data: {
                success: true,
                id: result?.lastID || null,
                niche,
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function deletePlaybookService(niche) {
    try {
        const result = await repository.deletePlaybookByNiche(niche);
        const deleted = result?.changes || 0;
        if (deleted === 0) {
            return { ok: false, error: { code: 'NOT_FOUND', message: 'Playbook not found' } };
        }
        return {
            ok: true,
            data: { success: true, deleted, niche, timestamp: new Date().toISOString() },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function schedulePlaybookService({ niche, client_id }) {
    try {
        await repository.schedulePlaybook({ niche, client_id });
        return {
            ok: true,
            data: {
                ok: true,
                message: `Playbook untuk niche "${niche}" dijadwalkan`,
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

async function applyPlaybookService({ playbook_id, client_id, strategy_idx }) {
    try {
        const pb = await repository.getPlaybookByIdOrNiche(playbook_id);
        if (!pb) return { ok: false, error: { code: 'NOT_FOUND', message: 'Playbook tidak ditemukan' } };
        const strategies = parseJsonSafe(pb.strategies_json, []);
        const strat = strategies[strategy_idx] || strategies[0];
        const recText = strat
            ? (typeof strat === 'string' ? strat : JSON.stringify(strat))
            : `Terapkan playbook ${pb.title}`;
        const snapId = await repository.getLatestSnapshotIdForClient(client_id);
        await repository.insertPlaybookApplyAction({
            snapId,
            clientId: client_id,
            division: pb.division || 'bi',
            recommendation: recText,
            expectedOutcome: strat?.expected_outcome || '',
        });
        return {
            ok: true,
            data: {
                ok: true,
                success: true,
                message: `Strategi dari playbook "${pb.title}" masuk antrian persetujuan`,
                timestamp: new Date().toISOString(),
            },
        };
    } catch (e) {
        return { ok: false, error: { code: 'INTERNAL', message: e.message } };
    }
}

// ─── Helpers ──────────────────────────────────────────────────────────
function parseJsonSafe(raw, fallback) {
    if (raw == null) return fallback;
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch { return fallback; }
}

module.exports = {
    getHistory,
    getTimeline,
    getCompare,
    getEvolve,
    getProof,
    getStrategyActions,
    advancePhase,
    executeItems,
    parseRecommendation,
    playbookToQueue,
    listPlaybooksService,
    getPlaybookByNicheService,
    upsertPlaybookService,
    deletePlaybookService,
    schedulePlaybookService,
    applyPlaybookService,
};
