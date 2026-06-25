// filepath: backend/modules/strategy/schemas.js
// Inline validation for strategy + playbook module (Phase 1 of master.md rebuild, slice 4).
// Pattern: plain helpers + isString/isNonEmpty/isInt/validate functions.
// No joi/zod dependency (consistent with clients/ads/queues modules).

const NICHE_RE = /^[a-zA-Z0-9_-]+$/;
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 50;

function isString(v) { return typeof v === 'string'; }
function isNonEmpty(v) { return isString(v) && v.trim().length > 0; }
function isInt(v) { return Number.isInteger(Number(v)) && Number(v) >= 0; }
function isOptional(v) { return v === undefined || v === null; }
function clampLimit(v, dflt = DEFAULT_LIMIT, max = MAX_LIMIT) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return dflt;
    return Math.min(Math.floor(n), max);
}
function sanitizeNiche(raw) {
    return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

// ─── List / query schemas ────────────────────────────────────────────
function listHistoryQuery(q) {
    const errs = [];
    if (q.client_id !== undefined && !isString(q.client_id)) errs.push({ path: 'client_id', msg: 'client_id must be string' });
    if (q.limit !== undefined && !isInt(q.limit)) errs.push({ path: 'limit', msg: 'limit must be integer' });
    if (q.offset !== undefined && !isInt(q.offset)) errs.push({ path: 'offset', msg: 'offset must be integer' });
    return {
        ok: errs.length === 0,
        value: {
            clientId: q.client_id ? String(q.client_id) : null,
            limit: clampLimit(q.limit, 50, 200),
            offset: q.offset ? Math.max(0, Number(q.offset)) : 0,
        },
        errors: errs,
    };
}

function listTimelineQuery(q) {
    const errs = [];
    if (q.client_id !== undefined && !isString(q.client_id)) errs.push({ path: 'client_id', msg: 'client_id must be string' });
    if (q.limit !== undefined && !isInt(q.limit)) errs.push({ path: 'limit', msg: 'limit must be integer' });
    return {
        ok: errs.length === 0,
        value: {
            clientId: q.client_id ? String(q.client_id) : null,
            limit: clampLimit(q.limit, 100, 500),
        },
        errors: errs,
    };
}

function compareQuery(q) {
    const errs = [];
    const id1 = Number(q.id1);
    const id2 = Number(q.id2);
    if (!isInt(id1) || id1 <= 0) errs.push({ path: 'id1', msg: 'id1 must be positive integer' });
    if (!isInt(id2) || id2 <= 0) errs.push({ path: 'id2', msg: 'id2 must be positive integer' });
    return { ok: errs.length === 0, value: { id1, id2 }, errors: errs };
}

function evolveQuery(q) {
    const errs = [];
    if (q.clientId !== undefined && !isString(q.clientId)) errs.push({ path: 'clientId', msg: 'clientId must be string' });
    return { ok: errs.length === 0, value: { clientId: q.clientId ? String(q.clientId) : null }, errors: errs };
}

function proofQuery(q) {
    const errs = [];
    if (q.clientId !== undefined && !isString(q.clientId)) errs.push({ path: 'clientId', msg: 'clientId must be string' });
    if (q.division !== undefined && !isString(q.division)) errs.push({ path: 'division', msg: 'division must be string' });
    if (q.outcome !== undefined && !['win', 'loss', 'neutral'].includes(q.outcome)) {
        errs.push({ path: 'outcome', msg: 'outcome must be win|loss|neutral' });
    }
    return {
        ok: errs.length === 0,
        value: {
            clientId: q.clientId ? String(q.clientId) : null,
            division: q.division ? String(q.division) : null,
            outcome: q.outcome || null,
        },
        errors: errs,
    };
}

function actionsListQuery(q) {
    const errs = [];
    if (q.status !== undefined && !isString(q.status)) errs.push({ path: 'status', msg: 'status must be string' });
    if (q.limit !== undefined && !isInt(q.limit)) errs.push({ path: 'limit', msg: 'limit must be integer' });
    return {
        ok: errs.length === 0,
        value: {
            status: q.status ? String(q.status) : 'done',
            limit: clampLimit(q.limit, 50, 200),
        },
        errors: errs,
    };
}

// ─── Body schemas ────────────────────────────────────────────────────
function executeBody(b) {
    const errs = [];
    if (isOptional(b.id) && isOptional(b.ids)) {
        errs.push({ path: 'body', msg: 'id or ids wajib diisi' });
    }
    let id = 0;
    if (!isOptional(b.id)) {
        const n = Number(b.id);
        if (!isInt(n) || n <= 0) errs.push({ path: 'id', msg: 'id must be positive integer' });
        else id = n;
    }
    let ids = [];
    if (!isOptional(b.ids)) {
        if (!Array.isArray(b.ids)) errs.push({ path: 'ids', msg: 'ids must be array' });
        else {
            for (const raw of b.ids) {
                const n = Number(raw);
                if (!isInt(n) || n <= 0) { errs.push({ path: 'ids[]', msg: 'each id must be positive integer' }); break; }
                if (!ids.includes(n)) ids.push(n);
            }
        }
    }
    return { ok: errs.length === 0, value: { id, ids }, errors: errs };
}

function parseBody(b) {
    const errs = [];
    if (!isNonEmpty(b.recommendation)) errs.push({ path: 'recommendation', msg: 'recommendation wajib diisi' });
    if (b.platform !== undefined && !isString(b.platform)) errs.push({ path: 'platform', msg: 'platform must be string' });
    return {
        ok: errs.length === 0,
        value: {
            recommendation: isNonEmpty(b.recommendation) ? String(b.recommendation) : '',
            platform: b.platform ? String(b.platform) : 'google_ads',
        },
        errors: errs,
    };
}

const VALID_PHASES = ['hypothesize', 'test', 'measure', 'learn', 'implement', 'maintain'];

function advanceBody(b) {
    const errs = [];
    const sid = Number(b.strategyId);
    if (!isInt(sid) || sid <= 0) errs.push({ path: 'strategyId', msg: 'strategyId wajib positif integer' });
    if (!isNonEmpty(b.phase)) errs.push({ path: 'phase', msg: 'phase wajib diisi' });
    else if (!VALID_PHASES.includes(String(b.phase))) errs.push({ path: 'phase', msg: `phase must be one of ${VALID_PHASES.join('|')}` });
    return {
        ok: errs.length === 0,
        value: { strategyId: sid, phase: isNonEmpty(b.phase) ? String(b.phase) : '' },
        errors: errs,
    };
}

function playbookUpsertBody(b) {
    const errs = [];
    if (b.title !== undefined && !isString(b.title)) errs.push({ path: 'title', msg: 'title must be string' });
    if (b.division !== undefined && !isString(b.division)) errs.push({ path: 'division', msg: 'division must be string' });
    if (b.client_count !== undefined) {
        const cc = Number(b.client_count);
        if (!Number.isFinite(cc) || cc < 0 || !Number.isInteger(cc)) errs.push({ path: 'client_count', msg: 'client_count must be non-negative integer' });
    }
    if (b.win_rate !== undefined) {
        const wr = Number(b.win_rate);
        if (!Number.isFinite(wr) || wr < 0 || wr > 100) errs.push({ path: 'win_rate', msg: 'win_rate must be 0-100' });
    }
    if (b.strategies !== undefined && !Array.isArray(b.strategies)) errs.push({ path: 'strategies', msg: 'strategies must be array' });
    if (b.metadata !== undefined && (typeof b.metadata !== 'object' || Array.isArray(b.metadata))) {
        errs.push({ path: 'metadata', msg: 'metadata must be object' });
    }
    return {
        ok: errs.length === 0,
        value: {
            title: b.title ? String(b.title) : null,
            division: b.division ? String(b.division) : 'general',
            client_count: b.client_count ? Number(b.client_count) : 0,
            win_rate: b.win_rate ? Number(b.win_rate) : 0,
            strategies: Array.isArray(b.strategies) ? b.strategies : [],
            metadata: (b.metadata && typeof b.metadata === 'object') ? b.metadata : {},
        },
        errors: errs,
    };
}

function playbookGenerateBody(b) {
    const errs = [];
    if (!isNonEmpty(b.niche)) errs.push({ path: 'niche', msg: 'niche wajib diisi' });
    if (!isNonEmpty(b.client_id)) errs.push({ path: 'client_id', msg: 'client_id wajib diisi' });
    return {
        ok: errs.length === 0,
        value: {
            niche: isNonEmpty(b.niche) ? sanitizeNiche(b.niche) : '',
            client_id: b.client_id ? String(b.client_id) : null,
        },
        errors: errs,
    };
}

function playbookApplyBody(b) {
    const errs = [];
    const pid = b.playbook_id || b.strategyId;
    const cid = b.client_id || b.clientId;
    if (!pid) errs.push({ path: 'playbook_id', msg: 'playbook_id wajib diisi' });
    if (!cid) errs.push({ path: 'client_id', msg: 'client_id wajib diisi' });
    if (b.strategy_idx === undefined || b.strategy_idx === null) errs.push({ path: 'strategy_idx', msg: 'strategy_idx wajib diisi' });
    return {
        ok: errs.length === 0,
        value: {
            playbook_id: pid ? String(pid) : '',
            client_id: cid ? String(cid) : '',
            strategy_idx: b.strategy_idx !== undefined ? Number(b.strategy_idx) : 0,
        },
        errors: errs,
    };
}

function playbookToQueueBody(b) {
    const errs = [];
    const pid = Number(b.playbookId);
    if (!isInt(pid) || pid <= 0) errs.push({ path: 'playbookId', msg: 'playbookId wajib positif integer' });
    if (!isNonEmpty(b.clientId)) errs.push({ path: 'clientId', msg: 'clientId wajib diisi' });
    return {
        ok: errs.length === 0,
        value: {
            playbookId: pid,
            clientId: isNonEmpty(b.clientId) ? String(b.clientId) : '',
        },
        errors: errs,
    };
}

module.exports = {
    MODULE_VERSION: 'strategy-1.0.0-phase1',
    sanitizeNiche,
    listHistoryQuery,
    listTimelineQuery,
    compareQuery,
    evolveQuery,
    proofQuery,
    actionsListQuery,
    executeBody,
    parseBody,
    advanceBody,
    playbookUpsertBody,
    playbookGenerateBody,
    playbookApplyBody,
    playbookToQueueBody,
};
