// scripts/meta-ads-monitor.js
// TASK 5: Meta Ads patrol (diff-only), daily report, weekly insight
const { logLearning } = require('./self-improving');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { sendAlert } = require('./middleware/alert');
const { metaPatrolSuccess } = require('./system-notification-standard');
const { jobStarted, jobCompleted } = require('./middleware/notify');
const { MetaAdsClient, GoogleDriveClient } = require('./middleware/skill-bridge');
const { optimizeRequest } = require('./middleware/token-optimizer');
const { trackActivity } = require('./middleware/activity-tracker');
require('dotenv').config();

const metaApi = new MetaAdsClient();
const drive = new GoogleDriveClient();
const DEFAULT_META_AD_ACCOUNT_ID =
    process.env.DEFAULT_META_AD_ACCOUNT_ID ||
    process.env.META_AD_ACCOUNT_ID ||
    '4445471952351623';

const DAILY_HEADERS = [
    'Tanggal', 'Campaign ID', 'Campaign', 'Reach', 'Frequency', 'Impressions', 'Clicks', 
    'CTR (%)', 'CPM (Rp)', 'Spend (Rp)', 'Conversions', 'CPA (Rp)', 'ROAS', 'Health', 'Manager Analysis', 'Snapshot Time'
];

// ─── DB Helpers ────────────────────────────────────────────────────────────────
async function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

async function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

async function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

async function ensureMetaMappingTables() {
    await run(`CREATE TABLE IF NOT EXISTS meta_campaign_mapping_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT,
        campaign_id TEXT,
        campaign_name TEXT,
        spend REAL DEFAULT 0,
        impressions INTEGER DEFAULT 0,
        clicks INTEGER DEFAULT 0,
        source TEXT,
        mapped_client_id TEXT,
        mapped INTEGER DEFAULT 0,
        created_draft_client_id TEXT,
        audit_date TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(`CREATE TABLE IF NOT EXISTS meta_campaign_client_map (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id TEXT NOT NULL,
        campaign_name TEXT,
        client_id TEXT NOT NULL,
        source TEXT DEFAULT 'manual',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(campaign_id)
    )`);
}

// ─── Format Helpers ────────────────────────────────────────────────────────────
function formatCurrency(value) {
    return Math.round(Number(value) || 0).toLocaleString('id-ID');
}

function getNowWib() {
    return new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
}

async function ensureTab(sheetId, tabName) {
    try {
        await drive.addSheet(sheetId, tabName);
    } catch (error) {
        const message = String(error?.message || '').toLowerCase();
        if (message.includes('already exists') || message.includes('duplicate') || message.includes('sudah ada')) return;
        throw error;
    }
}

function normalizeMetaRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.results)) return payload.results;
    if (Array.isArray(payload?.data?.data)) return payload.data.data;
    return [];
}

function isMetaGatewayUnsupported(error) {
    const msg = String(error?.message || '').toLowerCase();
    return msg.includes('invalid app name') && msg.includes('meta-ads');
}

function isMetaAuthBlocked(error) {
    const msg = String(error?.message || '').toLowerCase();
    return msg.includes('user not confirmed')
        || msg.includes('user is not confirmed')
        || msg.includes('error validating access token')
        || msg.includes('invalid oauth access token')
        || msg.includes('cannot parse access token')
        || msg.includes('session has expired')
        || msg.includes('access token has expired')
        || msg.includes('token is invalid');
}

function getMetaAuthReason(error) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('user not confirmed') || msg.includes('user is not confirmed')) return 'meta_user_not_confirmed';
    if (msg.includes('session has expired') || msg.includes('access token has expired')) return 'meta_token_expired';
    if (msg.includes('error validating access token')
        || msg.includes('invalid oauth access token')
        || msg.includes('cannot parse access token')
        || msg.includes('token is invalid')) return 'meta_token_invalid';
    return 'meta_auth_blocked';
}

async function getRecentMetaSnapshotCampaigns() {
    return all(
        `SELECT campaign_id, campaign_name,
                SUM(COALESCE(spend, 0)) AS spend,
                SUM(COALESCE(impressions, 0)) AS impressions,
                SUM(COALESCE(clicks, 0)) AS clicks
         FROM ads_snapshots
         WHERE LOWER(platform) LIKE '%meta%'
           AND timestamp >= datetime('now', '-1 day')
         GROUP BY campaign_id, campaign_name
         ORDER BY spend DESC, impressions DESC`
    );
}

function tokenizeClientIdentity(client) {
    const nama = String(client?.nama || '').toLowerCase();
    const domain = String(client?.domain || '').toLowerCase();
    const domainRoot = domain.split('.')[0] || '';
    const nameTokens = nama
        .split(/[^a-z0-9]+/i)
        .map((part) => part.trim())
        .filter((part) => part.length >= 4);
    const tokens = new Set(nameTokens);
    if (domainRoot.length >= 4) tokens.add(domainRoot);
    return [...tokens];
}

function campaignMappedToAnyClient(campaignName, clientTokens) {
    const needle = String(campaignName || '').toLowerCase();
    if (!needle) return false;
    for (const token of clientTokens) {
        if (needle.includes(token)) return true;
    }
    return false;
}

async function createDraftClientFromCampaign(campaign, accountId) {
    const campaignId = String(campaign?.campaign_id || campaign?.campaignId || '').trim();
    const campaignName = String(campaign?.campaign_name || campaign?.campaignName || 'Meta Campaign').trim();
    if (!campaignId) return { created: false, reason: 'missing-campaign-id' };

    const draftDomain = `draft-meta-${campaignId}.local`;
    const existing = await get(
        `SELECT client_id, status FROM clients WHERE domain = ? ORDER BY created_at DESC LIMIT 1`,
        [draftDomain]
    );
    if (existing) return { created: false, clientId: existing.client_id, reason: 'already-exists' };

    const clientId = `draft_meta_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    await run(
        `INSERT INTO clients (
            client_id, nama, domain, layanan,
            ga4_property_id, gsc_site_url, google_ads_customer_id, meta_ad_account_id,
            status, email_reporting
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            clientId,
            `[DRAFT] ${campaignName}`,
            draftDomain,
            JSON.stringify(['meta-ads']),
            null,
            null,
            null,
            accountId || DEFAULT_META_AD_ACCOUNT_ID,
            'pending-data',
            null,
        ]
    );

    return { created: true, clientId, reason: 'created' };
}

async function scanUnmappedActiveCampaigns(options = {}) {
    const {
        notify = true,
        autoCreateDraft = true,
        sourceLabel = 'scheduled-audit',
    } = options;

    if (!DEFAULT_META_AD_ACCOUNT_ID) return;
    await ensureMetaMappingTables();

    try {
        const activeClients = await all("SELECT nama, domain FROM clients WHERE status = 'active' AND COALESCE(ads_paused, 0) = 0");

        let source = 'live';
        let activeToday = [];
        try {
            const payload = await metaApi.getInsights(DEFAULT_META_AD_ACCOUNT_ID, {
                level: 'campaign',
                date_preset: 'today',
                fields: 'campaign_id,campaign_name,spend,impressions,clicks',
            });
            const rows = normalizeMetaRows(payload?.data || payload);
            activeToday = rows.filter((row) => {
                const spend = Number(row?.spend || 0);
                const impressions = Number(row?.impressions || 0);
                const clicks = Number(row?.clicks || 0);
                return spend > 0 || impressions > 0 || clicks > 0;
            });
        } catch (error) {
            if (!isMetaGatewayUnsupported(error) && !isMetaAuthBlocked(error)) throw error;
            source = 'snapshot-fallback';
            const snapshotRows = await getRecentMetaSnapshotCampaigns();
            activeToday = snapshotRows.filter((row) => {
                const spend = Number(row?.spend || 0);
                const impressions = Number(row?.impressions || 0);
                const clicks = Number(row?.clicks || 0);
                return spend > 0 || impressions > 0 || clicks > 0;
            });

            if (isMetaAuthBlocked(error)) {
                const reason = getMetaAuthReason(error);
                await sendAlert(
                    'WARNING',
                    'META_LIVE_SCAN_AUTH_BLOCKED',
                    'System',
                    `Live scan Meta campaign blocked (${reason}). Sistem memakai fallback snapshot lokal 24 jam terakhir.`,
                    String(error?.message || '').slice(0, 280),
                    'Perbarui/konfirmasi kredensial Meta untuk mengaktifkan scan live kembali.'
                );
            } else {
                await sendAlert(
                    'INFO',
                    'META_LIVE_SCAN_FALLBACK',
                    'System',
                    'Live scan Meta campaign belum tersedia di gateway. Sistem memakai fallback snapshot lokal 24 jam terakhir.'
                );
            }
        }

        if (activeToday.length === 0) return;

        const activeCandidates = activeToday.filter((row) => {
            const spend = Number(row?.spend || 0);
            const impressions = Number(row?.impressions || 0);
            const clicks = Number(row?.clicks || 0);
            return spend > 0 || impressions > 0 || clicks > 0;
        });
        if (activeCandidates.length === 0) return;

        const tokenSet = new Set();
        for (const client of activeClients) {
            for (const token of tokenizeClientIdentity(client)) tokenSet.add(token);
        }
        const tokens = [...tokenSet];
        const mapped = [];
        const unmapped = [];
        for (const row of activeCandidates) {
            if (campaignMappedToAnyClient(row?.campaign_name, tokens)) mapped.push(row);
            else unmapped.push(row);
        }

        const createdDrafts = [];
        for (const row of unmapped) {
            let draftClientId = null;
            if (autoCreateDraft) {
                const draftRes = await createDraftClientFromCampaign(row, DEFAULT_META_AD_ACCOUNT_ID);
                if (draftRes?.clientId) {
                    draftClientId = draftRes.clientId;
                    if (draftRes.created) createdDrafts.push({ campaign: row?.campaign_name || row?.campaign_id, clientId: draftRes.clientId });
                }
            }

            await run(
                `INSERT INTO meta_campaign_mapping_audit (
                    account_id, campaign_id, campaign_name, spend, impressions, clicks,
                    source, mapped_client_id, mapped, created_draft_client_id, audit_date
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now'))`,
                [
                    DEFAULT_META_AD_ACCOUNT_ID,
                    String(row?.campaign_id || row?.campaignId || ''),
                    String(row?.campaign_name || row?.campaignName || ''),
                    Number(row?.spend || 0),
                    Number(row?.impressions || 0),
                    Number(row?.clicks || 0),
                    `${sourceLabel}:${source}`,
                    null,
                    0,
                    draftClientId,
                ]
            );
        }

        for (const row of mapped) {
            await run(
                `INSERT INTO meta_campaign_mapping_audit (
                    account_id, campaign_id, campaign_name, spend, impressions, clicks,
                    source, mapped_client_id, mapped, created_draft_client_id, audit_date
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now'))`,
                [
                    DEFAULT_META_AD_ACCOUNT_ID,
                    String(row?.campaign_id || row?.campaignId || ''),
                    String(row?.campaign_name || row?.campaignName || ''),
                    Number(row?.spend || 0),
                    Number(row?.impressions || 0),
                    Number(row?.clicks || 0),
                    `${sourceLabel}:${source}`,
                    null,
                    1,
                    null,
                ]
            );
        }

        if (notify) {
            const sample = unmapped.slice(0, 8).map((row) => row?.campaign_name || row?.campaign_id || '-').join(', ');
            if (unmapped.length > 0) {
                await sendAlert(
                    'WARNING',
                    'META_ACTIVE_CAMPAIGN_UNMAPPED',
                    'System',
                    `Audit mapping: ${unmapped.length} campaign Meta aktif belum termapping. Sumber: ${source}.`,
                    `Campaign: ${sample}`,
                    autoCreateDraft
                        ? `Draft client otomatis dibuat: ${createdDrafts.length}. Lengkapi data client draft agar bisa diaktivasi.`
                        : 'Tambahkan client baru atau update penamaan campaign agar bisa dipetakan otomatis.'
                );
            } else {
                await sendAlert('INFO', 'META_CAMPAIGN_MAPPING_OK', 'System', `Audit mapping selesai. Semua campaign aktif termapping. Sumber: ${source}.`);
            }
        }

        return {
            source,
            mapped: mapped.length,
            unmapped: unmapped.length,
            createdDrafts: createdDrafts.length,
            details: createdDrafts,
        };
    } catch (error) {
        if (notify) {
            await sendAlert('WARNING', 'META_ACTIVE_CAMPAIGN_SCAN_ERROR', 'System', `Scan campaign aktif Meta gagal: ${error.message}`);
        }
        return { error: error.message };
    }
}

// ─── Campaign → Client Resolver ──────────────────────────────────────────────
// Priority: 1) explicit meta_campaign_client_map, 2) name-based keyword match, 3) null
let _metaClientKeywordCache = null;

function getMetaClientKeywords(client) {
    const words = new Set();
    const domainRoot = (client.domain || '').split('.')[0].toLowerCase();
    if (domainRoot && domainRoot.length > 2) {
        words.add(domainRoot);
        domainRoot.split(/[-_]/).forEach((w) => w.length > 2 && words.add(w));
    }
    (client.nama || '').toLowerCase().split(/\s+/).forEach((w) => w.length > 2 && words.add(w));
    return words;
}

async function loadAllMetaClientKeywords() {
    if (_metaClientKeywordCache) return _metaClientKeywordCache;
    const clients = await all(`SELECT client_id, domain, nama FROM clients WHERE status = 'active' AND COALESCE(ads_paused, 0) = 0`);
    _metaClientKeywordCache = clients.map((c) => ({
        client_id: c.client_id,
        domain: c.domain,
        nama: c.nama,
        keywords: getMetaClientKeywords(c),
    }));
    return _metaClientKeywordCache;
}

function resetMetaClientKeywordCache() {
    _metaClientKeywordCache = null;
}

async function resolveCampaignOwner(campaignId, campaignName) {
    await ensureMetaMappingTables();
    // 1) Explicit map lookup
    const explicit = await get(
        `SELECT client_id FROM meta_campaign_client_map WHERE campaign_id = ?`,
        [String(campaignId)]
    );
    if (explicit) return { clientId: explicit.client_id, source: 'explicit-map' };

    // 2) Name-based keyword matching
    const cNameLower = String(campaignName || '').toLowerCase().replace(/[_\-]/g, ' ');
    if (!cNameLower) return null;

    const allClients = await loadAllMetaClientKeywords();
    const matches = [];
    for (const entry of allClients) {
        const score = [...entry.keywords].filter((kw) => cNameLower.includes(kw)).length;
        if (score > 0) matches.push({ clientId: entry.client_id, score, domain: entry.domain });
    }

    if (matches.length === 0) return null;

    // Highest score wins; tie-break by longest domain match in campaign name
    matches.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const aDomainMatch = cNameLower.includes((a.domain || '').split('.')[0].toLowerCase()) ? 1 : 0;
        const bDomainMatch = cNameLower.includes((b.domain || '').split('.')[0].toLowerCase()) ? 1 : 0;
        return bDomainMatch - aDomainMatch;
    });

    return { clientId: matches[0].clientId, source: 'name-match' };
}

// Auto-learn: after resolving a campaign by name, persist to explicit map for next time
async function learnCampaignMapping(campaignId, campaignName, clientId, source) {
    await run(
        `INSERT OR IGNORE INTO meta_campaign_client_map (campaign_id, campaign_name, client_id, source)
         VALUES (?, ?, ?, ?)`,
        [String(campaignId), String(campaignName || ''), clientId, source]
    );
}

// Check if a campaign belongs to a specific client
async function campaignBelongsToClient(campaignId, campaignName, targetClientId) {
    const owner = await resolveCampaignOwner(campaignId, campaignName);
    return owner?.clientId === targetClientId;
}

// ─── Data Consistency Validator ──────────────────────────────────────────────
// Detects and reports cross-client data contamination in ads_snapshots.
async function runDataConsistencyValidator(options = {}) {
    const { fix = false, notify = true } = options;
    console.log('[DataValidator] Starting cross-client data consistency check...');
    await ensureMetaMappingTables();

    const issues = [];
    const fixes = [];

    // 1. Detect Meta snapshots where campaign_id is mapped to a DIFFERENT client
    const metaSnapshots = await all(
        `SELECT DISTINCT a.client_id, a.campaign_id, a.campaign_name, c.nama AS client_nama, c.domain
         FROM ads_snapshots a
         JOIN clients c ON a.client_id = c.client_id
         WHERE LOWER(a.platform) LIKE '%meta%'
         ORDER BY a.campaign_id`
    );

    // Group by campaign_id to detect if same campaign is under multiple clients
    const campaignClientMap = new Map();
    for (const snap of metaSnapshots) {
        const key = snap.campaign_id;
        if (!campaignClientMap.has(key)) campaignClientMap.set(key, []);
        const existing = campaignClientMap.get(key);
        if (!existing.find((e) => e.client_id === snap.client_id)) {
            existing.push(snap);
        }
    }

    for (const [campaignId, clients] of campaignClientMap) {
        if (clients.length > 1) {
            const clientNames = clients.map((c) => `${c.client_nama} (${c.domain})`).join(', ');
            issues.push({
                type: 'cross-contamination',
                platform: 'meta_ads',
                campaign_id: campaignId,
                campaign_name: clients[0].campaign_name,
                affected_clients: clientNames,
                client_ids: clients.map((c) => c.client_id),
            });

            if (fix) {
                const rightOwner = await resolveCampaignOwner(campaignId, clients[0].campaign_name);
                if (rightOwner) {
                    for (const wrongClient of clients) {
                        if (wrongClient.client_id !== rightOwner.clientId) {
                            await run(
                                `DELETE FROM ads_snapshots
                                 WHERE client_id = ? AND campaign_id = ? AND LOWER(platform) LIKE '%meta%'`,
                                [wrongClient.client_id, campaignId]
                            );
                            fixes.push({
                                action: 'deleted',
                                campaign_id: campaignId,
                                removed_from: wrongClient.client_id,
                                correct_owner: rightOwner.clientId,
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. Detect campaigns with zero keyword match to their assigned client
    const allClients = await loadAllMetaClientKeywords();
    const clientKeywordMap = new Map(allClients.map((c) => [c.client_id, c.keywords]));

    const distinctAssignments = await all(
        `SELECT DISTINCT client_id, campaign_id, campaign_name
         FROM ads_snapshots
         WHERE LOWER(platform) LIKE '%meta%'`
    );

    for (const row of distinctAssignments) {
        const clientKw = clientKeywordMap.get(row.client_id);
        if (!clientKw || clientKw.size === 0) continue;
        const cName = String(row.campaign_name || '').toLowerCase().replace(/[_\-]/g, ' ');
        const hasMatch = [...clientKw].some((kw) => cName.includes(kw));
        if (!hasMatch) {
            const realOwner = await resolveCampaignOwner(row.campaign_id, row.campaign_name);
            issues.push({
                type: 'misattributed',
                platform: 'meta_ads',
                campaign_id: row.campaign_id,
                campaign_name: row.campaign_name,
                assigned_to: row.client_id,
                likely_owner: realOwner?.clientId || 'unknown',
            });

            if (fix && realOwner?.clientId && realOwner.clientId !== row.client_id) {
                await run(
                    `UPDATE ads_snapshots SET client_id = ?
                     WHERE client_id = ? AND campaign_id = ? AND LOWER(platform) LIKE '%meta%'`,
                    [realOwner.clientId, row.client_id, row.campaign_id]
                );
                fixes.push({
                    action: 'reassigned',
                    campaign_id: row.campaign_id,
                    from: row.client_id,
                    to: realOwner.clientId,
                });
                await learnCampaignMapping(row.campaign_id, row.campaign_name, realOwner.clientId, 'auto-fix');
            }
        }
    }

    // 3. Report
    if (notify && issues.length > 0) {
        const sample = issues.slice(0, 5).map((i) =>
            `• ${i.type}: campaign ${i.campaign_id} (${i.campaign_name}) — ${i.affected_clients || `assigned=${i.assigned_to}, likely=${i.likely_owner}`}`
        ).join('\n');
        await sendAlert(
            'WARNING',
            'DATA_CONSISTENCY_ISSUES',
            'System',
            `Data consistency check: ${issues.length} issue(s) ditemukan.${fix ? ` ${fixes.length} di-fix otomatis.` : ' Jalankan dengan fix=true untuk auto-repair.'}`,
            sample,
        );
    } else if (notify) {
        console.log('[DataValidator] ✅ Tidak ada masalah cross-client data ditemukan.');
    }

    resetMetaClientKeywordCache();

    return { issues, fixes, clean: issues.length === 0 };
}

async function runMetaCampaignMappingAudit() {
    console.log('[Meta-Audit] Running daily campaign mapping audit...');
    return scanUnmappedActiveCampaigns({
        notify: true,
        autoCreateDraft: true,
        sourceLabel: 'daily-audit',
    });
}

async function ensureHeaders(sheet_id, tabName, headers) {
    await ensureTab(sheet_id, tabName);
    const range = encodeURIComponent(`${tabName}!A1:${String.fromCharCode(64 + headers.length)}1`);
    const res = await drive.call('google-sheets', `v4/spreadsheets/${sheet_id}/values/${range}`, 'GET');
    if (!res.values) {
        await drive.appendToSheet(sheet_id, `${tabName}!A1`, headers);
    }
}

async function runMetaPatrol() {
    console.log("[Meta-Patrol] Starting run...");
    await ensureMetaMappingTables();
    resetMetaClientKeywordCache();

    const clients = await all(`
        SELECT c.*, s.sheet_id 
        FROM clients c 
        JOIN service_sheets s ON c.client_id = s.client_id AND s.service = 'meta-ads'
        WHERE c.status = 'active' AND COALESCE(c.ads_paused, 0) = 0 AND COALESCE(c.meta_ads_paused, 0) = 0
    `);

    // Skip if all meta-ads clients are paused
    if (clients.length === 0) {
        console.log("[Meta-Patrol] All meta-ads clients are paused — skipping patrol.");
        return;
    }

    await jobStarted('META', 'System');

    // Detect shared accounts: group clients by ad account
    const accountClients = new Map();
    for (const client of clients) {
        const acctId = client.meta_ad_account_id || DEFAULT_META_AD_ACCOUNT_ID;
        if (!accountClients.has(acctId)) accountClients.set(acctId, []);
        accountClients.get(acctId).push(client);
    }

    let totalWrittenCampaigns = 0;
    let authBlockedCount = 0;
    let anyBlockedClient = null;

    for (const client of clients) {
        try {
            const { client_id, meta_ad_account_id, sheet_id, nama } = client;
            const adAccountId = meta_ad_account_id || DEFAULT_META_AD_ACCOUNT_ID;
            if (!adAccountId) {
                await sendAlert('WARNING', 'META_CREDENTIAL_MISSING', nama, 'meta_ad_account_id belum diisi dan default account belum tersedia. Patrol Meta Ads dilewati.');
                continue;
            }

            const isSharedAccount = (accountClients.get(adAccountId)?.length || 0) > 1;
            if (!meta_ad_account_id && DEFAULT_META_AD_ACCOUNT_ID) {
                await sendAlert('INFO', 'META_DEFAULT_ACCOUNT_USED', nama, `meta_ad_account_id kosong, memakai default account ${DEFAULT_META_AD_ACCOUNT_ID}.`);
            }

            let result;
            let clientAuthBlocked = false;
            try {
                result = await metaApi.getInsights(adAccountId, {
                    level: 'campaign',
                    date_preset: 'today',
                    fields: 'campaign_id,campaign_name,spend,impressions,reach,clicks,actions'
                });
            } catch (error) {
                if (isMetaGatewayUnsupported(error)) {
                    await sendAlert('WARNING', 'META_API_UNAVAILABLE', nama, 'Endpoint Meta Ads gateway belum tersedia. Patrol live dilewati sementara.');
                    continue;
                }

                if (isMetaAuthBlocked(error)) {
                    const reason = getMetaAuthReason(error);
                    await sendAlert(
                        'WARNING',
                        'META_AUTH_BLOCKED',
                        nama,
                        `Meta auth/account blocked (${reason}). Patrol Meta Ads dilewati.`,
                        String(error?.message || '').slice(0, 280),
                        'Konfirmasi akun/token Meta Ads, lalu jalankan ulang patrol.'
                    );
                    authBlockedCount++;
                    anyBlockedClient = nama;
                    continue;
                }

                throw error;
            }

            const rows = normalizeMetaRows(result?.data || result);
            const monthTab = new Date().toLocaleString('en-US', { month: 'long' }) + '_' + new Date().getFullYear();
            await ensureHeaders(sheet_id, monthTab, DAILY_HEADERS);

            let writtenCount = 0;
            let skippedCount = 0;
            for (const row of rows) {
                const campaignId = String(row.campaign_id || '');
                const campaignName = String(row.campaign_name || '');

                // Campaign ownership check for shared accounts
                if (isSharedAccount) {
                    const owner = await resolveCampaignOwner(campaignId, campaignName);
                    if (owner && owner.clientId !== client_id) {
                        skippedCount++;
                        continue;
                    }
                    if (!owner) {
                        // Unresolvable campaign — log and skip so it doesn't pollute
                        console.log(`[Meta-Patrol] Campaign "${campaignName}" (${campaignId}) tidak bisa di-resolve ke client manapun, skip untuk ${nama}`);
                        skippedCount++;
                        continue;
                    }
                    // Auto-learn mapping for future runs
                    await learnCampaignMapping(campaignId, campaignName, client_id, 'patrol-auto');
                }

                const spend = parseFloat(row.spend) || 0;
                const convAction = row.actions ? row.actions.find(a => a.action_type === 'offsite_conversion.fb_pixel_purchase' || a.action_type === 'lead') : null;
                const conv = convAction ? parseFloat(convAction.value) : 0;
                const cpa = conv > 0 ? spend / conv : 0;
                const reach = parseFloat(row.reach) || 0;
                const impressions = parseFloat(row.impressions) || 0;
                const clicks = parseFloat(row.clicks) || 0;
                const frequency = reach > 0 ? impressions / reach : 0;
                const ctrPct = impressions > 0 ? (clicks / impressions) * 100 : 0;
                const cpm = impressions > 0 ? (spend / impressions) * 1000 : 0;

                await drive.appendToSheet(sheet_id, `${monthTab}!A1`, [
                    getNowWib(), row.campaign_id, row.campaign_name, reach, frequency.toFixed(2), impressions, clicks,
                    ctrPct.toFixed(2), formatCurrency(cpm), formatCurrency(spend),
                    conv, formatCurrency(cpa), 'N/A', 'Normal', 'Auto-check', new Date().toISOString()
                ]);

                await run(
                    `INSERT INTO meta_ads_snapshots (client_id, platform, campaign_id, campaign_name, impressions, reach, clicks, spend, conversions, cpa, cpm, frequency)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [client_id, 'meta_ads', campaignId, campaignName, impressions, reach, clicks, spend, conv, cpa, cpm, frequency]
                );
                writtenCount++;
            }

            totalWrittenCampaigns += writtenCount;

            if (isSharedAccount && skippedCount > 0) {
                console.log(`[Meta-Patrol] ${nama}: ${writtenCount} campaigns written, ${skippedCount} skipped (belong to other client)`);
            }
        } catch (e) {
            console.error(`[Meta-Patrol] Error for ${client.nama}:`, e.message);
        }
    }

    resetMetaClientKeywordCache();

    // FIX-001: Skip notification if ALL clients have auth blocked or 0 campaigns written
    if (authBlockedCount > 0 && authBlockedCount === clients.length) {
        console.log(`[Meta-Patrol] All ${clients.length} clients auth blocked — skipping patrol complete notification.`);
        await jobCompleted('META', 'System', `All ${clients.length} clients auth blocked, patrol skipped.`);
        return;
    }

    if (totalWrittenCampaigns === 0) {
        console.log(`[Meta-Patrol] No campaigns written — skipping patrol complete notification.`);
        await jobCompleted('META', 'System', `Processed ${clients.length} clients, 0 campaigns written.`);
        return;
    }

    // Include blocked client info in notification if some clients were blocked
    const clientInfo = (authBlockedCount > 0)
        ? `${clients.length} clients (${authBlockedCount} blocked: ${anyBlockedClient})`
        : `${clients.length} clients`;

    await metaPatrolSuccess(clientInfo, totalWrittenCampaigns, 0).catch(() => {});
    await jobCompleted('META', 'System', `Processed ${clients.length} clients, ${totalWrittenCampaigns} campaigns written${authBlockedCount > 0 ? ` (${authBlockedCount} auth blocked)` : ''}`);
}

async function runMetaDailyReport() {
    console.log("[Meta-Daily] Running daily report...");
}

async function runMetaWeeklyInsight() {
    console.log("[Meta-Weekly] Running weekly insight...");
}

module.exports = { runMetaPatrol, runMetaDailyReport, runMetaWeeklyInsight, runMetaCampaignMappingAudit, resolveCampaignOwner, campaignBelongsToClient, learnCampaignMapping, runDataConsistencyValidator };

if (require.main === module) runMetaPatrol();
