// scripts/analytics-audit.js
// TASK 3A: Analytics Audit at Onboarding — verifikasi akses GA4+GSC, 30-day baseline, isi Analysis tab
// TASK 3C: Weekly Analytics Audit — GA4+GSC+Ads 7-hari, update Analysis tab, kirim weekly report

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { google } = require('googleapis');
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { GoogleDriveClient, GoogleAdsApi } = require('./middleware/skill-bridge');
const { optimizeRequest } = require('./middleware/token-optimizer');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(__dirname, '..', 'config', 'service_account.json'),
    scopes: [
        'https://www.googleapis.com/auth/analytics.readonly',
        'https://www.googleapis.com/auth/webmasters.readonly'
    ]
});

const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
const webmasters = google.webmasters({ version: 'v3', auth });

// ─── DB Helpers ───────────────────────────────────────────────────────────────
function dbGet(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row)));
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.run(sql, params, function(err) { err ? reject(err) : resolve(this); }));
}

function isoDate(d) { return d.toISOString().split('T')[0]; }
function nDaysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); }

// ─── Access Verification ──────────────────────────────────────────────────────
async function verifyGA4Access(ga4PropertyId) {
    try {
        await analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate: 'yesterday', endDate: 'yesterday' }],
                metrics: [{ name: 'activeUsers' }]
            }
        });
        return { ok: true };
    } catch (e) {
        const msg = e.message || String(e);
        let action = 'Periksa GA4 property ID dan pastikan service account memiliki akses Viewer ke properti GA4.';
        if (msg.includes('403')) action = 'Tambahkan service account email sebagai Viewer di GA4: Admin → Account access management → Add user.';
        if (msg.includes('404')) action = 'GA4 property ID tidak valid. Gunakan angka saja (tanpa "properties/").';
        return { ok: false, error: msg, action };
    }
}

async function verifyGSCAccess(gscSiteUrl) {
    try {
        await webmasters.searchanalytics.query({
            siteUrl: gscSiteUrl,
            requestBody: { startDate: nDaysAgo(3), endDate: nDaysAgo(1), dimensions: ['query'], rowLimit: 1 }
        });
        return { ok: true };
    } catch (e) {
        const msg = e.message || String(e);
        let action = 'Pastikan URL GSC sesuai dan service account sudah ditambahkan sebagai Verified Owner di Google Search Console.';
        if (msg.includes('403')) action = 'Buka GSC → Settings → Users & permissions → Add user (email service account, Full permission).';
        if (msg.includes('404')) action = 'gsc_site_url tidak ditemukan. Format yang benar: https://example.com/ (dengan trailing slash).';
        return { ok: false, error: msg, action };
    }
}

// ─── GA4 Data Fetch ───────────────────────────────────────────────────────────
async function fetchGA4Data(ga4PropertyId, startDate, endDate) {
    const [mainResp, landingResp] = await Promise.all([
        analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate, endDate }],
                metrics: [
                    { name: 'activeUsers' }, { name: 'newUsers' }, { name: 'sessions' },
                    { name: 'averageSessionDuration' }, { name: 'bounceRate' }, { name: 'conversions' }
                ],
                dimensions: [{ name: 'sessionDefaultChannelGrouping' }]
            }
        }),
        analyticsdata.properties.runReport({
            property: `properties/${ga4PropertyId}`,
            requestBody: {
                dateRanges: [{ startDate, endDate }],
                metrics: [{ name: 'sessions' }],
                dimensions: [{ name: 'landingPage' }],
                orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
                limit: 1
            }
        })
    ]);

    const rows = mainResp.data.rows || [];
    let totalUsers = 0, sessions = 0, conversions = 0, bounceSum = 0, durSum = 0;
    const channelMap = {};

    for (const row of rows) {
        const channel = row.dimensionValues?.[0]?.value || 'Unknown';
        const [u, , s, avg, b, c] = row.metricValues.map(m => Number(m.value || 0));
        totalUsers += u; sessions += s; conversions += c;
        bounceSum += b * s; durSum += avg * s;
        channelMap[channel] = (channelMap[channel] || 0) + s;
    }

    const topChannel = Object.entries(channelMap).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unknown';
    const organic = channelMap['Organic Search'] || 0;
    const paid = (channelMap['Paid Search'] || 0) + (channelMap['Display'] || 0);
    const avgBounce = sessions > 0 ? bounceSum / sessions : 0;
    const avgDuration = sessions > 0 ? durSum / sessions : 0;
    const topLanding = landingResp.data.rows?.[0]?.dimensionValues?.[0]?.value || '/';

    return { totalUsers, sessions, conversions, avgBounce, avgDuration, topChannel, organic, paid, topLanding };
}

// ─── GSC Data Fetch ───────────────────────────────────────────────────────────
async function fetchGSCData(gscSiteUrl, startDate, endDate) {
    try {
        const resp = await webmasters.searchanalytics.query({
            siteUrl: gscSiteUrl,
            requestBody: { startDate, endDate, dimensions: ['query'], rowLimit: 10 }
        });
        const rows = resp.data.rows || [];
        return {
            totalClicks: rows.reduce((s, r) => s + (r.clicks || 0), 0),
            totalImpressions: rows.reduce((s, r) => s + (r.impressions || 0), 0),
            avgPosition: rows.length > 0 ? rows.reduce((s, r) => s + (r.position || 0), 0) / rows.length : 0,
            topQueries: rows.slice(0, 5).map(r => r.keys?.[0]).filter(Boolean).join(', ')
        };
    } catch {
        return { totalClicks: 0, totalImpressions: 0, avgPosition: 0, topQueries: '' };
    }
}

// ─── Analysis Tab Writer ──────────────────────────────────────────────────────
const ANALYSIS_HEADERS = [
    'Tanggal Audit', 'Periode', 'Tipe Audit', 'Total Users', 'Bounce Rate', 'Total Konversi',
    'Top Channel', 'Organic Sessions', 'Paid Sessions', 'Avg Duration (s)', 'Top Landing Page',
    'GSC Clicks', 'GSC Impressions', 'GSC Avg Position', 'Top GSC Queries', 'Rekomendasi LLM', 'Diagnosis Funnel'
];

async function writeAnalysisRow(sheetId, rowData, drive) {
    const tabName = 'Analysis';
    try {
        const range = encodeURIComponent(`${tabName}!A1:Q1`);
        const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');
        if (!res.values) await drive.appendToSheet(sheetId, `${tabName}!A1`, ANALYSIS_HEADERS);
    } catch {
        await drive.appendToSheet(sheetId, `${tabName}!A1`, ANALYSIS_HEADERS);
    }
    await drive.appendToSheet(sheetId, `${tabName}!A1`, rowData);
}

// ─── LLM Insight (guarded — only for audit, not daily log) ───────────────────
async function getLLMInsight(clientNama, conversionGoals, ga4Data, gscData, extraContext = '') {
    try {
        const result = await optimizeRequest(
            `Sebagai digital marketing analyst, analisis data berikut dan berikan 2-3 rekomendasi singkat actionable untuk klien "${clientNama}". ` +
            `Tujuan konversi: ${conversionGoals || 'peningkatan traffic organik dan konversi'}. ` +
            `Jawab dalam bahasa Indonesia, 2-3 kalimat singkat dan spesifik.${extraContext ? ' ' + extraContext : ''}`,
            { ga4: ga4Data, gsc: gscData },
            'analytics',
            { delta: { significant: true }, severity: 'warning' }
        );
        return result.prompt || 'Pantau trend organik dan optimalkan halaman landing page dengan performa tertinggi.';
    } catch {
        return 'Pantau trend organik search, optimalkan landing page dengan bounce rate tinggi, dan evaluasi konversi setiap 30 hari.';
    }
}

// ─── TASK 3A: Analytics Audit at Onboarding ───────────────────────────────────
async function runAnalyticsAudit(clientId) {
    console.log(`[Analytics-Audit] Running onboarding audit for client ${clientId}...`);

    const client = await dbGet(
        `SELECT c.*, s.sheet_id FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE c.client_id = ? AND s.service = 'analytics'`,
        [clientId]
    );

    if (!client) {
        console.warn(`[Analytics-Audit] No analytics sheet found for client ${clientId}.`);
        return { ok: false, error: 'No analytics sheet' };
    }

    const { nama, ga4_property_id, gsc_site_url, sheet_id, conversion_goals } = client;
    const drive = new GoogleDriveClient();
    let ga4Ok = false, gscOk = false;

    // Step 1: Verify GA4 access
    if (ga4_property_id) {
        const check = await verifyGA4Access(ga4_property_id);
        if (!check.ok) {
            await sendAlert('URGENT', 'GA4_ACCESS_FAILED', nama,
                `❌ *Akses GA4 Gagal: ${nama}*\nError: ${check.error}\n💡 ${check.action}`);
            return { ok: false, error: 'GA4 access failed', detail: check };
        }
        ga4Ok = true;
        console.log(`[Analytics-Audit] GA4 access OK for ${nama}`);
    }

    // Step 2: Verify GSC access (non-fatal — continue without GSC if fails)
    if (gsc_site_url) {
        const check = await verifyGSCAccess(gsc_site_url);
        if (!check.ok) {
            await sendAlert('URGENT', 'GSC_ACCESS_FAILED', nama,
                `❌ *Akses GSC Gagal: ${nama}*\nError: ${check.error}\n💡 ${check.action}`);
        } else {
            gscOk = true;
            console.log(`[Analytics-Audit] GSC access OK for ${nama}`);
        }
    }

    if (!ga4Ok) return { ok: false, error: 'GA4 not configured or inaccessible' };

    // Step 3: Pull 30-day baseline data
    const start30 = nDaysAgo(30);
    const today = isoDate(new Date());
    const ga4Data = await fetchGA4Data(ga4_property_id, start30, today);
    const gscData = gscOk
        ? await fetchGSCData(gsc_site_url, start30, nDaysAgo(1))
        : { totalClicks: 0, totalImpressions: 0, avgPosition: 0, topQueries: '' };

    // Step 4: LLM recommendation (allowed for audit)
    const recommendation = await getLLMInsight(nama, conversion_goals, ga4Data, gscData);

    // Step 5: Write Analysis tab row
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const periode = `${start30} s/d ${today}`;
    await writeAnalysisRow(sheet_id, [
        now, periode, 'Audit Onboarding',
        ga4Data.totalUsers, (ga4Data.avgBounce * 100).toFixed(1) + '%', ga4Data.conversions,
        ga4Data.topChannel, ga4Data.organic, ga4Data.paid,
        Math.round(ga4Data.avgDuration) + 's', ga4Data.topLanding,
        gscData.totalClicks, gscData.totalImpressions, gscData.avgPosition.toFixed(1),
        gscData.topQueries, recommendation, ''
    ], drive);

    // Step 6: Save baseline KPI to DB (acuan self-improvement)
    const baseline = {
        auditDate: today, periode,
        totalUsers: ga4Data.totalUsers, sessions: ga4Data.sessions,
        conversions: ga4Data.conversions, bounceRate: ga4Data.avgBounce,
        avgDuration: ga4Data.avgDuration, topChannel: ga4Data.topChannel,
        gscClicks: gscData.totalClicks, gscImpressions: gscData.totalImpressions,
        conversionGoals: conversion_goals || ''
    };
    await dbRun(`UPDATE clients SET kpi_targets = ? WHERE client_id = ?`,
        [JSON.stringify(baseline), clientId]);

    // Step 7: Notify completion with main insight
    await sendAlert('INFO', 'ANALYTICS_AUDIT_DONE', nama,
        `✅ *Audit Analytics Selesai: ${nama}*\n` +
        `📊 90 hari: ${ga4Data.totalUsers} users | ${ga4Data.sessions} sesi | ${ga4Data.conversions} konversi\n` +
        `📈 Top Channel: ${ga4Data.topChannel} | Bounce: ${(ga4Data.avgBounce * 100).toFixed(1)}%\n` +
        (gscOk ? `🔍 GSC: ${gscData.totalClicks} klik | Top: ${gscData.topQueries.split(',')[0] || '-'}\n` : '') +
        `💡 ${recommendation}`);

    await trackActivity('analytics', 1);
    console.log(`[Analytics-Audit] Audit complete for ${nama}`);
    return { ok: true, client: nama, baseline };
}

// Non-blocking wrapper called from onboarding
async function triggerAuditForClient(clientId) {
    try {
        return await runAnalyticsAudit(clientId);
    } catch (e) {
        console.error(`[Analytics-Audit] Audit error for client ${clientId}:`, e.message);
        return { ok: false, error: e.message };
    }
}

// ─── TASK 3C: Weekly Analytics Audit ─────────────────────────────────────────
async function runWeeklyAnalyticsAudit() {
    console.log('[Weekly-Audit] Starting weekly analytics audit...');

    const clients = await dbAll(
        `SELECT c.*, s.sheet_id FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE s.service = 'analytics' AND c.status = 'active'`
    );

    if (!clients.length) {
        console.log('[Weekly-Audit] No active analytics clients.');
        return { status: 'no_clients' };
    }

    let processed = 0, errors = 0;

    for (const client of clients) {
        const { nama, ga4_property_id, gsc_site_url, google_ads_customer_id, sheet_id, conversion_goals, kpi_targets } = client;
        const drive = new GoogleDriveClient();

        try {
            const start7 = nDaysAgo(7);
            const today = isoDate(new Date());
            const yesterday = nDaysAgo(1);

            // GA4 7-day data
            const ga4Data = ga4_property_id ? await fetchGA4Data(ga4_property_id, '7daysAgo', 'today') : null;

            // GSC 7-day data
            const gscData = gsc_site_url
                ? await fetchGSCData(gsc_site_url, start7, yesterday)
                : { totalClicks: 0, totalImpressions: 0, avgPosition: 0, topQueries: '' };

            const gscHighlights = gscData.totalClicks > 0
                ? `Klik: ${gscData.totalClicks}, Impresi: ${gscData.totalImpressions}, Posisi: ${gscData.avgPosition.toFixed(1)}, Queries: ${gscData.topQueries}`
                : '';

            // Google Ads data (optional — non-fatal)
            let adsText = '';
            if (google_ads_customer_id) {
                try {
                    const adsApi = new GoogleAdsApi();
                    const adsRows = await adsApi.safeQuery(google_ads_customer_id,
                        `SELECT campaign.name, metrics.cost_micros, metrics.clicks, metrics.conversions
                         FROM campaign WHERE segments.date DURING LAST_7_DAYS LIMIT 5`);
                    if (adsRows && adsRows.length > 0) {
                        const spend = adsRows.reduce((s, r) => s + (r.metrics?.costMicros || 0), 0) / 1e6;
                        const adClicks = adsRows.reduce((s, r) => s + (r.metrics?.clicks || 0), 0);
                        adsText = `Spend: Rp${spend.toFixed(0)}, Klik: ${adClicks}`;
                    }
                } catch { /* ads data is optional */ }
            }

            // LLM insight — 1x per week, model: google/gemini-2.0-flash-exp:free (via 'analytics' mapping)
            let insight = 'Pantau performa mingguan dan evaluasi kanal top performing.';
            if (ga4Data) {
                let deltaContext = '';
                if (kpi_targets) {
                    try {
                        const baseline = JSON.parse(kpi_targets);
                        const diff = ga4Data.conversions - (baseline.conversions || 0);
                        deltaContext = `Konversi minggu ini: ${ga4Data.conversions} (baseline 90hr: ${baseline.conversions || 0}, diff: ${diff >= 0 ? '+' : ''}${diff}).`;
                    } catch { /* ignore */ }
                }
                insight = await getLLMInsight(nama, conversion_goals, ga4Data, gscData,
                    `Weekly audit. ${deltaContext}${adsText ? ' Ads: ' + adsText + '.' : ''}`);
            }

            // Write row to Analysis tab
            if (ga4Data) {
                const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
                const periode = `${start7} s/d ${today}`;
                await writeAnalysisRow(sheet_id, [
                    now, periode, 'Weekly Audit',
                    ga4Data.totalUsers, (ga4Data.avgBounce * 100).toFixed(1) + '%', ga4Data.conversions,
                    ga4Data.topChannel, ga4Data.organic, ga4Data.paid,
                    Math.round(ga4Data.avgDuration) + 's', ga4Data.topLanding,
                    gscData.totalClicks, gscData.totalImpressions, gscData.avgPosition.toFixed(1),
                    gscData.topQueries, insight, ''
                ], drive);
            }

            // Weekly Telegram report
            await sendAlert('INFO', 'WEEKLY_ANALYTICS', nama,
                `📊 *Weekly Analytics: ${nama}*\n` +
                (ga4Data
                    ? `👥 Users: ${ga4Data.totalUsers} | Sesi: ${ga4Data.sessions} | Konversi: ${ga4Data.conversions}\n` +
                      `📈 Top Channel: ${ga4Data.topChannel} | Organic: ${ga4Data.organic}\n` +
                      `📉 Bounce: ${(ga4Data.avgBounce * 100).toFixed(1)}%\n`
                    : '') +
                (gscHighlights ? `🔍 GSC: ${gscHighlights}\n` : '') +
                (adsText ? `💰 Ads: ${adsText}\n` : '') +
                `💡 ${insight}`);

            await trackActivity('analytics', 1);
            processed++;
        } catch (e) {
            errors++;
            console.error(`[Weekly-Audit] Error for ${nama}:`, e.message);
            await sendAlert('DEGRADED', 'WEEKLY_AUDIT_ERROR', nama,
                `⚠️ Weekly audit gagal untuk ${nama}: ${e.message}`);
        }
    }

    console.log(`[Weekly-Audit] Done. Processed: ${processed}, Errors: ${errors}`);
    return { status: 'done', processed, errors };
}

module.exports = { verifyGA4Access, verifyGSCAccess, runAnalyticsAudit, triggerAuditForClient, runWeeklyAnalyticsAudit };

// Run weekly audit when invoked directly via PM2 cron_restart
if (require.main === module) {
    runWeeklyAnalyticsAudit().catch(console.error);
}
