// scripts/landing-page-optimizer.js
// TASK 8: Landing Page Optimizer — weekly deep audit per client (no LLM, deterministic)

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { google } = require('googleapis');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { logLearning } = require('./self-improving');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(__dirname, '..', 'config', 'service_account.json'),
    scopes: ['https://www.googleapis.com/auth/analytics.readonly']
});
const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function(err) { err ? reject(err) : resolve(this); }));
}

async function ensureSchema() {
    await dbRun(`CREATE TABLE IF NOT EXISTS lp_audit_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        audit_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        landing_page TEXT,
        sessions INTEGER,
        bounce_rate REAL,
        avg_duration_s REAL,
        conversions REAL,
        prev_conversions REAL,
        conversion_delta_pct REAL,
        severity TEXT,
        diagnosis TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);
}

async function fetchPageData(ga4PropertyId) {
    const resp = await analyticsdata.properties.runReport({
        property: `properties/${ga4PropertyId}`,
        requestBody: {
            dateRanges: [
                { startDate: '7daysAgo', endDate: 'today' },
                { startDate: '14daysAgo', endDate: '8daysAgo' }
            ],
            dimensions: [{ name: 'pagePath' }],
            metrics: [
                { name: 'sessions' },
                { name: 'bounceRate' },
                { name: 'averageSessionDuration' },
                { name: 'conversions' }
            ],
            orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
            limit: 15
        }
    });

    const rows = resp.data.rows || [];
    return rows.map(row => {
        const page = row.dimensionValues?.[0]?.value || '/';
        // dateRange 0 = this week (4 metrics), dateRange 1 = prev week (4 metrics)
        const cur = [0, 1, 2, 3].map(i => Number(row.metricValues?.[i]?.value || 0));
        const prev = [4, 5, 6, 7].map(i => Number(row.metricValues?.[i]?.value || 0));
        return {
            page,
            sessions: cur[0],
            bounceRate: cur[1],
            avgDuration: cur[2],
            conversions: cur[3],
            prevConversions: prev[3]
        };
    });
}

function diagnoseLP(lp) {
    const bouncePct = lp.bounceRate * 100;
    const dropPct = lp.prevConversions > 0
        ? ((lp.conversions - lp.prevConversions) / lp.prevConversions) * 100
        : 0;

    if (lp.sessions >= 50 && lp.conversions === 0 && lp.bounceRate >= 0.75) {
        return { severity: 'CRITICAL', text: `Zero conversion + bounce ${bouncePct.toFixed(0)}% tinggi. Audit CTA, form friction, dan kesesuaian intent halaman ini.` };
    }
    if (dropPct <= -30) {
        return { severity: 'WARNING', text: `Conversion turun ${Math.abs(dropPct).toFixed(0)}% W-o-W. Cek perubahan konten, page speed, atau targeting ads.` };
    }
    if (lp.bounceRate >= 0.70) {
        return { severity: 'WARNING', text: `Bounce rate tinggi (${bouncePct.toFixed(0)}%). Evaluasi relevansi headline dan load time mobile.` };
    }
    if (lp.avgDuration < 30 && lp.sessions > 20) {
        return { severity: 'INFO', text: `Waktu kunjungan pendek (${lp.avgDuration.toFixed(0)}s). Perkuat hook konten dan internal linking.` };
    }
    return { severity: 'OK', text: `Flow LP sehat. Sessions:${lp.sessions}, Conv:${lp.conversions}. Pertahankan.` };
}

async function writeToLPAuditSheet(sheetId, row) {
    try {
        await drive.appendToSheet(sheetId, 'LP Audit!A1', row);
    } catch {
        try {
            await drive.addSheet(sheetId, 'LP Audit');
            const headers = ['Tgl Audit', 'Halaman', 'Sessions', 'Bounce %', 'Avg Duration', 'Conv (7D)', 'Conv (Prev 7D)', 'Severity', 'Diagnosis'];
            await drive.appendToSheet(sheetId, 'LP Audit!A1', headers);
            await drive.appendToSheet(sheetId, 'LP Audit!A1', row);
        } catch (sheetErr) {
            console.error('[LP-Audit] Sheet write error:', sheetErr.message);
        }
    }
}

async function runLandingPageAudit(options = {}) {
    console.log('[LP-Audit] Starting weekly landing page audit...');
    await ensureSchema();

    const targetClientId = String(options.clientId || '').trim();

    const clients = await dbAll(
        `SELECT c.client_id, c.nama, c.ga4_property_id, s.sheet_id
         FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE s.service = 'analytics' AND c.status = 'active'
           ${targetClientId ? 'AND c.client_id = ?' : ''}`,
        targetClientId ? [targetClientId] : []
    );

    if (!clients.length) {
        console.log('[LP-Audit] No active analytics clients.');
        return { status: 'no_clients' };
    }

    let ok = 0, failed = 0;
    const topInsights = [];

    for (const client of clients) {
        try {
            if (!client.ga4_property_id) {
                await sendAlert('WARNING', 'LP_AUDIT_SKIP', client.nama, 'GA4 property belum diisi. Audit LP dilewati.');
                continue;
            }

            const pages = await fetchPageData(client.ga4_property_id);
            if (!pages.length) {
                await sendAlert('INFO', 'LP_AUDIT_EMPTY', client.nama, 'Belum ada data GA4 (mungkin properti baru).');
                continue;
            }

            const critPages = [];
            const warnPages = [];

            for (const lp of pages) {
                const diag = diagnoseLP(lp);
                if (diag.severity === 'CRITICAL') critPages.push({ lp, diag });
                else if (diag.severity === 'WARNING') warnPages.push({ lp, diag });

                const dropPct = lp.prevConversions > 0
                    ? ((lp.conversions - lp.prevConversions) / lp.prevConversions * 100).toFixed(1)
                    : 0;

                await dbRun(
                    `INSERT INTO lp_audit_snapshots
                     (client_id, landing_page, sessions, bounce_rate, avg_duration_s, conversions, prev_conversions, conversion_delta_pct, severity, diagnosis)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [client.client_id, lp.page, lp.sessions, lp.bounceRate, lp.avgDuration,
                     lp.conversions, lp.prevConversions, dropPct, diag.severity, diag.text]
                );

                await writeToLPAuditSheet(client.sheet_id, [
                    new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
                    lp.page,
                    lp.sessions,
                    `${(lp.bounceRate * 100).toFixed(1)}%`,
                    `${lp.avgDuration.toFixed(0)}s`,
                    lp.conversions,
                    lp.prevConversions,
                    diag.severity,
                    diag.text
                ]);
            }

            if (critPages.length > 0) {
                await sendAlert('CRITICAL', 'LP_AUDIT_CRITICAL', client.nama,
                    `🚨 ${critPages.length} halaman kritis ditemukan.\nTerburuk: ${critPages[0].lp.page} — ${critPages[0].diag.text}`);
                topInsights.push(`${client.nama}: ${critPages[0].lp.page} [CRITICAL] ${critPages[0].diag.text.substring(0, 80)}`);
            } else if (warnPages.length > 0) {
                await sendAlert('WARNING', 'LP_AUDIT_WARNING', client.nama,
                    `⚠️ ${warnPages.length} halaman perlu perhatian.\nTeratas: ${warnPages[0].lp.page} — ${warnPages[0].diag.text}`);
                topInsights.push(`${client.nama}: ${warnPages[0].lp.page} [WARNING] ${warnPages[0].diag.text.substring(0, 80)}`);
            } else {
                await sendAlert('INFO', 'LP_AUDIT_OK', client.nama,
                    `✅ LP audit selesai. ${pages.length} halaman diperiksa, tidak ada issue kritis.`);
            }

            await trackActivity('analytics', 1);
            ok++;
        } catch (e) {
            failed++;
            console.error(`[LP-Audit] Error for ${client.nama}:`, e.message);
            await sendAlert('DEGRADED', 'LP_AUDIT_ERROR', client.nama, `Audit LP gagal: ${e.message}`);
        }
    }

    if (topInsights.length > 0) {
        logLearning('LP Weekly Audit', topInsights.slice(0, 3).join(' | '));
    }

    console.log(`[LP-Audit] Done — ok: ${ok}, failed: ${failed}`);
    return { status: failed ? 'degraded' : 'success', ok, failed };
}

module.exports = { runLandingPageAudit };

if (require.main === module) {
    runLandingPageAudit().then(r => {
        console.log('[LP-Audit] Result:', r);
        process.exit(0);
    }).catch(e => {
        console.error('[LP-Audit] Fatal:', e);
        process.exit(1);
    });
}
