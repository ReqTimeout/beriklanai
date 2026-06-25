#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { jobStarted, jobCompleted } = require('./middleware/notify');
const {
    ensureCampaignDnaTables,
    runCampaignDnaExtraction,
} = require('./extract-campaign-dna');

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

function clamp(value, min, max) {
    const n = toNumber(value, min);
    return Math.max(min, Math.min(max, n));
}

function parseJsonSafe(raw, fallback) {
    try {
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed === undefined ? fallback : parsed;
    } catch (_) {
        return fallback;
    }
}

function parseJsonArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (!raw) return [];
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

function normalizeText(value, maxLen = 200) {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, Math.max(1, Number(maxLen || 200)));
}

function normalizeToken(value, maxLen = 80) {
    return normalizeText(value, maxLen)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, Math.max(1, Number(maxLen || 80)));
}

function deriveIndustryFromServices(serviceText = '') {
    const text = String(serviceText || '').toLowerCase();
    if (text.includes('property') || text.includes('real-estate') || text.includes('properti')) return 'real-estate';
    if (text.includes('ecommerce') || text.includes('shop') || text.includes('toko')) return 'e-commerce';
    if (text.includes('b2b')) return 'b2b-services';
    if (text.includes('travel') || text.includes('tour')) return 'travel';
    return 'general';
}

function hasGoogleAdsService(layananRaw) {
    const items = parseJsonArray(layananRaw).map((item) => String(item || '').toLowerCase().trim());
    if (items.some((item) => ['google-ads', 'google_ads', 'googleads'].includes(item))) return true;

    const text = String(layananRaw || '').toLowerCase();
    if (!text) return false;
    return text.includes('google-ads') || text.includes('google_ads') || text.includes('google ads');
}

function resolveIndustry(row = {}) {
    const fromProfile = normalizeToken(row.profile_industry, 60);
    if (fromProfile) return fromProfile;
    const fromDna = normalizeToken(row.dna_industry, 60);
    if (fromDna) return fromDna;
    return deriveIndustryFromServices(row.layanan || '');
}

function determinePatternStatus(evidenceCount, successCount, failureCount, minEvidence = 3) {
    const evidence = toNumber(evidenceCount, 0);
    const success = toNumber(successCount, 0);
    const failure = toNumber(failureCount, 0);

    if (evidence < minEvidence) return 'learning';

    const successRate = evidence > 0 ? success / evidence : 0;
    const failureRate = evidence > 0 ? failure / evidence : 0;

    if (success >= minEvidence && successRate >= 0.67) return 'winning';
    if (failure >= minEvidence && failureRate >= 0.67) return 'losing';
    if (success > 0 && failure > 0) return 'mixed';
    return 'learning';
}

function computeImpactScore(aggregate = {}) {
    const evidence = Math.max(0, toNumber(aggregate.evidenceCount, 0));
    const successRate = clamp(aggregate.successRate, 0, 1);
    const failureRate = clamp(aggregate.failureRate, 0, 1);
    const status = String(aggregate.status || 'learning').toLowerCase();
    const base = Math.log(evidence + 1) * 20;

    if (status === 'winning') {
        return Number((base * (0.5 + successRate)).toFixed(4));
    }
    if (status === 'losing') {
        return Number((-1 * base * (0.5 + failureRate)).toFixed(4));
    }
    return Number((base * (successRate - failureRate)).toFixed(4));
}

function describePatternLabel(signature = '') {
    const text = String(signature || '').trim();
    if (!text) return 'Unknown Google Ads pattern';

    const parts = text.split('|').slice(0, 5);
    return parts
        .map((part) => part.replace(/:/g, '='))
        .join(', ')
        .slice(0, 240);
}

async function ensureGoogleAdsPatternTables(db) {
    await ensureCampaignDnaTables(db);

    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS google_ads_patterns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            industry TEXT NOT NULL DEFAULT 'general',
            pattern_signature TEXT NOT NULL,
            pattern_label TEXT,
            pattern_family TEXT DEFAULT 'campaign_dna',
            status TEXT DEFAULT 'learning',
            pattern_type TEXT DEFAULT 'neutral',
            evidence_count INTEGER DEFAULT 0,
            success_count INTEGER DEFAULT 0,
            failure_count INTEGER DEFAULT 0,
            success_rate REAL DEFAULT 0,
            failure_rate REAL DEFAULT 0,
            avg_ctr REAL DEFAULT 0,
            avg_cvr REAL DEFAULT 0,
            avg_cpa REAL DEFAULT 0,
            avg_spend REAL DEFAULT 0,
            impact_score REAL DEFAULT 0,
            sample_clients_json TEXT,
            first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            promoted_to_playbook INTEGER DEFAULT 0,
            playbook_id INTEGER,
            promoted_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(industry, pattern_signature)
        )`
    );

    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS google_ads_pattern_applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            run_type TEXT DEFAULT 'scheduled',
            health_score REAL DEFAULT 0,
            winning_matches INTEGER DEFAULT 0,
            losing_matches INTEGER DEFAULT 0,
            recommended_actions_json TEXT,
            matched_winning_json TEXT,
            matched_losing_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_google_ads_patterns_status
         ON google_ads_patterns(status, evidence_count DESC, updated_at DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_google_ads_patterns_industry
         ON google_ads_patterns(industry, status, impact_score DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_google_ads_pattern_applications_client
         ON google_ads_pattern_applications(client_id, created_at DESC)`
    );
}

async function buildPatternAggregates(db, options = {}) {
    const minEvidence = Math.max(1, toNumber(options.minEvidence, 3));
    const maxPatterns = Math.max(10, Math.min(400, toNumber(options.maxPatterns, 200)));
        const lookbackDays = Math.max(1, Math.min(180, toNumber(options.lookbackDays, 30)));

        const whereClient = options.clientId ? 'AND s.client_id = ?' : '';
    const params = options.clientId ? [String(options.clientId).trim()] : [];

    const rows = await dbAll(
        db,
        `SELECT
                        s.client_id,
                        s.campaign_id,
                        COALESCE(NULLIF(TRIM(s.campaign_name), ''), d.campaign_name) AS campaign_name,
                        d.industry AS dna_industry,
                        d.target_cpa,
                        s.ctr,
                        s.cvr,
                        s.cpa,
                        s.spend AS spend_total,
                        s.conversions AS conversions_total,
                        s.performance_bucket,
                        s.dna_signature,
            c.layanan,
            cap.industri AS profile_industry
                 FROM campaign_dna_snapshot s
                 JOIN clients c ON c.client_id = s.client_id
                 LEFT JOIN campaign_dna d
                     ON d.client_id = s.client_id
                    AND d.campaign_id = s.campaign_id
                 LEFT JOIN client_ads_profile cap ON cap.client_id = s.client_id
         WHERE c.status IN ('active', 'pending-data')
                     AND datetime(s.snapshot_at) >= datetime('now', ?)
                     AND s.dna_signature IS NOT NULL
                     AND s.dna_signature != ''
           ${whereClient}
                 ORDER BY datetime(s.snapshot_at) DESC`,
                [`-${lookbackDays} day`, ...params]
    );

    const grouped = new Map();
    for (const row of rows) {
        if (!hasGoogleAdsService(row.layanan)) continue;

        const signature = normalizeText(row.dna_signature, 500);
        if (!signature) continue;

        const industry = resolveIndustry(row);
        const mapKey = `${industry}||${signature}`;
        if (!grouped.has(mapKey)) {
            grouped.set(mapKey, {
                industry,
                signature,
                evidenceCount: 0,
                successCount: 0,
                failureCount: 0,
                sumCtr: 0,
                sumCvr: 0,
                sumCpa: 0,
                sumSpend: 0,
                sampleClients: new Set(),
            });
        }

        const agg = grouped.get(mapKey);
        agg.evidenceCount += 1;
        if (String(row.performance_bucket || '').toLowerCase() === 'winning') agg.successCount += 1;
        if (String(row.performance_bucket || '').toLowerCase() === 'losing') agg.failureCount += 1;

        agg.sumCtr += toNumber(row.ctr, 0);
        agg.sumCvr += toNumber(row.cvr, 0);
        agg.sumCpa += toNumber(row.cpa, 0);
        agg.sumSpend += toNumber(row.spend_total, 0);
        agg.sampleClients.add(String(row.client_id || '').trim());
    }

    const result = [...grouped.values()].map((agg) => {
        const evidence = Math.max(1, agg.evidenceCount);
        const successRate = agg.successCount / evidence;
        const failureRate = agg.failureCount / evidence;
        const status = determinePatternStatus(evidence, agg.successCount, agg.failureCount, minEvidence);

        const item = {
            industry: agg.industry,
            pattern_signature: agg.signature,
            pattern_label: describePatternLabel(agg.signature),
            pattern_family: 'campaign_dna',
            status,
            pattern_type: status === 'winning' ? 'winning' : status === 'losing' ? 'losing' : 'neutral',
            evidence_count: agg.evidenceCount,
            success_count: agg.successCount,
            failure_count: agg.failureCount,
            success_rate: Number(successRate.toFixed(4)),
            failure_rate: Number(failureRate.toFixed(4)),
            avg_ctr: Number((agg.sumCtr / evidence).toFixed(6)),
            avg_cvr: Number((agg.sumCvr / evidence).toFixed(6)),
            avg_cpa: Number((agg.sumCpa / evidence).toFixed(4)),
            avg_spend: Number((agg.sumSpend / evidence).toFixed(4)),
            sample_clients_json: JSON.stringify([...agg.sampleClients].filter(Boolean)),
        };

        item.impact_score = computeImpactScore({
            evidenceCount: item.evidence_count,
            successRate: item.success_rate,
            failureRate: item.failure_rate,
            status: item.status,
        });

        return item;
    });

    result.sort((a, b) => {
        const absDelta = Math.abs(b.impact_score) - Math.abs(a.impact_score);
        if (absDelta !== 0) return absDelta;
        if (b.evidence_count !== a.evidence_count) return b.evidence_count - a.evidence_count;
        return b.success_rate - a.success_rate;
    });

    return result.slice(0, maxPatterns);
}

async function upsertPatternRows(db, rows = [], dryRun = false) {
    let inserted = 0;
    let updated = 0;

    for (const row of rows) {
        const existing = await dbGet(
            db,
            `SELECT id, first_seen_at, promoted_to_playbook, playbook_id, promoted_at
             FROM google_ads_patterns
             WHERE industry = ? AND pattern_signature = ?
             LIMIT 1`,
            [row.industry, row.pattern_signature]
        );

        if (existing?.id) {
            if (!dryRun) {
                await dbRun(
                    db,
                    `UPDATE google_ads_patterns
                     SET pattern_label = ?,
                         pattern_family = ?,
                         status = ?,
                         pattern_type = ?,
                         evidence_count = ?,
                         success_count = ?,
                         failure_count = ?,
                         success_rate = ?,
                         failure_rate = ?,
                         avg_ctr = ?,
                         avg_cvr = ?,
                         avg_cpa = ?,
                         avg_spend = ?,
                         impact_score = ?,
                         sample_clients_json = ?,
                         last_seen_at = CURRENT_TIMESTAMP,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?`,
                    [
                        row.pattern_label,
                        row.pattern_family,
                        row.status,
                        row.pattern_type,
                        row.evidence_count,
                        row.success_count,
                        row.failure_count,
                        row.success_rate,
                        row.failure_rate,
                        row.avg_ctr,
                        row.avg_cvr,
                        row.avg_cpa,
                        row.avg_spend,
                        row.impact_score,
                        row.sample_clients_json,
                        existing.id,
                    ]
                );
            }
            updated += 1;
            continue;
        }

        if (!dryRun) {
            await dbRun(
                db,
                `INSERT INTO google_ads_patterns (
                    industry, pattern_signature, pattern_label, pattern_family, status, pattern_type,
                    evidence_count, success_count, failure_count, success_rate, failure_rate,
                    avg_ctr, avg_cvr, avg_cpa, avg_spend, impact_score, sample_clients_json,
                    first_seen_at, last_seen_at, promoted_to_playbook, playbook_id, promoted_at,
                    created_at, updated_at
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 0, NULL, NULL,
                    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                )`,
                [
                    row.industry,
                    row.pattern_signature,
                    row.pattern_label,
                    row.pattern_family,
                    row.status,
                    row.pattern_type,
                    row.evidence_count,
                    row.success_count,
                    row.failure_count,
                    row.success_rate,
                    row.failure_rate,
                    row.avg_ctr,
                    row.avg_cvr,
                    row.avg_cpa,
                    row.avg_spend,
                    row.impact_score,
                    row.sample_clients_json,
                ]
            );
        }
        inserted += 1;
    }

    return { inserted, updated, total: rows.length };
}

function mergePlaybookPatterns(existing = [], incoming = []) {
    const map = new Map();

    const normalize = (row = {}) => {
        const pattern = normalizeText(row.pattern, 260);
        if (!pattern) return null;
        return {
            pattern,
            confidence: clamp(toNumber(row.confidence, 0), 0, 1),
            evidence: normalizeText(row.evidence, 320),
            source: normalizeText(row.source, 40) || 'google_ads_patterns',
        };
    };

    for (const row of [...existing, ...incoming]) {
        const normalized = normalize(row);
        if (!normalized) continue;

        const prev = map.get(normalized.pattern);
        if (!prev || normalized.confidence >= prev.confidence) {
            map.set(normalized.pattern, normalized);
        }
    }

    return [...map.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 80);
}

async function ensurePlaybookRow(db, industry) {
    const normalizedIndustry = normalizeToken(industry, 60) || 'general';
    let row = await dbGet(
        db,
        `SELECT id, winning_patterns_json
         FROM playbook_bank
         WHERE status = 'active' AND LOWER(COALESCE(industry, 'general')) = ?
         ORDER BY datetime(updated_at) DESC
         LIMIT 1`,
        [normalizedIndustry]
    );

    if (row?.id) return row;

    const result = await dbRun(
        db,
        `INSERT INTO playbook_bank
         (name, industry, geography, budget_range, phases_json, winning_patterns_json, failed_patterns_json,
          kpi_targets_json, success_rate, times_applied, version, status, created_at, updated_at)
         VALUES (?, ?, 'indonesia', 'dynamic', '[]', '[]', '[]', '{}', 0, 0, '1.0', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [`Playbook ${normalizedIndustry.toUpperCase()}`, normalizedIndustry]
    );

    return {
        id: result.lastID,
        winning_patterns_json: '[]',
    };
}

async function promoteWinningPatternsToPlaybook(db, options = {}) {
    const minEvidence = Math.max(1, toNumber(options.minEvidence, 3));
    const dryRun = Boolean(options.dryRun);

    const candidates = await dbAll(
        db,
        `SELECT id, industry, pattern_label, pattern_signature, evidence_count, success_count, failure_count, success_rate, impact_score
         FROM google_ads_patterns
         WHERE status = 'winning'
           AND evidence_count >= ?
           AND COALESCE(promoted_to_playbook, 0) = 0
         ORDER BY industry, evidence_count DESC, success_rate DESC`,
        [minEvidence]
    );

    if (candidates.length === 0) {
        return { candidates: 0, promoted: 0, playbooksTouched: 0 };
    }

    const byIndustry = new Map();
    for (const row of candidates) {
        const industry = normalizeToken(row.industry, 60) || 'general';
        if (!byIndustry.has(industry)) byIndustry.set(industry, []);
        byIndustry.get(industry).push(row);
    }

    let promoted = 0;
    let playbooksTouched = 0;

    for (const [industry, rows] of byIndustry.entries()) {
        const playbook = await ensurePlaybookRow(db, industry);
        const existingWinning = parseJsonSafe(playbook.winning_patterns_json, []);

        const incoming = rows.map((row) => ({
            pattern: `[google-ads-pattern] ${normalizeText(row.pattern_label || row.pattern_signature, 230)}`,
            confidence: clamp(toNumber(row.success_rate, 0), 0, 1),
            evidence: `evidence=${toNumber(row.evidence_count, 0)}; success=${toNumber(row.success_count, 0)}; failure=${toNumber(row.failure_count, 0)}; impact=${toNumber(row.impact_score, 0).toFixed(2)}`,
            source: 'google_ads_patterns',
        }));

        const merged = mergePlaybookPatterns(Array.isArray(existingWinning) ? existingWinning : [], incoming);
        if (!dryRun) {
            await dbRun(
                db,
                `UPDATE playbook_bank
                 SET winning_patterns_json = ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [JSON.stringify(merged), playbook.id]
            );
        }

        playbooksTouched += 1;

        const ids = rows.map((row) => Number(row.id)).filter((id) => Number.isFinite(id) && id > 0);
        if (ids.length > 0) {
            const placeholders = ids.map(() => '?').join(',');
            if (!dryRun) {
                await dbRun(
                    db,
                    `UPDATE google_ads_patterns
                     SET promoted_to_playbook = 1,
                         playbook_id = ?,
                         promoted_at = COALESCE(promoted_at, CURRENT_TIMESTAMP),
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id IN (${placeholders})`,
                    [playbook.id, ...ids]
                );
            }
            promoted += ids.length;
        }
    }

    return {
        candidates: candidates.length,
        promoted,
        playbooksTouched,
    };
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

async function enqueuePatternRecommendation(db, payload = {}) {
    const clientId = String(payload.clientId || '').trim();
    const recommendation = normalizeText(payload.recommendation, 500);
    if (!clientId || !recommendation) return { inserted: false, reason: 'invalid_payload' };

    const duplicate = await dbGet(
        db,
        `SELECT id
         FROM strategy_action_queue
         WHERE client_id = ?
           AND report_type = 'ads-pattern-application'
           AND recommendation = ?
           AND datetime(created_at) >= datetime('now', '-24 hours')
         LIMIT 1`,
        [clientId, recommendation]
    );

    if (duplicate?.id) {
        return { inserted: false, reason: 'duplicate_24h', id: duplicate.id };
    }

    const snapshotId = await getLatestSnapshotId(db, clientId);
    const insertRes = await dbRun(
        db,
        `INSERT INTO strategy_action_queue
         (snapshot_id, client_id, report_type, action_area, priority, recommendation,
          delegated_worker, expected_outcome, primary_metric, status, approval_status,
          approval_requested_at, queued_at, updated_at, queue_type, division)
         VALUES (?, ?, 'ads-pattern-application', 'Google Ads Pattern', ?, ?,
                 'Ads-Patrol', ?, 'CPA / Conversion Rate', 'proposed', 'pending',
                 CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 'brain', 'bi')`,
        [
            snapshotId,
            clientId,
            payload.priority || 'medium',
            recommendation,
            normalizeText(payload.expectedOutcome || 'Apply proven winning patterns and reduce repeated losing configurations.', 240),
        ]
    );

    return { inserted: true, id: insertRes.lastID };
}

function computeClientHealthScore(metrics = {}) {
    const winningMatches = toNumber(metrics.winningMatches, 0);
    const losingMatches = toNumber(metrics.losingMatches, 0);
    const cpa = toNumber(metrics.cpa, 0);
    const targetCpa = toNumber(metrics.targetCpa, 0);
    const conversions = toNumber(metrics.conversions, 0);

    let score = 60;
    score += Math.min(25, winningMatches * 8);
    score -= Math.min(35, losingMatches * 12);

    if (targetCpa > 0 && cpa > 0) {
        if (cpa <= targetCpa) score += 10;
        else if (cpa >= targetCpa * 1.8) score -= 10;
    }

    if (conversions <= 0) score -= 8;
    return Number(clamp(score, 0, 100).toFixed(2));
}

async function logPatternApplicationAudit(db, payload = {}) {
    try {
        await dbRun(
            db,
            `INSERT INTO client_learning_audit_log
             (client_id, source, source_ref, event_type, status, severity, detail, next_step, meta_json, created_at)
             VALUES (?, 'google_ads_patterns', ?, 'pattern_recommendation_apply', 'COMPLETE', ?, ?, ?, ?, datetime('now'))`,
            [
                payload.clientId,
                `google_ads_pattern:${payload.clientId}`,
                payload.healthScore < 50 ? 'warning' : 'info',
                String(payload.detail || '').slice(0, 500),
                'Eksekusi recommendation di strategy queue lalu evaluasi perubahan CPA/CVR pada siklus berikutnya.',
                JSON.stringify(payload.meta || {}),
            ]
        );
    } catch (_) {
        // Non-fatal.
    }
}

async function applyPatternsToClients(db, options = {}) {
    const minEvidence = Math.max(1, toNumber(options.minEvidence, 3));
    const dryRun = Boolean(options.dryRun);
    const maxRecommendationsPerClient = Math.max(1, Math.min(8, toNumber(options.maxRecommendationsPerClient, 4)));

    const whereClient = options.clientId ? 'AND c.client_id = ?' : '';
    const params = options.clientId ? [String(options.clientId).trim()] : [];

    const clients = await dbAll(
        db,
        `SELECT
            c.client_id,
            c.nama,
            c.layanan,
            COALESCE(cap.target_cpa, 0) AS target_cpa,
            COALESCE(NULLIF(TRIM(cap.industri), ''), '') AS profile_industry
         FROM clients c
         LEFT JOIN client_ads_profile cap ON cap.client_id = c.client_id
         WHERE c.status IN ('active', 'pending-data')
           ${whereClient}
         ORDER BY c.client_id`,
        params
    );

    const eligibleClients = clients.filter((client) => hasGoogleAdsService(client.layanan));

    const summary = {
        clientsEvaluated: eligibleClients.length,
        clientsWithDna: 0,
        queueInserted: 0,
        applicationLogs: 0,
        details: [],
    };

    for (const client of eligibleClients) {
        const clientId = String(client.client_id || '').trim();
        if (!clientId) continue;

        const dnaRows = await dbAll(
            db,
            `SELECT
                campaign_id,
                campaign_name,
                dna_signature,
                performance_bucket,
                ctr,
                cvr,
                cpa,
                spend_total,
                conversions_total,
                target_cpa,
                industry
             FROM campaign_dna
             WHERE client_id = ?
             ORDER BY updated_at DESC`,
            [clientId]
        );

        const snapshotSignatureRows = await dbAll(
            db,
            `SELECT DISTINCT dna_signature
             FROM campaign_dna_snapshot
             WHERE client_id = ?
               AND datetime(snapshot_at) >= datetime('now', ?)
               AND dna_signature IS NOT NULL
               AND dna_signature != ''
             ORDER BY datetime(snapshot_at) DESC
             LIMIT 500`,
            [clientId, `-${Math.max(1, toNumber(options.lookbackDays, 30))} day`]
        );

        if (dnaRows.length === 0) {
            summary.details.push({
                clientId,
                clientName: client.nama || null,
                healthScore: 0,
                matchedWinning: 0,
                matchedLosing: 0,
                recommendations: 0,
                inserted: 0,
                skipped: true,
                reason: 'no_campaign_dna',
            });
            continue;
        }

        summary.clientsWithDna += 1;

        const industry = normalizeToken(client.profile_industry, 60)
            || normalizeToken(dnaRows[0]?.industry, 60)
            || deriveIndustryFromServices(client.layanan);

        const patterns = await dbAll(
            db,
            `SELECT
                id,
                industry,
                pattern_signature,
                pattern_label,
                status,
                evidence_count,
                success_rate,
                failure_rate,
                impact_score
             FROM google_ads_patterns
             WHERE status IN ('winning', 'losing')
               AND evidence_count >= ?
               AND industry IN (?, 'general')
             ORDER BY ABS(impact_score) DESC, evidence_count DESC`,
            [minEvidence, industry]
        );

        const bySignature = new Map();
        for (const pattern of patterns) {
            const signature = normalizeText(pattern.pattern_signature, 500);
            if (!signature) continue;
            const key = `${normalizeToken(pattern.industry, 60) || 'general'}||${signature}`;
            if (!bySignature.has(key)) {
                bySignature.set(key, pattern);
            }
        }

        const uniquePatterns = [...bySignature.values()];
        const clientSignatures = new Set([
            ...dnaRows
                .map((row) => normalizeText(row.dna_signature, 500))
                .filter(Boolean),
            ...snapshotSignatureRows
                .map((row) => normalizeText(row.dna_signature, 500))
                .filter(Boolean),
        ]);

        const matchedWinning = uniquePatterns.filter((pattern) =>
            String(pattern.status || '').toLowerCase() === 'winning'
            && clientSignatures.has(normalizeText(pattern.pattern_signature, 500))
        );

        const matchedLosing = uniquePatterns.filter((pattern) =>
            String(pattern.status || '').toLowerCase() === 'losing'
            && clientSignatures.has(normalizeText(pattern.pattern_signature, 500))
        );

        const missingWinningOpportunities = uniquePatterns
            .filter((pattern) => String(pattern.status || '').toLowerCase() === 'winning')
            .filter((pattern) => !clientSignatures.has(normalizeText(pattern.pattern_signature, 500)))
            .slice(0, 3);

        const totalSpend = dnaRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.spend_total, 0)), 0);
        const totalConversions = dnaRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.conversions_total, 0)), 0);
        const blendedCpa = totalConversions > 0 ? totalSpend / totalConversions : 0;
        const targetCpa = Math.max(0, toNumber(client.target_cpa, 0));

        const healthScore = computeClientHealthScore({
            winningMatches: matchedWinning.length,
            losingMatches: matchedLosing.length,
            cpa: blendedCpa,
            targetCpa,
            conversions: totalConversions,
        });

        const recommendations = [];
        for (const row of matchedLosing.slice(0, 3)) {
            recommendations.push({
                priority: healthScore < 50 ? 'high' : 'medium',
                recommendation: `Pattern berisiko terdeteksi: ${normalizeText(row.pattern_label || row.pattern_signature, 220)}. Failure rate ${Math.round(toNumber(row.failure_rate, 0) * 100)}% dari ${toNumber(row.evidence_count, 0)} evidence. Audit campaign yang match dan hentikan spend untuk konfigurasi ini jika tetap tanpa konversi.`,
                expectedOutcome: 'Kurangi spend boros dan turunkan CPA dengan mengeliminasi konfigurasi losing pattern.',
            });
        }

        for (const row of missingWinningOpportunities.slice(0, 2)) {
            recommendations.push({
                priority: 'medium',
                recommendation: `Belum ada winning pattern berikut di account: ${normalizeText(row.pattern_label || row.pattern_signature, 220)} (success rate ${Math.round(toNumber(row.success_rate, 0) * 100)}%, evidence ${toNumber(row.evidence_count, 0)}). Jalankan eksperimen bertahap untuk meniru konfigurasi ini.`,
                expectedOutcome: 'Meningkatkan conversion rate dengan menerapkan konfigurasi proven lintas client.',
            });
        }

        if (healthScore < 50 && recommendations.length === 0) {
            recommendations.push({
                priority: 'high',
                recommendation: 'Skor kesehatan Ads rendah tanpa pattern match eksplisit. Lakukan audit menyeluruh pada search term, ad copy, keyword intent, dan landing relevance sebelum scale budget.',
                expectedOutcome: 'Menstabilkan baseline performa sebelum pengambilan keputusan scale.',
            });
        }

        const cappedRecommendations = recommendations.slice(0, maxRecommendationsPerClient);
        let inserted = 0;

        if (!dryRun) {
            for (const recommendation of cappedRecommendations) {
                const enqueueResult = await enqueuePatternRecommendation(db, {
                    clientId,
                    priority: recommendation.priority,
                    recommendation: recommendation.recommendation,
                    expectedOutcome: recommendation.expectedOutcome,
                });
                if (enqueueResult.inserted) inserted += 1;
            }

            await dbRun(
                db,
                `INSERT INTO google_ads_pattern_applications
                 (client_id, run_type, health_score, winning_matches, losing_matches,
                  recommended_actions_json, matched_winning_json, matched_losing_json, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                [
                    clientId,
                    options.applyOnly ? 'apply-only' : 'analyze-and-apply',
                    healthScore,
                    matchedWinning.length,
                    matchedLosing.length,
                    JSON.stringify(cappedRecommendations),
                    JSON.stringify(matchedWinning.slice(0, 8)),
                    JSON.stringify(matchedLosing.slice(0, 8)),
                ]
            );

            summary.applicationLogs += 1;

            await logPatternApplicationAudit(db, {
                clientId,
                healthScore,
                detail: `health=${healthScore}; winning=${matchedWinning.length}; losing=${matchedLosing.length}; recommendations=${cappedRecommendations.length}; inserted=${inserted}`,
                meta: {
                    health_score: healthScore,
                    winning_matches: matchedWinning.length,
                    losing_matches: matchedLosing.length,
                    recommendations_generated: cappedRecommendations.length,
                    recommendations_inserted: inserted,
                },
            });
        } else {
            inserted = cappedRecommendations.length;
            summary.applicationLogs += 1;
        }

        summary.queueInserted += inserted;

        summary.details.push({
            clientId,
            clientName: client.nama || null,
            healthScore,
            matchedWinning: matchedWinning.length,
            matchedLosing: matchedLosing.length,
            recommendations: cappedRecommendations.length,
            inserted,
            skipped: false,
        });
    }

    return summary;
}

async function runGoogleAdsPatternAnalyzer(options = {}) {
    const db = openDb();
    const opts = {
        clientId: options.clientId ? String(options.clientId).trim() : null,
        lookbackDays: Math.max(1, Math.min(180, toNumber(options.lookbackDays, 30))),
        snapshotLimitPerCampaign: Math.max(1, Math.min(24, toNumber(options.snapshotLimitPerCampaign, 6))),
        minEvidence: Math.max(1, toNumber(options.minEvidence, 3)),
        maxPatterns: Math.max(10, Math.min(400, toNumber(options.maxPatterns, 200))),
        maxRecommendationsPerClient: Math.max(1, Math.min(8, toNumber(options.maxRecommendationsPerClient, 4))),
        dryRun: Boolean(options.dryRun),
        skipExtract: Boolean(options.skipExtract),
        analyzeOnly: Boolean(options.analyzeOnly),
        applyOnly: Boolean(options.applyOnly),
    };

    if (opts.analyzeOnly && opts.applyOnly) {
        throw new Error('Options --analyze-only and --apply-only cannot be combined');
    }

    try {
        await ensureGoogleAdsPatternTables(db);

        const result = {
            options: opts,
            extraction: null,
            analysis: null,
            promotion: null,
            application: null,
            generatedAt: new Date().toISOString(),
        };

        const shouldExtract = !opts.skipExtract && !opts.applyOnly;
        const shouldAnalyze = !opts.applyOnly;
        const shouldApply = !opts.analyzeOnly;

        if (shouldExtract) {
            result.extraction = await runCampaignDnaExtraction({
                clientId: opts.clientId,
                lookbackDays: opts.lookbackDays,
                snapshotLimitPerCampaign: opts.snapshotLimitPerCampaign,
                dryRun: opts.dryRun,
            });
        }

        if (shouldAnalyze) {
            const patternRows = await buildPatternAggregates(db, {
                clientId: opts.clientId,
                lookbackDays: opts.lookbackDays,
                minEvidence: opts.minEvidence,
                maxPatterns: opts.maxPatterns,
            });

            const upsertResult = await upsertPatternRows(db, patternRows, opts.dryRun);
            const promotionResult = await promoteWinningPatternsToPlaybook(db, {
                minEvidence: opts.minEvidence,
                dryRun: opts.dryRun,
            });

            result.analysis = {
                rowsGenerated: patternRows.length,
                ...upsertResult,
            };
            result.promotion = promotionResult;
        }

        if (shouldApply) {
            result.application = await applyPatternsToClients(db, {
                clientId: opts.clientId,
                minEvidence: opts.minEvidence,
                dryRun: opts.dryRun,
                maxRecommendationsPerClient: opts.maxRecommendationsPerClient,
                applyOnly: opts.applyOnly,
            });
        }

        return result;
    } finally {
        await closeDb(db);
    }
}

async function runGoogleAdsPatternApplication(options = {}) {
    return runGoogleAdsPatternAnalyzer({
        ...options,
        skipExtract: options.skipExtract !== undefined ? options.skipExtract : true,
        analyzeOnly: false,
        applyOnly: true,
    });
}

function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = {
        clientId: null,
        lookbackDays: 30,
        snapshotLimitPerCampaign: 6,
        minEvidence: 3,
        maxPatterns: 200,
        maxRecommendationsPerClient: 4,
        dryRun: false,
        skipExtract: false,
        analyzeOnly: false,
        applyOnly: false,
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
        if (token === '--snapshot-limit' && args[i + 1]) {
            options.snapshotLimitPerCampaign = toNumber(args[i + 1], options.snapshotLimitPerCampaign);
            i += 1;
            continue;
        }
        if (token === '--min-evidence' && args[i + 1]) {
            options.minEvidence = toNumber(args[i + 1], options.minEvidence);
            i += 1;
            continue;
        }
        if (token === '--max-patterns' && args[i + 1]) {
            options.maxPatterns = toNumber(args[i + 1], options.maxPatterns);
            i += 1;
            continue;
        }
        if (token === '--max-recommendations' && args[i + 1]) {
            options.maxRecommendationsPerClient = toNumber(args[i + 1], options.maxRecommendationsPerClient);
            i += 1;
            continue;
        }
        if (token === '--dry-run') {
            options.dryRun = true;
            continue;
        }
        if (token === '--skip-extract') {
            options.skipExtract = true;
            continue;
        }
        if (token === '--analyze-only') {
            options.analyzeOnly = true;
            continue;
        }
        if (token === '--apply-only') {
            options.applyOnly = true;
            continue;
        }
    }

    return options;
}

async function main() {
    await jobStarted('ADS', 'google-ads-pattern-analyzer');
    const options = parseArgs(process.argv);
    const result = await runGoogleAdsPatternAnalyzer(options);
    console.log(JSON.stringify({ ok: true, mode: 'google-ads-pattern-analyzer', result }, null, 2));
    await jobCompleted('ADS', 'google-ads-pattern-analyzer', `Analyzed patterns for ${result?.clientsProcessed || 0} clients`);
}

module.exports = {
    ensureGoogleAdsPatternTables,
    runGoogleAdsPatternAnalyzer,
    runGoogleAdsPatternApplication,
};

if (require.main === module) {
    main().catch((err) => {
        console.error('[google-ads-pattern-analyzer] fatal:', err.message);
        process.exit(1);
    });
}
