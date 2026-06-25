// scripts/check-credentials.js
// Full system access audit: env + direct gateway bridge + Google integrations + ads platforms.

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const sqlite3 = require('sqlite3').verbose();
const { google } = require('googleapis');
const { sendAlert } = require('./middleware/alert');
const { GoogleDriveClient, GoogleAdsApi, MetaAdsClient } = require('./middleware/skill-bridge');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config({ path: '/root/.env' });

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
let isDbClosed = false;

function closeDb() {
    if (isDbClosed) return;
    isDbClosed = true;
    db.close();
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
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

function anyEnv(keys) {
    return keys.some((k) => Boolean(process.env[k] && String(process.env[k]).trim()));
}

function hasLlmProviderConfigured() {
    return anyEnv([
        'OPENROUTER_API_KEY',
        'GROQ_API_KEY',
        'GEMINI_API_KEY',
        'NVAPI_KIMI_API_KEY',
        'NVIDIA_API_KEY',
    ]);
}

async function getActiveClients() {
    const clients = await dbAll(`
        SELECT client_id, nama, domain, layanan, status, ga4_property_id, gsc_site_url,
               google_ads_customer_id, meta_ad_account_id, drive_folder_id, sheet_id,
               COALESCE(ads_paused, 0) AS ads_paused
        FROM clients
        WHERE status IN ('active', 'pending-data')
        ORDER BY nama ASC
    `);

    const serviceRows = await dbAll(`
        SELECT client_id, service, folder_id, sheet_id
        FROM service_sheets
        ORDER BY client_id, service
    `);

    const serviceMap = new Map();
    for (const row of serviceRows) {
        if (!serviceMap.has(row.client_id)) serviceMap.set(row.client_id, []);
        serviceMap.get(row.client_id).push(row);
    }

    return clients.map((client) => ({
        ...client,
        services: serviceMap.get(client.client_id) || [],
    }));
}

function normalizeServices(client) {
    const fromSheet = (client.services || []).map((s) => String(s.service || '').trim().toLowerCase()).filter(Boolean);
    const fromColumn = String(client.layanan || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

    return [...new Set([...fromSheet, ...fromColumn])];
}

function hasService(services, candidates) {
    return candidates.some((name) => services.includes(name));
}

function isTruthy(value) {
    if (value === true || value === 1) return true;
    const s = String(value || '').trim().toLowerCase();
    return s === '1' || s === 'true' || s === 'yes' || s === 'y';
}

async function ensureAuditColumns() {
    try {
        await dbRun('ALTER TABLE clients ADD COLUMN ads_paused INTEGER DEFAULT 0');
    } catch (e) {
        const msg = String(e?.message || e).toLowerCase();
        if (!msg.includes('duplicate column')) {
            throw e;
        }
    }
}

async function getClientServiceGaps() {
    const clients = await getActiveClients();
    const gaps = [];

    for (const client of clients) {
        const name = client.nama || client.domain || client.client_id;
        const services = normalizeServices(client);
        const adsPaused = isTruthy(client.ads_paused);

        if (!client.drive_folder_id) {
            gaps.push(`${name}: drive_folder_id missing`);
        }

        const hasAnySheetId = Boolean(client.sheet_id) || (client.services || []).some((s) => Boolean(s.sheet_id));
        if (!hasAnySheetId) {
            gaps.push(`${name}: sheet_id missing (clients/service_sheets)`);
        }

        if (hasService(services, ['seo', 'gsc']) && !client.gsc_site_url) {
            gaps.push(`${name}: gsc_site_url missing for SEO/GSC service`);
        }

        if (hasService(services, ['seo', 'analytics', 'ga4']) && !client.ga4_property_id) {
            gaps.push(`${name}: ga4_property_id missing for SEO/Analytics service`);
        }

        if (hasService(services, ['google-ads', 'google_ads', 'ads']) && !client.google_ads_customer_id) {
            if (adsPaused) {
                gaps.push(`${name}: google_ads_customer_id missing (ads_paused=1)`);
            } else {
                gaps.push(`${name}: google_ads_customer_id missing for Google Ads service`);
            }
        }

        if (hasService(services, ['meta-ads', 'meta_ads', 'meta'])) {
            if (!client.meta_ad_account_id) {
                gaps.push(`${name}: meta_ad_account_id missing for Meta Ads service`);
            }
        }

        for (const svc of (client.services || [])) {
            if (!svc.folder_id) {
                gaps.push(`${name}: service_sheets folder_id missing for ${svc.service}`);
            }
            if (!svc.sheet_id) {
                gaps.push(`${name}: service_sheets sheet_id missing for ${svc.service}`);
            }
        }
    }

    return gaps;
}

async function getPausedAdsClients() {
    return dbAll(`
        SELECT c.nama
        FROM clients c
        JOIN service_sheets s ON s.client_id = c.client_id
        WHERE c.status IN ('active', 'pending-data')
          AND s.service = 'google-ads'
          AND COALESCE(c.ads_paused, 0) = 1
        ORDER BY c.nama ASC
    `);
}

async function runAccessChecks() {
    const result = {
        gateway: { ok: false, detail: '' },
        drive: { ok: false, detail: '' },
        sheets: { ok: false, detail: '' },
        gsc: { ok: false, detail: '' },
        ga4: { ok: false, detail: '' },
        googleAds: { ok: false, detail: '' },
        metaAds: { ok: false, detail: '' },
    };

    // 1) Direct/local gateway + Drive/Sheets bridge checks
    try {
        if (!process.env.OPENCLAW_TOKEN && !process.env.OPENCLAW_ACCESS_TOKEN) {
            result.gateway = { ok: false, detail: 'OPENCLAW_TOKEN (or OPENCLAW_ACCESS_TOKEN) missing' };
        } else {
            result.gateway = { ok: true, detail: 'Gateway token loaded' };

            const drive = new GoogleDriveClient();
            const about = await drive.call('google-drive', 'drive/v3/about?fields=user', 'GET');
            result.drive = { ok: true, detail: `as ${(about?.user?.emailAddress || 'unknown user')}` };

            const sheetRow = await dbGet(`SELECT sheet_id FROM service_sheets WHERE sheet_id IS NOT NULL LIMIT 1`);
            if (sheetRow?.sheet_id) {
                const s = await drive.call('google-sheets', `v4/spreadsheets/${sheetRow.sheet_id}?fields=spreadsheetId,properties.title`, 'GET');
                result.sheets = { ok: true, detail: `${s?.properties?.title || sheetRow.sheet_id}` };
            } else {
                result.sheets = { ok: false, detail: 'No sheet_id found in service_sheets' };
            }
        }
    } catch (e) {
        if (!result.drive.ok) result.drive = { ok: false, detail: e.message };
        if (!result.sheets.ok) result.sheets = { ok: false, detail: e.message };
    }

    // 2) Direct Google service-account checks (GSC + GA4)
    try {
        const saPath = path.resolve(__dirname, '..', 'config', 'service_account.json');
        if (!fs.existsSync(saPath)) {
            result.gsc = { ok: false, detail: 'service_account.json missing' };
            result.ga4 = { ok: false, detail: 'service_account.json missing' };
        } else {
            const auth = new google.auth.GoogleAuth({
                keyFile: saPath,
                scopes: [
                    'https://www.googleapis.com/auth/webmasters.readonly',
                    'https://www.googleapis.com/auth/analytics.readonly',
                ],
            });

            const webmasters = google.webmasters({ version: 'v3', auth });
            const sites = await webmasters.sites.list();
            result.gsc = { ok: true, detail: `${(sites?.data?.siteEntry || []).length} site(s) visible` };

            const propertyRow = await dbGet(`SELECT ga4_property_id FROM clients WHERE ga4_property_id IS NOT NULL AND ga4_property_id != '' LIMIT 1`);
            if (propertyRow?.ga4_property_id) {
                const analyticsdata = google.analyticsdata({ version: 'v1beta', auth });
                await analyticsdata.properties.runReport({
                    property: `properties/${propertyRow.ga4_property_id}`,
                    requestBody: {
                        dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }],
                        metrics: [{ name: 'activeUsers' }],
                    },
                });
                result.ga4 = { ok: true, detail: `property ${propertyRow.ga4_property_id} readable` };
            } else {
                result.ga4 = { ok: false, detail: 'No ga4_property_id configured in clients' };
            }
        }
    } catch (e) {
        if (!result.gsc.ok) result.gsc = { ok: false, detail: e.message };
        if (!result.ga4.ok) result.ga4 = { ok: false, detail: e.message };
    }

    // 3) Google Ads via gateway bridge (active clients only)
    try {
        const adsClient = new GoogleAdsApi();
        const adsRow = await dbGet(`
            SELECT c.nama, c.google_ads_customer_id, COALESCE(c.ads_paused, 0) AS ads_paused
            FROM clients c
            JOIN service_sheets s ON s.client_id = c.client_id
            WHERE c.status IN ('active', 'pending-data')
              AND s.service = 'google-ads'
            ORDER BY COALESCE(c.ads_paused, 0) ASC, c.nama ASC
            LIMIT 1
        `);

        if (!adsRow) {
            result.googleAds = { ok: true, detail: 'No active google-ads client configured (check skipped)' };
        } else if (isTruthy(adsRow.ads_paused)) {
            result.googleAds = { ok: true, detail: `${adsRow.nama}: ads paused (access check skipped)` };
        } else if (adsRow?.google_ads_customer_id) {
            await adsClient.query(
                String(adsRow.google_ads_customer_id),
                'SELECT customer.id FROM customer LIMIT 1'
            );
            result.googleAds = { ok: true, detail: `${adsRow.nama}: customer ${adsRow.google_ads_customer_id}` };
        } else {
            result.googleAds = { ok: false, detail: `${adsRow.nama}: google_ads_customer_id missing` };
        }
    } catch (e) {
        result.googleAds = { ok: false, detail: e.message };
    }

    // 4) Meta Ads via gateway bridge (active clients only)
    try {
        const metaClient = new MetaAdsClient();
        const metaRow = await dbGet(`
            SELECT c.nama, c.meta_ad_account_id
            FROM clients c
            JOIN service_sheets s ON s.client_id = c.client_id
            WHERE c.status IN ('active', 'pending-data')
              AND s.service = 'meta-ads'
            LIMIT 1
        `);

        if (!metaRow) {
            result.metaAds = { ok: true, detail: 'No active meta-ads client configured (check skipped)' };
        } else if (metaRow?.meta_ad_account_id) {
            await metaClient.getInsights(String(metaRow.meta_ad_account_id), { date_preset: 'last_7d', limit: 1 });
            result.metaAds = { ok: true, detail: `${metaRow.nama}: account ${metaRow.meta_ad_account_id}` };
        } else {
            result.metaAds = { ok: false, detail: `${metaRow.nama}: meta_ad_account_id missing` };
        }
    } catch (e) {
        const msg = String(e?.message || e);
        if (msg.includes('Invalid app name: `meta-ads`')) {
            result.metaAds = { ok: false, detail: 'Gateway app meta-ads belum tersedia di endpoint aktif' };
        } else {
            result.metaAds = { ok: false, detail: msg };
        }
    }

    return result;
}

function formatCheckLine(label, obj) {
    return `${obj.ok ? '✅' : '❌'} ${label}: ${obj.detail || '-'}`;
}

async function check() {
    await ensureAuditColumns();

    const missing = [];

    if (!anyEnv(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT', 'TELEGRAM_TOKEN'])) {
        missing.push('TELEGRAM_BOT_TOKEN');
    }
    if (!anyEnv(['TELEGRAM_CHAT_ID', 'TELEGRAM_CHAT', 'TELEGRAM_DEFAULT_CHAT_ID'])) {
        missing.push('TELEGRAM_CHAT_ID');
    }
    if (!hasLlmProviderConfigured()) {
        missing.push('LLM_PROVIDER_KEY (OPENROUTER/GROQ/GEMINI/NVIDIA)');
    }
    let clientGaps = [];
    let access = null;
    let pausedAdsClients = [];
    try {
        clientGaps = await getClientServiceGaps();
        access = await runAccessChecks();
        pausedAdsClients = await getPausedAdsClients();
    } catch (e) {
        missing.push(`AUDIT_RUNTIME_ERROR(${e.message})`);
    }

    const summaryLines = [];
    if (access) {
        summaryLines.push('🔐 ACCESS CHECKS');
        summaryLines.push(formatCheckLine('Gateway Bridge (Direct/Local)', access.gateway));
        summaryLines.push(formatCheckLine('Google Drive (via gateway)', access.drive));
        summaryLines.push(formatCheckLine('Google Sheets (via gateway)', access.sheets));
        summaryLines.push(formatCheckLine('GSC (service account)', access.gsc));
        summaryLines.push(formatCheckLine('GA4 (service account)', access.ga4));
        summaryLines.push(formatCheckLine('Google Ads (via gateway)', access.googleAds));
        summaryLines.push(formatCheckLine('Meta Ads (via gateway)', access.metaAds));
        if (pausedAdsClients.length > 0) {
            summaryLines.push(`ℹ️ Ads paused clients: ${pausedAdsClients.map((r) => r.nama).join(', ')}`);
        }
    }

    if (missing.length > 0 || clientGaps.length > 0 || !access || Object.values(access).some((v) => !v.ok)) {
        const detail = [
            missing.length > 0 ? `Missing global config: ${missing.join(', ')}` : 'Missing global config: none',
            clientGaps.length > 0
                ? `Client data gap:\n${clientGaps.map((g) => `- ${g}`).join('\n')}`
                : 'Client data gap: none',
            summaryLines.join('\n'),
        ].join('\n\n');

        await sendAlert(
            'WARNING',
            'SYSTEM_ACCESS_AUDIT',
            'System',
            'Ada gap akses/konfigurasi. Worker tetap jalan, namun beberapa integrasi bisa degraded.',
            detail,
            'Lengkapi credential/client mapping yang missing. Fokus utama: gateway token lokal, service account Google, dan ID akun per client.'
        );
    } else {
        await sendAlert(
            'SUCCESS',
            'SYSTEM_ACCESS_AUDIT_OK',
            'System',
            'Semua akses utama tervalidasi: gateway, Drive/Sheets, GSC, GA4, Google Ads, Meta Ads.',
            summaryLines.join('\n'),
            'Sistem siap full run sesuai jadwal.'
        );
    }

    closeDb();
}

if (require.main === module) {
    check().catch(async (err) => {
        try {
            await sendAlert('URGENT', 'SYSTEM_ACCESS_AUDIT_CRASH', 'System', err.message);
        } finally {
            closeDb();
        }
    });
}

module.exports = { check };
