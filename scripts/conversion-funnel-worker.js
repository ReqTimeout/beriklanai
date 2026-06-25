// scripts/conversion-funnel-worker.js
// TASK 3D: Conversion Funnel + Landing Page Diagnostics (deterministic-first, no LLM)

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { google } = require('googleapis');
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { logLearning, measureConversionGoals } = require('./self-improving');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 30000); // 30s - prevent SQLITE_BUSY on concurrent access
const drive = new GoogleDriveClient();

const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(__dirname, '..', 'config', 'service_account.json'),
    scopes: ['https://www.googleapis.com/auth/analytics.readonly']
});
const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });

const ANALYSIS_HEADERS = [
    'Tanggal Audit', 'Periode', 'Tipe Audit', 'Total Users', 'Bounce Rate', 'Total Konversi',
    'Top Channel', 'Organic Sessions', 'Paid Sessions', 'Avg Duration (s)', 'Top Landing Page',
    'GSC Clicks', 'GSC Impressions', 'GSC Avg Position', 'Top GSC Queries', 'Rekomendasi LLM', 'Diagnosis Funnel'
];

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (err, row) => err ? reject(err) : resolve(row)));
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function(err) { err ? reject(err) : resolve(this); }));
}

function isoDate(d) { return d.toISOString().split('T')[0]; }
function nDaysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); }

async function ensureSchema() {
    await dbRun(`CREATE TABLE IF NOT EXISTS conversion_funnel_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        audit_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        source_medium TEXT,
        landing_page TEXT,
        top_keyword TEXT,
        sessions INTEGER,
        conversions REAL,
        bounce_rate REAL,
        diagnosis TEXT,
        raw_data TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);
}

async function ensureAnalysisHeaders(sheetId) {
    const tabName = 'Analysis';
    // Ensure "Analysis" tab exists — create if missing
    try {
        await drive.addSheet(sheetId, tabName);
    } catch {
        // Tab already exists — ignore
    }
    try {
        const range = encodeURIComponent(`${tabName}!A1:Q1`);
        const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');
        if (!res.values) {
            await drive.appendToSheet(sheetId, `${tabName}!A1`, ANALYSIS_HEADERS);
        }
    } catch {
        await drive.appendToSheet(sheetId, `${tabName}!A1`, ANALYSIS_HEADERS);
    }
}

async function fetchFunnelData(ga4PropertyId) {
    const resp = await analyticsdata.properties.runReport({
        property: `properties/${ga4PropertyId}`,
        requestBody: {
            dateRanges: [{ startDate: '7daysAgo', endDate: 'today' }],
            dimensions: [{ name: 'sessionSourceMedium' }, { name: 'landingPage' }],
            metrics: [{ name: 'sessions' }, { name: 'conversions' }, { name: 'bounceRate' }, { name: 'activeUsers' }],
            limit: 50
        }
    });

    const rows = resp.data.rows || [];
    if (!rows.length) {
        return {
            sessions: 0,
            conversions: 0,
            activeUsers: 0,
            topSource: 'Unknown',
            topLanding: '/',
            avgBounce: 0,
            sourceBreakdown: []
        };
    }

    let sessions = 0;
    let conversions = 0;
    let activeUsers = 0;
    let weightedBounce = 0;
    const sourceMap = {};
    const landingMap = {};

    for (const row of rows) {
        const source = row.dimensionValues?.[0]?.value || 'Unknown';
        const landing = row.dimensionValues?.[1]?.value || '/';
        const s = Number(row.metricValues?.[0]?.value || 0);
        const c = Number(row.metricValues?.[1]?.value || 0);
        const b = Number(row.metricValues?.[2]?.value || 0);
        const u = Number(row.metricValues?.[3]?.value || 0);

        sessions += s;
        conversions += c;
        activeUsers += u;
        weightedBounce += b * s;
        sourceMap[source] = (sourceMap[source] || 0) + s;
        landingMap[landing] = (landingMap[landing] || 0) + s;
    }

    const topSource = Object.entries(sourceMap).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unknown';
    const topLanding = Object.entries(landingMap).sort((a, b) => b[1] - a[1])[0]?.[0] || '/';
    const avgBounce = sessions > 0 ? weightedBounce / sessions : 0;

    return {
        sessions,
        conversions,
        activeUsers,
        topSource,
        topLanding,
        avgBounce,
        sourceBreakdown: Object.entries(sourceMap).sort((a, b) => b[1] - a[1]).slice(0, 5)
    };
}

function diagnoseFunnel(data, topKeyword) {
    const bouncePct = data.avgBounce * 100;
    if (data.sessions >= 100 && data.conversions === 0) {
        return `Mismatch funnel: traffic tinggi tanpa conversion. Cek CTA, form friction, dan kesesuaian intent keyword (${topKeyword || '-'}) ke landing page.`;
    }
    if (bouncePct >= 70) {
        return `Bounce rate tinggi (${bouncePct.toFixed(1)}%). Audit relevansi source ${data.topSource} ke landing ${data.topLanding}.`; 
    }
    if (data.sessions < 20) {
        return 'Traffic rendah. Prioritaskan distribusi channel dan perkuat keyword dengan intent komersial.';
    }
    return 'Flow funnel relatif sehat. Lanjutkan optimasi konversi mikro dan uji variasi CTA.';
}

async function getAdsCrossChannel(clientId) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const since = isoDate(cutoff);

    const rows = await dbAll(
        `SELECT platform, SUM(spend) as total_spend, SUM(conversions) as total_conv, SUM(clicks) as total_clicks
         FROM ads_snapshots
         WHERE client_id = ? AND date(timestamp) >= ?
         GROUP BY platform`,
        [clientId, since]
    );

    const adsData = {};
    for (const row of rows) {
        adsData[row.platform] = {
            spend: row.total_spend || 0,
            conversions: row.total_conv || 0,
            clicks: row.total_clicks || 0
        };
    }
    return adsData;
}

async function getPrevWeekSnapshot(clientId) {
    return await dbGet(
        `SELECT sessions, conversions, bounce_rate
         FROM conversion_funnel_snapshots
         WHERE client_id = ? AND date(audit_date) >= date('now', '-14 days') AND date(audit_date) < date('now', '-7 days')
         ORDER BY audit_date DESC
         LIMIT 1`,
        [clientId]
    );
}

async function runConversionFunnelAudit() {
    console.log('[Funnel] Starting conversion funnel audit...');
    await ensureSchema();

    const clients = await dbAll(
        `SELECT c.client_id, c.nama, c.ga4_property_id, s.sheet_id
         FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE s.service = 'analytics' AND c.status = 'active'`
    );

    if (!clients.length) {
        console.log('[Funnel] No active analytics clients.');
        return { status: 'no_clients' };
    }

    let ok = 0;
    let failed = 0;

    for (const client of clients) {
        try {
            if (!client.ga4_property_id) {
                await sendAlert('WARNING', 'FUNNEL_SKIP', client.nama, 'GA4 property belum diisi. Audit funnel dilewati.');
                continue;
            }

            const data = await fetchFunnelData(client.ga4_property_id);
            const adsData = await getAdsCrossChannel(client.client_id);
            const prevSnapshot = await getPrevWeekSnapshot(client.client_id);

            const topKeywordRow = await dbGet(
                `SELECT keyword, gsc_clicks_30d
                 FROM keywords
                 WHERE client_id = ?
                 ORDER BY COALESCE(gsc_clicks_30d, 0) DESC, created_at DESC
                 LIMIT 1`,
                [client.client_id]
            );
            const topKeyword = topKeywordRow?.keyword || '-';
            const diagnosis = diagnoseFunnel(data, topKeyword);

            // W-o-W conversion delta
            const prevConv = prevSnapshot?.conversions || 0;
            const wowDelta = prevConv > 0 ? (((data.conversions - prevConv) / prevConv) * 100).toFixed(1) : null;
            const wowNote = wowDelta !== null ? ` | WoW conv: ${wowDelta > 0 ? '+' : ''}${wowDelta}%` : '';

            // Cross-channel ads summary
            const adsLines = Object.entries(adsData)
                .map(([plat, d]) => `${plat.toUpperCase()} spend Rp${Number(d.spend).toLocaleString('id-ID')} conv ${d.conversions}`)
                .join(', ');

            const googleAdsData = adsData['google'] || adsData['google-ads'] || {};
            const metaAdsData = adsData['meta'] || adsData['meta-ads'] || {};
            const paidSessions = (googleAdsData.clicks || 0) + (metaAdsData.clicks || 0);

            const row = [
                new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
                `${nDaysAgo(7)} s/d ${isoDate(new Date())}`,
                'Funnel Diagnostic',
                data.activeUsers,
                `${(data.avgBounce * 100).toFixed(1)}%`,
                data.conversions,
                data.topSource,
                data.sourceBreakdown.find(s => s[0]?.includes('organic'))?.[1] || '0',
                paidSessions,
                '0s',
                data.topLanding,
                '0',
                '0',
                '0',
                topKeyword,
                adsLines || 'Tidak ada data ads',
                diagnosis + wowNote
            ];

            await ensureAnalysisHeaders(client.sheet_id);
            await drive.appendToSheet(client.sheet_id, 'Analysis!A1', row);

            await dbRun(
                `INSERT INTO conversion_funnel_snapshots
                 (client_id, source_medium, landing_page, top_keyword, sessions, conversions, bounce_rate, diagnosis, raw_data)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    client.client_id,
                    data.topSource,
                    data.topLanding,
                    topKeyword,
                    data.sessions,
                    data.conversions,
                    data.avgBounce,
                    diagnosis,
                    JSON.stringify({ ...data, adsData, wowDelta })
                ]
            );

            if ((data.sessions >= 100 && data.conversions === 0) || (data.avgBounce * 100) >= 70) {
                const detailLines = [
                    `Sessions: ${data.sessions}`,
                    `Conversions: ${data.conversions}`,
                    `Bounce Rate: ${(data.avgBounce * 100).toFixed(1)}%`,
                    `Top Source: ${data.topSource || '-'}`,
                    `Top Landing: ${data.topLanding || '-'}`,
                    `Top Keyword: ${topKeyword || '-'}`,
                    adsLines ? `Ads Summary: ${adsLines}` : 'Ads Summary: Tidak ada data ads',
                    wowNote ? `Trend: ${wowNote.replace(/^\s+/, '')}` : '',
                    `Diagnosis: ${diagnosis}`,
                ].filter(Boolean).join('\n');

                const actionLines = [
                    'Audit CTA utama di atas fold dan akhir halaman.',
                    'Kurangi friction form: field penting saja, validasi cepat, mobile-first.',
                    'Pastikan intent keyword selaras dengan copy dan offer landing page.',
                    'Cek speed landing + pixel/event tracking conversion.',
                ].join('\n');

                await sendAlert('WARNING', 'FUNNEL_ALERT', client.nama,
                    'Mismatch funnel terdeteksi: traffic tinggi tanpa conversion.',
                    detailLines,
                    actionLines);
            } else {
                const detailLines = [
                    `Top Source: ${data.topSource || '-'}`,
                    `Top Keyword: ${topKeyword || '-'}`,
                    `Sessions: ${data.sessions}`,
                    `Conversions: ${data.conversions}`,
                    `Bounce Rate: ${(data.avgBounce * 100).toFixed(1)}%`,
                    adsLines ? `Ads Summary: ${adsLines}` : 'Ads Summary: Tidak ada data ads',
                    wowNote ? `Trend: ${wowNote.replace(/^\s+/, '')}` : '',
                ].filter(Boolean).join('\n');

                await sendAlert('INFO', 'FUNNEL_OK', client.nama,
                    'Funnel audit selesai dan kondisi masih aman.',
                    detailLines,
                    'Lanjutkan optimasi konten landing dan monitor conversion rate periodik.');
            }

            logLearning(`Funnel Audit - ${client.nama}`,
                `sessions=${data.sessions} conv=${data.conversions} top=${data.topSource}${wowNote} ${diagnosis.substring(0, 100)}`);

            await trackActivity('analytics', 1);
                        await measureConversionGoals(client.client_id, client.nama, data.conversions);

                        await trackActivity('analytics', 1);
            ok++;
        } catch (e) {
            failed++;
            console.error(`[Funnel] Error for ${client.nama}:`, e.message);
            await sendAlert('DEGRADED', 'FUNNEL_ERROR', client.nama, `Audit funnel gagal: ${e.message}`);
        }
    }

    return { status: failed ? 'degraded' : 'success', ok, failed };
}

module.exports = { runConversionFunnelAudit };

if (require.main === module) {
    runConversionFunnelAudit().then((r) => {
        console.log('[Funnel] Done:', r);
        process.exit(0);
    }).catch((e) => {
        console.error('[Funnel] Fatal:', e.message);
        process.exit(1);
    });
}
