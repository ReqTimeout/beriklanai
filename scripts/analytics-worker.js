// scripts/analytics-worker.js
// Analytics Daily Log & Reports (Final Standardized Version)
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 30000); // 30s - prevent SQLITE_BUSY on concurrent access
const { sendAlert } = require('./middleware/alert');
const { logTaskStatus } = require('./middleware/audit');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { google } = require('googleapis');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { formatJsonWithPhi } = require('./openrouter-client');
const { logAnalyticsToSheet } = require('./metric-logger');

const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
    scopes: ['https://www.googleapis.com/auth/analytics.readonly', 'https://www.googleapis.com/auth/spreadsheets']
});

const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
const drive = new GoogleDriveClient();

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

async function ensureDailyFunnelTable() {
    await run(`CREATE TABLE IF NOT EXISTS daily_funnel_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        audit_date TEXT NOT NULL,
        users INTEGER DEFAULT 0,
        sessions INTEGER DEFAULT 0,
        conversions REAL DEFAULT 0,
        avg_duration_seconds REAL DEFAULT 0,
        bounce_rate REAL DEFAULT 0,
        organic_users INTEGER DEFAULT 0,
        paid_users INTEGER DEFAULT 0,
        social_users INTEGER DEFAULT 0,
        direct_users INTEGER DEFAULT 0,
        other_users INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, audit_date)
    )`);
}

async function upsertDailyFunnelAudit(payload) {
    await run(
        `INSERT INTO daily_funnel_audit (
            client_id, audit_date, users, sessions, conversions,
            avg_duration_seconds, bounce_rate,
            organic_users, paid_users, social_users, direct_users, other_users
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(client_id, audit_date) DO UPDATE SET
            users = excluded.users,
            sessions = excluded.sessions,
            conversions = excluded.conversions,
            avg_duration_seconds = excluded.avg_duration_seconds,
            bounce_rate = excluded.bounce_rate,
            organic_users = excluded.organic_users,
            paid_users = excluded.paid_users,
            social_users = excluded.social_users,
            direct_users = excluded.direct_users,
            other_users = excluded.other_users,
            created_at = CURRENT_TIMESTAMP`,
        [
            payload.clientId,
            payload.auditDate,
            payload.users,
            payload.sessions,
            payload.conversions,
            payload.avgDurationSeconds,
            payload.bounceRate,
            payload.organicUsers,
            payload.paidUsers,
            payload.socialUsers,
            payload.directUsers,
            payload.otherUsers,
        ]
    );
}

async function safeLLMAnalysis(prompt) {
    try {
        const res = await formatJsonWithPhi(prompt);
        if (!res.success) return '🎯 Performa stabil.';
        const parsed = res.parsed ?? res.content ?? res.result ?? '';
        const insight = toInsightText(parsed);
        return insight || '🎯 Performa stabil.';
    } catch (e) { return "🎯 Performa stabil."; }
}

function toInsightText(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number') return String(value);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (Array.isArray(value)) {
        return value
            .map((item) => toInsightText(item))
            .filter(Boolean)
            .join(' | ')
            .trim();
    }
    if (typeof value === 'object') {
        const candidateKeys = ['insight', 'summary', 'analysis', 'recommendation', 'message', 'text'];
        for (const key of candidateKeys) {
            const extracted = toInsightText(value[key]);
            if (extracted) return extracted;
        }
        try {
            return JSON.stringify(value);
        } catch (_) {
            return '';
        }
    }
    return String(value);
}

function toSheetScalar(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

    const normalized = toInsightText(value);
    return normalized || '';
}

function isSheetDestination404(error) {
    const msg = String(error?.message || error || '').toLowerCase();
    return msg.includes('google api 404')
        || msg.includes('requested entity was not found')
        || msg.includes('not found');
}

async function validateAnalyticsSheetDestination(client) {
    const sheetId = String(client?.sheet_id || '').trim();
    if (!sheetId) {
        return {
            ok: false,
            reason: `NON_RETRIABLE_SHEET_DESTINATION_MISSING: sheet_id kosong untuk ${client?.client_id || 'unknown-client'}`,
        };
    }

    try {
        await drive.call('google-sheets', `v4/spreadsheets/${sheetId}?fields=spreadsheetId`, 'GET');
        return { ok: true };
    } catch (err) {
        if (isSheetDestination404(err)) {
            return {
                ok: false,
                reason: `NON_RETRIABLE_SHEET_DESTINATION_404: sheet ${sheetId} tidak ditemukan/akses tidak tersedia. Update konfigurasi sheet client.`,
            };
        }

        return {
            ok: false,
            reason: `SHEET_DESTINATION_CHECK_FAILED: ${String(err?.message || err || 'unknown error').slice(0, 260)}`,
        };
    }
}

async function ensureAnalysisTab(sheetId) {
    try {
        await drive.getSheetValues(sheetId, 'Analysis!A1:A1');
        return;
    } catch (err) {
        if (isSheetDestination404(err)) {
            throw err;
        }

        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('unable to parse range') || msg.includes('invalid') || msg.includes('range')) {
            await drive.addSheet(sheetId, 'Analysis');
            return;
        }
        throw err;
    }
}

async function runDailyAnalytics() {
    console.log("[Analytics] Starting Daily Log with Audit...");
    await jobStarted('ANALYTICS', 'System');
    await ensureDailyFunnelTable();

    const clients = await new Promise(resolve => {
        db.all("SELECT * FROM clients WHERE status = 'active'", (err, rows) => resolve(rows || []));
    });

    for (const client of clients) {
        try {
            const { ga4_property_id, sheet_id, nama, client_id } = client;

            const destination = await validateAnalyticsSheetDestination(client);
            if (!destination.ok) {
                console.warn(`[Analytics] Skip ${nama}: ${destination.reason}`);
                await logTaskStatus(client_id, 'analytics', sheet_id || '', 'failed', destination.reason);
                await sendAlert(
                    'WARNING',
                    'ANALYTICS_DESTINATION_INVALID',
                    nama,
                    'Sheet destination belum valid, analytics daily log dilewati.',
                    destination.reason,
                    'Perbarui sheet_id/service_sheets lalu jalankan ulang worker analytics.',
                    client_id
                );
                continue;
            }
            
            // Fetch Data dari GA4
            const response = await analyticsdata.properties.runReport({
                property: `properties/${ga4_property_id}`,
                requestBody: {
                    dateRanges: [{ startDate: 'today', endDate: 'today' }],
                    metrics: [
                        { name: 'activeUsers' }, { name: 'sessions' }, { name: 'conversions' }, 
                        { name: 'averageSessionDuration' }, { name: 'bounceRate' }
                    ],
                    dimensions: [{ name: 'sessionDefaultChannelGrouping' }, { name: 'country' }, { name: 'city' }]
                }
            });

            const rows = response.data.rows || [];
            let totalUsers = 0, organic = 0, paid = 0, social = 0, direct = 0, other = 0, conversions = 0;
            let avgDurSum = 0, bounceSum = 0;
            let countryList = {}, cityList = {};

            rows.forEach(row => {
                const channel = row.dimensionValues[0].value;
                const users = Number(row.metricValues[0].value);
                const convs = Number(row.metricValues[2].value);
                const duration = Number(row.metricValues[3].value);
                const bounce = Number(row.metricValues[4].value);
                
                totalUsers += users;
                conversions += convs;
                avgDurSum += duration;
                bounceSum += bounce;

                if (channel === 'Organic Search') organic += users;
                else if (channel === 'Paid Search') paid += users;
                else if (channel === 'Social') social += users;
                else if (channel === 'Direct') direct += users;
                else other += users;

                const country = row.dimensionValues[1].value;
                const city = row.dimensionValues[2].value;
                countryList[country] = (countryList[country] || 0) + users;
                cityList[city] = (cityList[city] || 0) + users;
            });

            const now = new Date();
            const month = now.toLocaleString('id-ID', { month: 'long' });
            const dateStr = now.toISOString().slice(0, 16).replace('T', ' '); // YYYY-MM-DD HH:mm
            
            // Analisis Tajam
            const analysisConversion = await safeLLMAnalysis(`Analisis konversi: ${nama}. Users: ${totalUsers}, Conv: ${conversions}. Insight 1 kalimat tajam & emoji.`);
            
            const avgDur = rows.length ? (avgDurSum / rows.length / 60).toFixed(1) + ' min' : '0 min';
            const bounce = rows.length ? (bounceSum / rows.length * 100).toFixed(1) + '%' : '0%';
            const avgDurSeconds = rows.length ? (avgDurSum / rows.length) : 0;
            const bounceRateFraction = rows.length ? (bounceSum / rows.length) : 0;
            const topCountry = Object.entries(countryList).sort((a,b)=>b[1]-a[1]).slice(0,3).map(i=>i[0]).join(', ');
            const topCity = Object.entries(cityList).sort((a,b)=>b[1]-a[1]).slice(0,3).map(i=>i[0]).join(', ');
            const auditDate = now.toISOString().slice(0, 10);

            // Kolom 16 sesuai request
            const rowValues = [
                month, dateStr, totalUsers, organic, paid, social, direct, other, 
                topCountry, topCity, avgDur, bounce, "N/A", "N/A", conversions, analysisConversion
            ].map((value) => toSheetScalar(value));
            
            // Ensure tab exists without swallowing destination errors.
            await ensureAnalysisTab(sheet_id);

            await drive.appendToSheet(sheet_id, 'Analysis!A1', rowValues);

            // Persist GA4 rollup so dashboard can render analytics without reading Sheets directly.
            await upsertDailyFunnelAudit({
                clientId: client_id,
                auditDate,
                users: totalUsers,
                sessions: rows.reduce((sum, row) => sum + Number(row.metricValues[1].value || 0), 0),
                conversions,
                avgDurationSeconds: avgDurSeconds,
                bounceRate: bounceRateFraction,
                organicUsers: organic,
                paidUsers: paid,
                socialUsers: social,
                directUsers: direct,
                otherUsers: other,
            });
            
            // Also write to analytics_metrics for skill trigger compatibility
            await new Promise((resolve, reject) => {
                db.run(`INSERT OR REPLACE INTO analytics_metrics
                    (client_id, property_id, date_key, recorded_at,
                     sessions, users, bounce_rate, conversion_rate, conversions,
                     organic_sessions, paid_sessions, data_source)
                    VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?, 'ga4')`,
                    [client_id, ga4_property_id, auditDate,
                     rows.reduce((sum, row) => sum + Number(row.metricValues[1].value || 0), 0),
                     totalUsers, bounceRateFraction,
                     rows.length ? (conversions / totalUsers) : 0,
                     conversions, organic, paid],
                    function(err) { if (err) console.warn('[Analytics] analytics_metrics write error:', err.message); resolve(); }
                );
            });
            
            // Log analitik ke Sheet sesuai kolom yang dipilih admin
            await logAnalyticsToSheet(client_id).catch(e =>
                console.warn(`[Analytics] Sheet log ${client_id}:`, e.message)
            );

            // Log sukses ke audit
            await logTaskStatus(client_id, 'analytics', sheet_id, 'success', 'Update GA4 harian sukses');

            await sendAlert(
                'INFO', 'ANALYTICS_DAILY_LOG', nama, 
                `Data berhasil diupdate ke Sheet.`, 
                `• Users: ${totalUsers}\n• Conversions: ${conversions}\n• Insight: ${analysisConversion}`, 
                '🛠️ Pantau performa hari ini.',
                client_id
            );
        } catch (e) {
            const errMsg = String(e?.message || e || 'unknown error');
            const note = isSheetDestination404(e)
                ? `NON_RETRIABLE_SHEET_DESTINATION_404: ${errMsg}`
                : errMsg;
            console.error(`[Analytics] Error untuk ${client.nama}:`, note);
            await logTaskStatus(client.client_id, 'analytics', client.sheet_id, 'failed', note);
        }
    }
    await jobCompleted('ANALYTICS', 'System', `Processed ${clients.length} clients`);
    db.close();
}

if (require.main === module) {
    runDailyAnalytics().catch(console.error);
}

module.exports = { runDailyAnalytics };
