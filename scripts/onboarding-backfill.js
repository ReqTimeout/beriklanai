// scripts/onboarding-backfill.js
// Phase 1: Configurable multi-source onboarding backfill (default 90 days)
// Usage (standalone): node scripts/onboarding-backfill.js <clientId> [--days 90]
// Usage (executor):   node scripts/executor.js onboarding-backfill <clientId> [--days 90]
require('dotenv').config({ path: '/root/.openclaw/workspace/.env', override: true });
require('dotenv').config({ path: '/root/.env' });

const { google } = require('googleapis');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { GoogleDriveClient, MetaAdsClient } = require('./middleware/skill-bridge');
const { runAdsDailyLogBackfill } = require('./ads-monitor');
const { resolveCampaignOwner, learnCampaignMapping, runDataConsistencyValidator } = require('./meta-ads-monitor');
const { sendAlert } = require('./middleware/alert');
const { prepareStrategyForClient, queueReportApprovalRequest } = require('./pipeline-strategist');
const { generateDualReportingArtifacts } = require('./reporting-artifacts');

const auth = new google.auth.GoogleAuth({
    keyFile: '/root/.openclaw/workspace/config/service_account.json',
    scopes: [
        'https://www.googleapis.com/auth/analytics.readonly',
        'https://www.googleapis.com/auth/webmasters.readonly',
    ],
});
const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
const webmasters = google.webmasters({ version: 'v3', auth });
const metaApi = new MetaAdsClient();

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)))
    );
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])))
    );
}

function toYmd(date) {
    return date.toISOString().split('T')[0];
}

function parseServices(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw !== 'string' || !raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return raw.split(',').map((item) => item.trim()).filter(Boolean);
    }
}

function nDaysAgo(n) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d;
}

function compactErrorMessage(error, maxLen = 280) {
    const raw = String(error?.message || error || '').replace(/\s+/g, ' ').trim();
    if (raw.length <= maxLen) return raw;
    return `${raw.slice(0, maxLen - 3)}...`;
}

function isMetaGatewayUnsupportedMessage(msgLower) {
    return msgLower.includes('unsupported')
        || msgLower.includes('invalid app name')
        || msgLower.includes('not found')
        || msgLower.includes('gateway');
}

function isMetaAuthBlockedMessage(msgLower) {
    return msgLower.includes('user not confirmed')
        || msgLower.includes('user is not confirmed')
        || msgLower.includes('error validating access token')
        || msgLower.includes('invalid oauth access token')
        || msgLower.includes('cannot parse access token')
        || msgLower.includes('session has expired')
        || msgLower.includes('access token has expired')
        || msgLower.includes('token is invalid');
}

function getMetaAuthBlockReason(msgLower) {
    if (msgLower.includes('user not confirmed') || msgLower.includes('user is not confirmed')) {
        return 'meta_user_not_confirmed';
    }
    if (msgLower.includes('access token has expired') || msgLower.includes('session has expired')) {
        return 'meta_token_expired';
    }
    if (msgLower.includes('error validating access token')
        || msgLower.includes('invalid oauth access token')
        || msgLower.includes('cannot parse access token')
        || msgLower.includes('token is invalid')) {
        return 'meta_token_invalid';
    }
    return 'meta_auth_blocked';
}

function formatMetaBackfillStatus(metaResult) {
    if (metaResult?.blocked) {
        return `blocked(${metaResult.reason || 'meta_auth_blocked'})`;
    }
    if (metaResult?.skipped) {
        return 'skipped(gateway)';
    }
    return `${metaResult?.processedWindows || 0}w`;
}

function getAnalyticsMonthTabName(date = new Date()) {
    const label = date.toLocaleDateString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    }).replace(/\s+/g, '_');

    return `Analytics_${label}`;
}

async function ensureSheetTab(sheetId, tabName) {
    const drive = new GoogleDriveClient();
    try {
        await drive.addSheet(sheetId, tabName);
    } catch (error) {
        const msg = String(error.message || '').toLowerCase();
        if (!msg.includes('already exists') && !msg.includes('duplicate') && !msg.includes('sudah ada')) {
            throw error;
        }
    }
}

async function backfillGA4(clientId, propertyId, sheetId, clientName, days) {
    const drive = new GoogleDriveClient();
    let processedDays = 0;
    let failedDays = 0;

    for (let i = days; i >= 1; i--) {
        const d = nDaysAgo(i);
        const ymd = toYmd(d);
        const tabName = getAnalyticsMonthTabName(d);
        try {
            await ensureSheetTab(sheetId, tabName);
            const response = await analyticsdata.properties.runReport({
                property: `properties/${propertyId}`,
                requestBody: {
                    dateRanges: [{ startDate: ymd, endDate: ymd }],
                    metrics: [
                        { name: 'activeUsers' },
                        { name: 'newUsers' },
                        { name: 'sessions' },
                        { name: 'averageSessionDuration' },
                        { name: 'bounceRate' },
                        { name: 'conversions' },
                    ],
                },
            });
            const rows = response.data.rows;
            const m = rows && rows.length > 0 ? rows[0].metricValues : Array(6).fill({ value: '0' });
            const rowValues = [
                d.toLocaleDateString('id-ID'), 'Organic',
                m[0].value, m[1].value, m[2].value,
                m[3].value, m[4].value,
                (Number(m[5].value) / Number(m[2].value || 1)).toFixed(2),
                m[5].value, '0', 'Top Page', `Backfill-${days}d`, 'None',
            ];
            await drive.appendToSheet(sheetId, `${tabName}!A1`, rowValues);
            processedDays++;
            await new Promise((r) => setTimeout(r, 800));
        } catch (e) {
            failedDays++;
            console.error(`[Backfill-GA4] ${clientName} ${ymd}: ${e.message}`);
        }
    }
    return { processedDays, failedDays };
}

async function backfillAds(clientId, days) {
    const toDate = toYmd(nDaysAgo(1));
    try {
        const result = await runAdsDailyLogBackfill({
            clientId,
            toDate,
            fromFirstAd: true,
            // fallback window if first-ad date unavailable
            fromDate: toYmd(nDaysAgo(days)),
        });
        return result;
    } catch (err) {
        console.error(`[Backfill-Ads] clientId=${clientId}: ${err.message}`);
        return { error: err.message, clientsProcessed: 0, successRows: 0, failedRows: 0 };
    }
}

function writeBaselineMemory(client, days, ga4Result, adsResult, metaResult, gscResult) {
    const safeDomain = String(client.domain || client.client_id).replace(/[^a-zA-Z0-9.-]/g, '_');
    const memDir = path.join('/root/.openclaw/workspace/memory/clients', safeDomain);
    fs.mkdirSync(memDir, { recursive: true });
    const filePath = path.join(memDir, 'biz_baseline.md');
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    const ga4Status = ga4Result?.processedDays > 0 ? 'populated' : (ga4Result?.failedDays > 0 ? 'partial' : 'skipped');
    const adsStatus = adsResult?.error ? `error: ${adsResult.error}` : (adsResult?.successRows > 0 ? 'populated' : 'no_data');
    const metaStatus = metaResult?.blocked
        ? `blocked (${metaResult.reason || 'meta_auth_blocked'})`
        : (metaResult?.skipped ? 'skipped (gateway)' : (metaResult?.processedWindows > 0 ? 'populated' : 'no_data'));

    const content = [
        `# Baseline Backfill — ${client.nama} (${client.domain})`,
        `*Generated: ${now} WIB*`,
        `*Backfill window: ${days} hari*`,
        '',
        '## GA4 Analytics',
        `- Hari diproses: ${ga4Result?.processedDays ?? '-'}`,
        `- Hari gagal: ${ga4Result?.failedDays ?? '-'}`,
        `- Status: ${ga4Status}`,
        '',
        '## Google Ads',
        `- Client diproses: ${adsResult?.clientsProcessed ?? '-'}`,
        `- Rentang: ${adsResult?.fromDate ?? '-'} → ${adsResult?.toDate ?? '-'}`,
        `- Rows sukses: ${adsResult?.successRows ?? '-'}`,
        `- Rows gagal: ${adsResult?.failedRows ?? '-'}`,
        `- Status: ${adsStatus}`,
        '',
        '## Meta Ads',
        `- Windows diproses: ${metaResult?.processedWindows ?? '-'}`,
        `- Windows gagal: ${metaResult?.failedWindows ?? '-'}`,
        `- Status: ${metaStatus}`,
        ...(metaResult?.error ? [`- Detail: ${metaResult.error}`] : []),
        '',
        '## GSC (Search Console)',
        `- Windows diproses: ${gscResult?.processedWindows ?? '-'}`,
        `- Windows gagal: ${gscResult?.failedWindows ?? '-'}`,
        `- Status: ${gscResult?.processedWindows > 0 ? 'populated' : 'no_data'}`,
        '',
        '## Services Aktif',
        ...parseServices(client.layanan).map((s) => `- ${s}`),
        '',
        '## Catatan',
        'File ini di-generate otomatis saat onboarding backfill dijalankan.',
        'Update berikutnya dilakukan oleh worker harian/mingguan masing-masing source.',
    ].join('\n');

    fs.writeFileSync(filePath, content, 'utf8');
    return filePath;
}

function writeBaselineArtifacts(client, strategy) {
    const safeDomain = String(client.domain || client.client_id).replace(/[^a-zA-Z0-9.-]/g, '_');
    const memoryRoot = '/root/.openclaw/workspace/memory/clients';
    const profilePath = path.join(memoryRoot, `${safeDomain}_profile.md`);
    const goalsPath = path.join(memoryRoot, `${safeDomain}_goals.md`);
    const ragDir = path.join(memoryRoot, `${safeDomain}_rag`);
    fs.mkdirSync(ragDir, { recursive: true });

    const kpi = strategy?.metrics?.kpi || {};
    const seo = strategy?.metrics?.seo || {};
    const recommendations = strategy?.recommendations || {};
    const allRec = [
        ...(recommendations.google_ads || []),
        ...(recommendations.meta_ads || []),
        ...(recommendations.ui_ux || []),
        ...(recommendations.content_promo || []),
        ...(recommendations.seo_gsc_backlink || []),
    ].slice(0, 8);

    if (fs.existsSync(profilePath)) {
        const existingProfile = fs.readFileSync(profilePath, 'utf8');
        const baselineBlock = `\n\n## Onboarding Baseline 90 Hari\n- Snapshot ID: ${strategy.snapshotId}\n- Total Conversion: ${kpi.totalConversions || 0}\n- Paid Spend: ${Number(kpi.totalSpend || 0).toLocaleString('id-ID')}\n- Best Rank Google: ${kpi.googleRankBest || '-'}\n\n${strategy.executiveSummary || ''}\n`;
        // Replace existing baseline block instead of appending duplicates
        if (existingProfile.includes('## Onboarding Baseline 90 Hari')) {
            fs.writeFileSync(profilePath, existingProfile.replace(/\n\n## Onboarding Baseline 90 Hari[\s\S]*$/, baselineBlock), 'utf8');
        } else {
            fs.appendFileSync(profilePath, baselineBlock, 'utf8');
        }
    }

    if (fs.existsSync(goalsPath)) {
        fs.appendFileSync(
            goalsPath,
            `\n\n## KPI Baseline Onboarding (90 Hari)\n- Total Conversion: ${kpi.totalConversions || 0}\n- CPA: ${kpi.cpa ? `Rp${Math.round(kpi.cpa).toLocaleString('id-ID')}` : '-'}\n- ROAS Proxy: ${Number(kpi.roas || 0).toFixed(2)}\n- Indexed Keywords: ${seo.indexedKeywords || 0}/${seo.totalKeywords || 0}\n`,
            'utf8'
        );
    }

    const ragPath = path.join(ragDir, 'baseline_strategy.md');
    const ragContent = [
        `# Baseline Strategy - ${client.nama}`,
        `Snapshot: ${strategy.snapshotId}`,
        '',
        '## Executive Summary',
        strategy.executiveSummary || '-',
        '',
        '## Recommendations',
        ...(allRec.length ? allRec.map((item, index) => `${index + 1}. ${item}`) : ['1. Data belum cukup.']),
    ].join('\n');
    fs.writeFileSync(ragPath, ragContent, 'utf8');

    return { profilePath, goalsPath, ragPath };
}

// ─── Meta Ads Backfill ────────────────────────────────────────────────────────
// Uses weekly windows to respect rate limits. Writes to Meta_{Bulan}_{Tahun} tabs.
async function backfillMeta(clientId, adAccountId, sheetId, clientName, days) {
    const drive = new GoogleDriveClient();
    let processedWindows = 0;
    let failedWindows = 0;
    const WINDOW_DAYS = 7;

    for (let startOffset = days; startOffset > 0; startOffset -= WINDOW_DAYS) {
        const windowDays = Math.min(WINDOW_DAYS, startOffset);
        const since = toYmd(nDaysAgo(startOffset));
        const until = toYmd(nDaysAgo(startOffset - windowDays + 1));
        try {
            let result;
            try {
                result = await metaApi.getInsights(adAccountId, {
                    level: 'campaign',
                    time_range: JSON.stringify({ since, until }),
                    fields: 'campaign_id,campaign_name,spend,impressions,reach,clicks,actions',
                });
            } catch (apiErr) {
                const rawMsg = compactErrorMessage(apiErr, 420);
                const msg = rawMsg.toLowerCase();

                if (isMetaGatewayUnsupportedMessage(msg)) {
                    console.warn(`[Backfill-Meta] ${clientName}: gateway tidak support backfill Meta, skip.`);
                    return {
                        processedWindows: 0,
                        failedWindows: 0,
                        skipped: true,
                        blocked: false,
                        reason: 'meta_gateway_unavailable',
                    };
                }

                if (isMetaAuthBlockedMessage(msg)) {
                    const reason = getMetaAuthBlockReason(msg);
                    console.warn(`[Backfill-Meta] ${clientName}: backfill dihentikan (${reason}).`);
                    await sendAlert(
                        'WARNING',
                        'META_BACKFILL_AUTH_BLOCKED',
                        clientName,
                        `Meta backfill dihentikan karena auth/account belum siap (${reason}).`,
                        rawMsg,
                        'Perbarui token/konfirmasi akun Meta lalu jalankan ulang onboarding-backfill.'
                    ).catch(() => null);

                    return {
                        processedWindows,
                        failedWindows,
                        skipped: true,
                        blocked: true,
                        reason,
                        error: rawMsg,
                    };
                }
                throw apiErr;
            }

            const rows = Array.isArray(result?.data) ? result.data : (Array.isArray(result) ? result : []);
            if (rows.length === 0) {
                processedWindows++;
                continue;
            }

            for (const row of rows) {
                const campaignId = String(row.campaign_id || '');
                const campaignName = String(row.campaign_name || '');

                // Campaign ownership check — skip if belongs to another client
                const owner = await resolveCampaignOwner(campaignId, campaignName);
                if (owner && owner.clientId !== clientId) {
                    continue; // not ours
                }
                if (owner?.clientId === clientId) {
                    await learnCampaignMapping(campaignId, campaignName, clientId, 'backfill-auto');
                }

                const tabDate = nDaysAgo(startOffset);
                const tabLabel = tabDate.toLocaleDateString('id-ID', {
                    month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta',
                }).replace(/\s+/g, '_');
                const tabName = `Meta_${tabLabel}`;
                await ensureSheetTab(sheetId, tabName);

                const spend = parseFloat(row.spend) || 0;
                const convAction = Array.isArray(row.actions)
                    ? row.actions.find((a) => a.action_type === 'offsite_conversion.fb_pixel_purchase' || a.action_type === 'lead')
                    : null;
                const conv = convAction ? parseFloat(convAction.value) : 0;
                const cpa = conv > 0 ? spend / conv : 0;
                const reach = parseFloat(row.reach) || 0;
                const impressions = parseFloat(row.impressions) || 0;
                const clicks = parseFloat(row.clicks) || 0;
                const frequency = reach > 0 ? impressions / reach : 0;
                const ctrPct = impressions > 0 ? (clicks / impressions) * 100 : 0;
                const cpm = impressions > 0 ? (spend / impressions) * 1000 : 0;

                await drive.appendToSheet(sheetId, `${tabName}!A1`, [
                    since, row.campaign_id, row.campaign_name, reach, frequency.toFixed(2),
                    impressions, clicks, ctrPct.toFixed(2), cpm.toFixed(2), spend,
                    conv, cpa.toFixed(2), 'N/A', 'Backfill', new Date().toISOString(),
                ]);

                await new Promise((resolve, reject) => db.run(
                    `INSERT INTO ads_snapshots (client_id, platform, campaign_id, campaign_name, clicks, impressions, spend, conversions, cpa, reach, frequency, cpm, timestamp)
                     VALUES (?, 'meta_ads', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [clientId, String(row.campaign_id), String(row.campaign_name), clicks, impressions, spend, conv, cpa, reach, frequency, cpm, since + 'T00:00:00.000Z'],
                    (err) => (err ? reject(err) : resolve())
                ));
            }
            processedWindows++;
            await new Promise((r) => setTimeout(r, 600));
        } catch (e) {
            failedWindows++;
            console.error(`[Backfill-Meta] ${clientName} ${since}→${until}: ${e.message}`);
        }
    }
    return { processedWindows, failedWindows };
}

// ─── GSC Backfill ─────────────────────────────────────────────────────────────
// Fetches monthly aggregate GSC data (queries/clicks/impressions/position) and
// appends to the Analysis tab of the client's analytics sheet.
async function backfillGSC(clientId, gscSiteUrl, analyticsSheetId, clientName, days) {
    const drive = new GoogleDriveClient();
    let processedWindows = 0;
    let failedWindows = 0;
    const WINDOW_DAYS = 30;

    for (let startOffset = days; startOffset > 0; startOffset -= WINDOW_DAYS) {
        const windowDays = Math.min(WINDOW_DAYS, startOffset);
        const since = toYmd(nDaysAgo(startOffset));
        const until = toYmd(nDaysAgo(startOffset - windowDays + 1));
        try {
            const resp = await webmasters.searchanalytics.query({
                siteUrl: gscSiteUrl,
                requestBody: {
                    startDate: since,
                    endDate: until,
                    dimensions: ['query'],
                    rowLimit: 10,
                },
            });
            const rows = resp.data.rows || [];
            const totalClicks = rows.reduce((s, r) => s + (r.clicks || 0), 0);
            const totalImpressions = rows.reduce((s, r) => s + (r.impressions || 0), 0);
            const avgPosition = rows.length > 0
                ? (rows.reduce((s, r) => s + (r.position || 0), 0) / rows.length).toFixed(1)
                : '0';
            const topQueries = rows.slice(0, 5).map((r) => r.keys?.[0]).filter(Boolean).join(', ');

            if (analyticsSheetId) {
                const tabName = 'Analysis';
                await ensureSheetTab(analyticsSheetId, tabName);
                await drive.appendToSheet(analyticsSheetId, `${tabName}!A1`, [
                    since, `${since} - ${until}`, 'GSC-Backfill',
                    '', '',  '', '', '', '', '', '',
                    totalClicks, totalImpressions, avgPosition, topQueries, 'Backfill', '',
                ]);
            }

            processedWindows++;
            await new Promise((r) => setTimeout(r, 500));
        } catch (e) {
            failedWindows++;
            console.error(`[Backfill-GSC] ${clientName} ${since}→${until}: ${e.message}`);
        }
    }
    return { processedWindows, failedWindows };
}

async function findGoogleAdsCampaignOverlap(clientIds, lookbackDays = 90) {
    const uniqueIds = [...new Set((clientIds || []).filter(Boolean))];
    if (uniqueIds.length < 2) return [];

    const placeholders = uniqueIds.map(() => '?').join(',');
    const lookback = `-${Math.max(1, Number(lookbackDays || 90))} day`;
    const rows = await dbAll(
        `SELECT campaign_id, client_id
         FROM ads_snapshots
         WHERE platform = 'google_ads'
           AND COALESCE(campaign_id, '') != ''
           AND client_id IN (${placeholders})
           AND datetime(timestamp) >= datetime('now', ?)` ,
        [...uniqueIds, lookback]
    );

    const campaignOwners = new Map();
    for (const row of rows) {
        const campaignId = String(row.campaign_id || '').trim();
        const clientId = String(row.client_id || '').trim();
        if (!campaignId || !clientId) continue;
        if (!campaignOwners.has(campaignId)) campaignOwners.set(campaignId, new Set());
        campaignOwners.get(campaignId).add(clientId);
    }

    return [...campaignOwners.entries()]
        .filter(([, owners]) => owners.size > 1)
        .map(([campaignId]) => campaignId);
}

// ─── Cross-Client Data Mapping Validation ────────────────────────────────────
// Warns if multiple active clients share the same google_ads_customer_id or
// meta_ad_account_id (would cause campaign cross-contamination in reporting).
async function validateClientDataMapping(client) {
    const warnings = [];
    const infos = [];

    if (client.google_ads_customer_id) {
        const sharedAdsClients = await dbAll(
            `SELECT client_id, nama, domain FROM clients
             WHERE google_ads_customer_id = ? AND status = 'active' AND client_id != ?`,
            [client.google_ads_customer_id, client.client_id]
        );

        if (sharedAdsClients.length > 0) {
            const names = sharedAdsClients.map((r) => `${r.nama} (${r.domain})`).join(', ');
            const overlapCampaigns = await findGoogleAdsCampaignOverlap(
                [client.client_id, ...sharedAdsClients.map((r) => r.client_id)],
                90
            );

            if (overlapCampaigns.length > 0) {
                const sample = overlapCampaigns.slice(0, 5).join(', ');
                warnings.push(
                    `[DataMapping] google_ads_customer_id ${client.google_ads_customer_id} dipakai bersama ${names} ` +
                    `dan ditemukan ${overlapCampaigns.length} campaign overlap lintas client (sample: ${sample}).`
                );
            } else {
                infos.push(
                    `[DataMapping] google_ads_customer_id ${client.google_ads_customer_id} dipakai bersama ${names}, ` +
                    `namun tidak ada overlap campaign 90 hari terakhir. Validasi ownership tetap wajib.`
                );
            }
        }
    }

    if (client.meta_ad_account_id) {
        await new Promise((resolve) => {
            db.all(
                `SELECT client_id, nama, domain FROM clients
                 WHERE meta_ad_account_id = ? AND status = 'active' AND client_id != ?`,
                [client.meta_ad_account_id, client.client_id],
                (err, rows) => {
                    if (!err && rows && rows.length > 0) {
                        const names = rows.map((r) => `${r.nama} (${r.domain})`).join(', ');
                        warnings.push(`[DataMapping] meta_ad_account_id ${client.meta_ad_account_id} juga dipakai oleh: ${names}. Pastikan campaign mapping tidak silang!`);
                    }
                    resolve();
                }
            );
        });
    }

    for (const warn of warnings) {
        console.warn(warn);
        await sendAlert('WARNING', 'DATA_MAPPING_CONFLICT', client.nama, warn);
    }

    for (const info of infos) {
        console.log(info);
        await sendAlert('INFO', 'DATA_MAPPING_REVIEW', client.nama, info);
    }

    return { warnings, infos };
}

async function requestBaselineApproval(client, strategy, dualArtifact) {
    const approvalTarget = client.email_reporting || `onboarding-approval@${String(client.domain || 'local').replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
    await queueReportApprovalRequest(
        client.client_id,
        'onboarding',
        approvalTarget,
        strategy.snapshotId,
        'Initial onboarding KPI baseline approval'
    );

    const rec = strategy?.recommendations || {};
    const firstRec = [
        ...(rec.google_ads || []),
        ...(rec.meta_ads || []),
        ...(rec.ui_ux || []),
        ...(rec.content_promo || []),
        ...(rec.seo_gsc_backlink || []),
    ].slice(0, 3);
    const kpi = strategy?.metrics?.kpi || {};

    const message = [
        '📬 REQUEST APPROVAL KPI ONBOARDING',
        `Client: ${client.nama} (${client.domain})`,
        'Type: ONBOARDING',
        '',
        `Total Conversion: ${kpi.totalConversions || 0}`,
        `CPA: ${kpi.cpa > 0 ? `Rp${Math.round(kpi.cpa).toLocaleString('id-ID')}` : '-'}`,
        `ROAS Proxy: ${Number(kpi.roas || 0).toFixed(2)}`,
        `Best Rank Google: ${kpi.googleRankBest || '-'}`,
        '',
        'Top Recommendation:',
        ...(firstRec.length ? firstRec.map((item, idx) => `${idx + 1}. ${item}`) : ['1. Data baseline belum cukup.']),
        '',
        `Artifact Sheet: ${dualArtifact?.sheetUrl || '-'}`,
        `Artifact Doc: ${dualArtifact?.docUrl || '-'}`,
        '',
        `Approve: /approve-report ${client.client_id}|onboarding`,
        `Reject: /reject-report ${client.client_id}|onboarding|perlu revisi baseline`,
    ].join('\n');

    await sendAlert('INFO', 'ONBOARDING_BASELINE_APPROVAL', client.nama, message);
}

async function runOnboardingBackfill(clientId, days = 90) {
    console.log(`[Onboarding-Backfill] Start: client=${clientId} days=${days}`);

    const client = await dbGet(
        `SELECT c.*,
                s_ga4.sheet_id  AS ga4_sheet,
                s_ads.sheet_id  AS ads_sheet,
                s_meta.sheet_id AS meta_sheet,
                s_gsc.sheet_id  AS gsc_sheet
         FROM clients c
         LEFT JOIN service_sheets s_ga4  ON c.client_id = s_ga4.client_id  AND s_ga4.service  = 'analytics'
         LEFT JOIN service_sheets s_ads  ON c.client_id = s_ads.client_id  AND s_ads.service  = 'google-ads'
         LEFT JOIN service_sheets s_meta ON c.client_id = s_meta.client_id AND s_meta.service = 'meta-ads'
         LEFT JOIN service_sheets s_gsc  ON c.client_id = s_gsc.client_id  AND s_gsc.service  = 'gsc'
         WHERE c.client_id = ?`,
        [clientId]
    );

    if (!client) throw new Error(`Client tidak ditemukan: ${clientId}`);

    const clientStatus = String(client.status || '').trim().toLowerCase();
    if (clientStatus !== 'active') {
        const reason = clientStatus === 'scrape-blocked'
            ? 'onboarding scrape gate blocked; outbound backfill dinonaktifkan'
            : `status client ${client.status || 'unknown'} tidak eligible untuk outbound backfill`;
        throw new Error(`[Onboarding-Backfill] blocked for ${clientId}: ${reason}`);
    }

    console.log(`[Onboarding-Backfill] Processing: ${client.nama} (${client.domain})`);

    // Step 0: validate cross-client data mapping
    const mappingValidation = await validateClientDataMapping(client);
    const mappingWarnings = mappingValidation?.warnings || [];
    const mappingInfos = mappingValidation?.infos || [];

    // GA4 backfill
    let ga4Result = { processedDays: 0, failedDays: 0 };
    if (client.ga4_property_id && client.ga4_sheet) {
        console.log(`[Onboarding-Backfill] GA4: backfill ${days}d untuk ${client.nama}...`);
        ga4Result = await backfillGA4(
            client.client_id, client.ga4_property_id, client.ga4_sheet, client.nama, days
        );
        console.log(`[Onboarding-Backfill] GA4 done: processed=${ga4Result.processedDays} failed=${ga4Result.failedDays}`);
    } else {
        console.log('[Onboarding-Backfill] GA4: skip (tidak ada property_id atau sheet)');
    }

    // Google Ads backfill
    let adsResult = { clientsProcessed: 0, successRows: 0, failedRows: 0 };
    if (client.google_ads_customer_id) {
        console.log(`[Onboarding-Backfill] Ads: backfill ${days}d untuk ${client.nama}...`);
        adsResult = await backfillAds(client.client_id, days);
        console.log(`[Onboarding-Backfill] Ads done: clients=${adsResult.clientsProcessed} rows=${adsResult.successRows}`);
    } else {
        console.log('[Onboarding-Backfill] Ads: skip (tidak ada customer_id)');
    }

    // Meta Ads backfill
    let metaResult = { processedWindows: 0, failedWindows: 0, skipped: false };
    const metaAccountId = client.meta_ad_account_id || process.env.DEFAULT_META_AD_ACCOUNT_ID || process.env.META_AD_ACCOUNT_ID;
    const metaSheetId = client.meta_sheet || client.ga4_sheet;
    if (metaAccountId && metaSheetId) {
        console.log(`[Onboarding-Backfill] Meta: backfill ${days}d untuk ${client.nama}...`);
        try {
            metaResult = await backfillMeta(client.client_id, metaAccountId, metaSheetId, client.nama, days);
        } catch (metaErr) {
            const rawMsg = compactErrorMessage(metaErr, 420);
            const msgLower = rawMsg.toLowerCase();
            if (isMetaAuthBlockedMessage(msgLower)) {
                metaResult = {
                    processedWindows: 0,
                    failedWindows: 0,
                    skipped: true,
                    blocked: true,
                    reason: getMetaAuthBlockReason(msgLower),
                    error: rawMsg,
                };
            } else {
                metaResult = {
                    processedWindows: 0,
                    failedWindows: 1,
                    skipped: true,
                    blocked: false,
                    reason: 'meta_backfill_runtime_error',
                    error: rawMsg,
                };
            }
        }

        if (metaResult.blocked) {
            console.log(`[Onboarding-Backfill] Meta: blocked (${metaResult.reason || 'meta_auth_blocked'})`);
        } else if (metaResult.skipped) {
            console.log('[Onboarding-Backfill] Meta: skip (gateway tidak support backfill)');
        } else {
            console.log(`[Onboarding-Backfill] Meta done: windows=${metaResult.processedWindows} failed=${metaResult.failedWindows}`);
        }
    } else {
        console.log('[Onboarding-Backfill] Meta: skip (tidak ada account_id atau sheet)');
    }

    // GSC backfill
    let gscResult = { processedWindows: 0, failedWindows: 0 };
    const gscSheetId = client.gsc_sheet || client.ga4_sheet;
    if (client.gsc_site_url && gscSheetId) {
        console.log(`[Onboarding-Backfill] GSC: backfill ${days}d untuk ${client.nama}...`);
        gscResult = await backfillGSC(client.client_id, client.gsc_site_url, gscSheetId, client.nama, days);
        console.log(`[Onboarding-Backfill] GSC done: windows=${gscResult.processedWindows} failed=${gscResult.failedWindows}`);
    } else {
        console.log('[Onboarding-Backfill] GSC: skip (tidak ada gsc_site_url atau sheet)');
    }

    // Write memory artefact (all sources)
    const memPath = writeBaselineMemory(client, days, ga4Result, adsResult, metaResult, gscResult);
    console.log(`[Onboarding-Backfill] Memory artefact: ${memPath}`);

    const strategy = await prepareStrategyForClient(client.client_id, 'onboarding');
    const baselineArtifacts = writeBaselineArtifacts(client, strategy);
    const dualArtifact = await generateDualReportingArtifacts(client, 'onboarding', strategy);
    await requestBaselineApproval(client, strategy, dualArtifact);

    // Post-backfill: run data consistency validator to fix any historical cross-contamination
    let validationResult = { issues: [], fixes: [], clean: true };
    try {
        console.log('[Onboarding-Backfill] Running data consistency validator...');
        validationResult = await runDataConsistencyValidator({ fix: true, notify: true });
        console.log(`[Onboarding-Backfill] Validator: ${validationResult.issues.length} issues, ${validationResult.fixes.length} auto-fixed`);
    } catch (e) {
        console.error(`[Onboarding-Backfill] Validator error: ${e.message}`);
    }

    // Alert
    await sendAlert(
        'INFO',
        client.client_id,
        '[Onboarding Backfill]',
        `Backfill ${days}d selesai untuk ${client.nama} (${client.domain})\n` +
        `GA4: ${ga4Result.processedDays}d, Ads: ${adsResult?.successRows ?? 0}rows, Meta: ${formatMetaBackfillStatus(metaResult)}, GSC: ${gscResult.processedWindows}w\n` +
        (mappingWarnings.length
            ? `⚠️ DataMapping warnings: ${mappingWarnings.length}`
            : (mappingInfos.length ? `ℹ️ DataMapping info: ${mappingInfos.length}` : '✅ Data mapping: aman')) + '\n' +
        `Strategic baseline snapshot: ${strategy.snapshotId}`,
        null,
        `Memory baseline: ${memPath}`
    );

    return {
        clientId,
        clientName: client.nama,
        domain: client.domain,
        days,
        ga4: ga4Result,
        ads: adsResult,
        meta: metaResult,
        gsc: gscResult,
        mappingValidation,
        mappingWarnings,
        mappingInfos,
        memoryPath: memPath,
        baselineArtifacts,
        snapshotId: strategy.snapshotId,
        dualArtifact,
        validation: validationResult,
    };
}

module.exports = { runOnboardingBackfill };

if (require.main === module) {
    const args = process.argv.slice(2);
    const clientId = args.find((a) => !a.startsWith('--'));
    const daysIdx = args.indexOf('--days');
    const days = daysIdx >= 0 ? Number(args[daysIdx + 1]) || 90 : 90;

    if (!clientId) {
        console.error('Usage: node scripts/onboarding-backfill.js <clientId> [--days 90]');
        process.exit(1);
    }

    runOnboardingBackfill(clientId, days)
        .then((result) => {
            console.log('[Onboarding-Backfill] Done:', JSON.stringify(result, null, 2));
            db.close();
        })
        .catch((err) => {
            console.error('[Onboarding-Backfill] Error:', err.message);
            db.close();
            process.exit(1);
        });
}
