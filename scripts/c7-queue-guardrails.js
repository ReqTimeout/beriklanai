#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { ensureStrategistTables } = require('./pipeline-strategist');

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve) => db.close(() => resolve()));
}

function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function normalizeText(value, maxLen = 220) {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, Math.max(1, Number(maxLen || 220)));
}

function parseJsonSafe(value, fallback = {}) {
    try {
        if (value === null || value === undefined || value === '') return fallback;
        const parsed = JSON.parse(value);
        return (parsed === null || parsed === undefined) ? fallback : parsed;
    } catch (_) {
        return fallback;
    }
}

function parseJsonArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw === null || raw === undefined) return [];
    const text = String(raw || '').trim();
    if (!text) return [];
    try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return text
            .split(',')
            .map((item) => String(item || '').trim())
            .filter(Boolean);
    }
}

function hasGoogleAdsService(layananRaw) {
    const items = parseJsonArray(layananRaw).map((item) => String(item || '').toLowerCase().trim());
    if (items.some((item) => ['google-ads', 'google_ads', 'googleads'].includes(item))) return true;

    const text = String(layananRaw || '').toLowerCase();
    if (!text) return false;
    return text.includes('google-ads') || text.includes('google_ads') || text.includes('google ads');
}

function normalizePriority(priority) {
    const key = String(priority || '').trim().toLowerCase();
    if (['critical', 'high', 'medium', 'low'].includes(key)) return key;
    return 'medium';
}

function tableNameSafe(name) {
    return String(name || '').replace(/[^a-zA-Z0-9_]/g, '');
}

async function tableExists(db, tableName) {
    const safe = tableNameSafe(tableName);
    if (!safe) return false;
    const row = await dbGet(
        db,
        `SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
        [safe]
    );
    return Boolean(row && row.ok === 1);
}

async function getTableColumns(db, tableName) {
    const safe = tableNameSafe(tableName);
    if (!safe) return [];
    const rows = await dbAll(db, `PRAGMA table_info(${safe})`);
    return rows.map((row) => String(row.name || '').trim()).filter(Boolean);
}

async function ensureQueueSourceRefColumn(db) {
    const columns = await getTableColumns(db, 'strategy_action_queue');
    if (!columns.includes('source_ref')) {
        await dbRun(db, `ALTER TABLE strategy_action_queue ADD COLUMN source_ref TEXT`);
    }
}

async function getTargetClients(db, clientId = null) {
    const whereClient = clientId ? 'AND c.client_id = ?' : '';
    const params = clientId ? [String(clientId).trim()] : [];

    const rows = await dbAll(
        db,
        `SELECT c.client_id, c.nama, c.layanan
         FROM clients c
         WHERE c.status IN ('active', 'pending-data') ${whereClient}
         ORDER BY c.client_id`,
        params
    );

    return rows.filter((row) => hasGoogleAdsService(row.layanan));
}

async function getLatestSnapshotId(db, clientId) {
    const row = await dbGet(
        db,
        `SELECT id
         FROM client_strategy_snapshots
         WHERE client_id = ?
         ORDER BY id DESC
         LIMIT 1`,
        [clientId]
    );

    return row?.id ? Number(row.id) : 0;
}

function mapDiagnosisActionArea(raw = '') {
    const text = String(raw || '').toLowerCase();
    if (text.includes('landing')) return 'landing-page';
    if (text.includes('tracking')) return 'tracking-setup';
    if (text.includes('keyword')) return 'keyword-optimization';
    if (text.includes('bid') || text.includes('daypart')) return 'bidding-strategy';
    if (text.includes('audience')) return 'audience-targeting';
    if (text.includes('creative')) return 'creative-testing';
    if (text.includes('meta')) return 'Meta Ads';
    if (text.includes('google')) return 'Google Ads';
    return 'general-strategy';
}

function workerForActionArea(actionArea = '') {
    const area = String(actionArea || '').toLowerCase();
    if (area.includes('landing-page')) return 'Landing-Page-Audit';
    if (area.includes('tracking')) return 'Daily-Accountability';
    if (area.includes('meta ads')) return 'Meta-Patrol';
    if (area.includes('keyword') || area.includes('bidding') || area.includes('audience') || area.includes('creative') || area.includes('google ads')) {
        return 'Ads-Patrol';
    }
    return 'Daily-Accountability';
}

function primaryMetricForActionArea(actionArea = '') {
    const area = String(actionArea || '').toLowerCase();
    if (area.includes('landing-page') || area.includes('tracking')) return 'Conversion Rate / Bounce Rate';
    if (area.includes('keyword') || area.includes('bidding') || area.includes('google ads')) return 'CPA / Conversions';
    if (area.includes('creative')) return 'CTR / Conversions';
    if (area.includes('audience')) return 'CPA / Conversion Rate';
    if (area.includes('meta ads')) return 'CPA / ROAS';
    return 'Objective Fit Score';
}

function parseExpectedImpactFromReason(reason = '') {
    const text = String(reason || '').trim();
    if (!text) return '';
    const hit = text.match(/expected_impact=([^;]+)/i);
    if (hit && hit[1]) return normalizeText(hit[1], 200);
    return normalizeText(text, 200);
}

function recommendationFromKeyword(row = {}) {
    const keyword = normalizeText(row.keyword_text, 120);
    const campaign = normalizeText(row.campaign_id, 120) || 'unknown-campaign';
    const matchType = normalizeText(row.match_type, 24).toUpperCase() || 'UNKNOWN';
    const category = String(row.category || '').toLowerCase();

    if (category === 'negative') {
        return `Add negative keyword \"${keyword}\" (${matchType}) pada campaign ${campaign}.`;
    }
    if (category === 'match_type_change') {
        return `Ubah match type keyword \"${keyword}\" menjadi ${matchType} pada campaign ${campaign}.`;
    }
    return `Tambah keyword discovery \"${keyword}\" dengan match type ${matchType} pada campaign ${campaign}.`;
}

function parseBidModifierPercent(text = '') {
    const normalized = String(text || '');
    const patterns = [
        /bid_modifier\s*:\s*([+-]?\d{1,3})\s*%/i,
        /bid(?:ding)?(?:\s+modifier)?[^0-9+-]*([+-]?\d{1,3})\s*%/i,
        /([+-]\d{1,3})\s*%[^a-zA-Z0-9]{0,6}(?:bid|modifier)/i,
    ];

    for (const pattern of patterns) {
        const hit = normalized.match(pattern);
        if (!hit || !hit[1]) continue;
        const pct = Number(hit[1]);
        if (Number.isFinite(pct)) return pct;
    }

    return null;
}

function classifyApprovalPolicy(candidate = {}) {
    const recommendation = String(candidate.recommendation || '');
    const text = recommendation.toLowerCase();
    const meta = candidate.meta || {};

    const category = String(meta.category || '').toLowerCase();
    const evidenceRule = String(meta.evidenceRule || '').toLowerCase();

    const isInformationalNegative =
        String(candidate.sourceTable || '') === 'keyword_intelligence'
        && category === 'negative'
        && (
            evidenceRule === 'informational_intent'
            || /(how to|what is|tutorial|guide|panduan|cara|apa itu|tips|strategi|strategy|tools)/i.test(String(meta.keywordText || ''))
        );

    const bidModifierPct = parseBidModifierPercent(recommendation);
    const metadataUpdate = /(metadata|label|naming|utm|tagging|annotation)/i.test(recommendation);

    if (/(pause[_\s-]?(campaign|adgroup|ad group)|hentikan\s+(campaign|adgroup)|matikan\s+(campaign|adgroup)|pause_location|pause_device|pause_hour|pause_or_replace)/i.test(recommendation)) {
        return {
            approvalStatus: 'pending',
            ruleCode: 'manual_pause_or_destructive',
            riskLevel: 'high',
            reason: 'aksi pause/destruktif wajib manual review',
        };
    }

    if (/(increase budget|naikkan budget|budget naik|scale budget|alokasi budget|redistribusi budget|reallocate budget)/i.test(recommendation)) {
        return {
            approvalStatus: 'pending',
            ruleCode: 'manual_budget_change',
            riskLevel: 'high',
            reason: 'perubahan budget wajib manual review',
        };
    }

    if (bidModifierPct !== null && Math.abs(bidModifierPct) > 10) {
        return {
            approvalStatus: 'pending',
            ruleCode: 'manual_bid_modifier_gt_10',
            riskLevel: 'high',
            reason: `bid modifier ${bidModifierPct}% melebihi batas auto-approve`,
        };
    }

    if (/(landing page|landing_page|audit landing|final url|ganti url|lp change|landing experience)/i.test(recommendation)) {
        return {
            approvalStatus: 'pending',
            ruleCode: 'manual_landing_page_change',
            riskLevel: 'high',
            reason: 'perubahan/isu landing page wajib manual review',
        };
    }

    if (/(lookalike|audience expansion|expand audience|perluas jangkauan audience|create_lookalike)/i.test(recommendation)) {
        return {
            approvalStatus: 'pending',
            ruleCode: 'manual_audience_expansion',
            riskLevel: 'high',
            reason: 'ekspansi audience besar wajib manual review',
        };
    }

    if (isInformationalNegative) {
        return {
            approvalStatus: 'approved',
            ruleCode: 'allow_informational_negative_low_risk',
            riskLevel: 'low',
            reason: 'negative keyword informational low-risk',
        };
    }

    if (bidModifierPct !== null && Math.abs(bidModifierPct) <= 10) {
        return {
            approvalStatus: 'approved',
            ruleCode: 'allow_bid_modifier_le_10',
            riskLevel: 'low',
            reason: `bid modifier ${bidModifierPct}% dalam batas aman`,
        };
    }

    if (metadataUpdate) {
        return {
            approvalStatus: 'approved',
            ruleCode: 'allow_metadata_update',
            riskLevel: 'low',
            reason: 'perubahan metadata low-risk',
        };
    }

    return {
        approvalStatus: 'pending',
        ruleCode: 'manual_default_review',
        riskLevel: 'medium',
        reason: 'aksi di luar whitelist auto-approve C7',
    };
}

function buildApprovalNote(policy, candidate = {}) {
    const mode = policy.approvalStatus === 'approved' ? 'auto-approved' : 'manual-review';
    const sourceRef = normalizeText(candidate.sourceRef, 140);
    const sourceTable = normalizeText(candidate.sourceTable, 50);
    const upstreamRef = normalizeText(candidate.meta?.upstreamSourceRef, 120);

    const parts = [
        `c7-policy:${mode}`,
        `rule=${policy.ruleCode}`,
        `risk=${policy.riskLevel}`,
        `source_table=${sourceTable}`,
        `source_ref=${sourceRef}`,
        `reason=${policy.reason}`,
    ];

    if (upstreamRef) parts.push(`upstream_ref=${upstreamRef}`);
    return normalizeText(parts.join('; '), 480);
}

async function collectKeywordIntelligenceCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'keyword_intelligence')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, keyword_text, match_type, category, source, priority,
                source_ref, evidence_json, reason
         FROM keyword_intelligence
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 400`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const keyword = normalizeText(row.keyword_text, 140);
        if (!keyword) continue;

        const evidence = parseJsonSafe(row.evidence_json, {});
        candidates.push({
            clientId,
            sourceTable: 'keyword_intelligence',
            reportType: 'c7-keyword-intelligence',
            actionArea: 'keyword-optimization',
            priority: normalizePriority(row.priority),
            recommendation: recommendationFromKeyword(row),
            delegatedWorker: 'Ads-Patrol',
            expectedOutcome: normalizeText(row.reason || 'Meningkatkan kualitas traffic dan efisiensi keyword.', 220),
            primaryMetric: 'CPA / CTR / Conversion Rate',
            sourceRef: `keyword_intelligence:${row.id}`,
            meta: {
                category: String(row.category || '').toLowerCase(),
                source: String(row.source || '').toLowerCase(),
                evidenceRule: String(evidence.rule || '').toLowerCase(),
                keywordText: keyword,
                upstreamSourceRef: normalizeText(row.source_ref, 120),
            },
        });
    }

    return candidates;
}

async function collectCampaignDiagnosisCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'campaign_diagnosis')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, campaign_name, overall_status, prescriptions_json
         FROM campaign_diagnosis
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 120`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const prescriptions = parseJsonSafe(row.prescriptions_json, []);
        if (!Array.isArray(prescriptions) || prescriptions.length === 0) continue;

        for (let i = 0; i < prescriptions.length; i += 1) {
            const item = prescriptions[i] || {};
            const action = normalizeText(item.action, 260);
            if (!action || /no_op/i.test(action)) continue;

            const area = mapDiagnosisActionArea(item.action_area);
            const campaignLabel = normalizeText(row.campaign_name || row.campaign_id, 120) || 'unknown-campaign';

            candidates.push({
                clientId,
                sourceTable: 'campaign_diagnosis',
                reportType: 'c7-campaign-diagnosis',
                actionArea: area,
                priority: normalizePriority(item.priority),
                recommendation: `${action} (campaign ${campaignLabel}).`,
                delegatedWorker: workerForActionArea(area),
                expectedOutcome: normalizeText(item.expected_impact || `Perbaiki issue diagnosis dengan status ${row.overall_status || 'warning'}.`, 220),
                primaryMetric: primaryMetricForActionArea(area),
                sourceRef: `campaign_diagnosis:${row.id}:prescription:${i + 1}`,
                meta: {
                    diagnosisStatus: String(row.overall_status || '').toLowerCase(),
                    actionAreaRaw: normalizeText(item.action_area, 80),
                    upstreamSourceRef: `campaign_diagnosis:${row.id}`,
                },
            });
        }
    }

    return candidates;
}

async function collectDaypartingCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'dayparting_analysis')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, recommendations_json
         FROM dayparting_analysis
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 120`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const recommendations = parseJsonSafe(row.recommendations_json, []);
        if (!Array.isArray(recommendations)) continue;

        for (let i = 0; i < recommendations.length; i += 1) {
            const rec = recommendations[i] || {};
            const action = normalizeText(rec.action, 80);
            if (!action || /^no_op$/i.test(action)) continue;

            const start = rec.hour_start === null || rec.hour_start === undefined ? '*' : Number(rec.hour_start);
            const end = rec.hour_end === null || rec.hour_end === undefined ? '*' : Number(rec.hour_end);
            const reason = normalizeText(rec.reason, 180);

            candidates.push({
                clientId,
                sourceTable: 'dayparting_analysis',
                reportType: 'c7-dayparting-optimizer',
                actionArea: 'bidding-strategy',
                priority: normalizePriority(rec.priority),
                recommendation: `Dayparting ${action} untuk jam ${start}-${end} campaign ${normalizeText(row.campaign_id, 120)}. ${reason}`,
                delegatedWorker: 'Ads-Patrol',
                expectedOutcome: normalizeText(rec.expected_impact || 'Optimasi jam tayang untuk efisiensi CPA.', 220),
                primaryMetric: 'CPA / Conversions',
                sourceRef: `dayparting_analysis:${row.id}:rec:${i + 1}`,
                meta: {
                    upstreamSourceRef: `dayparting_analysis:${row.id}`,
                    action,
                },
            });
        }
    }

    return candidates;
}

async function collectLocationCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'location_optimization')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, location_name, recommended_action, reason
         FROM location_optimization
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 200`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const action = normalizeText(row.recommended_action, 80);
        if (!action || ['NO_OP', 'MAINTAIN'].includes(action.toUpperCase())) continue;

        const priority = /pause/i.test(action) ? 'high' : 'medium';
        const reason = normalizeText(row.reason, 220);
        const locationName = normalizeText(row.location_name, 100) || 'unknown-location';

        candidates.push({
            clientId,
            sourceTable: 'location_optimization',
            reportType: 'c7-location-optimizer',
            actionArea: 'Google Ads',
            priority,
            recommendation: `${action} pada lokasi ${locationName} untuk campaign ${normalizeText(row.campaign_id, 120)}.`,
            delegatedWorker: 'Ads-Patrol',
            expectedOutcome: parseExpectedImpactFromReason(reason) || 'Optimasi lokasi untuk efisiensi spend.',
            primaryMetric: 'CPA / Conversions',
            sourceRef: `location_optimization:${row.id}`,
            meta: {
                upstreamSourceRef: `location_optimization:${row.id}`,
                reason,
            },
        });
    }

    return candidates;
}

async function collectDeviceCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'device_optimization')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, device, recommended_action, reason
         FROM device_optimization
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 200`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const action = normalizeText(row.recommended_action, 80);
        if (!action || ['NO_OP', 'MAINTAIN'].includes(action.toUpperCase())) continue;

        const priority = /pause/i.test(action) ? 'high' : 'medium';
        const device = normalizeText(row.device, 40) || 'UNKNOWN';
        const reason = normalizeText(row.reason, 220);

        candidates.push({
            clientId,
            sourceTable: 'device_optimization',
            reportType: 'c7-device-optimizer',
            actionArea: 'Google Ads',
            priority,
            recommendation: `${action} pada device ${device} untuk campaign ${normalizeText(row.campaign_id, 120)}.`,
            delegatedWorker: 'Ads-Patrol',
            expectedOutcome: parseExpectedImpactFromReason(reason) || 'Optimasi bidding per device.',
            primaryMetric: 'CPA / Conversions',
            sourceRef: `device_optimization:${row.id}`,
            meta: {
                upstreamSourceRef: `device_optimization:${row.id}`,
                reason,
            },
        });
    }

    return candidates;
}

async function collectCreativeCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'ad_creative_tracking')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, ad_id, rank, recommendation, recommendation_json
         FROM ad_creative_tracking
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 180`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const recommendationCode = normalizeText(row.recommendation, 60).toUpperCase();
        if (!recommendationCode || ['NO_OP', 'KEEP_AS_IS', 'MAINTAIN'].includes(recommendationCode)) continue;

        const meta = parseJsonSafe(row.recommendation_json, {});
        const creativeRef = normalizeText(row.ad_id, 100) || `rank-${toNumber(row.rank, 0)}`;

        candidates.push({
            clientId,
            sourceTable: 'ad_creative_tracking',
            reportType: 'c7-ad-creative-tracker',
            actionArea: 'creative-testing',
            priority: normalizePriority(meta.priority || 'medium'),
            recommendation: `${recommendationCode} untuk creative ${creativeRef} pada campaign ${normalizeText(row.campaign_id, 120)}.`,
            delegatedWorker: 'Ads-Patrol',
            expectedOutcome: normalizeText(meta.expected_impact || 'Optimasi performa creative ads.', 220),
            primaryMetric: 'CTR / Conversions',
            sourceRef: `ad_creative_tracking:${row.id}`,
            meta: {
                upstreamSourceRef: `ad_creative_tracking:${row.id}`,
                reason: normalizeText(meta.reason, 180),
            },
        });
    }

    return candidates;
}

async function collectAudienceCandidates(db, clientId, lookbackDays) {
    if (!await tableExists(db, 'audience_setup')) return [];

    const rows = await dbAll(
        db,
        `SELECT id, campaign_id, list_name, action, reason
         FROM audience_setup
         WHERE client_id = ?
           AND datetime(created_at) >= datetime('now', ?)
         ORDER BY id DESC
         LIMIT 180`,
        [clientId, `-${Math.max(1, lookbackDays)} day`]
    );

    const candidates = [];
    for (const row of rows) {
        const action = normalizeText(row.action, 80).toUpperCase();
        if (!action || ['COLLECT_MORE_DATA', 'NO_OP', 'MAINTAIN'].includes(action)) continue;

        const priority = action === 'CREATE_LOOKALIKE' ? 'high' : 'medium';
        const listName = normalizeText(row.list_name, 120) || 'default-audience';
        const reason = normalizeText(row.reason, 220);

        candidates.push({
            clientId,
            sourceTable: 'audience_setup',
            reportType: 'c7-audience-setup',
            actionArea: 'audience-targeting',
            priority,
            recommendation: `${action} untuk audience \"${listName}\" pada campaign ${normalizeText(row.campaign_id, 120)}.`,
            delegatedWorker: 'Ads-Patrol',
            expectedOutcome: parseExpectedImpactFromReason(reason) || 'Optimasi audience targeting untuk konversi.',
            primaryMetric: 'CPA / Conversion Rate',
            sourceRef: `audience_setup:${row.id}`,
            meta: {
                upstreamSourceRef: `audience_setup:${row.id}`,
                reason,
            },
        });
    }

    return candidates;
}

function dedupeCandidates(candidates = []) {
    const map = new Map();
    for (const item of candidates) {
        const sourceRef = normalizeText(item.sourceRef, 180);
        const recommendation = normalizeText(item.recommendation, 260);
        if (!sourceRef || !recommendation) continue;
        const actionArea = normalizeText(item.actionArea, 80).toLowerCase();
        const delegatedWorker = normalizeText(item.delegatedWorker, 80).toLowerCase();
        const key = `${item.clientId}::${actionArea}::${delegatedWorker}::${recommendation}`;
        if (!map.has(key)) {
            map.set(key, {
                ...item,
                recommendation,
                sourceRef,
            });
        }
    }
    return [...map.values()];
}

async function collectC7Candidates(db, clientId, lookbackDays) {
    const groups = await Promise.all([
        collectKeywordIntelligenceCandidates(db, clientId, lookbackDays),
        collectCampaignDiagnosisCandidates(db, clientId, lookbackDays),
        collectDaypartingCandidates(db, clientId, lookbackDays),
        collectLocationCandidates(db, clientId, lookbackDays),
        collectDeviceCandidates(db, clientId, lookbackDays),
        collectCreativeCandidates(db, clientId, lookbackDays),
        collectAudienceCandidates(db, clientId, lookbackDays),
    ]);

    return dedupeCandidates(groups.flat());
}

async function queueEntryExists(db, clientId, sourceRef) {
    return dbGet(
        db,
        `SELECT id
         FROM strategy_action_queue
         WHERE client_id = ?
           AND source_ref = ?
         ORDER BY id DESC
         LIMIT 1`,
        [clientId, sourceRef]
    );
}

async function equivalentPendingQueueEntryExists(db, candidate) {
    return dbGet(
        db,
        `SELECT id
         FROM strategy_action_queue
         WHERE client_id = ?
           AND status = 'proposed'
           AND approval_status = 'pending'
           AND action_area = ?
           AND COALESCE(delegated_worker, '') = COALESCE(?, '')
           AND recommendation = ?
         ORDER BY id DESC
         LIMIT 1`,
        [
            candidate.clientId,
            normalizeText(candidate.actionArea, 120),
            normalizeText(candidate.delegatedWorker, 80),
            normalizeText(candidate.recommendation, 500),
        ]
    );
}

async function insertQueueCandidate(db, candidate, snapshotId, policy, dryRun = false) {
    if (!candidate.sourceRef) {
        return { inserted: false, reason: 'missing_source_ref' };
    }

    const existing = await queueEntryExists(db, candidate.clientId, candidate.sourceRef);
    if (existing?.id) {
        return { inserted: false, reason: 'duplicate_source_ref', id: existing.id };
    }

    const equivalent = await equivalentPendingQueueEntryExists(db, candidate);
    if (equivalent?.id) {
        return { inserted: false, reason: 'duplicate_equivalent_pending', id: equivalent.id };
    }

    if (dryRun) {
        return { inserted: true, dryRun: true, reason: 'dry_run' };
    }

    const approvalNote = buildApprovalNote(policy, candidate);
    const approvalStatus = policy.approvalStatus;
    const autoApprover = 'system:c7-guardrails';

    const result = await dbRun(
        db,
        `INSERT INTO strategy_action_queue
         (snapshot_id, client_id, report_type, action_area, priority, recommendation,
          delegated_worker, expected_outcome, primary_metric, status, approval_status,
          approval_requested_at, approved_at, approved_by_chat_id, approval_note,
          source_ref, queued_at, updated_at, division)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?,
                 CURRENT_TIMESTAMP,
                 CASE WHEN ? = 'approved' THEN CURRENT_TIMESTAMP ELSE NULL END,
                 CASE WHEN ? = 'approved' THEN ? ELSE NULL END,
                 ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'bi')`,
        [
            snapshotId,
            candidate.clientId,
            candidate.reportType,
            candidate.actionArea,
            normalizePriority(candidate.priority),
            normalizeText(candidate.recommendation, 500),
            normalizeText(candidate.delegatedWorker, 80),
            normalizeText(candidate.expectedOutcome, 240),
            normalizeText(candidate.primaryMetric, 120),
            approvalStatus,
            approvalStatus,
            approvalStatus,
            autoApprover,
            approvalNote,
            normalizeText(candidate.sourceRef, 180),
        ]
    );

    return { inserted: true, id: result.lastID };
}

async function runC7QueueGuardrails(options = {}) {
    const lookbackDays = Math.max(1, Math.min(30, toNumber(options.lookbackDays, 7)));
    const dryRun = Boolean(options.dryRun);

    await ensureStrategistTables();

    const db = openDb();
    try {
        await ensureQueueSourceRefColumn(db);

        const clients = await getTargetClients(db, options.clientId || null);
        const summary = {
            dryRun,
            lookbackDays,
            generatedAt: new Date().toISOString(),
            clientsScanned: clients.length,
            clientsProcessed: 0,
            queueInserted: 0,
            autoApproved: 0,
            manualReview: 0,
            duplicatesSkipped: 0,
            missingSourceRefSkipped: 0,
            bySource: {},
            details: [],
        };

        for (const client of clients) {
            const clientId = String(client.client_id || '').trim();
            if (!clientId) continue;

            const snapshotId = await getLatestSnapshotId(db, clientId);
            const candidates = await collectC7Candidates(db, clientId, lookbackDays);

            if (candidates.length === 0) {
                summary.details.push({
                    clientId,
                    clientName: client.nama || null,
                    snapshotId,
                    candidates: 0,
                    inserted: 0,
                    autoApproved: 0,
                    manualReview: 0,
                    duplicatesSkipped: 0,
                    skipped: true,
                    reason: 'no_c7_candidates',
                });
                continue;
            }

            let inserted = 0;
            let autoApproved = 0;
            let manualReview = 0;
            let duplicatesSkipped = 0;
            let missingSourceRefSkipped = 0;
            const bySource = {};

            for (const candidate of candidates) {
                const policy = classifyApprovalPolicy(candidate);
                const result = await insertQueueCandidate(db, candidate, snapshotId, policy, dryRun);

                if (!result.inserted) {
                    if (result.reason === 'duplicate_source_ref') duplicatesSkipped += 1;
                    if (result.reason === 'missing_source_ref') missingSourceRefSkipped += 1;
                    continue;
                }

                inserted += 1;
                bySource[candidate.sourceTable] = (bySource[candidate.sourceTable] || 0) + 1;
                summary.bySource[candidate.sourceTable] = (summary.bySource[candidate.sourceTable] || 0) + 1;

                if (policy.approvalStatus === 'approved') {
                    autoApproved += 1;
                } else {
                    manualReview += 1;
                }
            }

            summary.clientsProcessed += 1;
            summary.queueInserted += inserted;
            summary.autoApproved += autoApproved;
            summary.manualReview += manualReview;
            summary.duplicatesSkipped += duplicatesSkipped;
            summary.missingSourceRefSkipped += missingSourceRefSkipped;

            summary.details.push({
                clientId,
                clientName: client.nama || null,
                snapshotId,
                candidates: candidates.length,
                inserted,
                autoApproved,
                manualReview,
                duplicatesSkipped,
                missingSourceRefSkipped,
                bySource,
                skipped: false,
            });
        }

        return summary;
    } finally {
        await closeDb(db);
    }
}

function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = {
        clientId: null,
        lookbackDays: 7,
        dryRun: false,
    };

    for (let i = 0; i < args.length; i += 1) {
        const token = args[i];

        if (token === '--client-id' && args[i + 1]) {
            options.clientId = String(args[i + 1]).trim();
            i += 1;
            continue;
        }

        if (token === '--lookback-days' && args[i + 1]) {
            options.lookbackDays = toNumber(args[i + 1], options.lookbackDays);
            i += 1;
            continue;
        }

        if (token === '--dry-run') {
            options.dryRun = true;
        }
    }

    return options;
}

async function main() {
    const options = parseArgs(process.argv);
    const result = await runC7QueueGuardrails(options);
    console.log(JSON.stringify({ ok: true, mode: 'c7-queue-guardrails', result }, null, 2));
}

module.exports = {
    runC7QueueGuardrails,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[c7-queue-guardrails] fatal:', err.message);
        process.exit(1);
    });
}
