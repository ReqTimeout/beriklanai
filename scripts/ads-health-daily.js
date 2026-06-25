'use strict';

require('dotenv').config({ override: true });

const sqlite3 = require('sqlite3').verbose();
const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');
const domainResolver = require('./utils/domain-resolver');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const TZ = 'Asia/Jakarta';

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const adsApi = new GoogleAdsApi();

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function closeDb() {
    return new Promise((resolve) => {
        db.close(() => resolve());
    });
}

function toJakartaYmd(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

function parseJakartaYmd(ymd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return null;
    return new Date(`${ymd}T00:00:00+07:00`);
}

function parseMetricNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

function safePct(current, previous) {
    const cur = Number(current || 0);
    const prev = Number(previous || 0);
    if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) return null;
    return ((cur - prev) / prev) * 100;
}

function normalizeDomain(value) {
    return String(value || '')
        .toLowerCase()
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0];
}

function getClientCampaignKeywords(client) {
    const words = new Set();
    const domainRoot = String(client?.domain || '').split('.')[0].toLowerCase();
    if (domainRoot) {
        words.add(domainRoot);
        domainRoot.split(/[-_]/).forEach((w) => {
            if (w.length > 2) words.add(w);
        });
    }

    String(client?.nama || '').toLowerCase().split(/\s+/).forEach((w) => {
        if (w.length > 2) words.add(w);
    });

    return [...words].filter(Boolean);
}

function rowCampaignId(row) {
    return String(row?.campaign?.id || row?.campaignId || '');
}

function rowCampaignName(row) {
    return String(row?.campaign?.name || row?.campaignName || '');
}

function asArrayRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.results)) return payload.results;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.data?.results)) return payload.data.results;
    if (Array.isArray(payload?.data?.data)) return payload.data.data;
    return [];
}

async function getClientCampaignIdScope(customerId, client) {
    const clientDomain = normalizeDomain(client?.domain || '');
    if (!clientDomain) return null;

    const ids = new Set();
    const domainRoot = clientDomain.split('.')[0];
    try {
        const rows = await adsApi.query(
            customerId,
            `SELECT campaign.id, ad_group_ad.ad.final_urls
             FROM ad_group_ad
             WHERE ad_group_ad.status != 'REMOVED'
             AND campaign.status != 'REMOVED'`
        );

        for (const row of asArrayRows(rows)) {
            const campaignId = rowCampaignId(row);
            if (!campaignId) continue;
            const urls = row?.adGroupAd?.ad?.finalUrls || row?.ad_group_ad?.ad?.final_urls || [];
            const firstUrl = Array.isArray(urls) ? urls[0] : (typeof urls === 'string' ? urls : '');
            if (!firstUrl) continue;

            try {
                const host = normalizeDomain(new URL(firstUrl).hostname);
                if (!host) continue;
                if (host === clientDomain || host.endsWith(`.${clientDomain}`) || host.includes(domainRoot)) {
                    ids.add(campaignId);
                }
            } catch {
                // ignore malformed url
            }
        }
    } catch (err) {
        console.warn(`[Ads-Health-Daily] scope mapping failed for ${client?.nama || customerId}: ${err.message}`);
    }

    return ids;
}

function filterRowsByClientScope(rows, client, campaignIdSet) {
    const list = asArrayRows(rows);
    if (campaignIdSet && campaignIdSet.size > 0) {
        return list.filter((row) => campaignIdSet.has(rowCampaignId(row)));
    }

    const keywords = getClientCampaignKeywords(client);
    if (keywords.length === 0) return list;
    return list.filter((row) => {
        const name = rowCampaignName(row).toLowerCase();
        if (!name) return true;
        return keywords.some((kw) => name.includes(kw));
    });
}

async function ensureAdsDailyHealthTable() {
    await dbRun(`CREATE TABLE IF NOT EXISTS ads_daily_health (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        total_spend REAL DEFAULT 0,
        total_clicks INTEGER DEFAULT 0,
        total_impressions INTEGER DEFAULT 0,
        total_conversions REAL DEFAULT 0,
        avg_cpa REAL,
        avg_ctr REAL,
        spend_vs_yesterday_pct REAL,
        clicks_vs_yesterday_pct REAL,
        conversions_vs_yesterday REAL,
        cpa_vs_yesterday_pct REAL,
        campaigns_json TEXT DEFAULT '[]',
        alerts_json TEXT DEFAULT '[]',
        health_score INTEGER DEFAULT 100,
        status TEXT DEFAULT 'HEALTHY',
        recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, date_key),
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    await dbRun(`CREATE INDEX IF NOT EXISTS idx_ads_daily_health_client_date
                 ON ads_daily_health(client_id, date_key DESC)`);
    await dbRun(`CREATE INDEX IF NOT EXISTS idx_ads_daily_health_status_date
                 ON ads_daily_health(status, date_key DESC)`);
}

async function fetchAdsClients() {
    const rows = await dbAll(
        `SELECT c.*, s.sheet_id
         FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE c.status = 'active'
           AND s.service = 'google-ads'`
    );

    return rows
        .map((client) => {
            const adsConfig = domainResolver.getAdsConfig(client.domain) || null;
            const mappedCustomerId = String(
                adsConfig?.customer_id || client.google_ads_customer_id || ''
            ).replace(/-/g, '');

            return {
                ...client,
                google_ads_customer_id: mappedCustomerId || String(client.google_ads_customer_id || '').replace(/-/g, ''),
            };
        })
        .filter((client) => String(client.google_ads_customer_id || '').length > 0);
}

async function fetchCampaignRowsForDate(customerId, dateYmd, client, campaignIdSet = null) {
    const rows = await adsApi.query(
        customerId,
        `SELECT campaign.id, campaign.name, campaign.status,
                metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.all_conversions
         FROM campaign
         WHERE segments.date = '${dateYmd}'`
    );

    return filterRowsByClientScope(rows, client, campaignIdSet);
}

function buildCampaignBreakdown(rows) {
    return asArrayRows(rows)
        .map((row) => {
            const metrics = row.metrics || {};
            const spend = parseMetricNumber(metrics.costMicros ?? metrics.cost_micros) / 1000000;
            const conv = Math.max(
                parseMetricNumber(metrics.conversions),
                parseMetricNumber(metrics.allConversions ?? metrics.all_conversions)
            );
            const clicks = parseMetricNumber(metrics.clicks);
            return {
                campaign_id: String(row?.campaign?.id || row?.campaignId || ''),
                name: row?.campaign?.name || row?.campaignName || 'Unknown Campaign',
                status: row?.campaign?.status || row?.campaignStatus || 'UNKNOWN',
                spend,
                clicks,
                impressions: parseMetricNumber(metrics.impressions),
                conversions: conv,
                cpa: conv > 0 ? spend / conv : null,
            };
        })
        .sort((a, b) => Number(b.spend || 0) - Number(a.spend || 0));
}

function summarizeCampaigns(campaigns) {
    const totals = campaigns.reduce((acc, row) => {
        acc.total_spend += Number(row.spend || 0);
        acc.total_clicks += Number(row.clicks || 0);
        acc.total_impressions += Number(row.impressions || 0);
        acc.total_conversions += Number(row.conversions || 0);
        return acc;
    }, {
        total_spend: 0,
        total_clicks: 0,
        total_impressions: 0,
        total_conversions: 0,
    });

    const avg_ctr = totals.total_impressions > 0
        ? (totals.total_clicks / totals.total_impressions) * 100
        : 0;
    const avg_cpa = totals.total_conversions > 0
        ? totals.total_spend / totals.total_conversions
        : null;

    return {
        ...totals,
        avg_ctr,
        avg_cpa,
    };
}

function buildHealthAlerts(today, yesterday, campaignCount) {
    const alerts = [];

    if (campaignCount === 0) {
        alerts.push({
            type: 'NO_CAMPAIGN_SCOPE',
            severity: 'CRITICAL',
            message: 'Tidak ada campaign yang match dengan scope domain client.',
        });
    }

    if (today.total_spend <= 0 && today.total_impressions > 0) {
        alerts.push({
            type: 'IMPRESSIONS_WITHOUT_SPEND',
            severity: 'WARNING',
            message: `Ada ${today.total_impressions} impression tapi spend nol. Cek sinkronisasi account/currency.`,
        });
    }

    if (today.total_spend <= 0 && campaignCount > 0) {
        alerts.push({
            type: 'NO_SPEND',
            severity: 'CRITICAL',
            message: 'Campaign aktif tetapi spend harian nol.',
        });
    }

    if (today.total_clicks >= 20 && today.total_conversions <= 0) {
        alerts.push({
            type: 'ZERO_CONVERSIONS',
            severity: 'CRITICAL',
            message: `${today.total_clicks} clicks dengan 0 conversion. Perlu cek tracking atau kualitas traffic.`,
        });
    }

    if (today.total_clicks > 0 && today.avg_ctr < 1.0) {
        alerts.push({
            type: 'LOW_CTR',
            severity: 'WARNING',
            message: `CTR rendah (${today.avg_ctr.toFixed(2)}%). Audit ad copy dan relevansi keyword.`,
        });
    }

    const spendVsYesterday = safePct(today.total_spend, yesterday?.total_spend);
    if (spendVsYesterday !== null && spendVsYesterday > 120) {
        alerts.push({
            type: 'SPEND_SPIKE',
            severity: 'WARNING',
            message: `Spend naik tajam ${spendVsYesterday.toFixed(1)}% vs yesterday.`,
        });
    }

    const clicksVsYesterday = safePct(today.total_clicks, yesterday?.total_clicks);
    if (clicksVsYesterday !== null && clicksVsYesterday < -60) {
        alerts.push({
            type: 'CLICKS_DROP',
            severity: 'WARNING',
            message: `Clicks turun ${Math.abs(clicksVsYesterday).toFixed(1)}% vs yesterday.`,
        });
    }

    if (today.avg_cpa !== null && yesterday && yesterday.avg_cpa !== null && Number(yesterday.avg_cpa) > 0) {
        const cpaVsYesterday = safePct(today.avg_cpa, yesterday.avg_cpa);
        if (cpaVsYesterday !== null && cpaVsYesterday > 50) {
            alerts.push({
                type: 'CPA_SPIKE',
                severity: 'CRITICAL',
                message: `CPA naik ${cpaVsYesterday.toFixed(1)}% vs yesterday.`,
            });
        }
    }

    return alerts;
}

function deriveHealthStatus(alerts) {
    let score = 100;
    let status = 'HEALTHY';

    for (const alert of alerts) {
        if (alert.severity === 'CRITICAL') {
            score -= 30;
            status = 'CRITICAL';
        } else {
            score -= 10;
            if (status !== 'CRITICAL') status = 'WARNING';
        }
    }

    score = Math.max(0, Math.min(100, score));
    return { score, status };
}

async function getYesterdayHealth(clientId, yesterdayYmd) {
    return dbGet(
        `SELECT total_spend, total_clicks, total_impressions, total_conversions, avg_cpa, avg_ctr
         FROM ads_daily_health
         WHERE client_id = ? AND date_key = ?
         LIMIT 1`,
        [clientId, yesterdayYmd]
    );
}

async function upsertDailyHealthRow(clientId, dateYmd, payload) {
    await dbRun(
        `INSERT INTO ads_daily_health (
            client_id, date_key,
            total_spend, total_clicks, total_impressions, total_conversions,
            avg_cpa, avg_ctr,
            spend_vs_yesterday_pct, clicks_vs_yesterday_pct, conversions_vs_yesterday, cpa_vs_yesterday_pct,
            campaigns_json, alerts_json,
            health_score, status, recorded_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT(client_id, date_key) DO UPDATE SET
            total_spend = excluded.total_spend,
            total_clicks = excluded.total_clicks,
            total_impressions = excluded.total_impressions,
            total_conversions = excluded.total_conversions,
            avg_cpa = excluded.avg_cpa,
            avg_ctr = excluded.avg_ctr,
            spend_vs_yesterday_pct = excluded.spend_vs_yesterday_pct,
            clicks_vs_yesterday_pct = excluded.clicks_vs_yesterday_pct,
            conversions_vs_yesterday = excluded.conversions_vs_yesterday,
            cpa_vs_yesterday_pct = excluded.cpa_vs_yesterday_pct,
            campaigns_json = excluded.campaigns_json,
            alerts_json = excluded.alerts_json,
            health_score = excluded.health_score,
            status = excluded.status,
            recorded_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP`,
        [
            clientId,
            dateYmd,
            payload.total_spend,
            payload.total_clicks,
            payload.total_impressions,
            payload.total_conversions,
            payload.avg_cpa,
            payload.avg_ctr,
            payload.spend_vs_yesterday_pct,
            payload.clicks_vs_yesterday_pct,
            payload.conversions_vs_yesterday,
            payload.cpa_vs_yesterday_pct,
            JSON.stringify(payload.campaigns || []),
            JSON.stringify(payload.alerts || []),
            payload.health_score,
            payload.status,
        ]
    );
}

async function runAdsHealthDaily(options = {}) {
    const now = new Date();
    const defaultTargetDate = toJakartaYmd(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    const targetDate = options.date || defaultTargetDate;
    const targetDateObj = parseJakartaYmd(targetDate) || new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const compareDateDefault = toJakartaYmd(new Date(targetDateObj.getTime() - 24 * 60 * 60 * 1000));
    const yesterdayDate = options.yesterday || compareDateDefault;

    await ensureAdsDailyHealthTable();
    const clients = await fetchAdsClients();
    const summary = {
        date: targetDate,
        clients: clients.length,
        processed: 0,
        critical: 0,
        warning: 0,
        healthy: 0,
        failed: 0,
        details: [],
    };

    for (const client of clients) {
        const clientId = String(client.client_id || '').trim();
        const clientName = client.nama || clientId;
        const customerId = String(client.google_ads_customer_id || '').replace(/-/g, '');

        if (!clientId || !customerId) {
            summary.failed += 1;
            summary.details.push({ clientId, status: 'FAILED', reason: 'missing_client_or_customer_id' });
            continue;
        }

        try {
            const campaignIdSet = await getClientCampaignIdScope(customerId, client);
            const rows = await fetchCampaignRowsForDate(customerId, targetDate, client, campaignIdSet);
            const campaigns = buildCampaignBreakdown(rows);
            const today = summarizeCampaigns(campaigns);
            const yesterday = await getYesterdayHealth(clientId, yesterdayDate);

            const alerts = buildHealthAlerts(today, yesterday, campaigns.length);
            const { score, status } = deriveHealthStatus(alerts);

            const payload = {
                ...today,
                spend_vs_yesterday_pct: safePct(today.total_spend, yesterday?.total_spend),
                clicks_vs_yesterday_pct: safePct(today.total_clicks, yesterday?.total_clicks),
                conversions_vs_yesterday: Number(today.total_conversions || 0) - Number(yesterday?.total_conversions || 0),
                cpa_vs_yesterday_pct: safePct(today.avg_cpa, yesterday?.avg_cpa),
                campaigns,
                alerts,
                health_score: score,
                status,
            };

            await upsertDailyHealthRow(clientId, targetDate, payload);

            if (status === 'CRITICAL') {
                const alertPreview = alerts.slice(0, 3).map((item) => `• ${item.message}`).join('\n');
                await sendAlert(
                    'CRITICAL',
                    'ADS_DAILY_HEALTH_ALERT',
                    clientName,
                    `Ads health ${targetDate}: status ${status} (score ${score}). Spend Rp ${Math.round(today.total_spend).toLocaleString('id-ID')}, clicks ${today.total_clicks}, conv ${today.total_conversions}.`,
                    alertPreview || 'Critical issue terdeteksi tanpa detail alert.',
                    'Cek campaign status, tracking conversion, dan jalankan audit keyword/device segera.',
                    clientId
                );
            }

            summary.processed += 1;
            if (status === 'CRITICAL') summary.critical += 1;
            else if (status === 'WARNING') summary.warning += 1;
            else summary.healthy += 1;

            summary.details.push({
                clientId,
                clientName,
                status,
                score,
                spend: today.total_spend,
                clicks: today.total_clicks,
                conversions: today.total_conversions,
                alerts: alerts.length,
            });
        } catch (err) {
            summary.failed += 1;
            summary.details.push({ clientId, clientName, status: 'FAILED', reason: err.message });
            console.error(`[Ads-Health-Daily] ${clientName} failed: ${err.message}`);
        }
    }

    console.log(`[Ads-Health-Daily] date=${summary.date} processed=${summary.processed}/${summary.clients} critical=${summary.critical} warning=${summary.warning} healthy=${summary.healthy} failed=${summary.failed}`);
    return summary;
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const dateIdx = args.indexOf('--date');
    const ydayIdx = args.indexOf('--yesterday');
    const options = {};
    if (dateIdx >= 0 && args[dateIdx + 1]) options.date = args[dateIdx + 1];
    if (ydayIdx >= 0 && args[ydayIdx + 1]) options.yesterday = args[ydayIdx + 1];

    runAdsHealthDaily(options)
        .then((result) => {
            console.log(JSON.stringify(result, null, 2));
            return closeDb();
        })
        .then(() => process.exit(0))
        .catch(async (err) => {
            console.error('[Ads-Health-Daily] Fatal:', err.message);
            await closeDb();
            process.exit(1);
        });
}

module.exports = {
    runAdsHealthDaily,
};
