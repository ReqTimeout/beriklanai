#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();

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

function safeDivide(num, den) {
    const numerator = toNumber(num, 0);
    const denominator = toNumber(den, 0);
    if (denominator <= 0) return 0;
    return numerator / denominator;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, toNumber(value, min)));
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

function campaignKey(campaignId, campaignName) {
    const id = normalizeText(campaignId, 120);
    if (id) return id;
    const byName = normalizeToken(campaignName, 80);
    return byName ? `name:${byName}` : 'name:unknown';
}

function parseArgs(argv = process.argv, defaults = {}) {
    const args = argv.slice(2);
    const options = {
        clientId: null,
        lookbackDays: defaults.lookbackDays || 7,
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

    options.lookbackDays = Math.max(1, Math.min(30, toNumber(options.lookbackDays, 7)));
    return options;
}

function todayYmd() {
    return new Date().toISOString().slice(0, 10);
}

function dateDaysAgoYmd(days = 7) {
    const now = Date.now();
    const ms = Math.max(1, toNumber(days, 7)) * 24 * 60 * 60 * 1000;
    return new Date(now - ms).toISOString().slice(0, 10);
}

function hourFromTimestamp(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return null;
    return d.getUTCHours();
}

async function tableExists(db, tableName) {
    const row = await dbGet(
        db,
        `SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
        [tableName]
    );
    return Boolean(row && row.ok === 1);
}

async function getTableColumns(db, tableName) {
    const rows = await dbAll(db, `PRAGMA table_info(${tableName})`);
    return rows.map((row) => String(row.name || '').trim()).filter(Boolean);
}

async function getGoogleAdsClients(db, clientId = null) {
    const whereClient = clientId ? 'AND c.client_id = ?' : '';
    const params = clientId ? [clientId] : [];

    const rows = await dbAll(
        db,
        `SELECT
            c.client_id,
            c.nama,
            c.layanan,
            COALESCE(cap.target_cpa, 0) AS target_cpa,
            COALESCE(cap.daily_budget, 0) AS daily_budget
         FROM clients c
         LEFT JOIN client_ads_profile cap ON cap.client_id = c.client_id
         WHERE c.status IN ('active', 'pending-data') ${whereClient}
         ORDER BY c.client_id`,
        params
    );

    return rows.filter((row) => hasGoogleAdsService(row.layanan));
}

async function getCampaignSeeds(db, clientId, lookbackDays = 7) {
    const seeds = new Map();

    const fromDna = await dbAll(
        db,
        `SELECT
            campaign_id,
            campaign_name,
            target_cpa,
            latest_snapshot_at
         FROM campaign_dna
         WHERE client_id = ?`,
        [clientId]
    );

    for (const row of fromDna) {
        const key = campaignKey(row.campaign_id, row.campaign_name);
        seeds.set(key, {
            key,
            campaignId: normalizeText(row.campaign_id, 120) || null,
            campaignName: normalizeText(row.campaign_name, 220) || key,
            targetCpa: toNumber(row.target_cpa, 0),
            latestSnapshotAt: row.latest_snapshot_at || null,
        });
    }

    const fromSnapshots = await dbAll(
        db,
        `SELECT
            campaign_id,
            campaign_name,
            MAX(timestamp) AS latest_snapshot_at
         FROM ads_snapshots
         WHERE client_id = ?
           AND LOWER(COALESCE(platform, '')) IN ('google_ads', 'google-ads', 'googleads')
           AND datetime(timestamp) >= datetime('now', ?)
         GROUP BY campaign_id, campaign_name
         ORDER BY latest_snapshot_at DESC`,
        [clientId, `-${lookbackDays} day`]
    );

    for (const row of fromSnapshots) {
        const key = campaignKey(row.campaign_id, row.campaign_name);
        const existing = seeds.get(key);
        if (existing) {
            existing.latestSnapshotAt = row.latest_snapshot_at || existing.latestSnapshotAt;
            if (!existing.campaignName) existing.campaignName = normalizeText(row.campaign_name, 220) || existing.campaignName;
            if (!existing.campaignId) existing.campaignId = normalizeText(row.campaign_id, 120) || existing.campaignId;
            continue;
        }

        seeds.set(key, {
            key,
            campaignId: normalizeText(row.campaign_id, 120) || null,
            campaignName: normalizeText(row.campaign_name, 220) || key,
            targetCpa: 0,
            latestSnapshotAt: row.latest_snapshot_at || null,
        });
    }

    return [...seeds.values()];
}

async function collectCampaignSnapshots(db, clientId, campaignSeed, lookbackDays = 7) {
    const hasCampaignId = normalizeText(campaignSeed?.campaignId, 120);
    if (hasCampaignId) {
        return dbAll(
            db,
            `SELECT
                campaign_id,
                campaign_name,
                timestamp,
                impressions,
                clicks,
                spend,
                conversions,
                cpa,
                final_url,
                headline_1,
                description_1,
                ad_group_name
             FROM ads_snapshots
             WHERE client_id = ?
               AND LOWER(COALESCE(platform, '')) IN ('google_ads', 'google-ads', 'googleads')
               AND campaign_id = ?
               AND datetime(timestamp) >= datetime('now', ?)
             ORDER BY datetime(timestamp) ASC`,
            [clientId, hasCampaignId, `-${lookbackDays} day`]
        );
    }

    return dbAll(
        db,
        `SELECT
            campaign_id,
            campaign_name,
            timestamp,
            impressions,
            clicks,
            spend,
            conversions,
            cpa,
            final_url,
            headline_1,
            description_1,
            ad_group_name
         FROM ads_snapshots
         WHERE client_id = ?
           AND LOWER(COALESCE(platform, '')) IN ('google_ads', 'google-ads', 'googleads')
           AND campaign_name = ?
           AND datetime(timestamp) >= datetime('now', ?)
         ORDER BY datetime(timestamp) ASC`,
        [clientId, normalizeText(campaignSeed?.campaignName, 220), `-${lookbackDays} day`]
    );
}

function latestSnapshotMetrics(rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return {
            impressions: 0,
            clicks: 0,
            spend: 0,
            conversions: 0,
            ctr: 0,
            cvr: 0,
            cpa: 0,
            finalUrl: '',
        };
    }

    const latest = rows[rows.length - 1];
    const impressions = Math.max(0, toNumber(latest.impressions, 0));
    const clicks = Math.max(0, toNumber(latest.clicks, 0));
    const spend = Math.max(0, toNumber(latest.spend, 0));
    const conversions = Math.max(0, toNumber(latest.conversions, 0));
    const cpaFromData = conversions > 0 ? safeDivide(spend, conversions) : toNumber(latest.cpa, 0);

    return {
        impressions,
        clicks,
        spend,
        conversions,
        ctr: safeDivide(clicks, impressions),
        cvr: safeDivide(conversions, clicks),
        cpa: cpaFromData > 0 ? cpaFromData : 0,
        finalUrl: normalizeText(latest.final_url, 300),
    };
}

function computeDeltaSeries(rows = []) {
    if (!Array.isArray(rows) || rows.length < 2) return [];

    const deltas = [];
    for (let i = 1; i < rows.length; i += 1) {
        const prev = rows[i - 1];
        const curr = rows[i];

        const currImpr = Math.max(0, toNumber(curr.impressions, 0));
        const currClicks = Math.max(0, toNumber(curr.clicks, 0));
        const currSpend = Math.max(0, toNumber(curr.spend, 0));
        const currConv = Math.max(0, toNumber(curr.conversions, 0));

        const prevImpr = Math.max(0, toNumber(prev.impressions, 0));
        const prevClicks = Math.max(0, toNumber(prev.clicks, 0));
        const prevSpend = Math.max(0, toNumber(prev.spend, 0));
        const prevConv = Math.max(0, toNumber(prev.conversions, 0));

        const dImpr = currImpr >= prevImpr ? currImpr - prevImpr : currImpr;
        const dClicks = currClicks >= prevClicks ? currClicks - prevClicks : currClicks;
        const dSpend = currSpend >= prevSpend ? currSpend - prevSpend : currSpend;
        const dConv = currConv >= prevConv ? currConv - prevConv : currConv;

        deltas.push({
            timestamp: curr.timestamp,
            hour: hourFromTimestamp(curr.timestamp),
            impressions: Math.max(0, dImpr),
            clicks: Math.max(0, dClicks),
            spend: Math.max(0, dSpend),
            conversions: Math.max(0, dConv),
        });
    }

    return deltas;
}

function resolveTargetCpa(seed, client, snapshotMetrics = {}) {
    const seedTarget = toNumber(seed?.targetCpa, 0);
    if (seedTarget > 0) return seedTarget;

    const clientTarget = toNumber(client?.target_cpa, 0);
    if (clientTarget > 0) return clientTarget;

    const cpa = toNumber(snapshotMetrics?.cpa, 0);
    if (cpa > 0) return cpa;

    return 50000;
}

module.exports = {
    openDb,
    dbRun,
    dbGet,
    dbAll,
    closeDb,
    toNumber,
    safeDivide,
    clamp,
    normalizeText,
    normalizeToken,
    parseArgs,
    todayYmd,
    dateDaysAgoYmd,
    hourFromTimestamp,
    tableExists,
    getTableColumns,
    getGoogleAdsClients,
    getCampaignSeeds,
    collectCampaignSnapshots,
    latestSnapshotMetrics,
    computeDeltaSeries,
    resolveTargetCpa,
};
