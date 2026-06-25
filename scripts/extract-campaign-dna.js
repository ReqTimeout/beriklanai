#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { addHeartbeat } = require('/root/.openclaw/workspace/scripts/system-heartbeat-monitor.js');
const { updateWorkerStatus } = require('./shared/worker-status');

try { addHeartbeat('extract-campaign-dna'); } catch(e) { console.error('[Heartbeat]', e.message); }
const DB_PATH = '/root/.openclaw/workspace/agency.db';
const GOOGLE_ADS_PLATFORMS = new Set(['google_ads', 'google-ads', 'googleads']);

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

function safeDivide(num, den) {
    const numerator = toNumber(num, 0);
    const denominator = toNumber(den, 0);
    if (denominator <= 0) return 0;
    return numerator / denominator;
}

function normalizeText(value, maxLen = 120) {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, Math.max(1, Number(maxLen || 120)));
}

function normalizeToken(value, maxLen = 80) {
    return normalizeText(value, maxLen)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, Math.max(1, Number(maxLen || 80)));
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

function deriveIndustryFromServices(serviceText = '') {
    const text = String(serviceText || '').toLowerCase();
    if (text.includes('property') || text.includes('real-estate') || text.includes('properti')) return 'real-estate';
    if (text.includes('ecommerce') || text.includes('shop') || text.includes('toko')) return 'e-commerce';
    if (text.includes('b2b')) return 'b2b-services';
    if (text.includes('travel') || text.includes('tour')) return 'travel';
    return 'general';
}

function pickTopValue(values = []) {
    const counts = new Map();
    for (const raw of values) {
        const value = normalizeText(raw, 220);
        if (!value) continue;
        counts.set(value, (counts.get(value) || 0) + 1);
    }

    let topValue = '';
    let topCount = -1;
    for (const [value, count] of counts.entries()) {
        if (count > topCount) {
            topValue = value;
            topCount = count;
        }
    }

    return topValue;
}

function bucketCtr(ctr) {
    if (ctr <= 0) return 'none';
    if (ctr < 0.015) return 'low';
    return 'high';
}

function bucketCvr(cvr) {
    if (cvr <= 0) return 'none';
    if (cvr < 0.02) return 'low';
    return 'high';
}

function bucketSpend(spend) {
    if (spend <= 0) return 'none';
    if (spend < 500000) return 'low';
    return 'high';
}

function bucketCpa(cpa, targetCpa, conversions) {
    const cpaValue = toNumber(cpa, 0);
    const target = toNumber(targetCpa, 0);
    const conv = toNumber(conversions, 0);
    if (conv <= 0 || cpaValue <= 0) return 'no-conv';
    if (target <= 0) return 'unknown-target';

    const ratio = cpaValue / Math.max(1, target);
    if (ratio <= 1.5) return 'efficient';
    return 'inefficient';
}

function extractUrlShape(urlValue) {
    const text = normalizeText(urlValue, 300);
    if (!text) return 'none';

    try {
        const normalized = text.startsWith('http://') || text.startsWith('https://')
            ? text
            : `https://${text}`;
        const parsed = new URL(normalized);
        const pathSegments = String(parsed.pathname || '/')
            .split('/')
            .map((segment) => normalizeToken(segment, 40))
            .filter(Boolean);
        const firstSegment = pathSegments[0] || 'root';
        if (['blog', 'artikel', 'news', 'insight', 'tips'].includes(firstSegment)) return 'content';
        if (['contact', 'hubungi', 'kontak', 'whatsapp', 'wa'].includes(firstSegment)) return 'contact';
        if (['product', 'produk', 'service', 'jasa', 'paket', 'pricing', 'harga'].includes(firstSegment)) return 'offer';
        if (firstSegment === 'root') return 'root';
        return 'generic';
    } catch (_) {
        return normalizeToken(text, 80) || 'unknown-url';
    }
}

function normalizeCampaignStatus(status) {
    const token = normalizeToken(status, 30);
    if (!token) return 'unknown';
    if (token.includes('enable') || token.includes('active')) return 'active';
    if (token.includes('pause') || token.includes('remove') || token.includes('stop')) return 'inactive';
    return token;
}

function classifyCreativeIntent(input = {}) {
    const text = [
        input.campaignName,
        input.adGroupName,
        input.keyword,
        input.headline,
        input.finalUrl,
    ]
        .map((value) => normalizeText(value, 180).toLowerCase())
        .filter(Boolean)
        .join(' ');

    if (!text) return 'unknown';
    if (/(promo|discount|diskon|sale|offer|gratis|free|murah)/.test(text)) return 'promo';
    if (/(wa|whatsapp|call|hubungi|book|booking|daftar|apply|contact)/.test(text)) return 'direct-response';
    if (/(sewa|rent|buy|beli|jasa|service|paket|harga|price|quote)/.test(text)) return 'commercial';
    if (/(blog|artikel|tips|guide|panduan|cara)/.test(text)) return 'content';
    return 'generic';
}

function bucketVolume(clicks, impressions) {
    const c = toNumber(clicks, 0);
    const i = toNumber(impressions, 0);
    if (c <= 0 && i <= 0) return 'none';
    if (c < 15 || i < 500) return 'small';
    if (c < 60 || i < 3000) return 'medium';
    return 'large';
}

function buildDnaSignature(input = {}) {
    const parts = [
        `status:${normalizeCampaignStatus(input.campaignStatus)}`,
        `intent:${classifyCreativeIntent(input)}`,
        `url:${extractUrlShape(input.finalUrl)}`,
        `vol:${bucketVolume(input.clicks, input.impressions)}`,
        `ctr:${bucketCtr(toNumber(input.ctr, 0))}`,
        `cvr:${bucketCvr(toNumber(input.cvr, 0))}`,
        `cpa:${bucketCpa(toNumber(input.cpa, 0), toNumber(input.targetCpa, 0), toNumber(input.conversions, 0))}`,
        `spend:${bucketSpend(toNumber(input.spend, 0))}`,
    ];

    return parts.join('|').slice(0, 500);
}

function deriveSignalQuality(metrics = {}) {
    const sampleCount = toNumber(metrics.sampleCount, 0);
    const clicks = toNumber(metrics.clicks, 0);
    const conversions = toNumber(metrics.conversions, 0);
    const impressions = toNumber(metrics.impressions, 0);

    const score =
        Math.min(40, sampleCount * 2) +
        Math.min(30, clicks / 4) +
        Math.min(20, conversions * 5) +
        Math.min(10, impressions / 1000);

    return Number(Math.min(100, score).toFixed(2));
}

function derivePerformanceBucket(metrics = {}, targetCpa = 0) {
    const clicks = toNumber(metrics.clicks, 0);
    const conversions = toNumber(metrics.conversions, 0);
    const spend = toNumber(metrics.spend, 0);
    const ctr = toNumber(metrics.ctr, 0);
    const cvr = toNumber(metrics.cvr, 0);
    const cpa = toNumber(metrics.cpa, 0);
    const samples = toNumber(metrics.sampleCount, 0);
    const target = Math.max(0, toNumber(targetCpa, 0));

    if (samples < 2) {
        const lowSignal = clicks < 15 && conversions <= 0 && spend < 250000;
        if (lowSignal) return 'learning';
    }

    if (conversions >= 3 && cpa > 0) {
        if (target > 0 && cpa <= target * 1.2 && ctr >= 0.01) return 'winning';
        if (target <= 0 && cvr >= 0.03 && ctr >= 0.015) return 'winning';
    }

    if (clicks >= 20 && conversions <= 0 && spend > 0) return 'losing';
    if (target > 0 && cpa > 0 && cpa >= target * 1.8 && clicks >= 10) return 'losing';
    if (cvr > 0 && cvr < 0.005 && clicks >= 20) return 'losing';

    if (conversions > 0) return 'mixed';
    return 'learning';
}

async function ensureCampaignDnaTables(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS campaign_dna (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            campaign_name TEXT,
            industry TEXT,
            target_cpa REAL DEFAULT 0,
            source_platform TEXT DEFAULT 'google_ads',
            latest_snapshot_at DATETIME,
            sample_count INTEGER DEFAULT 0,
            impressions_total INTEGER DEFAULT 0,
            clicks_total INTEGER DEFAULT 0,
            spend_total REAL DEFAULT 0,
            conversions_total REAL DEFAULT 0,
            ctr REAL DEFAULT 0,
            cpc REAL DEFAULT 0,
            cvr REAL DEFAULT 0,
            cpa REAL DEFAULT 0,
            campaign_status TEXT,
            top_ad_group_name TEXT,
            top_keyword TEXT,
            top_headline TEXT,
            top_description TEXT,
            top_final_url TEXT,
            dna_signature TEXT,
            performance_bucket TEXT DEFAULT 'learning',
            signal_quality REAL DEFAULT 0,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(client_id, campaign_id)
        )`
    );

    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS campaign_dna_snapshot (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            campaign_name TEXT,
            snapshot_at DATETIME NOT NULL,
            source_platform TEXT,
            ad_group_name TEXT,
            keyword TEXT,
            headline_1 TEXT,
            description_1 TEXT,
            final_url TEXT,
            campaign_status TEXT,
            impressions INTEGER DEFAULT 0,
            clicks INTEGER DEFAULT 0,
            spend REAL DEFAULT 0,
            conversions REAL DEFAULT 0,
            ctr REAL DEFAULT 0,
            cpc REAL DEFAULT 0,
            cvr REAL DEFAULT 0,
            cpa REAL DEFAULT 0,
            performance_bucket TEXT DEFAULT 'learning',
            dna_signature TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(client_id, campaign_id, snapshot_at, dna_signature)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_dna_client_updated
         ON campaign_dna(client_id, updated_at DESC)`
    );
    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_dna_bucket
         ON campaign_dna(performance_bucket, updated_at DESC)`
    );
    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_dna_signature
         ON campaign_dna(dna_signature)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_dna_snapshot_client_time
         ON campaign_dna_snapshot(client_id, snapshot_at DESC)`
    );
    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_dna_snapshot_signature
         ON campaign_dna_snapshot(dna_signature, snapshot_at DESC)`
    );
}

function aggregateCampaignRows(rows = [], targetCpa = 0, industry = 'general', campaignName = '') {
    const safeRows = Array.isArray(rows) ? rows : [];
    const sampleCount = safeRows.length;

    const impressions = safeRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.impressions, 0)), 0);
    const clicks = safeRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.clicks, 0)), 0);
    const spend = safeRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.spend, 0)), 0);
    const conversions = safeRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.conversions, 0)), 0);

    const ctr = safeDivide(clicks, impressions);
    const cvr = safeDivide(conversions, clicks);
    const cpc = safeDivide(spend, clicks);
    const cpa = conversions > 0 ? safeDivide(spend, conversions) : 0;

    const latestSnapshotAt = safeRows
        .map((row) => String(row.timestamp || ''))
        .filter(Boolean)
        .sort()
        .slice(-1)[0] || null;

    const campaignStatus = pickTopValue(safeRows.map((row) => row.campaign_status));
    const topAdGroupName = pickTopValue(safeRows.map((row) => row.ad_group_name));
    const topKeyword = pickTopValue(safeRows.map((row) => row.keyword));
    const topHeadline = pickTopValue(safeRows.map((row) => row.headline_1));
    const topDescription = pickTopValue(safeRows.map((row) => row.description_1));
    const topFinalUrl = pickTopValue(safeRows.map((row) => row.final_url));

    const performanceBucket = derivePerformanceBucket(
        {
            sampleCount,
            impressions,
            clicks,
            conversions,
            spend,
            ctr,
            cvr,
            cpa,
        },
        targetCpa
    );

    const signalQuality = deriveSignalQuality({
        sampleCount,
        impressions,
        clicks,
        conversions,
    });

    const dnaSignature = buildDnaSignature({
        campaignName,
        campaignStatus,
        adGroupName: topAdGroupName,
        keyword: topKeyword,
        headline: topHeadline,
        finalUrl: topFinalUrl,
        clicks,
        impressions,
        ctr,
        cvr,
        cpa,
        targetCpa,
        conversions,
        spend,
    });

    return {
        industry,
        targetCpa: toNumber(targetCpa, 0),
        sampleCount,
        impressions,
        clicks,
        spend,
        conversions,
        ctr,
        cpc,
        cvr,
        cpa,
        latestSnapshotAt,
        campaignStatus,
        topAdGroupName,
        topKeyword,
        topHeadline,
        topDescription,
        topFinalUrl,
        dnaSignature,
        performanceBucket,
        signalQuality,
    };
}

function groupRowsByCampaign(rows = []) {
    const groups = new Map();

    for (const row of rows) {
        const campaignId = normalizeText(row.campaign_id, 120) || `name:${normalizeToken(row.campaign_name, 80) || 'unknown'}`;
        if (!groups.has(campaignId)) {
            groups.set(campaignId, {
                campaignId,
                campaignName: normalizeText(row.campaign_name, 220),
                rows: [],
            });
        }
        groups.get(campaignId).rows.push(row);
    }

    return [...groups.values()];
}

async function logExtractionAudit(db, payload = {}) {
    try {
        await dbRun(
            db,
            `INSERT INTO client_learning_audit_log
             (client_id, source, source_ref, event_type, status, severity, detail, next_step, meta_json, created_at)
             VALUES (?, 'google_ads_dna', ?, 'campaign_dna_extraction', 'COMPLETE', 'info', ?, ?, ?, datetime('now'))`,
            [
                payload.clientId,
                `campaign_dna:${payload.clientId}`,
                String(payload.detail || '').slice(0, 500),
                'Gunakan output DNA untuk pattern mining dan rekomendasi ads berikutnya.',
                JSON.stringify(payload.meta || {}),
            ]
        );
    } catch (_) {
        // Non-fatal: audit log table may not exist in very old deployments.
    }
}

async function runCampaignDnaExtraction(options = {}) {
    const db = openDb();
    const lookbackDays = Math.max(1, Math.min(180, toNumber(options.lookbackDays, 30)));
    const snapshotLimitPerCampaign = Math.max(1, Math.min(24, toNumber(options.snapshotLimitPerCampaign, 6)));
    const dryRun = Boolean(options.dryRun);

    try {
        await ensureCampaignDnaTables(db);

        const whereClient = options.clientId ? 'AND c.client_id = ?' : '';
        const params = options.clientId ? [String(options.clientId).trim()] : [];

        const clients = await dbAll(
            db,
            `SELECT
                c.client_id,
                c.nama,
                c.layanan,
                COALESCE(cap.target_cpa, 0) AS target_cpa,
                COALESCE(NULLIF(TRIM(cap.industri), ''), '') AS industri
             FROM clients c
             LEFT JOIN client_ads_profile cap ON cap.client_id = c.client_id
             WHERE c.status IN ('active', 'pending-data') ${whereClient}
             ORDER BY c.client_id`,
            params
        );

        const googleAdsClients = clients.filter((client) => hasGoogleAdsService(client.layanan));

        const summary = {
            lookbackDays,
            dryRun,
            clientsScanned: clients.length,
            clientsWithGoogleAds: googleAdsClients.length,
            clientsProcessed: 0,
            clientsSkippedNoData: 0,
            campaignsUpserted: 0,
            snapshotsInserted: 0,
            details: [],
            generatedAt: new Date().toISOString(),
        };

        for (const client of googleAdsClients) {
            const clientId = String(client.client_id || '').trim();
            if (!clientId) continue;

            const snapshotRows = await dbAll(
                db,
                `SELECT
                    client_id,
                    campaign_id,
                    campaign_name,
                    platform,
                    timestamp,
                    impressions,
                    clicks,
                    spend,
                    conversions,
                    cpa,
                    campaign_status,
                    ad_group_name,
                    headline_1,
                    description_1,
                    final_url,
                    keyword
                 FROM ads_snapshots
                 WHERE client_id = ?
                   AND LOWER(COALESCE(platform, '')) IN ('google_ads', 'google-ads', 'googleads')
                   AND datetime(timestamp) >= datetime('now', ?)
                 ORDER BY datetime(timestamp) DESC`,
                [clientId, `-${lookbackDays} day`]
            );

            if (snapshotRows.length === 0) {
                summary.clientsSkippedNoData += 1;
                summary.details.push({
                    clientId,
                    clientName: client.nama || null,
                    campaigns: 0,
                    snapshotsInserted: 0,
                    skipped: true,
                    reason: 'no_google_ads_snapshots',
                });
                continue;
            }

            const targetCpa = toNumber(client.target_cpa, 0);
            const industry = normalizeToken(client.industri, 60) || deriveIndustryFromServices(client.layanan);
            const groups = groupRowsByCampaign(snapshotRows);
            let upsertedForClient = 0;
            let insertedSnapshotsForClient = 0;

            for (const group of groups) {
                if (!group.campaignId) continue;
                const aggregate = aggregateCampaignRows(group.rows, targetCpa, industry, group.campaignName || '');

                if (!dryRun) {
                    await dbRun(
                        db,
                        `INSERT INTO campaign_dna (
                            client_id, campaign_id, campaign_name, industry, target_cpa, source_platform,
                            latest_snapshot_at, sample_count, impressions_total, clicks_total, spend_total,
                            conversions_total, ctr, cpc, cvr, cpa, campaign_status, top_ad_group_name,
                            top_keyword, top_headline, top_description, top_final_url, dna_signature,
                            performance_bucket, signal_quality, notes, updated_at
                        )
                        VALUES (?, ?, ?, ?, ?, 'google_ads', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(client_id, campaign_id) DO UPDATE SET
                            campaign_name = excluded.campaign_name,
                            industry = excluded.industry,
                            target_cpa = excluded.target_cpa,
                            source_platform = excluded.source_platform,
                            latest_snapshot_at = excluded.latest_snapshot_at,
                            sample_count = excluded.sample_count,
                            impressions_total = excluded.impressions_total,
                            clicks_total = excluded.clicks_total,
                            spend_total = excluded.spend_total,
                            conversions_total = excluded.conversions_total,
                            ctr = excluded.ctr,
                            cpc = excluded.cpc,
                            cvr = excluded.cvr,
                            cpa = excluded.cpa,
                            campaign_status = excluded.campaign_status,
                            top_ad_group_name = excluded.top_ad_group_name,
                            top_keyword = excluded.top_keyword,
                            top_headline = excluded.top_headline,
                            top_description = excluded.top_description,
                            top_final_url = excluded.top_final_url,
                            dna_signature = excluded.dna_signature,
                            performance_bucket = excluded.performance_bucket,
                            signal_quality = excluded.signal_quality,
                            notes = excluded.notes,
                            updated_at = CURRENT_TIMESTAMP`,
                        [
                            clientId,
                            group.campaignId,
                            group.campaignName || null,
                            aggregate.industry,
                            aggregate.targetCpa,
                            aggregate.latestSnapshotAt,
                            aggregate.sampleCount,
                            aggregate.impressions,
                            aggregate.clicks,
                            aggregate.spend,
                            aggregate.conversions,
                            aggregate.ctr,
                            aggregate.cpc,
                            aggregate.cvr,
                            aggregate.cpa,
                            aggregate.campaignStatus || null,
                            aggregate.topAdGroupName || null,
                            aggregate.topKeyword || null,
                            aggregate.topHeadline || null,
                            aggregate.topDescription || null,
                            aggregate.topFinalUrl || null,
                            aggregate.dnaSignature,
                            aggregate.performanceBucket,
                            aggregate.signalQuality,
                            `target_cpa=${aggregate.targetCpa}`,
                        ]
                    );
                }

                upsertedForClient += 1;

                const rowsForSnapshot = group.rows.slice(0, snapshotLimitPerCampaign);
                for (const row of rowsForSnapshot) {
                    const rowClicks = Math.max(0, toNumber(row.clicks, 0));
                    const rowImpressions = Math.max(0, toNumber(row.impressions, 0));
                    const rowSpend = Math.max(0, toNumber(row.spend, 0));
                    const rowConversions = Math.max(0, toNumber(row.conversions, 0));
                    const rowCtr = safeDivide(rowClicks, rowImpressions);
                    const rowCvr = safeDivide(rowConversions, rowClicks);
                    const rowCpc = safeDivide(rowSpend, rowClicks);
                    const rowCpa = rowConversions > 0 ? safeDivide(rowSpend, rowConversions) : toNumber(row.cpa, 0);
                    const rowBucket = derivePerformanceBucket(
                        {
                            sampleCount: 1,
                            clicks: rowClicks,
                            conversions: rowConversions,
                            spend: rowSpend,
                            ctr: rowCtr,
                            cvr: rowCvr,
                            cpa: rowCpa,
                        },
                        targetCpa
                    );

                    const rowSignature = buildDnaSignature({
                        campaignName: group.campaignName,
                        campaignStatus: row.campaign_status,
                        adGroupName: row.ad_group_name,
                        keyword: row.keyword,
                        headline: row.headline_1,
                        finalUrl: row.final_url,
                        clicks: rowClicks,
                        impressions: rowImpressions,
                        ctr: rowCtr,
                        cvr: rowCvr,
                        cpa: rowCpa,
                        targetCpa,
                        conversions: rowConversions,
                        spend: rowSpend,
                    });

                    if (!dryRun) {
                        await dbRun(
                            db,
                            `DELETE FROM campaign_dna_snapshot
                             WHERE client_id = ?
                               AND campaign_id = ?
                               AND snapshot_at = ?
                               AND dna_signature != ?`,
                            [
                                clientId,
                                group.campaignId,
                                row.timestamp,
                                rowSignature,
                            ]
                        );

                        const insertRes = await dbRun(
                            db,
                            `INSERT INTO campaign_dna_snapshot (
                                client_id, campaign_id, campaign_name, snapshot_at, source_platform,
                                ad_group_name, keyword, headline_1, description_1, final_url,
                                campaign_status, impressions, clicks, spend, conversions,
                                ctr, cpc, cvr, cpa, performance_bucket, dna_signature
                            )
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            ON CONFLICT(client_id, campaign_id, snapshot_at, dna_signature) DO UPDATE SET
                                campaign_name = excluded.campaign_name,
                                source_platform = excluded.source_platform,
                                ad_group_name = excluded.ad_group_name,
                                keyword = excluded.keyword,
                                headline_1 = excluded.headline_1,
                                description_1 = excluded.description_1,
                                final_url = excluded.final_url,
                                campaign_status = excluded.campaign_status,
                                impressions = excluded.impressions,
                                clicks = excluded.clicks,
                                spend = excluded.spend,
                                conversions = excluded.conversions,
                                ctr = excluded.ctr,
                                cpc = excluded.cpc,
                                cvr = excluded.cvr,
                                cpa = excluded.cpa,
                                performance_bucket = excluded.performance_bucket,
                                created_at = campaign_dna_snapshot.created_at`,
                            [
                                clientId,
                                group.campaignId,
                                group.campaignName || null,
                                row.timestamp,
                                String(row.platform || 'google_ads').toLowerCase(),
                                normalizeText(row.ad_group_name, 220) || null,
                                normalizeText(row.keyword, 220) || null,
                                normalizeText(row.headline_1, 220) || null,
                                normalizeText(row.description_1, 220) || null,
                                normalizeText(row.final_url, 300) || null,
                                normalizeText(row.campaign_status, 80) || null,
                                rowImpressions,
                                rowClicks,
                                rowSpend,
                                rowConversions,
                                rowCtr,
                                rowCpc,
                                rowCvr,
                                rowCpa,
                                rowBucket,
                                rowSignature,
                            ]
                        );
                        insertedSnapshotsForClient += Number(insertRes?.changes || 0);
                    } else {
                        insertedSnapshotsForClient += 1;
                    }
                }
            }

            summary.clientsProcessed += 1;
            summary.campaignsUpserted += upsertedForClient;
            summary.snapshotsInserted += insertedSnapshotsForClient;

            summary.details.push({
                clientId,
                clientName: client.nama || null,
                campaigns: upsertedForClient,
                snapshotsInserted: insertedSnapshotsForClient,
                skipped: false,
            });

            if (!dryRun) {
                await logExtractionAudit(db, {
                    clientId,
                    detail: `campaigns=${upsertedForClient}; snapshots=${insertedSnapshotsForClient}`,
                    meta: {
                        lookbackDays,
                        campaigns: upsertedForClient,
                        snapshotsInserted: insertedSnapshotsForClient,
                    },
                });
            }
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
        lookbackDays: 30,
        snapshotLimitPerCampaign: 6,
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
        if (token === '--snapshot-limit' && args[i + 1]) {
            options.snapshotLimitPerCampaign = toNumber(args[i + 1], options.snapshotLimitPerCampaign);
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
    const result = await runCampaignDnaExtraction(options);
    console.log(JSON.stringify({ ok: true, mode: 'extract-campaign-dna', result }, null, 2));
}

module.exports = {
    ensureCampaignDnaTables,
    runCampaignDnaExtraction,
    buildDnaSignature,
    derivePerformanceBucket,
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('extract-campaign-dna', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (err) => {
            await updateWorkerStatus('extract-campaign-dna', 'error', err.message).catch(() => {});
            console.error('[extract-campaign-dna] fatal:', err.message);
            process.exit(1);
        });
}
