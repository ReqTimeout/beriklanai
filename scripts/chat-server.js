const express = require('express');
const bodyParser = require('body-parser');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const rateLimit = require('express-rate-limit');
const { handleTerminalChat, getTerminalHistory, clearTerminalHistory } = require('./middleware/terminal-chat');
const { sendToBrain, getFromBrain, getBrainStatus, getConversationHistory } = require('./middleware/brain-bridge');
const crypto = require('crypto');
const https = require('https');
const dotenv = require('dotenv');
const sqlite3 = require('sqlite3').verbose();
const { exec, execFile } = require('child_process');
const { validateAndFormatRow } = require('./middleware/data-validator');
const { validateBody, schemas } = require('./middleware/validate-server');
const {
    findClientByAccessKey,
    createAccessToken,
    requireClientAuth,
} = require('./middleware/auth-check');
const { evaluateTaskSkillPolicy, resolveTaskByCronName } = require('./middleware/skill-policy');
const { logDecisionAudit } = require('./middleware/decision-audit');
const { pullLatestClientMetrics } = require('./metric-logger');
const { syncServiceSheets } = require('./service-sheets-sync');
const { emitSystemEvent } = require('./system-events');
const { attachWebSocket, broadcast, broadcastToChannel, getConnectionCount, getConnections, getChannelSubscriberCount } = require('./ws-server');
const {
    resolveCredential,
    getClientCredentials,
    getCredentialOverview,
    markCredentialUsed,
    markCredentialFailed,
    upsertCredential,
    toggleCredential,
    deleteCredential,
} = require('./middleware/credential-resolver');
const {
    parseCSV,
    parseJSON,
    parseXLSX,
    normalizeToSOP,
    ingestData,
    normalizeDateString,
} = require('./middleware/data-importer');
const {
    getCronStatusReport,
    logCronExecution,
} = require('./middleware/cron-watcher');
const {
    getClientDataStatus,
    getAllClientsDataStatus,
    recordDataImport,
    runClientAILearning,
    getAILearningStatus,
    getClientInsights,
    ensureAILearningTables,
    checkClientCompleteness,
} = require('./middleware/ai-learning-engine');
const { generateClientPDF } = require('./report-pdf-generator');
const { generateClientData } = require('./generate-client-data');
const { mountP2Routes } = require('./api-p2-routes');
const { mountBrainConfigRoutes } = require('./middleware/brain-config-routes');
const { sendEmail, isSmtpReady } = require('./middleware/mailer');
const nodemailer = require('nodemailer');
const {
    normalizeClientDomain,
    normalizeGoogleAdsCustomerId,
    normalizeGa4PropertyId,
    normalizeGscSiteUrl,
    normalizeMetaAdAccountId,
    resolveClientMemoryArtifacts,
} = require('./utils/client-awareness');
const { syncDomainMapping } = require('./sync-domain-mapping');
const { handleKeywordInput } = require('./keyword-input-handler');
const { importKeywordsFromSheet } = require('./google-sheets-keyword-importer');
const registerKeywordRoutes = require('./middleware/keyword-routes');
const registerOpenClawControllerRoutes = require('./middleware/openclaw-controller-routes');
const registerInvoicingRoutes = require('./middleware/invoicing-routes');
const registerTeamsRoutes = require('./middleware/teams-routes');
const registerTagsRoutes = require('./middleware/tags-routes');
const {
    GOOGLE_ADS_PLATFORM_SQL,
    buildLatestGoogleAdsCampaignDaySubquery,
    buildGoogleAdsTotalsQuery,
    buildGoogleAdsCampaignBreakdownQuery,
} = require('./utils/google-ads-aggregates');
const ragQueryEngine = require('./rag-query-engine');
const ragPatternLearner = require('./rag-pattern-learner');

// Load workspace env first, then optional root env overrides.
dotenv.config({ path: '/root/.openclaw/workspace/.env', override: true });
dotenv.config({ path: '/root/.env' });

const app = express();
const PORT = 3000;

// ========== P10.7 Global Error Handlers ==========
// Last-resort safety net. Log + record event, do NOT exit on transient errors.
function logFatalToDb(kind, err) {
    try {
        const msg = err && err.stack ? err.stack : String(err || 'unknown');
        const safeMsg = msg.slice(0, 1800).replace(/'/g, "''");
        dbRun(
            `INSERT INTO system_events (event_id, event_type, severity, source, summary, payload_json, detected_at, last_seen_at)
             VALUES (?, ?, 'critical', 'chat-server', ?, '{}', datetime('now'), datetime('now'))`,
            [`fatal_${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, `fatal_${kind}`, `Unhandled ${kind}: ${safeMsg}`]
        ).catch(() => null);
    } catch (_) { /* swallow — handler must never throw */ }
}

process.on('uncaughtException', (err, origin) => {
    console.error('[uncaughtException]', err && err.stack ? err.stack : err, '\n   at:', origin);
    logFatalToDb('uncaughtException', err);
    // Do NOT exit — keep serving unless it's a known fatal
});

process.on('unhandledRejection', (reason, promise) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[unhandledRejection]', err.stack || err);
    logFatalToDb('unhandledRejection', err);
});

process.on('warning', (warning) => {
    // Deprecation / experimental warnings — log but don't spam DB
    if (warning.name && /Deprecation|Experimental/.test(warning.name)) {
        console.warn('[process warning]', warning.name, '-', warning.message);
    }
});

// Express 4-arg error handler — must be the LAST middleware registered (4 params required)
app.use((err, req, res, next) => {
    console.error('[express error]', err && err.stack ? err.stack : err);
    if (res.headersSent) {
        return next(err);
    }
    const status = Number(err && err.status) || 500;
    const message = (err && err.message) || 'Internal server error';
    try {
        const eventId = `api_error_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        dbRun(
            `INSERT INTO system_events (event_id, event_type, severity, source, summary, payload_json, detected_at, last_seen_at)
             VALUES (?, 'api_error', ?, 'chat-server', ?, '{}', datetime('now'), datetime('now'))`,
            [eventId, status >= 500 ? 'error' : 'warning', `${req.method} ${req.originalUrl} -> ${status}: ${message.slice(0, 500)}`]
        ).catch(() => null);
    } catch (_) { /* ignore */ }
    res.status(status).json({ error: message });
});

const WORKSPACE = '/root/.openclaw/workspace';
const MEMORY_TIERING_ROOT = process.env.MEMORY_TIERING_ROOT || '/root/memory-tiering';
const BERIKLANOS_DIST = path.join(WORKSPACE, 'public', 'beriklanos', 'dist');
const BERIKLANOS_V2_DIST = path.join(WORKSPACE, 'public', 'beriklanos', 'dist');
const BERIKLANOS_BLOCKED_DIRS = new Set(['src', 'node_modules', 'dist', 'public']);
const BERIKLANOS_BLOCKED_FILES = new Set([
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    '.env',
    '.env.local',
    '.env.production',
    '.npmrc',
]);
const ACTION_TOKEN = process.env.DASHBOARD_API_TOKEN || 'dev-token-insecure';
const ADMIN_ACCESS_KEY = process.env.ADMIN_ACCESS_KEY;
const ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET;
if (!ADMIN_ACCESS_KEY || !ADMIN_TOKEN_SECRET) {
    console.error('FATAL: ADMIN_ACCESS_KEY and ADMIN_TOKEN_SECRET must be set in .env');
    process.exit(1);
}
const ADMIN_SKILL_TOGGLES_PATH = path.join(WORKSPACE, 'config', 'skill-toggles.json');
const ADMIN_CRON_STATE_PATH = path.join(WORKSPACE, 'config', 'admin-cron-state.json');
const FEEDBACK_FOLLOW_UP_STATUSES = new Set(['new', 'in_progress', 'resolved']);

function toPositiveInt(raw, fallback) {
    const parsed = Number.parseInt(String(raw || ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const API_RATE_LIMIT_WINDOW_MS = toPositiveInt(process.env.API_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
const API_RATE_LIMIT_MAX = toPositiveInt(process.env.API_RATE_LIMIT_MAX, 400);
const ADMIN_API_RATE_LIMIT_MAX = toPositiveInt(process.env.ADMIN_API_RATE_LIMIT_MAX, 1800);
const AUTH_RATE_LIMIT_MAX = toPositiveInt(process.env.AUTH_RATE_LIMIT_MAX, 30);
const TRUST_PROXY_HOPS = toPositiveInt(process.env.TRUST_PROXY_HOPS, 1);
const LEARNING_AUDIT_DELAY_MS = toPositiveInt(process.env.LEARNING_AUDIT_DELAY_MS, 2 * 60 * 1000);
const LEARNING_STUCK_THRESHOLD_MINUTES = toPositiveInt(process.env.LEARNING_STUCK_THRESHOLD_MINUTES, 25);
app.set('trust proxy', TRUST_PROXY_HOPS);

function rateLimitIdentity(req) {
    const adminToken = String(req.get('X-Admin-Token') || '').trim();
    if (adminToken) return `admin:${adminToken.slice(0, 24)}`;

    return `ip:${rateLimit.ipKeyGenerator(req)}`;
}

// ─── AI Command Queue: writes structured prompts to chat-inbox for OpenClaw AI ──
function queueAICommand(action, clientId, context) {
    try {
        const inboxPath = path.join(WORKSPACE, 'chat-inbox.json');
        let inbox = [];
        try { inbox = JSON.parse(fs.readFileSync(inboxPath, 'utf8') || '[]'); } catch (_) { inbox = []; }
        if (!Array.isArray(inbox)) inbox = [];
        inbox.push({
            timestamp: new Date().toISOString(),
            source: 'admin-panel',
            action,
            clientId: clientId || null,
            context: context || {},
            message: `[ADMIN-CMD] ${action}${clientId ? ` for client ${clientId}` : ''}: ${JSON.stringify(context || {}).slice(0, 300)}`,
        });
        fs.writeFileSync(inboxPath, JSON.stringify(inbox, null, 2));
        console.log(`[Admin→AI] Queued command: ${action} ${clientId || ''}`);
    } catch (e) {
        console.error(`[Admin→AI] Failed to queue command: ${e.message}`);
    }
}
const ALLOWED_TASKS = new Set([
    'seo',
    'ads',
    'meta-ads',
    'analytics',
    'analytics-daily',
    'analytics-weekly',
    'gsc',
    'backlink',
    'watchdog',
    'audit-integrity',
    'self-healing',
    'health-digest',
    'health-audit',
    'seo-competitor',
    'conversion-funnel',
    'landing-page-audit',
    'budget-pacing',
    'analytics-funnel',
    'ads-briefing-am',
    'ads-briefing-pm',
    'ads-daily-report',
    'ads-weekly-insight',
    'ads-backfill-daily-log',
    'meta-daily-report',
    'meta-weekly-insight',
    'meta-campaign-audit',
    'report-daily',
    'report-weekly',
    'report-monthly',
    'owner-brief-am',
    'owner-brief-pm',
    'daily-brief',
    'briefing-orchestrator',
    'briefing-orchestrator-am',
    'briefing-orchestrator-pm',
    'memory-indexer',
    'strategist-daily',
    'strategist-weekly',
    'strategist-monthly',
    'strategist-action-runner',
    'subagent-pool-manager',
    'conversion-verification',
    'data-freshness-check',
    'competitor-research',
    'playbook-generator',
    'csv-import-pipeline',
    'cns-watcher',
    'master-analysis',
    'portfolio-weekly-summary',
    'notification-dispatcher',
    'onboarding-backfill',
    'data-consistency-check',
    'strategy-log-sync',
    'service-sheets-sync',
    'reconciliation-daily',
    'queue-processor',
    'queue-escalation',
    'openclaw-controller',
    'ai-learning',
    'heartbeat-self-improving',
    'db-backup',
    'skill-experimentation',
    'skill-executive-narrative',
    'skill-portfolio-strategy',
    'skill-compliance-audit',
    'skill-worker-wire-audit',
    'division-scorecard-daily',
    'outbound-prospect-research',
    'outbound-email-sender',
    'outbound-form-submitter',
    'outbound-social-search',
    'outbound-dm-sender',
    'outbound-engagement',
    'outbound-content-learner',
    'outbound-weekly-report',
    'outbound:prospect-research',
    'outbound:email-send',
    'outbound:form-submit',
    'outbound:social-search',
    'outbound:dm-send',
    'outbound:engagement',
    'outbound:weekly-report',
    'dashboard',
    'keyword-intelligence',
    'zero-cpc-keyword-miner'
]);
const db = new sqlite3.Database(`${WORKSPACE}/agency.db`);
// Wait up to 5s for write lock instead of throwing SQLITE_BUSY immediately
// (root cause of recurring cns-watcher/gsc/queue-processor SQLITE_BUSY errors
// during peak concurrent cron windows like 10:00, 12:00, 13:00).
db.configure('busyTimeout', 5000);
const WORKER_TASK_MAP = {
    'Ads-Patrol': 'ads',
    'SEO-Writer': 'seo',
    'Backlink-Processor': 'backlink',
    'GSC-Indexer': 'gsc',
    'Analytics-Funnel': 'analytics-funnel',
    'Dashboard-Generator': 'dashboard',
    'CNS-Watcher': 'cns-watcher',
    'Landing-Page-Audit': 'landing-page-audit',
    'Conversion-Funnel-Optimizer': 'conversion-funnel',
    'Tracking-Setup': 'tracking-setup',
    'Keyword-Optimizer': 'keyword-optimization',
    'Budget-Optimizer': 'budget-optimization',
    'Creative-Tester': 'creative-testing',
    // Outbound pipeline workers
    'Outbound-Orchestrator': 'outbound-orchestrator',
    'Prospect-Research': 'outbound-prospect-research',
    'Maps-Scraper': 'outbound-maps-scraper',
    'Web-Enricher': 'outbound-web-enricher',
    'Social-Extractor': 'outbound-social-extractor',
    'Prospect-Scorer': 'outbound-prospect-scorer',
    'Email-Sender-PDF': 'outbound-email-sender-pdf',
    'Daily-Reporter': 'outbound-daily-reporter',
};
const WORKER_CRON_MAP = {
    'Ads-Patrol': 'ads-monitor',
    'SEO-Writer': 'seo-writer',
    'Backlink-Processor': 'backlink-processor',
    'GSC-Indexer': 'gsc-indexer',
    'Analytics-Funnel': 'analytics-funnel',
    'Dashboard-Generator': 'dashboard-gen',
    'CNS-Watcher': 'cns-watcher',
    // Outbound pipeline crons
    'Outbound-Orchestrator': 'outbound-orchestrator',
    'Prospect-Research': 'outbound-prospect-research',
    'Maps-Scraper': 'outbound-maps-scraper',
    'Web-Enricher': 'outbound-web-enricher',
    'Social-Extractor': 'outbound-social-extractor',
    'Prospect-Scorer': 'outbound-prospect-scorer',
    'Email-Sender-PDF': 'outbound-email-sender-pdf',
    'Daily-Reporter': 'outbound-daily-reporter',
};

const ADMIN_CRON_JOBS = [
    { id: 1, name: 'Ads-Patrol', schedule: '*/30 * * * *', script: 'scripts/ads-monitor.js' },
    { id: 2, name: 'Meta-Patrol', schedule: '5,35 * * * *', script: 'scripts/meta-ads-monitor.js' },
    { id: 3, name: 'SEO-Writer', schedule: '0 */2 * * *', script: 'scripts/seo_writer.js' },
    { id: 4, name: 'GSC-Indexer', schedule: '0 */2 * * *', script: 'scripts/gsc-submission.js' },
    { id: 5, name: 'Backlink-Proc', schedule: '0 */6 * * *', script: 'scripts/backlink-processor.js' },
    { id: 6, name: 'Analytics-Worker', schedule: '0 */6 * * *', script: 'scripts/analytics-worker.js' },
    { id: 7, name: 'Metric-Sheet-Sync', schedule: '15,45 * * * *', script: 'scripts/metric-logger.js' },
    { id: 8, name: 'Deep-AI-Analyst', schedule: '30 6 * * *', script: 'scripts/generate-deep-insights.js' },
    { id: 9, name: 'Dashboard-Gen', schedule: '*/10 * * * *', script: 'scripts/run-dashboard.js' },
    // Outbound pipeline crons (WIB = UTC+7; server CEST = UTC+2; offset -5h)
    { id: 10, name: 'Outbound-Orchestrator', schedule: '0 23 * * *', script: 'scripts/outbound/orchestrator.js', group: 'outbound' },
    { id: 11, name: 'Prospect-Research',    schedule: '0 0 * * *',  script: 'scripts/outbound/prospect-research.js', group: 'outbound' },
    { id: 12, name: 'Maps-Scraper',         schedule: '0 1 * * *',  script: 'scripts/outbound/google-maps-scraper.js', group: 'outbound' },
    { id: 13, name: 'Web-Enricher',         schedule: '0 2 * * *',  script: 'scripts/outbound/website-contact-extractor.js', group: 'outbound' },
    { id: 14, name: 'Social-Extractor',     schedule: '0 3 * * *',  script: 'scripts/outbound/social-handle-extract.js', group: 'outbound' },
    { id: 15, name: 'Prospect-Scorer',      schedule: '0 4 * * *',  script: 'scripts/outbound/prospect-score.js', group: 'outbound' },
    { id: 16, name: 'Email-Sender-PDF',     schedule: '0 7 * * *',  script: 'scripts/outbound/email-sender-with-pdf.js', group: 'outbound' },
    { id: 17, name: 'Daily-Reporter',       schedule: '0 10 * * *', script: 'scripts/outbound/daily-report.js', group: 'outbound' },
];

app.use((req, res, next) => {
    // Allow specific dev origins to send credentials (cookie auth).
    // The admin frontend runs on :3001 (and prod on the admin subdomain).
    const allowedOrigins = [
        'http://localhost:3001',
        'http://127.0.0.1:3001',
        'http://localhost:3000',
    ];
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-OpenClaw-Token,X-Admin-Token,X-Access-Token');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    next();
});

app.use(bodyParser.json({ limit: '25mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '25mb' }));

// ─── PHASE 2: global request-id + latency middleware ──────────────────
// Mounted right after body parsers, BEFORE any route. Tags every request
// with `req.id` (UUID v4) and records response time into the in-memory
// metrics store. See backend/shared/middleware/*.
try {
    const sharedMw = require('../backend/shared/middleware');
    app.use(sharedMw.requestIdMiddleware);
    app.use(sharedMw.latencyMiddleware);
    console.log('[observability-mw] Global request-id + latency mounted (Phase 2 slice 1)');
} catch (mErr) {
    console.error('[observability-mw] FAILED to mount global middleware:', mErr.message);
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 },
});
app.use('/clients', requireClientAuth);
app.use('/data', requireClientAuth);

function readCookie(req, key) {
    const cookieHeader = String(req.headers.cookie || '');
    if (!cookieHeader) return '';
    const cookie = cookieHeader.split(';').map((item) => item.trim()).find((item) => item.startsWith(`${key}=`));
    return cookie ? decodeURIComponent(cookie.slice(key.length + 1)) : '';
}

function base64UrlEncode(value) {
    return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(value) {
    const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    const padding = normalized.length % 4;
    const padded = padding ? normalized + '='.repeat(4 - padding) : normalized;
    return Buffer.from(padded, 'base64').toString('utf8');
}

function signAdminPayload(encodedPayload) {
    return crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(encodedPayload).digest('hex');
}

function createAdminToken() {
    const now = Math.floor(Date.now() / 1000);
    const payload = { role: 'admin', iat: now, exp: now + 60 * 60 * 12 };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    return `${encoded}.${signAdminPayload(encoded)}`;
}

function verifyAdminToken(token) {
    const raw = String(token || '');
    if (!raw.includes('.')) return null;
    const [encoded, signature] = raw.split('.');
    if (!encoded || !signature) return null;
    if (signAdminPayload(encoded) !== signature) return null;
    try {
        const payload = JSON.parse(base64UrlDecode(encoded));
        if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
        if (payload.role !== 'admin') return null;
        return payload;
    } catch {
        return null;
    }
}

function parseTrailingJson(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;

    try {
        return JSON.parse(text);
    } catch {}

    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (!line.startsWith('{') && !line.startsWith('[')) continue;
        try {
            return JSON.parse(line);
        } catch {}
    }

    return null;
}

function requireAdminAuth(req, res, next) {
    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    if (!verifyAdminToken(token)) {
        res.status(401).json({ error: 'Admin authentication required.' });
        return;
    }
    next();
}

function readSkillToggles() {
    try {
        const raw = fs.readFileSync(ADMIN_SKILL_TOGGLES_PATH, 'utf8');
        const parsed = JSON.parse(raw || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function writeSkillToggles(payload) {
    fs.mkdirSync(path.dirname(ADMIN_SKILL_TOGGLES_PATH), { recursive: true });
    fs.writeFileSync(ADMIN_SKILL_TOGGLES_PATH, JSON.stringify(payload, null, 2));
}

function readAdminCronState() {
    try {
        const raw = fs.readFileSync(ADMIN_CRON_STATE_PATH, 'utf8');
        const parsed = JSON.parse(raw || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function writeAdminCronState(payload) {
    fs.mkdirSync(path.dirname(ADMIN_CRON_STATE_PATH), { recursive: true });
    fs.writeFileSync(ADMIN_CRON_STATE_PATH, JSON.stringify(payload, null, 2));
}

function hydrateAdminCronJobs() {
    const stateMap = readAdminCronState();
    return ADMIN_CRON_JOBS.map((job) => ({
        ...job,
        enabled: stateMap[job.name] !== false,
    }));
}

function runCommand(command, timeout = 15000) {
    return new Promise((resolve, reject) => {
        exec(command, { timeout }, (error, stdout, stderr) => {
            if (error) return reject(new Error(stderr || error.message));
            resolve(String(stdout || '').trim());
        });
    });
}

function runExecFile(command, args = [], options = {}) {
    return new Promise((resolve, reject) => {
        execFile(
            command,
            args,
            {
                cwd: options.cwd || WORKSPACE,
                env: { ...process.env, ...(options.env || {}) },
                timeout: options.timeout || 120000,
            },
            (error, stdout, stderr) => {
                if (error) {
                    return reject(new Error(String(stderr || stdout || error.message || 'Command failed').trim()));
                }
                resolve({
                    stdout: String(stdout || '').trim(),
                    stderr: String(stderr || '').trim(),
                });
            }
        );
    });
}

function parseJsonSafe(raw, fallback) {
    try {
        const parsed = JSON.parse(raw || '');
        return parsed;
    } catch {
        return fallback;
    }
}

function createAdsMetricSummary(clientId = '') {
    return {
        client_id: clientId,
        spend_30d: 0,
        google_spend_30d: 0,
        meta_spend_30d: 0,
        conv_30d: 0,
        google_conv_30d: 0,
        clicks_30d: 0,
        impressions_30d: 0,
        last_ads_sync: null,
        last_google_ads_sync: null,
    };
}

function buildAdsMetricSummaryMap({ googleRows = [], metaRows = [], syncRows = [] } = {}) {
    const map = new Map();

    function ensure(clientId) {
        const key = String(clientId || '').trim();
        if (!key) return null;
        if (!map.has(key)) {
            map.set(key, createAdsMetricSummary(key));
        }
        return map.get(key);
    }

    for (const row of googleRows || []) {
        const current = ensure(row.client_id);
        if (!current) continue;
        current.google_spend_30d = Number(row.spend || 0);
        current.google_conv_30d = Number(row.conversions || 0);
        current.spend_30d += Number(row.spend || 0);
        current.conv_30d += Number(row.conversions || 0);
        current.clicks_30d += Number(row.clicks || 0);
        current.impressions_30d += Number(row.impressions || 0);
    }

    for (const row of metaRows || []) {
        const current = ensure(row.client_id);
        if (!current) continue;
        current.meta_spend_30d = Number(row.spend || 0);
        current.spend_30d += Number(row.spend || 0);
        current.conv_30d += Number(row.conversions || 0);
        current.clicks_30d += Number(row.clicks || 0);
        current.impressions_30d += Number(row.impressions || 0);
    }

    for (const row of syncRows || []) {
        const current = ensure(row.client_id);
        if (!current) continue;
        current.last_ads_sync = row.last_ads_sync || null;
        current.last_google_ads_sync = row.last_google_ads_sync || null;
    }

    return map;
}

function normalizeFeedbackFollowUpStatus(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized) return '';
    if (normalized === 'baru' || normalized === 'new') return 'new';
    if (normalized === 'diproses' || normalized === 'in-progress' || normalized === 'in_progress' || normalized === 'progress') {
        return 'in_progress';
    }
    if (normalized === 'selesai' || normalized === 'resolved' || normalized === 'done') return 'resolved';
    return '';
}

function httpsJson(url, options = {}) {
    const {
        method = 'GET',
        headers = {},
        body = null,
        timeout = 10000,
    } = options;
    return new Promise((resolve, reject) => {
        const req = https.request(url, { method, headers, timeout }, (res) => {
            let data = '';
            res.on('data', (chunk) => {
                data += chunk;
            });
            res.on('end', () => {
                const parsed = parseJsonSafe(data, null);
                if (res.statusCode >= 400) {
                    const msg = parsed?.error?.message || parsed?.error || data || `HTTP ${res.statusCode}`;
                    return reject(new Error(String(msg).slice(0, 300)));
                }
                if (parsed === null) return reject(new Error('Invalid JSON response'));
                resolve(parsed);
            });
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('request timeout')));
        if (body) req.write(body);
        req.end();
    });
}

function parseServices(raw) {
    try {
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function slugify(input) {
    return String(input || '')
        .toLowerCase()
        .replace(/https?:\/\//g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'client';
}

function resolveWorkspacePath(rawPath, fallbackRelative) {
    const normalizedRaw = String(rawPath || '').trim();
    if (normalizedRaw) {
        const resolvedRaw = path.isAbsolute(normalizedRaw)
            ? normalizedRaw
            : path.join(WORKSPACE, normalizedRaw.replace(/^\/+/, ''));
        if (safePathExists(resolvedRaw)) return resolvedRaw;
    }
    return path.join(WORKSPACE, String(fallbackRelative || '').replace(/^\/+/, ''));
}

function normalizeClientIntegrationValue(fieldName, rawValue) {
    if (rawValue === undefined) return undefined;
    const value = rawValue === null ? '' : String(rawValue).trim();
    if (!value) return null;

    if (fieldName === 'ga4_property_id') return normalizeGa4PropertyId(value);
    if (fieldName === 'gsc_site_url') return normalizeGscSiteUrl(value);
    if (fieldName === 'google_ads_customer_id') return normalizeGoogleAdsCustomerId(value);
    if (fieldName === 'meta_ad_account_id') return normalizeMetaAdAccountId(value);

    return value.slice(0, 500);
}

function safePathExists(targetPath) {
    try {
        return fs.existsSync(targetPath);
    } catch {
        return false;
    }
}

function safePathModifiedAt(targetPath) {
    try {
        const stat = fs.statSync(targetPath);
        const ms = Number(stat?.mtimeMs || 0);
        return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
    } catch {
        return null;
    }
}

function countFilesRecursive(rootDir, maxDepth = 3, maxFiles = 400) {
    if (!safePathExists(rootDir)) return 0;

    let count = 0;
    const queue = [{ dir: rootDir, depth: 0 }];

    while (queue.length > 0 && count < maxFiles) {
        const current = queue.shift();
        if (!current) break;

        let entries = [];
        try {
            entries = fs.readdirSync(current.dir, { withFileTypes: true });
        } catch {
            continue;
        }

        for (const entry of entries) {
            if (entry.isFile()) {
                count += 1;
                if (count >= maxFiles) break;
                continue;
            }
            if (entry.isDirectory() && current.depth < maxDepth) {
                queue.push({ dir: path.join(current.dir, entry.name), depth: current.depth + 1 });
            }
        }
    }

    return count;
}

function parseTimestampMs(raw) {
    if (!raw) return null;
    const parsed = Date.parse(String(raw));
    return Number.isFinite(parsed) ? parsed : null;
}

function newestTimestamp(values = []) {
    let latestRaw = null;
    let latestMs = null;

    for (const value of values) {
        const ms = parseTimestampMs(value);
        if (ms === null) continue;
        if (latestMs === null || ms > latestMs) {
            latestMs = ms;
            latestRaw = value;
        }
    }

    return latestRaw;
}

function isFreshWithinHours(rawTimestamp, maxAgeHours) {
    const ms = parseTimestampMs(rawTimestamp);
    if (ms === null) return false;
    const ageHours = (Date.now() - ms) / (1000 * 60 * 60);
    return ageHours <= maxAgeHours;
}

function normalizeLearningAuditStatus(value) {
    const key = String(value || '').trim().toUpperCase();
    if (key === 'OK') return 'OK';
    if (key === 'PENDING') return 'PENDING';
    if (key === 'INCOMPLETE') return 'INCOMPLETE';
    if (key === 'ERROR') return 'ERROR';
    if (key === 'STUCK') return 'STUCK';
    return 'INCOMPLETE';
}

function learningAuditSeverity(status) {
    const normalized = normalizeLearningAuditStatus(status);
    if (normalized === 'ERROR') return 'critical';
    if (normalized === 'STUCK') return 'high';
    if (normalized === 'INCOMPLETE' || normalized === 'PENDING') return 'warning';
    return 'info';
}

function learningAuditNeedsAlert(status, explicitAlert) {
    if (explicitAlert === true) return true;
    if (explicitAlert === false) return false;
    const normalized = normalizeLearningAuditStatus(status);
    return normalized === 'ERROR' || normalized === 'INCOMPLETE' || normalized === 'STUCK' || normalized === 'PENDING';
}

function defaultNextStep(source) {
    const normalized = String(source || '').toLowerCase();
    if (normalized.includes('import') || normalized.includes('sync')) {
        return 'import -> learning ulang -> approve strategi -> tracking outcome';
    }
    return 'learning ulang -> approve strategi -> tracking outcome';
}

async function resolveClientRagAuditFilePath(clientId) {
    const client = await dbGet('SELECT client_id, nama, domain, memory_path, rag_path FROM clients WHERE client_id = ?', [clientId]);
    if (!client) return null;

    const ragDir = resolveClientMemoryArtifacts(client).ragDir;

    try {
        fs.mkdirSync(ragDir, { recursive: true });
    } catch {
        return null;
    }

    return path.join(ragDir, 'learning_audit.md');
}

async function appendClientLearningAuditRagLog(entry) {
    try {
        const clientId = String(entry?.clientId || '').trim();
        if (!clientId) return;

        const logPath = await resolveClientRagAuditFilePath(clientId);
        if (!logPath) return;

        const stamp = new Date().toISOString();
        const status = normalizeLearningAuditStatus(entry?.status || 'INCOMPLETE');
        const eventType = String(entry?.eventType || 'learning-audit').trim();
        const source = String(entry?.source || 'unknown').trim();
        const sourceRef = String(entry?.sourceRef || '').trim();
        const detail = String(entry?.detail || '').trim();
        const nextStep = String(entry?.nextStep || '').trim();
        const learningStatus = String(entry?.learningStatus || '').trim();
        const learningJobId = entry?.learningJobId ? String(entry.learningJobId) : '';

        const lines = [
            `## ${stamp} [${status}] ${eventType}`,
            `- source: ${source}`,
            sourceRef ? `- source_ref: ${sourceRef}` : '',
            learningStatus ? `- learning_status: ${learningStatus}` : '',
            learningJobId ? `- learning_job_id: ${learningJobId}` : '',
            detail ? `- detail: ${detail}` : '',
            nextStep ? `- next_step: ${nextStep}` : '',
            '',
        ].filter(Boolean);

        fs.appendFileSync(logPath, `${lines.join('\n')}\n`, 'utf8');
    } catch (error) {
        console.warn('[learning-audit] failed to append rag log:', error.message);
    }
}

async function recordLearningAuditEntry(input = {}) {
    const clientId = String(input.clientId || '').trim();
    if (!clientId) return null;

    const source = String(input.source || 'import-data').trim() || 'import-data';
    const sourceRef = String(input.sourceRef || '').trim() || null;
    const eventType = String(input.eventType || 'learning_pipeline').trim() || 'learning_pipeline';
    const status = normalizeLearningAuditStatus(input.status || 'INCOMPLETE');
    const severity = String(input.severity || learningAuditSeverity(status)).trim().toLowerCase();
    const detail = String(input.detail || '').trim() || null;
    const nextStep = String(input.nextStep || defaultNextStep(source)).trim() || null;
    const importRows = Number(input.importRows || 0);
    const sheetUpdated = input.sheetUpdated === null || input.sheetUpdated === undefined
        ? null
        : (Boolean(input.sheetUpdated) ? 1 : 0);
    const learningJobId = input.learningJobId ? Number(input.learningJobId) : null;
    const learningStatus = input.learningStatus ? String(input.learningStatus).trim() : null;
    const metaJson = input.meta && typeof input.meta === 'object'
        ? JSON.stringify(input.meta)
        : null;

    const inserted = await dbRun(
        `INSERT INTO client_learning_audit_log
         (client_id, source, source_ref, event_type, status, severity, detail,
          next_step, import_rows, sheet_updated, learning_job_id, learning_status, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        [
            clientId,
            source,
            sourceRef,
            eventType,
            status,
            severity,
            detail,
            nextStep,
            Number.isFinite(importRows) ? importRows : 0,
            sheetUpdated,
            learningJobId,
            learningStatus,
            metaJson,
        ],
    );

    await appendClientLearningAuditRagLog({
        clientId,
        source,
        sourceRef,
        eventType,
        status,
        detail,
        nextStep,
        learningStatus,
        learningJobId,
    });

    if (learningAuditNeedsAlert(status, input.alert)) {
        const summary = detail
            ? `Learning audit ${status}: ${detail}`
            : `Learning audit ${status} for ${clientId}`;
        await emitSystemEvent({
            clientId,
            eventType: String(input.alertEventType || 'learning_pipeline_audit'),
            source: String(input.alertSource || 'learning-audit'),
            severity,
            summary,
            dedupeKey: `learning-audit:${inserted?.lastID || Date.now()}`,
            cooldownMinutes: 0,
            payload: {
                summary,
                status,
                source,
                sourceRef,
                eventType,
                learningStatus,
                learningJobId,
                nextStep,
            },
        }).catch((err) => {
            console.warn('[learning-audit] emit event failed:', err.message);
        });
    }

    return {
        id: inserted?.lastID || null,
        status,
        severity,
    };
}

async function runLearningFollowUpAudit(input = {}) {
    const clientId = String(input.clientId || '').trim();
    if (!clientId) return;

    const source = String(input.source || 'import-data').trim() || 'import-data';
    const sourceRef = String(input.sourceRef || '').trim() || null;
    const requestedAtIso = String(input.requestedAt || new Date().toISOString());
    const requestedAtMs = parseTimestampMs(requestedAtIso) || Date.now();
    const preferredJobId = input.learningJobId ? Number(input.learningJobId) : null;

    try {
        const jobs = await dbAll(
            `SELECT id, status, progress, current_step, error, triggered_by,
                    started_at, completed_at, created_at
             FROM ai_learning_jobs
             WHERE client_id = ?
             ORDER BY datetime(created_at) DESC
             LIMIT 20`,
            [clientId],
        );

        const relevant = jobs.filter((job) => {
            if (preferredJobId && Number(job.id || 0) === preferredJobId) return true;
            const refMs = parseTimestampMs(job.created_at || job.started_at || job.completed_at);
            if (refMs === null) return false;
            return refMs >= requestedAtMs - (5 * 60 * 1000);
        });

        if (!relevant.length) {
            await recordLearningAuditEntry({
                clientId,
                source,
                sourceRef,
                eventType: 'learning_record_missing_after_import',
                status: 'ERROR',
                detail: 'Tidak ada record learning setelah event import/sync. Status ERROR/INCOMPLETE.',
                nextStep: defaultNextStep(source),
                alert: true,
                alertEventType: 'learning_record_missing',
            });
            return;
        }

        const latest = preferredJobId
            ? relevant.find((row) => Number(row.id || 0) === preferredJobId) || relevant[0]
            : relevant[0];

        const learningStatus = String(latest.status || '').toLowerCase();
        const startedMs = parseTimestampMs(latest.started_at || latest.created_at);
        const ageMinutes = startedMs ? Math.max(0, Math.round((Date.now() - startedMs) / (1000 * 60))) : 0;

        if (learningStatus === 'failed') {
            await recordLearningAuditEntry({
                clientId,
                source,
                sourceRef,
                eventType: 'learning_failed_after_import',
                status: 'ERROR',
                detail: String(latest.error || 'AI learning gagal setelah import/sync.').slice(0, 800),
                learningJobId: latest.id,
                learningStatus,
                nextStep: defaultNextStep(source),
                alert: true,
                alertEventType: 'learning_failed',
            });
            return;
        }

        if (learningStatus === 'pending' || learningStatus === 'running') {
            if (ageMinutes >= LEARNING_STUCK_THRESHOLD_MINUTES) {
                await recordLearningAuditEntry({
                    clientId,
                    source,
                    sourceRef,
                    eventType: 'learning_stuck_after_import',
                    status: 'STUCK',
                    detail: `Learning masih ${learningStatus} selama ${ageMinutes} menit (potensi stuck).`,
                    learningJobId: latest.id,
                    learningStatus,
                    nextStep: 'cek worker status -> cek ai_learning_jobs -> trigger ulang bila perlu',
                    alert: true,
                    alertEventType: 'learning_stuck',
                });
            }
            return;
        }

        if (learningStatus === 'completed') {
            const [strategyRow, insightRow] = await Promise.all([
                dbGet(
                    `SELECT COUNT(*) AS c, MAX(generated_at) AS last_generated_at
                     FROM client_strategies
                     WHERE client_id = ?
                       AND datetime(generated_at) >= datetime(?, '-20 minutes')`,
                    [clientId, requestedAtIso],
                ).catch(() => ({ c: 0, last_generated_at: null })),
                dbGet(
                    `SELECT COUNT(*) AS c, MAX(updated_at) AS last_updated_at
                     FROM client_deep_insights
                     WHERE client_id = ?
                       AND datetime(updated_at) >= datetime(?, '-20 minutes')`,
                    [clientId, requestedAtIso],
                ).catch(() => ({ c: 0, last_updated_at: null })),
            ]);

            const strategyCount = Number(strategyRow?.c || 0);
            const insightCount = Number(insightRow?.c || 0);
            if (strategyCount === 0 && insightCount === 0) {
                await recordLearningAuditEntry({
                    clientId,
                    source,
                    sourceRef,
                    eventType: 'compose_missing_after_learning',
                    status: 'INCOMPLETE',
                    detail: 'Learning selesai tetapi compose strategy/insight belum tercatat.',
                    learningJobId: latest.id,
                    learningStatus,
                    nextStep: 'trigger compose strategy snapshot lalu review approval queue',
                    alert: true,
                    alertEventType: 'compose_missing_after_learning',
                });
            } else {
                await recordLearningAuditEntry({
                    clientId,
                    source,
                    sourceRef,
                    eventType: 'learning_completed_after_import',
                    status: 'OK',
                    detail: `Learning selesai, strategy=${strategyCount}, insight=${insightCount}.`,
                    learningJobId: latest.id,
                    learningStatus,
                    alert: false,
                });
            }
            return;
        }

        await recordLearningAuditEntry({
            clientId,
            source,
            sourceRef,
            eventType: 'learning_incomplete_after_import',
            status: 'INCOMPLETE',
            detail: `Status learning tidak dikenali: ${learningStatus || '-'}`,
            learningJobId: latest.id,
            learningStatus,
            nextStep: defaultNextStep(source),
            alert: true,
            alertEventType: 'learning_incomplete',
        });
    } catch (error) {
        await recordLearningAuditEntry({
            clientId,
            source,
            sourceRef,
            eventType: 'learning_audit_runtime_error',
            status: 'ERROR',
            detail: `Audit follow-up gagal: ${String(error.message || error).slice(0, 800)}`,
            nextStep: 'cek worker supervision dan jalankan audit ulang',
            alert: true,
            alertEventType: 'learning_audit_runtime_error',
        });
    }
}

function scheduleLearningFollowUpAudit(input = {}) {
    const delayMs = Math.max(10000, Number(input.delayMs || LEARNING_AUDIT_DELAY_MS));
    setTimeout(() => {
        runLearningFollowUpAudit(input).catch((error) => {
            console.warn('[learning-audit] follow-up failed:', error.message);
        });
    }, delayMs);
}

async function triggerLearningPipelineAfterDataEvent(input = {}) {
    const clientId = String(input.clientId || '').trim();
    if (!clientId) return { status: 'skipped', reason: 'missing-client-id' };

    const source = String(input.source || 'import-data').trim() || 'import-data';
    const sourceRef = String(input.sourceRef || '').trim() || `${source}:${Date.now()}`;
    const triggeredBy = String(input.triggeredBy || 'post-import').trim() || 'post-import';
    const requestedAt = new Date().toISOString();
    const importRows = Number(input.importRows || 0);
    const sheetUpdated = input.sheetUpdated;
    const baseDetail = String(input.detail || '').trim();

    await recordLearningAuditEntry({
        clientId,
        source,
        sourceRef,
        eventType: 'learning_retrigger_requested',
        status: 'PENDING',
        detail: baseDetail || 'Event data terdeteksi. Learning ulang wajib dipicu.',
        nextStep: defaultNextStep(source),
        importRows,
        sheetUpdated,
        alert: true,
        alertEventType: 'learning_retrigger_required',
    });

    let learningResult;
    try {
        learningResult = await runClientAILearning(clientId, triggeredBy);
    } catch (error) {
        await recordLearningAuditEntry({
            clientId,
            source,
            sourceRef,
            eventType: 'learning_trigger_error',
            status: 'ERROR',
            detail: `Trigger learning gagal: ${String(error.message || error).slice(0, 800)}`,
            importRows,
            sheetUpdated,
            nextStep: defaultNextStep(source),
            alert: true,
            alertEventType: 'learning_trigger_error',
        });
        return { status: 'error', error: error.message };
    }

    const resultStatus = String(learningResult?.status || '').toLowerCase();
    const learningJobId = learningResult?.jobId ? Number(learningResult.jobId) : null;

    if (resultStatus === 'started' || resultStatus === 'already_running') {
        await recordLearningAuditEntry({
            clientId,
            source,
            sourceRef,
            eventType: 'learning_triggered',
            status: 'OK',
            detail: resultStatus === 'started'
                ? 'Learning job baru berhasil dibuat setelah event data.'
                : 'Learning sudah berjalan, event data ditautkan ke job aktif.',
            importRows,
            sheetUpdated,
            learningJobId,
            learningStatus: resultStatus,
            alert: false,
        });

        scheduleLearningFollowUpAudit({
            clientId,
            source,
            sourceRef,
            requestedAt,
            learningJobId,
        });
        return learningResult;
    }

    if (resultStatus === 'blocked') {
        const warnings = Array.isArray(learningResult?.completeness?.warnings)
            ? learningResult.completeness.warnings.map((item) => String(item)).slice(0, 4)
            : [];
        const hasCritical = warnings.some((item) => item.startsWith('❌'));
        await recordLearningAuditEntry({
            clientId,
            source,
            sourceRef,
            eventType: 'learning_blocked_after_import',
            status: 'INCOMPLETE',
            severity: hasCritical ? 'critical' : 'warning',
            detail: `Learning diblokir: ${String(learningResult?.reason || 'konfigurasi belum lengkap')}`,
            importRows,
            sheetUpdated,
            learningJobId,
            learningStatus: resultStatus,
            nextStep: defaultNextStep(source),
            meta: { completenessWarnings: warnings },
            alert: true,
            alertEventType: 'learning_blocked',
        });
        return learningResult;
    }

    await recordLearningAuditEntry({
        clientId,
        source,
        sourceRef,
        eventType: 'learning_trigger_incomplete',
        status: 'INCOMPLETE',
        detail: `Trigger learning menghasilkan status tidak dikenal: ${resultStatus || '-'}`,
        importRows,
        sheetUpdated,
        learningJobId,
        learningStatus: resultStatus || null,
        nextStep: defaultNextStep(source),
        alert: true,
        alertEventType: 'learning_trigger_incomplete',
    });

    return learningResult;
}

function parseTaskChecklist(text) {
    const lines = String(text || '').split('\n');
    const tasks = [];
    for (const line of lines) {
        const match = line.match(/^\s*[-*]\s*\[(x|X|\s)\]\s+(.*)$/);
        if (!match) continue;
        tasks.push({
            title: match[2].trim(),
            done: match[1].toLowerCase() === 'x',
        });
    }
    return tasks;
}

function normalizeSkillToken(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function isBlockedBeriklanosPath(rawPath) {
    const segments = String(rawPath || '')
        .split('/')
        .map((segment) => segment.trim())
        .filter(Boolean);

    if (!segments.length) return false;
    const firstSegment = String(segments[0] || '').toLowerCase();
    const lastSegment = String(segments[segments.length - 1] || '').toLowerCase();

    if (BERIKLANOS_BLOCKED_DIRS.has(firstSegment)) return true;
    if (BERIKLANOS_BLOCKED_FILES.has(lastSegment)) return true;

    return segments.some((segment) => segment.startsWith('.'));
}

async function ensurePerformanceIndexes() {
    const statements = [
        `CREATE TABLE IF NOT EXISTS client_feedback_loop (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
            sentiment TEXT,
            category TEXT,
            message TEXT,
            source TEXT DEFAULT 'client-dashboard',
            created_at TEXT DEFAULT (datetime('now'))
        )`,
        `CREATE TABLE IF NOT EXISTS client_feedback_followups (
            feedback_id INTEGER PRIMARY KEY,
            status TEXT NOT NULL DEFAULT 'new',
            note TEXT,
            updated_by TEXT DEFAULT 'admin',
            updated_at TEXT DEFAULT (datetime('now')),
            resolved_at TEXT,
            FOREIGN KEY (feedback_id) REFERENCES client_feedback_loop(id)
        )`,
        `CREATE TABLE IF NOT EXISTS client_learning_audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            source TEXT NOT NULL,
            source_ref TEXT,
            event_type TEXT NOT NULL,
            status TEXT NOT NULL,
            severity TEXT NOT NULL DEFAULT 'info',
            detail TEXT,
            next_step TEXT,
            import_rows INTEGER DEFAULT 0,
            sheet_updated INTEGER,
            learning_job_id INTEGER,
            learning_status TEXT,
            meta_json TEXT,
            created_at TEXT DEFAULT (datetime('now'))
        )`,
        'CREATE INDEX IF NOT EXISTS idx_client_feedback_client_created ON client_feedback_loop (client_id, created_at)',
        'CREATE INDEX IF NOT EXISTS idx_client_feedback_followups_status_updated ON client_feedback_followups (status, updated_at)',
        'CREATE INDEX IF NOT EXISTS idx_learning_audit_client_created ON client_learning_audit_log (client_id, created_at)',
        'CREATE INDEX IF NOT EXISTS idx_learning_audit_status_created ON client_learning_audit_log (status, created_at)',
        'CREATE INDEX IF NOT EXISTS idx_ads_snapshots_client_timestamp ON ads_snapshots (client_id, timestamp)',
        'CREATE INDEX IF NOT EXISTS idx_keywords_client_status ON keywords (client_id, status)',
        'CREATE INDEX IF NOT EXISTS idx_keywords_client_gsc_check ON keywords (client_id, last_gsc_check)',
        'CREATE INDEX IF NOT EXISTS idx_sheet_audit_client_service_created ON sheet_write_audit (client_id, service, created_at)',
        'CREATE INDEX IF NOT EXISTS idx_clients_created_at ON clients (created_at)',
    ];

    for (const sql of statements) {
        await new Promise((resolve, reject) => {
            db.run(sql, (err) => {
                if (err && !String(err.message || '').includes('no such table')) reject(err);
                else resolve();
            });
        });
    }
}

app.get('/admin.html', (req, res) => {
    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    if (!verifyAdminToken(token)) {
        res.redirect(302, '/beriklanos/login');
        return;
    }
    res.redirect(302, '/beriklanos/dashboard');
});

app.get('/admin-login.html', (_req, res) => {
    res.redirect(302, '/beriklanos/login');
});

// Redirect /login to /beriklanos/login
app.get('/login', (_req, res) => {
    res.redirect(302, '/beriklanos/login');
});

const LEGACY_ADMIN_PAGE_ROUTE_MAP = Object.freeze({
    dashboard: '/beriklanos/dashboard',
    clients: '/beriklanos/clients',
    strategy: '/beriklanos/strategy',
    queues: '/beriklanos/queues',
    'exec-history': '/beriklanos/history',
    history: '/beriklanos/history',
    learning: '/beriklanos/learning',
    market: '/beriklanos/market',
    workers: '/beriklanos/workers',
    skills: '/beriklanos/skills',
    alerts: '/beriklanos/alerts',
    supervision: '/beriklanos/supervision',
    terminal: '/beriklanos/terminal',
    credentials: '/beriklanos/credentials',
    logs: '/beriklanos/logs',
    'client-feedback': '/beriklanos/client-feedback',
});

app.get('/admin/:page.html', (req, res, next) => {
    const page = String(req.params.page || '').toLowerCase();
    const target = LEGACY_ADMIN_PAGE_ROUTE_MAP[page];
    if (!target) {
        next();
        return;
    }

    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    if (!verifyAdminToken(token)) {
        res.redirect(302, '/beriklanos/login');
        return;
    }

    res.redirect(302, target);
});

app.get('/admin', (req, res) => {
    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    if (!verifyAdminToken(token)) {
        res.redirect(302, '/beriklanos/login');
        return;
    }
    res.redirect(302, '/beriklanos/dashboard');
});

app.get('/', (_req, res) => {
    res.redirect(302, '/admin/dashboard.html');
});

app.get('/index.html', (_req, res) => {
    res.redirect(302, '/admin/dashboard.html');
});

// Cockpit guard must be before express.static
app.get('/cockpit.html', (req, res) => {
    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    if (!verifyAdminToken(token)) {
        res.redirect(302, '/admin-login.html?next=cockpit');
        return;
    }
    try {
        const html = fs.readFileSync('/root/.openclaw/workspace/public/cockpit.html', 'utf8');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    } catch (e) {
        res.status(500).send('Cockpit not available: ' + e.message);
    }
});

// Auth guard for admin SPA pages
app.use('/admin', (req, res, next) => {
    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    if (!verifyAdminToken(token)) {
        res.redirect(302, '/admin-login.html');
        return;
    }
    next();
});

// Serve beriklanos static assets (assets folder)
app.use('/assets', express.static(path.join(BERIKLANOS_V2_DIST, 'assets')));

// Also serve from /beriklanos/assets for backward compatibility
app.use('/beriklanos/assets', express.static(path.join(BERIKLANOS_V2_DIST, 'assets')));

// Serve beriklanos Next.js static files from chunks folder
// Map /beriklanos/_next/static/chunks/* -> beriklanos-dist/_next/static/chunks/*
app.use('/beriklanos/_next/static/chunks', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/chunks')));

// Serve beriklanos Next.js static files from media folder (fonts)
app.use('/beriklanos/_next/static/media', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/media')));

// Serve beriklanos Next.js static files - theme/compiled CSS from chunks folder
app.use('/beriklanos/_next/static/css', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/chunks')));

// Direct Turbopack paths - chunks and media at root level
app.use('/beriklanos/chunks', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/chunks')));
app.use('/beriklanos/media', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/media')));

// Serve beriklanos Next.js page segments (for client-side hydration)
app.use('/beriklanos/_next', express.static(path.join(BERIKLANOS_V2_DIST, '_next')));

// FIXED: RSC files (e.g. __next._tree.txt) live in {space}/, not _next/{space}/
// Supports both single-segment (/beriklanos/market/__next._tree.txt)
// and multi-segment (/beriklanos/divisions/briefing/__next._tree.txt)
// by manually parsing the URL up to __next.
app.use('/beriklanos/', (req, res, next) => {
    const urlPath = req.path; // e.g. /divisions/briefing/__next._tree.txt
    const idx = urlPath.indexOf('/__next.');
    if (idx === -1) return next();
    const space = urlPath.substring(1, idx); // everything before /__next.  e.g. divisions/briefing
    const remainder = urlPath.substring(idx + 1); // __next._tree.txt
    if (!remainder.startsWith('__next.')) return next();
    const filePath = path.join(BERIKLANOS_V2_DIST, space, remainder);
    const fs = require('fs');
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'text/plain');
        return res.send(fs.readFileSync(filePath));
    }
    next();
});

// Root-level RSC handler for cross-app files (no /beriklanos prefix)
app.use('/', (req, res, next) => {
    const urlPath = req.path;
    const idx = urlPath.indexOf('/__next.');
    if (idx === -1) return next();
    const space = urlPath.substring(1, idx);
    const remainder = urlPath.substring(idx + 1);
    if (!remainder.startsWith('__next.')) return next();
    const filePath = path.join(BERIKLANOS_V2_DIST, space, remainder);
    const fs = require('fs');
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'text/plain');
        return res.send(fs.readFileSync(filePath));
    }
    next();
});

// SPA handler for /beriklanos - check for pre-rendered HTML first, fallback to index.html
app.use('/beriklanos', (req, res, next) => {
     const reqPath = req.path;

     // Skip static files, _next routes, API routes, and paths with extensions
     if (reqPath.includes('.') || reqPath.startsWith('/_next') || reqPath.startsWith('/api')) {
          return next();
     }

     const fs = require('fs');

     // Try pre-rendered HTML file (e.g., /dashboard -> dashboard.html)
     if (reqPath === '/' || reqPath === '') {
          const indexPath = path.join(BERIKLANOS_V2_DIST, 'index.html');
          if (fs.existsSync(indexPath)) {
              res.setHeader('Content-Type', 'text/html');
              return res.send(fs.readFileSync(indexPath));
          }
     } else {
          // Remove trailing slash if present, then add .html
          const cleanPath = reqPath.endsWith('/') ? reqPath.slice(0, -1) : reqPath;
          const htmlPath = path.join(BERIKLANOS_V2_DIST, cleanPath + '.html');
          if (fs.existsSync(htmlPath)) {
              res.setHeader('Content-Type', 'text/html');
              return res.send(fs.readFileSync(htmlPath));
          }

          // Also try direct match (e.g., /clients -> /clients.html)
          const directHtmlPath = path.join(BERIKLANOS_V2_DIST, reqPath + '.html');
          if (fs.existsSync(directHtmlPath)) {
              res.setHeader('Content-Type', 'text/html');
              return res.send(fs.readFileSync(directHtmlPath));
          }

          // Also try directory index (e.g., /dashboard -> /dashboard/index.html)
          const dirIndexPath = path.join(BERIKLANOS_V2_DIST, reqPath, 'index.html');
          if (fs.existsSync(dirIndexPath)) {
              res.setHeader('Content-Type', 'text/html');
              return res.send(fs.readFileSync(dirIndexPath));
          }
     }

     // Fallback to index.html for SPA
     const indexPath = path.join(BERIKLANOS_V2_DIST, 'index.html');
     if (fs.existsSync(indexPath)) {
         res.setHeader('Content-Type', 'text/html');
         return res.send(fs.readFileSync(indexPath));
     }
     return res.status(404).send('Index not found');
});

// Root-level _next static mappings for Turbopack compatibility (also handles root /_next paths)
app.use('/_next/static/chunks', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/chunks')));
app.use('/_next/static/media', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/media')));
app.use('/_next/static/css', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/chunks')));
app.use('/_next/static', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static')));
app.use('/chunks', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/chunks')));
app.use('/media', express.static(path.join(BERIKLANOS_V2_DIST, '_next/static/media')));

// Root-level SPA fallback (catch-all)
app.use('/', (req, res, next) => {
    // Skip static assets and API routes
    if (req.path.includes('.') || req.path.startsWith('/_next') || req.path.startsWith('/api')) {
        return next();
    }
    const fs = require('fs');

    // Serve Next.js static export subdirectory index if it exists (e.g., /dashboard, /clients)
    const subIndexPath = path.join(BERIKLANOS_V2_DIST, req.path.replace(/^\//, ''), 'index.html');
    if (fs.existsSync(subIndexPath)) {
        res.setHeader('Content-Type', 'text/html');
        return res.send(fs.readFileSync(subIndexPath));
    }

    const indexPath = path.join(BERIKLANOS_V2_DIST, 'index.html');
    if (fs.existsSync(indexPath)) {
        res.setHeader('Content-Type', 'text/html');
        return res.send(fs.readFileSync(indexPath));
    }
    next();
});

// Legacy client static pages are retired. Route all old links to the new SPA path.
app.get('/clients/:slug.html', (req, res) => {
    const slug = String(req.params.slug || '').trim();
    if (!slug) {
        res.redirect(302, '/beriklanos/c/login');
        return;
    }
    res.redirect(301, `/beriklanos/clients/detail/${encodeURIComponent(slug)}`);
});

app.use(express.static('/root/.openclaw/workspace/public'));
app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
});

// Rate limiting — API protection
const apiLimiter = rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: API_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitIdentity,
    skip: (req) => String(req.path || '').startsWith('/admin/'),
    message: { error: 'Too many requests, try again later.' },
});
const adminApiLimiter = rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: ADMIN_API_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitIdentity,
    skip: (req) => String(req.path || '').startsWith('/auth/'),
    message: { error: 'Too many admin requests, slow down and retry shortly.' },
});
const authLimiter = rateLimit({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    max: AUTH_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitIdentity,
    message: { error: 'Too many auth attempts.' },
});
app.use('/api/admin/auth', authLimiter);
app.use('/api/admin', adminApiLimiter);
app.use('/api/', apiLimiter);

function authorizeAction(req, res, next) {
    const incoming = String(req.get('X-OpenClaw-Token') || '').trim();
    const adminToken = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    const hasActionToken = Boolean(ACTION_TOKEN && incoming && incoming === ACTION_TOKEN);
    const hasAdminSession = Boolean(verifyAdminToken(adminToken));

    if (!hasActionToken && !hasAdminSession) {
        res.status(401).json({ error: 'Unauthorized: admin session or valid X-OpenClaw-Token header required.' });
        return;
    }
    next();
}

function runDetached(command, callback) {
    exec(`cd ${WORKSPACE} && ${command}`, { timeout: 120000 }, callback);
}

function buildCronListCommand() {
    // Prefer local openclaw gateway (avoids OPENCLAW_GATEWAY_URL env var overriding CLI to remote)
    let localPort = 18789;
    let localToken = '';
    try {
        const cfg = JSON.parse(fs.readFileSync('/root/.openclaw/openclaw.json', 'utf8'));
        localPort = cfg?.gateway?.port || 18789;
        localToken = String(cfg?.gateway?.auth?.token || '').trim();
    } catch {}

    if (localToken) {
        const localUrl = `ws://localhost:${localPort}`;
        // Unset OPENCLAW_GATEWAY_URL from CLI's env so it uses explicit --url below
        const envPrefix = 'env -u OPENCLAW_GATEWAY_URL -u OPENCLAW_TOKEN -u OPENCLAW_ACCESS_TOKEN';
        return `${envPrefix} openclaw cron list --all --json --url ${JSON.stringify(localUrl)} --token ${JSON.stringify(localToken)}`;
    }

    // Remote fallback when local config is unavailable
    const remoteUrl = String(process.env.OPENCLAW_GATEWAY_URL || '').trim();
    const remoteToken = String(process.env.OPENCLAW_TOKEN || process.env.OPENCLAW_ACCESS_TOKEN || '').trim();
    if (remoteUrl && remoteToken) {
        return `openclaw cron list --all --json --url ${JSON.stringify(remoteUrl)} --token ${JSON.stringify(remoteToken)}`;
    }

    return 'openclaw cron list --all --json';
}

function resolveCronJobIdByName(name, callback) {
    const safeName = String(name || '').replace(/"/g, '\\"');
    const script = [
        'const fs = require("fs");',
        'const raw = fs.readFileSync(0, "utf8");',
        'const payload = JSON.parse(raw || "{}");',
        'const jobs = Array.isArray(payload) ? payload : (payload.jobs || []);',
        `const found = jobs.find((job) => job.name === "${safeName}");`,
        'if (found && found.id) process.stdout.write(String(found.id));'
    ].join(' ');
    runDetached(`(${buildCronListCommand()}) | node -e '${script}'`, (error, stdout) => {
        if (error) return callback(error);
        callback(null, String(stdout || '').trim());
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

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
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

app.get('/api/health/workers-status', requireAdminAuth, async (req, res) => {
    try {
        const workers = await dbAll(`
            SELECT worker_name, status, last_run, last_success, consecutive_failures, 
                   error_message, updated_at,
                   CAST((julianday('now') - julianday(updated_at)) * 24 * 60 AS INTEGER) as age_minutes
            FROM worker_status
            ORDER BY updated_at DESC
        `);
        res.status(200).json({ workers, timestamp: new Date().toISOString() });
    } catch (error) {
        res.status(500).json({ error: `Failed to fetch worker status: ${error.message}` });
    }
});

app.get('/api/health', (_req, res) => {
    res.json({
        status: 'ok',
        service: 'agency-os',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
    });
});

app.get('/api/health/ws-status', requireAdminAuth, (_req, res) => {
    res.json({ connections: getConnectionCount(), clients: getConnections(), ts: new Date().toISOString() });
});

app.get('/api/clients/:id/divisional-data', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) {
            res.status(400).json({ error: 'Missing client ID' });
            return;
        }

        // Fetch client base data
        const client = await dbGet('SELECT * FROM clients WHERE client_id = ?', [clientId]);
        if (!client) {
            res.status(404).json({ error: `Client not found: ${clientId}` });
            return;
        }

        // Fetch 7-day ads snapshots
        const adsData = await dbAll(`
            SELECT timestamp, spend, conversions, clicks, impressions 
            FROM ads_snapshots 
            WHERE client_id = ? AND timestamp >= datetime('now', '-7 days')
            ORDER BY timestamp DESC
        `, [clientId]);

        // Fetch recent SEO keywords
        const seoData = await dbAll(`
            SELECT keyword, status, url_target, volume, position, 
                   article_published_date, conversions, revenue
            FROM keywords 
            WHERE client_id = ? AND article_published_date IS NOT NULL
            ORDER BY article_published_date DESC
            LIMIT 20
        `, [clientId]);

        // Fetch backlink metrics
        const backlinkData = await dbGet(`
            SELECT COUNT(*) as total_urls, 
                   SUM(CASE WHEN indexed = 1 THEN 1 ELSE 0 END) as indexed_urls
            FROM backlinks 
            WHERE client_id = ?
        `, [clientId]);

        // Build response payload
        const payload = {
            client: {
                id: client.client_id,
                name: client.nama,
                domain: client.domain,
            },
            divisions: {
                ads: {
                    data: adsData,
                    summary: adsData.length > 0 ? {
                        spend7d: adsData.reduce((sum, row) => sum + (row.spend || 0), 0),
                        conversions7d: adsData.reduce((sum, row) => sum + (row.conversions || 0), 0),
                    } : { spend7d: 0, conversions7d: 0 }
                },
                seo: {
                    data: seoData,
                    summary: { publishedArticles: seoData.length }
                },
                backlink: {
                    data: backlinkData || {},
                    summary: backlinkData || { total_urls: 0, indexed_urls: 0 }
                }
            },
            generatedAt: new Date().toISOString()
        };

        res.status(200).json(payload);
    } catch (error) {
        res.status(500).json({ error: `Failed to fetch divisional data: ${error.message}` });
    }
});

app.get('/api/cron/jobs', requireAdminAuth, async (req, res) => {
    try {
        exec(`cd ${WORKSPACE} && ${buildCronListCommand()}`, { timeout: 10000 }, (error, stdout) => {
            if (error) {
                const jobs = hydrateAdminCronJobs().map((job) => ({
                    id: job.id,
                    name: job.name,
                    schedule: job.schedule,
                    enabled: job.enabled,
                    script: job.script,
                    source: 'admin-fallback',
                }));
                res.status(200).json({
                    jobs,
                    degraded: true,
                    reason: `openclaw_unavailable: ${error.message}`,
                    timestamp: new Date().toISOString(),
                });
                return;
            }
            try {
                const payload = parseTrailingJson(stdout || '') || {};
                const jobs = Array.isArray(payload) ? payload : (payload.jobs || []);
                res.status(200).json({ jobs, timestamp: new Date().toISOString() });
            } catch (parseErr) {
                res.status(500).json({ error: `Failed to parse cron list: ${parseErr.message}` });
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// P0-12 Schedules: rich payload joining cron + worker_status
app.get('/api/admin/schedules', requireAdminAuth, async (req, res) => {
    try {
        const workerStatusByName = new Map();
        try {
            const rows = await dbAll('SELECT worker_name, last_run, last_success, status, consecutive_failures, error_message FROM worker_status');
            for (const r of rows || []) workerStatusByName.set(r.worker_name, r);
        } catch (dbErr) {
            console.warn('[schedules] worker_status read failed:', dbErr.message);
        }

        const jobs = hydrateAdminCronJobs().map((job) => {
            const ws = workerStatusByName.get(job.name) || workerStatusByName.get(WORKER_CRON_MAP[job.name] || '') || null;
            return {
                id: job.id,
                name: job.name,
                schedule: job.schedule,
                script: job.script,
                group: job.group || 'core',
                enabled: job.enabled !== false,
                worker_status: ws ? {
                    last_run: ws.last_run,
                    last_success: ws.last_success,
                    status: ws.status,
                    consecutive_failures: ws.consecutive_failures || 0,
                    last_error: ws.error_message,
                } : null,
            };
        });

        const summary = {
            total: jobs.length,
            enabled: jobs.filter((j) => j.enabled).length,
            with_failures: jobs.filter((j) => (j.worker_status?.consecutive_failures || 0) > 0).length,
            never_run: jobs.filter((j) => !j.worker_status?.last_run).length,
        };

        res.status(200).json({ jobs, summary, timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// P0-13 Job History: parse agency-cron.log for [Executor] task events
const CRON_LOG_PATH = path.join(WORKSPACE, 'logs', 'agency-cron.log');
const JOB_HISTORY_CACHE = { jobs: null, fetchedAt: 0, ttlMs: 30_000 };

function parseCronLogForJobs(maxLines = 20000) {
    try {
        const text = fs.readFileSync(CRON_LOG_PATH, 'utf8');
        const lines = text.split(/\r?\n/);
        const slice = lines.slice(-maxLines);
        const starts = new Map(); // task -> [{ startedAt, index }]
        const completed = []; // { task, startedAt, completedAt, status }
        const failed = [];
        for (let i = 0; i < slice.length; i += 1) {
            const line = slice[i];
            const startMatch = line.match(/^\[Executor\] Starting task: (\S+) \(normalized=(\S+)\) at (\S+)/);
            if (startMatch) {
                const task = startMatch[2];
                const at = startMatch[3];
                if (!starts.has(task)) starts.set(task, []);
                starts.get(task).push({ at, index: i });
                continue;
            }
            const okMatch = line.match(/^\[Executor\] Task (\S+) completed successfully\.$/);
            if (okMatch) {
                const task = okMatch[1];
                const list = starts.get(task);
                const start = list && list.length ? list.shift() : null;
                completed.push({
                    task,
                    started_at: start ? start.at : null,
                    completed_at: null, // No timestamp in completion line, infer from next line if any
                    status: 'success',
                });
                continue;
            }
            const failMatch = line.match(/^\[Executor\] Task (\S+) (failed|error):\s*(.*)$/);
            if (failMatch) {
                const task = failMatch[1];
                const list = starts.get(task);
                const start = list && list.length ? list.shift() : null;
                failed.push({
                    task,
                    started_at: start ? start.at : null,
                    completed_at: null,
                    status: 'failed',
                    error: failMatch[3] || null,
                });
            }
        }
        // Reverse so newest is first
        completed.reverse();
        failed.reverse();
        const all = [...failed, ...completed].slice(0, 500);
        return all;
    } catch (err) {
        console.warn('[jobs] log parse failed:', err.message);
        return [];
    }
}

app.get('/api/admin/jobs', requireAdminAuth, async (req, res) => {
    try {
        const now = Date.now();
        if (!JOB_HISTORY_CACHE.jobs || (now - JOB_HISTORY_CACHE.fetchedAt) > JOB_HISTORY_CACHE.ttlMs) {
            JOB_HISTORY_CACHE.jobs = parseCronLogForJobs();
            JOB_HISTORY_CACHE.fetchedAt = now;
        }
        const jobs = JOB_HISTORY_CACHE.jobs;
        const taskFilter = String(req.query.task || '').toLowerCase();
        const statusFilter = String(req.query.status || '').toLowerCase();
        const limit = Math.min(parseInt(String(req.query.limit || '200'), 10) || 200, 500);
        let filtered = jobs;
        if (taskFilter) filtered = filtered.filter((j) => j.task.toLowerCase().includes(taskFilter));
        if (statusFilter === 'success' || statusFilter === 'failed') {
            filtered = filtered.filter((j) => j.status === statusFilter);
        }
        filtered = filtered.slice(0, limit);
        const summary = {
            total_in_cache: jobs.length,
            failed_24h: jobs.filter((j) => j.status === 'failed').length,
            success_24h: jobs.filter((j) => j.status === 'success').length,
            unique_tasks: new Set(jobs.map((j) => j.task)).size,
        };
        res.status(200).json({ jobs: filtered, summary, timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// P0-14 Live Activity: system_events + client name join
app.get('/api/admin/activity', requireAdminAuth, async (req, res) => {
    try {
        const severity = String(req.query.severity || '').toLowerCase();
        const status = String(req.query.status || 'open').toLowerCase();
        const eventType = String(req.query.event_type || '').toLowerCase();
        const source = String(req.query.source || '').toLowerCase();
        const limit = Math.min(parseInt(String(req.query.limit || '200'), 10) || 200, 500);

        const where = [];
        const params = [];
        if (status && status !== 'all') { where.push('LOWER(se.status) = ?'); params.push(status); }
        if (severity) { where.push('LOWER(se.severity) = ?'); params.push(severity); }
        if (eventType) { where.push('LOWER(se.event_type) LIKE ?'); params.push('%' + eventType + '%'); }
        if (source) { where.push('LOWER(COALESCE(se.source, "")) LIKE ?'); params.push('%' + source + '%'); }

        const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
        const sql = `
            SELECT
                se.id, se.event_id, se.client_id, c.nama AS client_name,
                se.event_type, se.severity, se.impact_score, se.source,
                se.summary, se.payload_json, se.occurrence_count,
                se.status, se.detected_at, se.last_seen_at, se.resolved_at,
                se.acknowledged_at, se.acknowledged_by, se.acknowledged_note,
                se.snoozed_until, se.resolved_by, se.resolution_note
            FROM system_events se
            LEFT JOIN clients c ON c.client_id = se.client_id
            ${whereSql}
            ORDER BY COALESCE(se.last_seen_at, se.created_at) DESC
            LIMIT ?
        `;
        const rows = await dbAll(sql, [...params, limit]);

        // Try to read latest log lines per source (top 3 freshest, snapshot)
        const logSnapshots = {};
        try {
            const logsDir = '/root/.openclaw/workspace/logs';
            const sampleFiles = ['agency-cron.log', 'chat-server.log', 'wa-gateway-health.log'];
            for (const f of sampleFiles) {
                const fp = path.join(logsDir, f);
                if (!fs.existsSync(fp)) continue;
                const stat = fs.statSync(fp);
                if (stat.size === 0) continue;
                const fd = fs.openSync(fp, 'r');
                const sampleSize = Math.min(stat.size, 8192);
                const buf = Buffer.alloc(sampleSize);
                fs.readSync(fd, buf, 0, sampleSize, stat.size - sampleSize);
                fs.closeSync(fd);
                const text = buf.toString('utf8');
                const lines = text.split(/\r?\n/).filter(Boolean);
                logSnapshots[f] = {
                    size_bytes: stat.size,
                    tail_lines: lines.slice(-5),
                };
            }
        } catch (logErr) {
            console.warn('[activity] log snapshot failed:', logErr.message);
        }

        // Summary
        const allOpen = await dbAll(`SELECT severity, status, COUNT(*) AS c FROM system_events WHERE status='open' GROUP BY severity, status`);
        const summary = {
            total_returned: rows.length,
            open_by_severity: { critical: 0, warning: 0, info: 0 },
            events_per_type: {},
            sources: [],
        };
        for (const r of allOpen || []) {
            if (r.status === 'open') {
                if (summary.open_by_severity[r.severity] !== undefined) {
                    summary.open_by_severity[r.severity] += r.c;
                }
            }
        }
        const byType = await dbAll(`SELECT event_type, COUNT(*) AS c FROM system_events WHERE status='open' GROUP BY event_type ORDER BY c DESC LIMIT 8`);
        for (const r of byType || []) summary.events_per_type[r.event_type] = r.c;
        const sources = await dbAll(`SELECT source, COUNT(*) AS c FROM system_events WHERE status='open' AND source IS NOT NULL GROUP BY source ORDER BY c DESC LIMIT 8`);
        summary.sources = (sources || []).map((s) => ({ source: s.source, count: s.c }));

        res.status(200).json({
            events: rows,
            summary,
            log_snapshots: logSnapshots,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[activity] error:', err);
        res.status(500).json({ error: err.message });
    }
});

// P0-15 Reports: report_approval_queue + client_report_log + client breakdown
app.get('/api/admin/reports', requireAdminAuth, async (req, res) => {
    try {
        const queueLimit = Math.min(parseInt(String(req.query.queue_limit || '50'), 10) || 50, 200);
        const logLimit = Math.min(parseInt(String(req.query.log_limit || '100'), 10) || 100, 500);
        const statusFilter = String(req.query.queue_status || '').toLowerCase();
        const channelFilter = String(req.query.channel || '').toLowerCase();
        const scheduleFilter = String(req.query.schedule_type || '').toLowerCase();
        const clientFilter = String(req.query.client_id || '').toLowerCase();

        // 1) Report approval queue
        const queueWhere = [];
        const queueParams = [];
        if (statusFilter) { queueWhere.push('LOWER(raq.status) = ?'); queueParams.push(statusFilter); }
        if (clientFilter) { queueWhere.push('LOWER(raq.client_id) = ?'); queueParams.push(clientFilter); }
        const queueWhereSql = queueWhere.length ? 'WHERE ' + queueWhere.join(' AND ') : '';
        const queueRows = await dbAll(`
            SELECT raq.id, raq.client_id, c.nama AS client_name,
                   raq.report_type, raq.email_target, raq.snapshot_id,
                   raq.status, raq.requested_at, raq.approved_at,
                   raq.approved_by_chat_id, raq.sent_at, raq.notes
            FROM report_approval_queue raq
            LEFT JOIN clients c ON c.client_id = raq.client_id
            ${queueWhereSql}
            ORDER BY COALESCE(raq.approved_at, raq.requested_at) DESC
            LIMIT ?
        `, [...queueParams, queueLimit]);

        // 2) Client report log
        const logWhere = [];
        const logParams = [];
        if (channelFilter) { logWhere.push('LOWER(crl.channel) = ?'); logParams.push(channelFilter); }
        if (scheduleFilter) { logWhere.push('LOWER(crl.schedule_type) = ?'); logParams.push(scheduleFilter); }
        if (clientFilter) { logWhere.push('LOWER(crl.client_id) = ?'); logParams.push(clientFilter); }
        const logWhereSql = logWhere.length ? 'WHERE ' + logWhere.join(' AND ') : '';
        const logRows = await dbAll(`
            SELECT id, client_id, client_name, channel, schedule_type,
                   status, sent_at, error_msg, message_preview
            FROM client_report_log crl
            ${logWhereSql}
            ORDER BY sent_at DESC
            LIMIT ?
        `, [...logParams, logLimit]);

        // 3) Summary
        const queueCounts = await dbAll(`
            SELECT status, COUNT(*) AS c FROM report_approval_queue GROUP BY status
        `);
        const logCounts = await dbAll(`
            SELECT status, COUNT(*) AS c FROM client_report_log GROUP BY status
        `);
        const byChannel = await dbAll(`
            SELECT channel, status, COUNT(*) AS c
            FROM client_report_log
            GROUP BY channel, status
            ORDER BY channel, status
        `);
        const bySchedule = await dbAll(`
            SELECT schedule_type, status, COUNT(*) AS c
            FROM client_report_log
            GROUP BY schedule_type, status
            ORDER BY schedule_type, status
        `);
        const byClient = await dbAll(`
            SELECT client_id, client_name, status, COUNT(*) AS c
            FROM client_report_log
            GROUP BY client_id, client_name, status
            ORDER BY c DESC
            LIMIT 30
        `);

        // 4) Recent failures (last 7 days)
        const recentFailures = await dbAll(`
            SELECT id, client_id, client_name, channel, schedule_type,
                   error_msg, sent_at
            FROM client_report_log
            WHERE status='failed'
              AND sent_at >= datetime('now', '-7 days')
            ORDER BY sent_at DESC
            LIMIT 20
        `);

        // 5) Approved-but-not-sent (urgent)
        const approvedNotSent = await dbAll(`
            SELECT raq.id, raq.client_id, c.nama AS client_name, raq.report_type,
                   raq.email_target, raq.snapshot_id, raq.approved_at, raq.approved_by_chat_id
            FROM report_approval_queue raq
            LEFT JOIN clients c ON c.client_id = raq.client_id
            WHERE raq.status='approved' AND raq.sent_at IS NULL
            ORDER BY raq.approved_at ASC
            LIMIT 20
        `);

        const summary = {
            queue_total: 0,
            queue_by_status: {},
            log_total: 0,
            log_by_status: {},
            log_by_channel: {},
            log_by_schedule: {},
            log_by_client: [],
            approved_not_sent: approvedNotSent.length,
            recent_failures_7d: recentFailures.length,
        };
        for (const r of queueCounts || []) {
            summary.queue_by_status[r.status] = r.c;
            summary.queue_total += r.c;
        }
        for (const r of logCounts || []) {
            summary.log_by_status[r.status] = r.c;
            summary.log_total += r.c;
        }
        for (const r of byChannel || []) {
            if (!summary.log_by_channel[r.channel]) summary.log_by_channel[r.channel] = {};
            summary.log_by_channel[r.channel][r.status] = r.c;
        }
        for (const r of bySchedule || []) {
            if (!summary.log_by_schedule[r.schedule_type]) summary.log_by_schedule[r.schedule_type] = {};
            summary.log_by_schedule[r.schedule_type][r.status] = r.c;
        }
        summary.log_by_client = (byClient || []).map((r) => ({
            client_id: r.client_id,
            client_name: r.client_name,
            status: r.status,
            count: r.c,
        }));

        res.status(200).json({
            queue: queueRows,
            logs: logRows,
            recent_failures: recentFailures,
            approved_not_sent: approvedNotSent,
            summary,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[reports] error:', err);
        res.status(500).json({ error: err.message });
    }
});

// P0-16 Playbooks: playbooks bank + strategy_patterns + playbook_applications
app.get('/api/admin/playbooks', requireAdminAuth, async (req, res) => {
    try {
        const nicheFilter = String(req.query.niche || '').toLowerCase();
        const statusFilter = String(req.query.pattern_status || '').toLowerCase();
        const limit = Math.min(parseInt(String(req.query.limit || '200'), 10) || 200, 1000);

        // 1) Playbooks bank
        const pbWhere = [];
        const pbParams = [];
        if (nicheFilter) { pbWhere.push('LOWER(niche) = ?'); pbParams.push(nicheFilter); }
        const pbWhereSql = pbWhere.length ? 'WHERE ' + pbWhere.join(' AND ') : '';
        const playbooks = await dbAll(`
            SELECT id, niche, title, division, client_count, win_rate,
                   strategies_json, metadata_json, created_at, updated_at
            FROM playbooks
            ${pbWhereSql}
            ORDER BY updated_at DESC
            LIMIT ?
        `, [...pbParams, limit]);

        // 2) Strategy patterns (filtered)
        const spWhere = [];
        const spParams = [];
        if (statusFilter) { spWhere.push('LOWER(pattern_status) = ?'); spParams.push(statusFilter); }
        const spWhereSql = spWhere.length ? 'WHERE ' + spWhere.join(' AND ') : '';
        const patterns = await dbAll(`
            SELECT sp.id, sp.client_id, c.nama AS client_name,
                   sp.pattern_text, sp.confidence, sp.evidence,
                   sp.confirmed_at, sp.times_repeated,
                   sp.evidence_count, sp.success_count, sp.failure_count,
                   sp.pattern_status, sp.synced_to_playbook_at,
                   sp.playbook_id, sp.created_at, sp.updated_at
            FROM strategy_patterns sp
            LEFT JOIN clients c ON c.client_id = sp.client_id
            ${spWhereSql}
            ORDER BY sp.confidence DESC, sp.evidence_count DESC
            LIMIT ?
        `, [...spParams, limit]);

        // 3) Applications log (recent)
        const applications = await dbAll(`
            SELECT pa.id, pa.client_id, c.nama AS client_name,
                   pa.playbook_id, pa.applied_at, pa.status AS outcome, pa.result_score, pa.notes
            FROM playbook_applications pa
            LEFT JOIN clients c ON c.client_id = pa.client_id
            ORDER BY pa.applied_at DESC
            LIMIT 50
        `);

        // 4) Summary
        const pbCount = await dbGet(`SELECT COUNT(*) AS c FROM playbooks`);
        const spByStatus = await dbAll(`
            SELECT pattern_status, COUNT(*) AS c
            FROM strategy_patterns
            GROUP BY pattern_status
        `);
        const spAvgConfidence = await dbGet(`
            SELECT AVG(confidence) AS avg_c, MAX(confidence) AS max_c
            FROM strategy_patterns
        `);
        const spByClient = await dbAll(`
            SELECT sp.client_id, c.nama AS client_name, COUNT(*) AS c
            FROM strategy_patterns sp
            LEFT JOIN clients c ON c.client_id = sp.client_id
            GROUP BY sp.client_id
            ORDER BY c DESC
            LIMIT 8
        `);
        const appsByOutcome = await dbAll(`
            SELECT status AS outcome, COUNT(*) AS c
            FROM playbook_applications
            GROUP BY status
        `);
        const niches = await dbAll(`
            SELECT niche, COUNT(*) AS c FROM playbooks
            GROUP BY niche
            ORDER BY c DESC
        `);

        const summary = {
            playbook_total: pbCount?.c || 0,
            pattern_total: 0,
            pattern_by_status: {},
            avg_confidence: spAvgConfidence?.avg_c || 0,
            max_confidence: spAvgConfidence?.max_c || 0,
            pattern_by_client: spByClient,
            application_total: applications.length,
            application_by_outcome: {},
            niches: niches,
        };
        for (const p of patterns) summary.pattern_total += 1;
        for (const r of spByStatus || []) summary.pattern_by_status[r.pattern_status || 'unknown'] = r.c;
        for (const r of appsByOutcome || []) summary.application_by_outcome[r.outcome || 'unknown'] = r.c;

        res.status(200).json({
            playbooks,
            patterns,
            applications,
            summary,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[playbooks] error:', err);
        res.status(500).json({ error: err.message });
    }
});

// P0-18 Strategy Brain: client_strategies + winning_strategy_recommendations + strategy_action_audit_log
app.get('/api/admin/strategy', requireAdminAuth, async (req, res) => {
    try {
        const clientFilter = String(req.query.client_id || '').toLowerCase();
        const eventFilter = String(req.query.event_type || '').toLowerCase();
        const limit = Math.min(parseInt(String(req.query.limit || '200'), 10) || 200, 1000);

        // 1) Client strategies (the strategic plan per client)
        const csWhere = [];
        const csParams = [];
        if (clientFilter) { csWhere.push('LOWER(cs.client_id) = ?'); csParams.push(clientFilter); }
        const csWhereSql = csWhere.length ? 'WHERE ' + csWhere.join(' AND ') : '';
        const client_strategies = await dbAll(`
            SELECT cs.id, cs.client_id, c.nama AS client_name, cs.run_id, cs.phases_json,
                   cs.overall_score, cs.analysis_json, cs.generated_at
            FROM client_strategies cs
            LEFT JOIN clients c ON c.client_id = cs.client_id
            ${csWhereSql}
            ORDER BY cs.generated_at DESC
        `);

        // 2) Winning strategy recommendations (actionable items)
        const recWhere = [];
        const recParams = [];
        if (clientFilter) { recWhere.push('LOWER(r.client_id) = ?'); recParams.push(clientFilter); }
        const recWhereSql = recWhere.length ? 'WHERE ' + recWhere.join(' AND ') : '';
        const recommendations = await dbAll(`
            SELECT r.id, r.client_id, c.nama AS client_name, r.generated_at, r.recommendations_json,
                   r.status, r.applied_at, r.created_at
            FROM winning_strategy_recommendations r
            LEFT JOIN clients c ON c.client_id = r.client_id
            ${recWhereSql}
            ORDER BY r.created_at DESC
            LIMIT ${limit}
        `);

        // 3) Audit log
        const alWhere = [];
        const alParams = [];
        if (clientFilter) { alWhere.push('LOWER(al.client_id) = ?'); alParams.push(clientFilter); }
        if (eventFilter) { alWhere.push('LOWER(al.event_type) = ?'); alParams.push(eventFilter); }
        const alWhereSql = alWhere.length ? 'WHERE ' + alWhere.join(' AND ') : '';
        const audit_log = await dbAll(`
            SELECT al.id, al.client_id, c.nama AS client_name, al.action_id, al.event_type,
                   al.risk_level, al.status_before, al.status_after, al.approval_before,
                   al.approval_after, al.delegated_worker, al.rollback_note, al.note,
                   al.actor_chat_id, al.created_at
            FROM strategy_action_audit_log al
            LEFT JOIN clients c ON c.client_id = al.client_id
            ${alWhereSql}
            ORDER BY al.created_at DESC
            LIMIT ${limit}
        `);

        // 4) Aggregations
        const csCount = await dbGet(`SELECT COUNT(*) AS c FROM client_strategies`);
        const csAvgScore = await dbGet(`SELECT AVG(overall_score) AS avg_s FROM client_strategies`);
        const recByStatus = await dbAll(`
            SELECT status, COUNT(*) AS c FROM winning_strategy_recommendations
            GROUP BY status ORDER BY c DESC
        `);
        const auditByEvent = await dbAll(`
            SELECT event_type, COUNT(*) AS c FROM strategy_action_audit_log
            GROUP BY event_type ORDER BY c DESC LIMIT 10
        `);
        const auditByRisk = await dbAll(`
            SELECT risk_level, COUNT(*) AS c FROM strategy_action_audit_log
            GROUP BY risk_level
        `);
        const auditLast24h = await dbGet(`
            SELECT COUNT(*) AS c FROM strategy_action_audit_log
            WHERE created_at >= datetime('now', '-24 hours')
        `);
        const recByClient = await dbAll(`
            SELECT client_id, COUNT(*) AS c FROM winning_strategy_recommendations
            GROUP BY client_id ORDER BY c DESC LIMIT 10
        `);
        const clientsWithStrategy = await dbAll(`
            SELECT DISTINCT client_id FROM client_strategies
        `);

        const summary = {
            client_strategy_total: csCount?.c || 0,
            avg_overall_score: csAvgScore?.avg_s || 0,
            recommendation_total: recommendations.length,
            recommendation_by_status: {},
            audit_total: audit_log.length,
            audit_by_event: {},
            audit_by_risk: {},
            audit_last_24h: auditLast24h?.c || 0,
            recommendation_by_client: recByClient,
            clients_with_strategy: clientsWithStrategy.length,
        };
        for (const r of recByStatus || []) summary.recommendation_by_status[r.status || 'unknown'] = r.c;
        for (const r of auditByEvent || []) summary.audit_by_event[r.event_type || 'unknown'] = r.c;
        for (const r of auditByRisk || []) summary.audit_by_risk[r.risk_level || 'unknown'] = r.c;

        res.status(200).json({
            client_strategies,
            recommendations,
            audit_log,
            summary,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[strategy] error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const accessKey = String(req.body?.access_key || '').trim();
        if (!accessKey) {
            res.status(400).json({ success: false, message: 'Mohon isi kunci akses Anda.' });
            return;
        }

        const client = findClientByAccessKey(accessKey);
        if (!client) {
            res.status(401).json({ success: false, message: 'Kunci akses belum sesuai. Silakan periksa kembali.' });
            return;
        }

        const token = createAccessToken(client);
        res.status(200).json({
            success: true,
            message: 'Akses berhasil. Dashboard Anda siap digunakan.',
            access_token: token,
            client: {
                id: client.id,
                slug: client.slug,
                nama: client.nama,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Akses sedang dipersiapkan. Mohon coba kembali.' });
    }
});

app.post('/api/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', 'access_token=; Max-Age=0; Path=/; SameSite=Lax');
    res.status(200).json({ success: true, message: 'Sesi berhasil diakhiri.' });
});

async function sendClientReportDownload(res, clientId, format = 'pdf') {
    const normalizedFormat = String(format || 'pdf').toLowerCase();
    if (normalizedFormat === 'docx') {
        const { Document, Packer, Paragraph, HeadingLevel } = require('docx');
        const { buildReportData } = require('./report-pdf-generator');
        const data = await buildReportData(db, clientId);
        const clientName = data.client.nama || clientId;
        const children = [
            new Paragraph({ text: `Performance Report: ${clientName}`, heading: HeadingLevel.HEADING_1 }),
            new Paragraph({ text: `Generated: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}` }),
            new Paragraph({ text: '' }),
            new Paragraph({ text: 'Ads Performance (30 Days)', heading: HeadingLevel.HEADING_2 }),
            new Paragraph({ text: `Spend: Rp ${Math.round(data.ads.spend).toLocaleString('id-ID')} | Conversions: ${data.ads.conversions} | CPA: Rp ${Math.round(data.ads.cpa).toLocaleString('id-ID')}` }),
            new Paragraph({ text: `Clicks: ${data.ads.clicks} | Impressions: ${data.ads.impressions} | CTR: ${data.ads.ctr.toFixed(1)}%` }),
            new Paragraph({ text: '' }),
            new Paragraph({ text: 'SEO', heading: HeadingLevel.HEADING_2 }),
            new Paragraph({ text: `Published Articles: ${data.seo.publishedArticles} | Keywords Tracked: ${data.seo.keywords.length}` }),
            new Paragraph({ text: '' }),
            new Paragraph({ text: 'Backlinks', heading: HeadingLevel.HEADING_2 }),
            new Paragraph({ text: `Total: ${data.backlinks.total_urls || 0} | Indexed: ${data.backlinks.indexed_urls || 0} | Rate: ${data.backlinks.indexRate.toFixed(1)}%` }),
        ];
        if (data.insights && data.insights.summary) {
            children.push(new Paragraph({ text: '' }));
            children.push(new Paragraph({ text: 'AI Insights', heading: HeadingLevel.HEADING_2 }));
            for (const line of String(data.insights.summary).split('\n')) {
                children.push(new Paragraph({ text: line }));
            }
        }
        const doc = new Document({ sections: [{ children }] });
        const buffer = await Packer.toBuffer(doc);
        const fileName = `Report_${clientName.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}.docx`;
        const tempPath = `/tmp/${fileName}`;
        fs.writeFileSync(tempPath, buffer);
        res.download(tempPath, fileName, () => { try { fs.unlinkSync(tempPath); } catch {} });
        return;
    }

    const result = await generateClientPDF(db, clientId);
    res.download(result.filePath, result.fileName, () => { try { fs.unlinkSync(result.filePath); } catch {} });
}

// ─── NEW: clients module (Phase 1 of master.md rebuild) ────────────────────
// Additive mount BEFORE old clients routes so the new module takes precedence.
// Old routes stay as fallback for 1 week dual-run (strangler fig pattern).
try {
    const clientsModule = require('../backend/modules/clients');
    app.use('/api/admin/clients', clientsModule.createRouter({ adminAuthMw: requireAdminAuth }));
    app.use('/api/client', clientsModule.createClientRouter({ clientAuthMw: requireClientAuth }));
    console.log('[clients-module] Mounted at /api/admin/clients + /api/client (Phase 1 MVP)');
} catch (mErr) {
    console.error('[clients-module] FAILED to mount:', mErr.message);
    console.error('[clients-module] Falling back to inline clients routes');
}

// ─── NEW: ads module (Phase 1 of master.md rebuild, slice 2) ──────────────
// Same strangler-fig pattern: new module mounted BEFORE old routes.
try {
    const adsModule = require('../backend/modules/ads');
    app.use('/api/admin/ads', adsModule.createAdsRouter({ adminAuthMw: requireAdminAuth }));
    app.use('/api/admin/ads-profile', adsModule.createProfileRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[ads-module] Mounted at /api/admin/ads + /api/admin/ads-profile (Phase 1 slice 2)');
} catch (mErr) {
    console.error('[ads-module] FAILED to mount:', mErr.message);
    console.error('[ads-module] Falling back to inline ads routes');
}

// ─── NEW: queues module (Phase 1 of master.md rebuild, slice 3) ────────────
// Strangler-fig: 10 main queue routes take over from api-p2-routes.js.
try {
    const queuesModule = require('../backend/modules/queues');
    app.use('/api/admin/queues', queuesModule.createRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[queues-module] Mounted at /api/admin/queues (Phase 1 slice 3)');
} catch (mErr) {
    console.error('[queues-module] FAILED to mount:', mErr.message);
    console.error('[queues-module] Falling back to inline queues routes');
}

// ─── NEW: strategy module (Phase 1 of master.md rebuild, slice 4) ──────────
// 3 routers (strategy + strategy-actions + playbooks) replace the inline routes
// in api-p2-routes.js. Mount BEFORE any /api/admin/strategy* legacy handlers.
try {
    const strategyModule = require('../backend/modules/strategy');
    app.use('/api/admin/strategy', strategyModule.createStrategyRouter({ adminAuthMw: requireAdminAuth }));
    app.use('/api/admin/strategy-actions', strategyModule.createStrategyActionsRouter({ adminAuthMw: requireAdminAuth }));
    app.use('/api/admin/playbooks', strategyModule.createPlaybooksRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[strategy-module] Mounted at /api/admin/strategy + /api/admin/strategy-actions + /api/admin/playbooks (Phase 1 slice 4)');
} catch (mErr) {
    console.error('[strategy-module] FAILED to mount:', mErr.message);
    console.error('[strategy-module] Falling back to inline strategy routes');
}

// ─── NEW: auth module (Phase 1 of master.md rebuild, slice 5) ────────────
// 3 routes (login + logout + status) replace the inline routes at line ~2464.
// Rate-limiting still applied via `app.use('/api/admin/auth', authLimiter)` at line 1596.
// Mount BEFORE the inline auth routes so the new module wins on every request.
try {
    const authModule = require('../backend/modules/auth');
    app.use('/api/admin/auth', authModule.createRouter());
    console.log('[auth-module] Mounted at /api/admin/auth (Phase 1 slice 5)');
} catch (mErr) {
    console.error('[auth-module] FAILED to mount:', mErr.message);
    console.error('[auth-module] Falling back to inline auth routes');
}

// ─── NEW: observability module (Phase 2 of master.md rebuild, slice 1) ─────
// 2 routes (system-health + metrics) at /api/admin. Replace the
// existing inline /api/admin/health-summary alias and /api/health.
// Mount BEFORE inline routes so the new module wins.
try {
    const obsModule = require('../backend/modules/observability');
    app.use('/api/admin', obsModule.createRouter({ adminAuthMw: requireAdminAuth }));
    console.log('[observability-module] Mounted at /api/admin/system-health + /api/admin/metrics (Phase 2 slice 1)');
} catch (mErr) {
    console.error('[observability-module] FAILED to mount:', mErr.message);
}

app.get('/api/client/dashboard', requireClientAuth, async (req, res) => {
    try {
        const clientId = String(req.clientAuth?.clientId || '').trim();
        if (!clientId) {
            res.status(401).json({ error: 'Client authentication required.' });
            return;
        }

        const clientRow = await dbGet(`SELECT * FROM clients WHERE client_id = ? LIMIT 1`, [clientId]);
        if (!clientRow) {
            res.status(404).json({ error: 'Client tidak ditemukan.' });
            return;
        }

        const payload = await generateClientData(clientRow, {
            slug: req.clientAuth?.slug || null,
        });

        res.status(200).json({
            success: true,
            data: payload,
            generatedAt: payload.generatedAt,
        });
    } catch (error) {
        res.status(500).json({ error: `Gagal memuat dashboard client: ${error.message}` });
    }
});

app.get('/api/client/report/download', requireClientAuth, async (req, res) => {
    try {
        const clientId = String(req.clientAuth?.clientId || '').trim();
        if (!clientId) {
            res.status(401).json({ error: 'Client authentication required.' });
            return;
        }

        await sendClientReportDownload(res, clientId, req.query.format || 'pdf');
    } catch (error) {
        console.error('[Client-Report-Download]', error);
        res.status(500).json({ error: `Report generation failed: ${error.message}` });
    }
});

app.get('/api/client/feedback', requireClientAuth, async (req, res) => {
    try {
        const clientId = String(req.clientAuth?.clientId || '').trim();
        const rows = await dbAll(
            `SELECT id, rating, sentiment, category, message, source, created_at
             FROM client_feedback_loop
             WHERE client_id = ?
             ORDER BY datetime(created_at) DESC
             LIMIT 20`,
            [clientId]
        );
        res.status(200).json({ feedback: rows });
    } catch (error) {
        res.status(500).json({ error: `Gagal memuat feedback loop: ${error.message}` });
    }
});

app.post('/api/client/feedback', requireClientAuth, async (req, res) => {
    try {
        const clientId = String(req.clientAuth?.clientId || '').trim();
        const rating = Number(req.body?.rating || 0);
        const category = String(req.body?.category || '').trim().slice(0, 80);
        const message = String(req.body?.message || '').trim().slice(0, 1200);
        const sentiment = String(req.body?.sentiment || '').trim().slice(0, 32);

        if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
            res.status(400).json({ error: 'Rating wajib 1-5.' });
            return;
        }

        if (!message) {
            res.status(400).json({ error: 'Pesan feedback wajib diisi.' });
            return;
        }

        await dbRun(
            `INSERT INTO client_feedback_loop (client_id, rating, sentiment, category, message, source, created_at)
             VALUES (?, ?, ?, ?, ?, 'client-dashboard', datetime('now'))`,
            [clientId, rating, sentiment || null, category || null, message]
        );

        emitSystemEvent({
            eventType: 'client_feedback_received',
            clientId,
            source: 'client-dashboard',
            severity: rating <= 2 ? 'warning' : 'info',
            payload: {
                summary: `Feedback client diterima (rating ${rating}/5)`,
                rating,
                sentiment: sentiment || null,
                category: category || null,
            },
        }).catch(() => null);

        res.status(200).json({
            success: true,
            message: 'Terima kasih, feedback Anda sudah diterima tim kami.',
        });
    } catch (error) {
        res.status(500).json({ error: `Gagal menyimpan feedback: ${error.message}` });
    }
});

// ========== P6.6 ROI Calculator ==========
// GET /api/client/roi?days=30&revenue=0
//   -> reads clientId from auth token
// GET /api/admin/clients/:id/roi?days=30&revenue=0
//   -> reads clientId from path
//   revenue: optional number (Rp) — if absent, ROI/ROAS/profit are null
app.get('/api/client/roi', requireClientAuth, async (req, res) => {
    try {
        const clientId = String(req.clientAuth?.clientId || '').trim();
        if (!clientId) {
            res.status(401).json({ error: 'Client token tidak valid.' });
            return;
        }
        const days = Math.min(Math.max(parseInt(String(req.query.days || '30'), 10) || 30, 1), 365);
        const revenue = req.query.revenue != null && req.query.revenue !== ''
            ? Number(req.query.revenue)
            : null;
        const startDate = String(req.query.start || '').trim() || null;
        const endDate = String(req.query.end || '').trim() || null;
        const result = await computeClientROI({ clientId, days, revenue, startDate, endDate });
        res.status(200).json({ success: true, ...result });
    } catch (error) {
        res.status(500).json({ error: `Gagal hitung ROI: ${error.message}` });
    }
});

app.get('/api/admin/clients/:id/roi', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) {
            res.status(400).json({ error: 'clientId wajib diisi.' });
            return;
        }
        const days = Math.min(Math.max(parseInt(String(req.query.days || '30'), 10) || 30, 1), 365);
        const revenue = req.query.revenue != null && req.query.revenue !== ''
            ? Number(req.query.revenue)
            : null;
        const startDate = String(req.query.start || '').trim() || null;
        const endDate = String(req.query.end || '').trim() || null;
        const result = await computeClientROI({ clientId, days, revenue, startDate, endDate });
        res.status(200).json({ success: true, ...result });
    } catch (error) {
        res.status(500).json({ error: `Gagal hitung ROI: ${error.message}` });
    }
});

async function computeClientROI({ clientId, days, revenue, startDate, endDate }) {
    // 1. Resolve period window — use latest row with REAL spend as anchor
    let periodStart, periodEnd;
    if (startDate && endDate) {
        periodStart = startDate;
        periodEnd = endDate;
    } else {
        const endRow = await dbGet(
            `SELECT MAX(timestamp) AS max_ts FROM ads_snapshots WHERE client_id = ? AND spend > 0`,
            [clientId]
        );
        const endTs = endRow?.max_ts ? new Date(endRow.max_ts) : new Date();
        periodEnd = endTs.toISOString().slice(0, 10);
        const startD = new Date(endTs);
        startD.setUTCDate(startD.getUTCDate() - days + 1);
        periodStart = startD.toISOString().slice(0, 10);
    }

    // 2. Aggregate by platform (only rows with real spend)
    const byPlatform = await dbAll(
        `SELECT
            platform,
            SUM(spend) AS total_spend,
            SUM(conversions) AS total_conversions,
            SUM(clicks) AS total_clicks,
            SUM(impressions) AS total_impressions,
            COUNT(DISTINCT campaign_id) AS campaign_count
         FROM ads_snapshots
         WHERE client_id = ?
           AND substr(timestamp, 1, 10) >= ?
           AND substr(timestamp, 1, 10) <= ?
           AND spend > 0
         GROUP BY platform
         ORDER BY total_spend DESC`,
        [clientId, periodStart, periodEnd]
    );

    // 3. Daily trend
    const dailyRows = await dbAll(
        `SELECT
            substr(timestamp, 1, 10) AS date,
            SUM(spend) AS spend,
            SUM(conversions) AS conversions,
            SUM(clicks) AS clicks,
            SUM(impressions) AS impressions
         FROM ads_snapshots
         WHERE client_id = ?
           AND substr(timestamp, 1, 10) >= ?
           AND substr(timestamp, 1, 10) <= ?
           AND spend > 0
         GROUP BY substr(timestamp, 1, 10)
         ORDER BY date ASC`,
        [clientId, periodStart, periodEnd]
    );

    // 4. Roll up totals
    let totalSpend = 0, totalConv = 0, totalClicks = 0, totalImpr = 0;
    for (const p of byPlatform) {
        totalSpend += Number(p.total_spend || 0);
        totalConv += Number(p.total_conversions || 0);
        totalClicks += Number(p.total_clicks || 0);
        totalImpr += Number(p.total_impressions || 0);
    }

    // 5. Derived metrics
    const safeDiv = (a, b) => (b > 0 ? a / b : 0);
    const totals = {
        spend: round2(totalSpend),
        conversions: round2(totalConv),
        clicks: totalClicks,
        impressions: totalImpr,
        ctr_pct: round2(safeDiv(totalClicks, totalImpr) * 100),
        cpc_idr: round2(safeDiv(totalSpend, totalClicks)),
        cpa_idr: round2(safeDiv(totalSpend, totalConv)),
        cvr_pct: round2(safeDiv(totalConv, totalClicks) * 100),
    };

    // 6. Revenue-derived metrics (only if revenue provided)
    let revenueBlock = null;
    if (Number.isFinite(revenue) && revenue !== null) {
        const roas = safeDiv(revenue, totalSpend);
        const profit = revenue - totalSpend;
        revenueBlock = {
            revenue_idr: round2(revenue),
            roas_x: round4(roas),
            profit_idr: round2(profit),
            roi_pct: round2(safeDiv(profit, totalSpend) * 100),
            profit_per_conversion_idr: round2(safeDiv(profit, totalConv)),
            break_even: totalSpend > 0 && revenue > 0 ? (totalSpend / revenue) <= 1 : false,
        };
    }

    // 7. Daily trend with derived metrics
    const trend = dailyRows.map(d => {
        const ds = Number(d.spend || 0);
        const dc = Number(d.conversions || 0);
        return {
            date: d.date,
            spend: round2(ds),
            conversions: round2(dc),
            clicks: Number(d.clicks || 0),
            impressions: Number(d.impressions || 0),
            cpa_idr: round2(safeDiv(ds, dc)),
        };
    });

    // 8. Platform breakdown with derived metrics
    const platformBreakdown = byPlatform.map(p => {
        const ps = Number(p.total_spend || 0);
        const pc = Number(p.total_conversions || 0);
        const pcl = Number(p.total_clicks || 0);
        const pim = Number(p.total_impressions || 0);
        return {
            platform: p.platform || 'unknown',
            spend: round2(ps),
            conversions: round2(pc),
            clicks: pcl,
            impressions: pim,
            campaign_count: Number(p.campaign_count || 0),
            share_of_spend_pct: round2(safeDiv(ps, totalSpend) * 100),
            ctr_pct: round2(safeDiv(pcl, pim) * 100),
            cpc_idr: round2(safeDiv(ps, pcl)),
            cpa_idr: round2(safeDiv(ps, pc)),
            cvr_pct: round2(safeDiv(pc, pcl) * 100),
        };
    });

    // 9. Verdict
    let verdict = 'insufficient_data';
    if (totalSpend > 0) {
        if (revenueBlock) {
            if (revenueBlock.roi_pct >= 100) verdict = 'profitable';
            else if (revenueBlock.roi_pct >= 0) verdict = 'break_even';
            else verdict = 'loss';
        } else {
            if (totalConv > 0) verdict = 'data_ready_awaiting_revenue';
            else verdict = 'no_conversions';
        }
    }

    return {
        clientId,
        period: { start: periodStart, end: periodEnd, days },
        totals,
        byPlatform: platformBreakdown,
        trend,
        revenue: revenueBlock,
        verdict,
        generatedAt: new Date().toISOString(),
    };
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function round4(n) { return Math.round((Number(n) || 0) * 10000) / 10000; }

app.get('/api/admin/client-feedback', requireAdminAuth, async (req, res) => {
    try {
        const limitRaw = parseInt(String(req.query.limit || '150'), 10);
        const offsetRaw = parseInt(String(req.query.offset || '0'), 10);
        const ratingRaw = parseInt(String(req.query.rating || '0'), 10);
        const status = normalizeFeedbackFollowUpStatus(req.query.status);
        const clientId = String(req.query.clientId || '').trim();
        const queryText = String(req.query.q || '').trim().toLowerCase();

        const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 300) : 150;
        const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;
        const rating = Number.isFinite(ratingRaw) ? ratingRaw : 0;

        const sharedWhere = [];
        const sharedParams = [];

        if (clientId) {
            sharedWhere.push('f.client_id = ?');
            sharedParams.push(clientId);
        }

        if (rating >= 1 && rating <= 5) {
            sharedWhere.push('f.rating = ?');
            sharedParams.push(rating);
        }

        if (queryText) {
            const like = `%${queryText.replace(/[%_]/g, '\\$&')}%`;
            sharedWhere.push(`(
                LOWER(COALESCE(c.nama, '')) LIKE ? ESCAPE '\\'
                OR LOWER(COALESCE(f.client_id, '')) LIKE ? ESCAPE '\\'
                OR LOWER(COALESCE(f.message, '')) LIKE ? ESCAPE '\\'
                OR LOWER(COALESCE(f.category, '')) LIKE ? ESCAPE '\\'
            )`);
            sharedParams.push(like, like, like, like);
        }

        const listWhere = [...sharedWhere];
        const listParams = [...sharedParams];
        if (status) {
            listWhere.push(`COALESCE(ff.status, 'new') = ?`);
            listParams.push(status);
        }

        const listWhereSql = listWhere.length ? `WHERE ${listWhere.join(' AND ')}` : '';
        const summaryWhereSql = sharedWhere.length ? `WHERE ${sharedWhere.join(' AND ')}` : '';

        const [feedbackRows, summaryRow, clientRows] = await Promise.all([
            dbAll(
                `SELECT f.id,
                        f.client_id,
                        COALESCE(c.nama, f.client_id) AS client_name,
                    '' AS client_slug,
                        f.rating,
                        COALESCE(f.sentiment, '') AS sentiment,
                        COALESCE(f.category, '') AS category,
                        COALESCE(f.message, '') AS message,
                        COALESCE(f.source, '') AS source,
                        f.created_at,
                        COALESCE(ff.status, 'new') AS follow_up_status,
                        COALESCE(ff.note, '') AS follow_up_note,
                        ff.updated_at AS follow_up_updated_at,
                        ff.resolved_at AS follow_up_resolved_at
                 FROM client_feedback_loop f
                 LEFT JOIN clients c ON c.client_id = f.client_id
                 LEFT JOIN client_feedback_followups ff ON ff.feedback_id = f.id
                 ${listWhereSql}
                 ORDER BY datetime(f.created_at) DESC
                 LIMIT ? OFFSET ?`,
                [...listParams, limit, offset]
            ),
            dbGet(
                `SELECT COUNT(1) AS total,
                        SUM(CASE WHEN COALESCE(ff.status, 'new') = 'new' THEN 1 ELSE 0 END) AS new_count,
                        SUM(CASE WHEN COALESCE(ff.status, 'new') = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count,
                        SUM(CASE WHEN COALESCE(ff.status, 'new') = 'resolved' THEN 1 ELSE 0 END) AS resolved_count,
                        ROUND(COALESCE(AVG(f.rating), 0), 2) AS avg_rating,
                        MAX(f.created_at) AS last_received_at
                 FROM client_feedback_loop f
                 LEFT JOIN clients c ON c.client_id = f.client_id
                 LEFT JOIN client_feedback_followups ff ON ff.feedback_id = f.id
                 ${summaryWhereSql}`,
                sharedParams
            ),
            dbAll(
                `SELECT DISTINCT f.client_id,
                        COALESCE(c.nama, f.client_id) AS client_name
                 FROM client_feedback_loop f
                 LEFT JOIN clients c ON c.client_id = f.client_id
                 ORDER BY LOWER(COALESCE(c.nama, f.client_id)) ASC
                 LIMIT 500`
            ),
        ]);

        res.status(200).json({
            feedback: feedbackRows,
            summary: {
                total: Number(summaryRow?.total || 0),
                newCount: Number(summaryRow?.new_count || 0),
                inProgressCount: Number(summaryRow?.in_progress_count || 0),
                resolvedCount: Number(summaryRow?.resolved_count || 0),
                avgRating: Number(summaryRow?.avg_rating || 0),
                lastReceivedAt: summaryRow?.last_received_at || null,
            },
            clients: clientRows.map((row) => ({
                clientId: row.client_id,
                clientName: row.client_name,
            })),
            filters: {
                status: status || 'all',
                clientId: clientId || 'all',
                rating: rating >= 1 && rating <= 5 ? rating : 'all',
                q: queryText || '',
                limit,
                offset,
            },
        });
    } catch (error) {
        res.status(500).json({ error: `Gagal memuat feedback admin: ${error.message}` });
    }
});

app.post('/api/admin/client-feedback/:id/follow-up', requireAdminAuth, validateBody(schemas.actionTrigger), async (req, res) => {
    try {
        const feedbackId = Number(req.params.id || 0);
        if (!Number.isInteger(feedbackId) || feedbackId <= 0) {
            res.status(400).json({ error: 'Feedback ID tidak valid.' });
            return;
        }

        const feedbackRow = await dbGet(
            `SELECT id, client_id
             FROM client_feedback_loop
             WHERE id = ?
             LIMIT 1`,
            [feedbackId]
        );

        if (!feedbackRow) {
            res.status(404).json({ error: 'Feedback tidak ditemukan.' });
            return;
        }

        const requestBody = req.body && typeof req.body === 'object' ? req.body : {};
        const statusProvided = Object.prototype.hasOwnProperty.call(requestBody, 'status');
        const noteProvided = Object.prototype.hasOwnProperty.call(requestBody, 'note');

        if (!statusProvided && !noteProvided) {
            res.status(400).json({ error: 'status atau note wajib diisi.' });
            return;
        }

        const normalizedStatus = normalizeFeedbackFollowUpStatus(requestBody.status);
        if (statusProvided && !normalizedStatus) {
            res.status(400).json({
                error: 'Status follow-up tidak valid.',
                allowed: Array.from(FEEDBACK_FOLLOW_UP_STATUSES),
            });
            return;
        }

        const existing = await dbGet(
            `SELECT status, note, resolved_at
             FROM client_feedback_followups
             WHERE feedback_id = ?
             LIMIT 1`,
            [feedbackId]
        );

        const nextStatus = normalizedStatus || String(existing?.status || 'new');
        const nextNoteRaw = noteProvided
            ? String(requestBody.note || '').trim().slice(0, 1200)
            : String(existing?.note || '').trim();
        const nextNote = nextNoteRaw || null;

        await dbRun(
            `INSERT INTO client_feedback_followups (feedback_id, status, note, updated_by, updated_at, resolved_at)
             VALUES (?, ?, ?, 'admin', datetime('now'), CASE WHEN ? = 'resolved' THEN datetime('now') ELSE NULL END)
             ON CONFLICT(feedback_id) DO UPDATE SET
                status = excluded.status,
                note = excluded.note,
                updated_by = 'admin',
                updated_at = datetime('now'),
                resolved_at = CASE
                    WHEN excluded.status = 'resolved' THEN COALESCE(client_feedback_followups.resolved_at, datetime('now'))
                    ELSE NULL
                END`,
            [feedbackId, nextStatus, nextNote, nextStatus]
        );

        const followUp = await dbGet(
            `SELECT feedback_id, status, COALESCE(note, '') AS note, updated_by, updated_at, resolved_at
             FROM client_feedback_followups
             WHERE feedback_id = ?
             LIMIT 1`,
            [feedbackId]
        );

        res.status(200).json({
            success: true,
            feedbackId,
            clientId: feedbackRow.client_id,
            followUp,
        });
    } catch (error) {
        res.status(500).json({ error: `Gagal memperbarui follow-up: ${error.message}` });
    }
});

app.post('/api/admin/auth/login', (req, res) => {
    const normalized = validateAndFormatRow([req.body?.access_key], ['string']);
    const accessKey = String(normalized[0] || '').trim();
    if (!accessKey || accessKey !== ADMIN_ACCESS_KEY) {
        res.status(401).json({ success: false, message: 'Admin access key tidak valid.' });
        return;
    }
    const token = createAdminToken();
    res.setHeader('Set-Cookie', `admin_token=${encodeURIComponent(token)}; Max-Age=${60 * 60 * 12}; Path=/; HttpOnly; SameSite=Lax`);
    res.status(200).json({ success: true, message: 'Admin authenticated.', token });
});

app.post('/api/admin/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', 'admin_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax');
    res.status(200).json({ success: true, message: 'Admin session ended.' });
});

app.get('/api/admin/auth/status', (req, res) => {
    const token = readCookie(req, 'admin_token') || String(req.get('X-Admin-Token') || '').trim();
    res.status(200).json({ authenticated: Boolean(verifyAdminToken(token)) });
});

let comprehensiveCache = { data: null, timestamp: 0 };

// ─── Comprehensive Division Scores + Queue Status ──────────────────────────────
app.get('/api/admin/comprehensive', requireAdminAuth, async (req, res) => {
    const isQuick = req.query.quick === 'true';
    if (!isQuick && (Date.now() - comprehensiveCache.timestamp < 900000)) {
        return res.json(comprehensiveCache.data);
    }
    try {
        const { getQueueStats } = require('./queue-system');
        const scoreRow = await dbGet(
            `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score,
                    created_at FROM division_scores ORDER BY created_at DESC LIMIT 1`
        ).catch(() => null);
        const queueStats = await getQueueStats().catch(() => null);
        
        // Fetch additional dashboard KPIs
        const [totalClientsRow, activeClientsRow, openAlertsRow, criticalAlertsRow, recentAlertsRows, workerRows] = await Promise.all([
            dbGet(`SELECT COUNT(*) AS c FROM clients`).catch(() => ({ c: 0 })),
            dbGet(`SELECT COUNT(*) AS c FROM clients WHERE status='active'`).catch(() => ({ c: 0 })),
            dbGet(`SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL`).catch(() => ({ c: 0 })),
            dbGet(`SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL AND level IN ('critical','high')`).catch(() => ({ c: 0 })),
            dbAll(`SELECT id, message, level, worker_name, client_id, created_at FROM cns_alerts WHERE resolved_at IS NULL ORDER BY datetime(created_at) DESC LIMIT 5`).catch(() => []),
            dbAll(`SELECT worker_name, status, consecutive_failures FROM worker_status`).catch(() => []),
        ]);

        // Compute division_health from division_scores (7-day avg) or derive from client data
        const divisionHealthRows = await dbAll(`
            SELECT
                'google_ads' as division, ROUND(AVG(google_ads_score)) as score
                FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'seo', ROUND(AVG(seo_score)) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'meta_ads', ROUND(AVG(meta_ads_score)) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'analytics', ROUND(AVG(analytics_score)) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'bi', ROUND(AVG(bi_score)) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
        `).catch(() => []);
        const divisionHealthMap = {};
        for (const row of divisionHealthRows) {
            divisionHealthMap[row.division] = Math.max(0, Math.min(100, Number(row.score || 0)));
        }
        const divisionHealth = {
            google_ads: divisionHealthMap.google_ads ?? 0,
            seo: divisionHealthMap.seo ?? 0,
            meta_ads: divisionHealthMap.meta_ads ?? 0,
            analytics: divisionHealthMap.analytics ?? 0,
            outbound: 0,
            briefing: 0,
            ai_learning: 0,
            keyword_miner: 0,
        };

        // Compute overall_health from worker status
        const totalWorkers = workerRows.length;
        const healthyWorkers = workerRows.filter(w => !/error|fail|down/i.test(String(w.status || '')) && Number(w.consecutive_failures || 0) === 0).length;
        const overallHealth = totalWorkers > 0 ? Math.round((healthyWorkers / totalWorkers) * 100) : 100;

        const response = {
            timestamp: new Date().toISOString(),
            isQuick,
            // Dashboard KPIs
            total_clients: Number(totalClientsRow?.c || 0),
            active_clients: Number(activeClientsRow?.c || 0),
            open_alerts: Number(openAlertsRow?.c || 0),
            critical_alerts: Number(criticalAlertsRow?.c || 0),
            recent_alerts: recentAlertsRows || [],
            overall_health: overallHealth,
            division_health: divisionHealth,
            queues: {
                brain: { count: Number(queueStats?.brain_count || 0) },
                human: { count: Number(queueStats?.human_count || 0) },
                worker: { count: Number(queueStats?.worker_count || 0) },
            },
        };

        if (!isQuick) {
            const prevRow = await dbGet(
                `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score
                 FROM division_scores ORDER BY created_at DESC LIMIT 1 OFFSET 1`
            ).catch(() => null);
            const s = scoreRow || {};
            const p = prevRow || {};
            const criticalAlerts = await dbGet(
                `SELECT COUNT(*) AS c FROM cns_alerts WHERE resolved_at IS NULL AND level = 'urgent'`
            ).catch(() => ({ c: 0 }));

            response.phaseA = {
                divisionScorer: {
                    scores: {
                        seo: Number(s.seo_score || 0),
                        googleAds: Number(s.google_ads_score || 0),
                        metaAds: Number(s.meta_ads_score || 0),
                        analytics: Number(s.analytics_score || 0),
                        bi: Number(s.bi_score || 0),
                    },
                    trends: {
                        seo: Number(s.seo_score || 0) - Number(p.seo_score || 0),
                        googleAds: Number(s.google_ads_score || 0) - Number(p.google_ads_score || 0),
                        metaAds: Number(s.meta_ads_score || 0) - Number(p.meta_ads_score || 0),
                        analytics: Number(s.analytics_score || 0) - Number(p.analytics_score || 0),
                        bi: Number(s.bi_score || 0) - Number(p.bi_score || 0),
                    },
                    lastUpdated: s.created_at || null,
                },
            };
            response.queues.human.critical = Number(criticalAlerts?.c || 0);
            comprehensiveCache = { data: response, timestamp: Date.now() };
        }

        res.json(response);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/dashboard', requireAdminAuth, async (_req, res) => {
    try {
        const toSignalStatus = (criticalCount, warningCount) => {
            if (Number(criticalCount || 0) > 0) return 'red';
            if (Number(warningCount || 0) > 0) return 'yellow';
            return 'green';
        };

        const statusLabel = (status) => {
            if (status === 'red') return 'Critical';
            if (status === 'yellow') return 'Warning';
            return 'Healthy';
        };

        const statusTone = (status) => {
            if (status === 'red') return '#ff3e1d';
            if (status === 'yellow') return '#ffab00';
            return '#28c76f';
        };

        const [clients, workers, caches, sheetAudits, serviceSheets, queueRows, credentialRows] = await Promise.all([
            dbAll(`SELECT * FROM clients ORDER BY nama ASC`),
            dbAll(`SELECT * FROM worker_status ORDER BY worker_name ASC`),
            dbAll(`SELECT client_id, report_type, period_key, updated_at FROM report_cache ORDER BY datetime(updated_at) DESC LIMIT 200`),
            dbAll(`SELECT client_id, service, status, note, created_at FROM sheet_write_audit ORDER BY datetime(created_at) DESC LIMIT 400`),
            dbAll(`SELECT client_id, service, sheet_id FROM service_sheets ORDER BY client_id ASC`),
            dbAll(`SELECT client_name, status, created_at FROM notification_queue ORDER BY datetime(created_at) DESC LIMIT 200`),
            dbAll(`SELECT credential_name, is_valid, error, checked_at FROM credential_status ORDER BY datetime(checked_at) DESC`),
        ]);

        const [googleSpend30dRows, metaSpend30dRows, adsSync30dRows, seoRows, funnelRows] = await Promise.all([
            dbAll(buildGoogleAdsTotalsQuery({
                whereSql: "datetime(timestamp) >= datetime('now', '-30 day')",
                groupBy: ['client_id'],
            })),
            dbAll(
                `SELECT client_id,
                        COALESCE(SUM(spend), 0) AS spend,
                        COALESCE(SUM(conversions), 0) AS conversions,
                        COALESCE(SUM(clicks), 0) AS clicks,
                        COALESCE(SUM(impressions), 0) AS impressions
                 FROM ads_snapshots
                 WHERE timestamp >= datetime('now', '-30 day')
                   AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')
                 GROUP BY client_id`
            ),
            dbAll(
                `SELECT client_id,
                        MAX(timestamp) AS last_ads_sync,
                        MAX(CASE WHEN ${GOOGLE_ADS_PLATFORM_SQL} THEN timestamp ELSE NULL END) AS last_google_ads_sync
                 FROM ads_snapshots
                 WHERE timestamp >= datetime('now', '-30 day')
                 GROUP BY client_id`
            ),
            dbAll(
            `SELECT client_id,
                    COALESCE(SUM(CASE WHEN status='published' THEN 1 ELSE 0 END),0) AS published,
                    COALESCE(SUM(CASE WHEN gsc_verdict='✅ Indexed' THEN 1 ELSE 0 END),0) AS indexed
             FROM keywords
             GROUP BY client_id`
            ),
            dbAll(
            `SELECT client_id,
                    COALESCE(SUM(sessions), 0) AS sessions_30d,
                    COALESCE(SUM(conversions), 0) AS funnel_conv_30d,
                    COALESCE(AVG(bounce_rate), 0) AS bounce_avg_30d
             FROM daily_funnel_audit
             WHERE audit_date >= date('now', '-30 day')
             GROUP BY client_id`
            ),
        ]);

        const spendMap = buildAdsMetricSummaryMap({
            googleRows: googleSpend30dRows,
            metaRows: metaSpend30dRows,
            syncRows: adsSync30dRows,
        });
        const seoMap = new Map(seoRows.map((row) => [row.client_id, row]));
        const funnelMap = new Map(funnelRows.map((row) => [row.client_id, row]));

        const cronRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 12000).catch(() => '{}');
        const cronPayload = parseJsonSafe(cronRaw, {});
        const cronJobs = Array.isArray(cronPayload) ? cronPayload : (cronPayload.jobs || []);

        const skillDirs = fs.readdirSync(path.join(WORKSPACE, 'skills'), { withFileTypes: true })
            .filter((dir) => dir.isDirectory())
            .map((dir) => dir.name)
            .sort();
        const toggles = readSkillToggles();
        const skills = skillDirs.map((name) => ({ name, enabled: toggles[name] !== false }));

        const infraTaskText = fs.existsSync(path.join(WORKSPACE, 'docs', 'TASK.md'))
            ? fs.readFileSync(path.join(WORKSPACE, 'docs', 'TASK.md'), 'utf8')
            : '';
        const infraPipeText = fs.existsSync(path.join(WORKSPACE, 'PIPELINE_ARCHITECTURE.md'))
            ? fs.readFileSync(path.join(WORKSPACE, 'PIPELINE_ARCHITECTURE.md'), 'utf8')
            : '';
        const infraTasks = parseTaskChecklist(infraTaskText);
        const pipelineTasks = parseTaskChecklist(infraPipeText);

        const integrationsByClient = new Map();
        for (const row of sheetAudits) {
            const key = `${row.client_id || 'unknown'}:${row.service}`;
            if (integrationsByClient.has(key)) continue;
            integrationsByClient.set(key, row);
        }

        const crm = clients.map((client) => {
            const spend = spendMap.get(client.client_id) || {};
            const seo = seoMap.get(client.client_id) || {};
            const funnel = funnelMap.get(client.client_id) || {};
            const services = parseServices(client.layanan);
            const conv = Number(spend.conv_30d || 0);
            const spendValue = Number(spend.spend_30d || 0);
            const googleSpend = Number(spend.google_spend_30d || 0);
            const googleConv = Number(spend.google_conv_30d || 0);
            const clicks = Number(spend.clicks_30d || 0);
            const impressions = Number(spend.impressions_30d || 0);
            const seoPublished = Number(seo.published || 0);
            const seoIndexed = Number(seo.indexed || 0);
            const seoIndexRate = seoPublished > 0 ? (seoIndexed / seoPublished) * 100 : 0;
            const sessions30d = Number(funnel.sessions_30d || 0);
            const funnelConv30d = Number(funnel.funnel_conv_30d || 0);
            const bounceAvg30d = Number(funnel.bounce_avg_30d || 0);

            const convRatePct = sessions30d > 0 ? (funnelConv30d / sessions30d) * 100 : 0;
            const ctrPct = impressions > 0 ? (clicks / impressions) * 100 : 0;
            const seoScore = Math.max(0, Math.min(100,
                Math.round(
                    Math.min(60, seoIndexRate * 0.6) +
                    Math.min(40, seoPublished * 2)
                )
            ));
            let businessHealthScore = 55;
            businessHealthScore += Math.min(20, convRatePct * 5);
            businessHealthScore += Math.min(15, ctrPct * 3);
            businessHealthScore += Math.min(10, seoScore * 0.1);
            if (bounceAvg30d >= 0.7) businessHealthScore -= 15;
            else if (bounceAvg30d >= 0.6) businessHealthScore -= 8;
            businessHealthScore = Math.max(0, Math.min(100, Math.round(businessHealthScore)));

            return {
                clientId: client.client_id,
                nama: client.nama,
                domain: client.domain,
                status: client.status,
                adsPaused: Number(client.ads_paused || 0) === 1,
                services,
                kpi: {
                    spend30d: spendValue,
                    googleSpend30d: googleSpend,
                    metaSpend30d: Number(spend.meta_spend_30d || 0),
                    conversions30d: conv,
                    googleConversions30d: googleConv,
                    cpa30d: conv > 0 ? spendValue / conv : null,
                    adEfficiency: impressions > 0 ? (clicks / impressions) * 100 : 0,
                    seoPublished,
                    gscIndexed: seoIndexed,
                    seoIndexRate,
                    seoScore,
                    businessHealthScore,
                    sessions30d,
                    funnelConversions30d: funnelConv30d,
                    bounceRate30d: bounceAvg30d,
                },
                connectivity: {
                    googleAds: Boolean(client.google_ads_customer_id),
                    ga4: Boolean(client.ga4_property_id),
                    gsc: Boolean(client.gsc_site_url),
                    sheetId: client.sheet_id || null,
                    whatsappLine: client.telegram_chat_id || null,
                    lastAdsSync: spend.last_ads_sync || null,
                    lastGoogleAdsSync: spend.last_google_ads_sync || null,
                }
            };
        });

        const workerTable = workers.map((worker) => {
            const workerKey = String(worker.key || '').replace(/^cron:/, '');
            const displayName = Object.keys(WORKER_CRON_MAP).find((name) => WORKER_CRON_MAP[name] === workerKey || WORKER_CRON_MAP[name] === worker.worker_name) || worker.worker_name;
            const linkedCron = cronJobs.find((job) => job.name === WORKER_CRON_MAP[displayName] || job.name === worker.worker_name || job.name === worker.key);
            const hasError = /error|fail|stalled|critical|down/i.test(String(worker.status || '')) || Number(worker.consecutive_failures || 0) > 0;
            return {
                workerKey: worker.key,
                workerName: displayName,
                status: worker.status,
                lastRun: worker.last_run,
                lastSuccess: worker.last_success,
                errorMessage: worker.error_message || '',
                consecutiveFailures: Number(worker.consecutive_failures || 0),
                redLine: hasError,
                cron: linkedCron ? {
                    id: linkedCron.id,
                    name: linkedCron.name,
                    enabled: linkedCron.enabled !== false,
                    nextRunAtMs: linkedCron.state?.nextRunAtMs || null,
                    lastRunAtMs: linkedCron.state?.lastRunAtMs || null,
                    lastStatus: linkedCron.state?.lastStatus || null,
                } : null,
            };
        });

        const sheetConnectivity = serviceSheets.map((sheet) => {
            const latestAudit = sheetAudits.find((row) => row.client_id === sheet.client_id && row.service === sheet.service) || null;
            return {
                clientId: sheet.client_id,
                service: sheet.service,
                sheetId: sheet.sheet_id,
                sheetUrl: sheet.sheet_id ? `https://docs.google.com/spreadsheets/d/${sheet.sheet_id}` : null,
                status: latestAudit ? latestAudit.status : 'unknown',
                lastCheck: latestAudit ? latestAudit.created_at : null,
                note: latestAudit ? latestAudit.note : 'Belum ada audit',
            };
        });

        const waConnectivity = clients.map((client) => {
            const latestQueue = queueRows.find((row) => String(row.client_name || '').toLowerCase() === String(client.nama || '').toLowerCase()) || null;
            return {
                clientId: client.client_id,
                clientName: client.nama,
                phone: client.telegram_chat_id || null,
                status: client.telegram_chat_id ? 'connected' : 'disconnected',
                lastHeartbeat: latestQueue ? latestQueue.created_at : null,
                lastMessageStatus: latestQueue ? latestQueue.status : null,
            };
        });

        const pendingNotifications = queueRows.filter((row) => String(row.status || 'pending').toLowerCase() === 'pending').length;
        const failedNotifications = queueRows.filter((row) => String(row.status || '').toLowerCase() === 'failed').length;
        const lastSent = queueRows.find((row) => String(row.status || '').toLowerCase() === 'sent') || null;
        const dispatcherCron = cronJobs.find((job) => job.name === 'notification-dispatcher') || null;

        const waTransport = {
            configuredClients: waConnectivity.filter((row) => Boolean(row.phone)).length,
            totalClients: waConnectivity.length,
            dispatcherCronEnabled: dispatcherCron ? dispatcherCron.enabled !== false : false,
            dispatcherCronName: dispatcherCron?.name || null,
            pendingNotifications,
            failedNotifications,
            pendingQueue: pendingNotifications,
            failedQueue: failedNotifications,
            lastSentAt: lastSent?.created_at || null,
            channelMode: 'telegram-fallback',
            mode: 'telegram-fallback',
            note: 'WA transport dialihkan sementara via queue + Telegram fallback hingga connector WA aktif penuh.',
        };

        const apiHealth = {
            googleAds: credentialRows.find((row) => /google ads|ads/i.test(String(row.credential_name))) || null,
            ga4: credentialRows.find((row) => /ga4|analytics/i.test(String(row.credential_name))) || null,
            gsc: credentialRows.find((row) => /gsc|search console|webmasters/i.test(String(row.credential_name))) || null,
            meta: credentialRows.find((row) => /meta|facebook/i.test(String(row.credential_name))) || null,
        };

        // Approval Queue
        let approvalQueue = [];
        try {
            approvalQueue = await dbAll(
                `SELECT saq.id, saq.client_id, c.nama AS client_name, saq.action_area, saq.priority,
                        saq.recommendation, saq.delegated_worker, saq.status, saq.approval_status,
                        saq.approval_requested_at, saq.approved_at, saq.created_at,
                        saq.last_run_at, saq.last_result
                 FROM strategy_action_queue saq
                 LEFT JOIN clients c ON c.client_id = saq.client_id
                 ORDER BY CASE 
                   WHEN saq.approval_status = 'approved' AND saq.status = 'proposed' THEN 0
                   WHEN saq.approval_status = 'pending' THEN 1
                   WHEN saq.status = 'done' THEN 3
                   ELSE 2 END,
                          datetime(saq.created_at) DESC
                 LIMIT 100`
            );
        } catch { approvalQueue = []; }

        // Critical Alerts (system_events severity critical/high last 48h)
        let criticalAlerts = [];
        try {
            criticalAlerts = await dbAll(
                `SELECT event_type, severity, summary, source, client_id, last_seen_at, detected_at
                 FROM system_events
                 WHERE severity IN ('critical', 'high', 'warning')
                   AND last_seen_at >= datetime('now', '-48 hours')
                 ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
                          datetime(last_seen_at) DESC
                 LIMIT 30`
            );
        } catch { criticalAlerts = []; }

        // Briefing dispatch health
        let briefingHealth = [];
        try {
            briefingHealth = await dbAll(
                `SELECT channel, status, COUNT(*) AS cnt, MAX(created_at) AS last_dispatch
                 FROM briefing_dispatch_audit
                 WHERE created_at >= datetime('now', '-7 days')
                 GROUP BY channel, status
                 ORDER BY channel, status`
            );
        } catch { briefingHealth = []; }

        let strategyQueueHealth = {
            total: 0,
            pendingApproval: 0,
            stalePendingApproval: 0,
            approvedWaitingExecution: 0,
            staleApprovedWaiting: 0,
            running: 0,
            deadLetter: 0,
            failed24h: 0,
        };
        try {
            const row = await dbGet(
                `SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN approval_status='pending' THEN 1 ELSE 0 END) AS pending_approval,
                    SUM(CASE WHEN approval_status='pending' AND datetime(created_at) <= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS stale_pending_approval,
                    SUM(CASE WHEN approval_status='approved' AND status='proposed' THEN 1 ELSE 0 END) AS approved_waiting,
                    SUM(CASE WHEN approval_status='approved' AND status='proposed' AND datetime(COALESCE(approved_at, created_at)) <= datetime('now', '-2 hours') THEN 1 ELSE 0 END) AS stale_approved_waiting,
                    SUM(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running_count,
                    SUM(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS dead_letter_count,
                    SUM(CASE WHEN status='failed' AND datetime(COALESCE(last_run_at, created_at)) >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS failed_24h
                 FROM strategy_action_queue`
            );
            strategyQueueHealth = {
                total: Number(row?.total || 0),
                pendingApproval: Number(row?.pending_approval || 0),
                stalePendingApproval: Number(row?.stale_pending_approval || 0),
                approvedWaitingExecution: Number(row?.approved_waiting || 0),
                staleApprovedWaiting: Number(row?.stale_approved_waiting || 0),
                running: Number(row?.running_count || 0),
                deadLetter: Number(row?.dead_letter_count || 0),
                failed24h: Number(row?.failed_24h || 0),
            };
        } catch {
            strategyQueueHealth = {
                total: 0,
                pendingApproval: 0,
                stalePendingApproval: 0,
                approvedWaitingExecution: 0,
                staleApprovedWaiting: 0,
                running: 0,
                deadLetter: 0,
                failed24h: 0,
            };
        }

        let briefingQueueHealth = {
            total: 0,
            pending: 0,
            pendingOverSla: 0,
            failed24h: 0,
            sent24h: 0,
            delivered24h: 0,
        };
        try {
            const row = await dbGet(
                `SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count,
                    SUM(CASE WHEN status='pending' AND queued_at IS NOT NULL
                              AND ((julianday('now') - julianday(queued_at)) * 24 * 60) > 45 THEN 1 ELSE 0 END) AS pending_over_sla,
                    SUM(CASE WHEN status='failed' AND datetime(created_at) >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS failed_24h,
                    SUM(CASE WHEN status='sent' AND datetime(created_at) >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS sent_24h,
                    SUM(CASE WHEN delivered_at IS NOT NULL AND datetime(delivered_at) >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS delivered_24h
                 FROM briefing_dispatch_queue`
            );
            briefingQueueHealth = {
                total: Number(row?.total || 0),
                pending: Number(row?.pending_count || 0),
                pendingOverSla: Number(row?.pending_over_sla || 0),
                failed24h: Number(row?.failed_24h || 0),
                sent24h: Number(row?.sent_24h || 0),
                delivered24h: Number(row?.delivered_24h || 0),
            };
        } catch {
            briefingQueueHealth = {
                total: 0,
                pending: 0,
                pendingOverSla: 0,
                failed24h: 0,
                sent24h: 0,
                delivered24h: 0,
            };
        }

        let reconciliationHealth = {
            service: 'google-ads',
            status: 'unknown',
            checked: 0,
            healthy: 0,
            mismatches: 0,
            lastRunAt: null,
            topIssues: [],
        };
        try {
            const latestRun = await dbGet(
                `SELECT run_key, MAX(datetime(created_at)) AS last_run_at
                 FROM daily_reconciliation_audit
                 WHERE service = 'google-ads'
                 GROUP BY run_key
                 ORDER BY datetime(last_run_at) DESC
                 LIMIT 1`
            );

            if (latestRun?.run_key) {
                const [summaryRow, issueRows] = await Promise.all([
                    dbGet(
                        `SELECT COUNT(*) AS checked,
                                SUM(CASE WHEN status = 'healthy' THEN 1 ELSE 0 END) AS healthy,
                                SUM(CASE WHEN status = 'mismatch' THEN 1 ELSE 0 END) AS mismatches,
                                MAX(datetime(created_at)) AS last_run_at
                         FROM daily_reconciliation_audit
                         WHERE service = 'google-ads' AND run_key = ?`,
                        [latestRun.run_key]
                    ),
                    dbAll(
                        `SELECT a.client_id, c.nama AS client_name, a.issue_type, a.lag_hours, a.note, a.created_at
                         FROM daily_reconciliation_audit a
                         LEFT JOIN clients c ON c.client_id = a.client_id
                         WHERE a.service = 'google-ads'
                           AND a.run_key = ?
                           AND a.status = 'mismatch'
                         ORDER BY COALESCE(a.lag_hours, 0) DESC, datetime(a.created_at) DESC
                         LIMIT 3`,
                        [latestRun.run_key]
                    ),
                ]);

                const mismatchCount = Number(summaryRow?.mismatches || 0);
                const checkedCount = Number(summaryRow?.checked || 0);
                reconciliationHealth = {
                    service: 'google-ads',
                    status: mismatchCount > 0 ? 'mismatch' : (checkedCount > 0 ? 'healthy' : 'unknown'),
                    checked: checkedCount,
                    healthy: Number(summaryRow?.healthy || 0),
                    mismatches: mismatchCount,
                    lastRunAt: summaryRow?.last_run_at || latestRun?.last_run_at || null,
                    topIssues: (issueRows || []).map((row) => ({
                        client_id: row.client_id,
                        client_name: row.client_name || row.client_id,
                        issue_type: row.issue_type || null,
                        lag_hours: row.lag_hours != null ? Number(row.lag_hours) : null,
                        note: row.note || '',
                        created_at: row.created_at || null,
                    })),
                };
            }
        } catch {
            reconciliationHealth = {
                service: 'google-ads',
                status: 'unknown',
                checked: 0,
                healthy: 0,
                mismatches: 0,
                lastRunAt: null,
                topIssues: [],
            };
        }

        let rollbackHealth = {
            total: 0,
            pendingApproval: 0,
            approved: 0,
            running: 0,
            done24h: 0,
            failed7d: 0,
        };
        try {
            const row = await dbGet(
                `SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN approval_status='pending' THEN 1 ELSE 0 END) AS pending_approval,
                    SUM(CASE WHEN approval_status='approved' AND status='approved' THEN 1 ELSE 0 END) AS approved_count,
                    SUM(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running_count,
                    SUM(CASE WHEN status='done' AND datetime(COALESCE(executed_at, updated_at, created_at)) >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS done_24h,
                    SUM(CASE WHEN status='failed' AND datetime(COALESCE(executed_at, updated_at, created_at)) >= datetime('now', '-7 days') THEN 1 ELSE 0 END) AS failed_7d
                 FROM strategy_rollback_jobs`
            );
            rollbackHealth = {
                total: Number(row?.total || 0),
                pendingApproval: Number(row?.pending_approval || 0),
                approved: Number(row?.approved_count || 0),
                running: Number(row?.running_count || 0),
                done24h: Number(row?.done_24h || 0),
                failed7d: Number(row?.failed_7d || 0),
            };
        } catch {
            rollbackHealth = {
                total: 0,
                pendingApproval: 0,
                approved: 0,
                running: 0,
                done24h: 0,
                failed7d: 0,
            };
        }

        let learningAuditHealth = {
            pending: 0,
            incomplete: 0,
            error: 0,
            stuck: 0,
            ok: 0,
            total: 0,
            lastEventAt: null,
        };
        let learningAuditRecent = [];
        try {
            const [healthRows, recentRows] = await Promise.all([
                dbAll(
                    `SELECT status, COUNT(*) AS cnt, MAX(created_at) AS last_at
                     FROM client_learning_audit_log
                     WHERE created_at >= datetime('now', '-72 hours')
                     GROUP BY status`
                ),
                dbAll(
                    `SELECT client_id, source, event_type, status, severity, detail, created_at
                     FROM client_learning_audit_log
                     WHERE created_at >= datetime('now', '-72 hours')
                       AND status IN ('ERROR', 'INCOMPLETE', 'STUCK')
                     ORDER BY datetime(created_at) DESC
                     LIMIT 20`
                ),
            ]);

            for (const row of healthRows || []) {
                const key = String(row?.status || '').toUpperCase();
                const count = Number(row?.cnt || 0);
                learningAuditHealth.total += count;
                if (key === 'PENDING') learningAuditHealth.pending += count;
                if (key === 'INCOMPLETE') learningAuditHealth.incomplete += count;
                if (key === 'ERROR') learningAuditHealth.error += count;
                if (key === 'STUCK') learningAuditHealth.stuck += count;
                if (key === 'OK') learningAuditHealth.ok += count;
            }

            learningAuditRecent = recentRows || [];
            learningAuditHealth.lastEventAt = newestTimestamp((recentRows || []).map((row) => row.created_at));
        } catch {
            learningAuditRecent = [];
        }

        // Agency-wide health score
        const totalClients = crm.length;
        const criticalClients = crm.filter((c) => (c.kpi?.businessHealthScore || 0) < 70).length;
        const redLineWorkers = workerTable.filter((w) => w.redLine).length;
        const totalWorkers = workerTable.length;
        const agencyHealthScore = totalClients > 0
            ? Math.max(0, Math.min(100, Math.round(
                100
                - (criticalClients / totalClients) * 40
                - (redLineWorkers / Math.max(1, totalWorkers)) * 30
                - (criticalAlerts.filter((a) => a.severity === 'critical').length > 0 ? 15 : 0)
                - (criticalAlerts.filter((a) => a.severity === 'high').length * 3)
              )))
            : 100;

        const controlPointItems = [
            {
                key: 'workers',
                label: 'Worker Health',
                status: toSignalStatus(
                    redLineWorkers,
                    workerTable.filter((w) => /warning|degraded/i.test(String(w.status || ''))).length
                ),
                metrics: {
                    total: totalWorkers,
                    redLine: redLineWorkers,
                    warning: workerTable.filter((w) => /warning|degraded/i.test(String(w.status || ''))).length,
                },
                summary: `${redLineWorkers} red-line worker, ${totalWorkers - redLineWorkers} lainnya berjalan.`,
                source: 'worker_status',
            },
            {
                key: 'strategy-queue',
                label: 'Strategy Queue',
                status: toSignalStatus(
                    strategyQueueHealth.stalePendingApproval + strategyQueueHealth.deadLetter + strategyQueueHealth.staleApprovedWaiting,
                    strategyQueueHealth.pendingApproval + strategyQueueHealth.failed24h
                ),
                metrics: strategyQueueHealth,
                summary: `${strategyQueueHealth.pendingApproval} pending approval, ${strategyQueueHealth.deadLetter} dead-letter, ${strategyQueueHealth.running} running.`,
                source: 'strategy_action_queue',
            },
            {
                key: 'briefing-delivery',
                label: 'Briefing Delivery',
                status: toSignalStatus(
                    briefingQueueHealth.pendingOverSla + briefingQueueHealth.failed24h,
                    briefingQueueHealth.pending
                ),
                metrics: briefingQueueHealth,
                summary: `${briefingQueueHealth.pending} pending, ${briefingQueueHealth.delivered24h} delivered (24h), ${briefingQueueHealth.failed24h} failed (24h).`,
                source: 'briefing_dispatch_queue',
            },
            {
                key: 'rollback-orchestrator',
                label: 'Rollback Orchestrator',
                status: toSignalStatus(
                    rollbackHealth.failed7d,
                    rollbackHealth.pendingApproval + rollbackHealth.running
                ),
                metrics: rollbackHealth,
                summary: `${rollbackHealth.pendingApproval} pending approval, ${rollbackHealth.running} running, ${rollbackHealth.done24h} done (24h).`,
                source: 'strategy_rollback_jobs',
            },
        ].map((item) => ({
            ...item,
            labelStatus: statusLabel(item.status),
            tone: statusTone(item.status),
        }));

        const statusCounts = controlPointItems.reduce((acc, item) => {
            acc[item.status] = (acc[item.status] || 0) + 1;
            return acc;
        }, { red: 0, yellow: 0, green: 0 });
        const overallStatus = statusCounts.red > 0 ? 'red' : (statusCounts.yellow > 0 ? 'yellow' : 'green');
        const controlPoints = {
            generatedAt: new Date().toISOString(),
            overallStatus,
            overallLabel: statusLabel(overallStatus),
            overallTone: statusTone(overallStatus),
            statusCounts,
            bottlenecks: controlPointItems
                .filter((item) => item.status !== 'green')
                .sort((a, b) => (a.status === 'red' ? -1 : 1) - (b.status === 'red' ? -1 : 1))
                .map((item) => ({
                    key: item.key,
                    label: item.label,
                    status: item.status,
                    summary: item.summary,
                })),
            items: controlPointItems,
        };

        // Compute overallHealth + divisionHealth (required by this endpoint's response)
        // workerTable already has redLine computed; reuse its length
        const _totalWorkers = workerTable.length;
        const _healthyWorkers = workerTable.filter(w => !w.redLine).length;
        const overallHealth = _totalWorkers > 0 ? Math.round((_healthyWorkers / _totalWorkers) * 100) : 100;
        const divisionHealth = {
            google_ads: 0,
            seo: 0,
            meta_ads: 0,
            analytics: 0,
            outbound: 0,
        };

        res.status(200).json({
            generatedAt: new Date().toISOString(),
            // Dashboard KPI fields (also returned by /api/admin/comprehensive)
            agencyHealthScore,
            total_clients: crm.length,
            active_clients: crm.filter((c) => c.status === 'active').length,
            open_alerts: criticalAlerts.length + (strategyQueueHealth.pendingApproval + strategyQueueHealth.stalePendingApproval),
            critical_alerts: criticalAlerts.filter((a) => a.severity === 'critical').length,
            recent_alerts: criticalAlerts.slice(0, 5).map((a) => ({
                id: a.id || null,
                message: a.summary || a.event_type || 'Alert',
                level: a.severity || 'warning',
                worker_name: a.source || 'system',
                client_id: a.client_id || null,
                created_at: a.last_seen_at || a.detected_at,
            })),
            overall_health: overallHealth,
            division_health: divisionHealth,
            controlPoints,
            divisionsAndClients: crm,
            workers: workerTable,
            cronJobs,
            infrastructure: {
                taskChecklist: infraTasks,
                pipelineChecklist: pipelineTasks,
                taskDocPath: 'docs/TASK.md',
                pipelineDocPath: 'PIPELINE_ARCHITECTURE.md',
            },
            skills,
            connectivity: {
                sheets: sheetConnectivity,
                whatsapp: waConnectivity,
                whatsappTransport: waTransport,
            },
            apiHealth,
            approvalQueue,
            criticalAlerts,
            briefingHealth,
            reconciliationHealth,
            learningAuditHealth,
            learningAuditRecent,
            reportCache: caches.slice(0, 50),
            chart_data: await dbAll(`
                WITH google_monthly AS (
                    SELECT strftime('%Y-%m', day_key) AS label,
                           SUM(spend) AS spend,
                           SUM(conversions) AS conversions
                    FROM (${buildLatestGoogleAdsCampaignDaySubquery("datetime(timestamp) >= date('now','-6 months')")})
                    GROUP BY strftime('%Y-%m', day_key)
                ),
                meta_monthly AS (
                    SELECT strftime('%Y-%m', timestamp) AS label,
                           ROUND(SUM(spend)) AS spend,
                           SUM(conversions) AS conversions
                    FROM ads_snapshots
                    WHERE datetime(timestamp) >= date('now','-6 months')
                      AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')
                    GROUP BY strftime('%Y-%m', timestamp)
                ),
                combined AS (
                    SELECT label, spend, conversions FROM google_monthly
                    UNION ALL
                    SELECT label, spend, conversions FROM meta_monthly
                )
                SELECT label,
                       ROUND(SUM(spend)) AS spend,
                       SUM(conversions) AS conversions
                FROM combined
                GROUP BY label
                ORDER BY label ASC`).catch(() => []),
        });
    } catch (error) {
        res.status(500).json({ error: `Failed to build admin dashboard payload: ${error.message}` });
    }
});

// ── Dashboard Lite (fast-loading command center) ──────────────────────────────
app.get('/api/admin/dashboard-lite', requireAdminAuth, async (_req, res) => {
    try {
        const [clientCount, queueStats, workerRows, alertRows] = await Promise.all([
            dbGet(`SELECT COUNT(*) as c FROM clients WHERE status='active'`),
            dbGet(`SELECT
                SUM(CASE WHEN queue_type='brain' AND approval_status='pending' THEN 1 ELSE 0 END) AS brain,
                SUM(CASE WHEN queue_type='human' AND approval_status='pending' THEN 1 ELSE 0 END) AS human,
                SUM(CASE WHEN queue_type='worker' AND approval_status='pending' THEN 1 ELSE 0 END) AS worker,
                SUM(CASE WHEN approval_status='pending' AND created_at < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale_24h
             FROM strategy_action_queue WHERE approval_status IN ('pending','approved')`),
            dbAll(`SELECT worker_name, status, last_run, consecutive_failures FROM worker_status`),
            dbGet(`SELECT COUNT(*) as c FROM cns_alerts WHERE resolved_at IS NULL AND level IN ('critical','high')`),
        ]);

        const workers = workerRows || [];
        const total = workers.length;
        const failing = workers.filter(w => /error|fail|down/i.test(String(w.status || '')) || Number(w.consecutive_failures || 0) > 2).length;
        const activeClients = clientCount?.c || 0;
        const pending = Number(queueStats?.human || 0);

        // Phase counts
        const phaseRows = await dbAll(`
            SELECT COALESCE(phase_current, 'LEARNING') as phase, COUNT(*) as cnt
            FROM clients WHERE status='active' GROUP BY phase_current
        `).catch(() => []);
        const phaseCounts = { LEARNING: 0, IMPLEMENT: 0, WINNING: 0, MAINTAIN: 0 };
        phaseRows.forEach(r => {
            const p = (r.phase || 'LEARNING').toUpperCase();
            if (p === 'LEARNING' || p === 'TESTING') phaseCounts.LEARNING += Number(r.cnt || 0);
            else if (p === 'IMPLEMENT' || p === 'SCALE') phaseCounts.IMPLEMENT += Number(r.cnt || 0);
            else if (p === 'WINNING' || p === 'WIN') phaseCounts.WINNING += Number(r.cnt || 0);
            else if (p === 'MAINTAIN') phaseCounts.MAINTAIN += Number(r.cnt || 0);
            else phaseCounts.LEARNING += Number(r.cnt || 0);
        });

        // AI triggers (skill cron status)
        const skillRows = await dbAll(`SELECT skill_name, last_run, status FROM skill_trigger_log ORDER BY last_run DESC LIMIT 10`).catch(() => []);
        const aiTriggers = {};
        ['learning', 'scoring', 'execute', 'strategy'].forEach((key, i) => {
            const row = skillRows[i];
            aiTriggers[key] = row ? { status: row.status || 'idle', lastRun: row.last_run } : null;
        });

        res.json({
            activeClients,
            phaseCounts,
            queue: { pending, running: Number(queueStats?.worker || 0), stale24h: Number(queueStats?.stale_24h || 0) },
            workers: { total, failing, idle: total - failing },
            alerts: { critical: Number(alertRows?.c || 0), warning: 0, info: 0 },
            aiTriggers,
            timestamp: new Date().toISOString(),
        });
    } catch (e) {
        res.status(500).json({ error: `dashboard-lite error: ${e.message}` });
    }
});

// ── Daily Changes (what changed today) ─────────────────────────────────────────
app.get('/api/admin/dashboard/daily-changes', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`
            SELECT event_type as title, summary as description, severity,
                   last_seen_at as timestamp, 'system' as source
            FROM system_events
            WHERE last_seen_at >= datetime('now', '-24 hours')
            ORDER BY datetime(last_seen_at) DESC
            LIMIT 50
        `).catch(() => []);

        const changes = rows.map(r => ({
            title: r.title || 'Event',
            description: r.description || r.title || '',
            severity: r.severity || 'info',
            timestamp: r.timestamp,
        }));

        res.json({ changes, count: changes.length, lastUpdated: new Date().toISOString() });
    } catch (e) {
        res.status(500).json({ error: `daily-changes error: ${e.message}` });
    }
});

// ── Division Health (per-division status) ──────────────────────────────────────
app.get('/api/admin/division-health', requireAdminAuth, async (_req, res) => {
    try {
        const scores = await dbAll(`
            SELECT 'google_ads' as division, ROUND(AVG(google_ads_score)) as score, MAX(created_at) as last_run
            FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'seo', ROUND(AVG(seo_score)), MAX(created_at) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'meta_ads', ROUND(AVG(meta_ads_score)), MAX(created_at) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'analytics', ROUND(AVG(analytics_score)), MAX(created_at) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
            UNION ALL
            SELECT 'bi', ROUND(AVG(bi_score)), MAX(created_at) FROM division_scores WHERE created_at >= datetime('now', '-7 days')
        `).catch(() => []);

        const health = scores.map(s => {
            const score = Number(s.score || 0);
            let status = 'idle';
            if (score >= 70) status = 'healthy';
            else if (score >= 40) status = 'warning';
            else if (score > 0) status = 'error';
            return { division: s.division, status, lastRun: s.last_run };
        });

        res.json(health);
    } catch (e) {
        res.status(500).json({ error: `division-health error: ${e.message}` });
    }
});

// ── Worker Status (admin namespace) ────────────────────────────────────────────
app.get('/api/admin/workers/status', requireAdminAuth, async (_req, res) => {
    try {
        const workers = await dbAll(`
            SELECT worker_name as workerName, status, last_run as lastRun,
                   last_success as lastSuccess, consecutive_failures as consecutiveFailures,
                   error_message as errorMessage
            FROM worker_status ORDER BY last_run DESC
        `);
        res.json({ workers });
    } catch (e) {
        res.status(500).json({ error: `workers status error: ${e.message}` });
    }
});

// ─── Playbooks DB Table ──────────────────────────────────────────────────────
db.run(`CREATE TABLE IF NOT EXISTS playbooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    niche TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    division TEXT DEFAULT 'general',
    client_count INTEGER DEFAULT 0,
    win_rate INTEGER DEFAULT 0,
    strategies_json TEXT DEFAULT '[]',
    metadata_json TEXT DEFAULT '{}',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`, function(err) {
    if (err) { console.warn('[Playbooks] Table creation failed:', err.message); return; }
    // Migrate file-based playbooks to DB (once, on startup)
    const PLAYBOOKS_DIR = path.join(WORKSPACE, 'memory', 'playbooks');
    try {
        if (!fs.existsSync(PLAYBOOKS_DIR)) return;
        db.get(`SELECT COUNT(*) as c FROM playbooks`, [], (e, r) => {
            if (e || (r && r.c > 0)) return;
            const files = fs.readdirSync(PLAYBOOKS_DIR).filter(f => f.endsWith('.json'));
            for (const f of files) {
                try {
                    const data = JSON.parse(fs.readFileSync(path.join(PLAYBOOKS_DIR, f), 'utf8'));
                    const niche = f.replace('.json', '');
                    db.run(
                        `INSERT OR IGNORE INTO playbooks (niche, title, division, client_count, win_rate, strategies_json, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        [niche, data.title || niche, data.division || 'general', data.clientCount || 0, data.winRate || 0,
                         JSON.stringify(data.strategies || []), JSON.stringify({ generatedFrom: data.generatedFrom, niche: data.niche })]
                    );
                } catch (_) {}
            }
            console.log('[Playbooks] Migrated file-based playbooks to DB');
        });
    } catch (e) { console.warn('[Playbooks] Migration skipped:', e.message); }
});

// Playbooks DB routes (must be BEFORE mountP2Routes to avoid conflict with /:niche)
app.get('/api/admin/playbooks/db', requireAdminAuth, (req, res) => {
    const division = req.query.division;
    let sql = `SELECT * FROM playbooks`;
    const params = [];
    if (division && division !== 'all') { sql += ` WHERE division = ?`; params.push(division); }
    sql += ` ORDER BY updated_at DESC`;
    db.all(sql, params, (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const playbooks = (rows || []).map(r => ({
            ...r,
            strategies: parseJsonSafe(r.strategies_json, []),
            metadata: parseJsonSafe(r.metadata_json, {}),
        }));
        res.json({ playbooks, timestamp: new Date().toISOString() });
    });
});
app.get('/api/admin/playbooks/db/:niche', requireAdminAuth, (req, res) => {
    const niche = String(req.params.niche || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!niche) return res.status(400).json({ error: 'Invalid niche' });
    db.get(`SELECT * FROM playbooks WHERE niche = ?`, [niche], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!row) return res.status(404).json({ error: 'Playbook not found' });
        res.json({ ...row, strategies: parseJsonSafe(row.strategies_json, []), metadata: parseJsonSafe(row.metadata_json, {}) });
    });
});
app.put('/api/admin/playbooks/db/:niche', requireAdminAuth, (req, res) => {
    const niche = String(req.params.niche || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!niche) return res.status(400).json({ error: 'Invalid niche' });
    const { title, division, client_count, win_rate, strategies, metadata } = req.body || {};
    db.run(
        `INSERT INTO playbooks (niche, title, division, client_count, win_rate, strategies_json, metadata_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(niche) DO UPDATE SET title=excluded.title, division=excluded.division, client_count=excluded.client_count,
         win_rate=excluded.win_rate, strategies_json=excluded.strategies_json, metadata_json=excluded.metadata_json, updated_at=excluded.updated_at`,
        [niche, title || niche, division || 'general', client_count || 0, win_rate || 0,
         JSON.stringify(strategies || []), JSON.stringify(metadata || {})],
        function(err) {
            if (err) return res.status(500).json({ error: err.message });
            const PLAYBOOKS_DIR = path.join(WORKSPACE, 'memory', 'playbooks');
            if (!fs.existsSync(PLAYBOOKS_DIR)) fs.mkdirSync(PLAYBOOKS_DIR, { recursive: true });
            try {
                fs.writeFileSync(path.join(PLAYBOOKS_DIR, `${niche}.json`), JSON.stringify({
                    title: title || niche, niche, division, clientCount: client_count, winRate: win_rate,
                    strategies: strategies || [], updatedAt: new Date().toISOString(), ...metadata
                }, null, 2));
            } catch (_) {}
            res.json({ success: true, id: this.lastID, niche });
        }
    );
});
app.delete('/api/admin/playbooks/db/:niche', requireAdminAuth, (req, res) => {
    const niche = String(req.params.niche || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!niche) return res.status(400).json({ error: 'Invalid niche' });
    db.run(`DELETE FROM playbooks WHERE niche = ?`, [niche], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, deleted: this.changes });
    });
});

// ─── Phase 2: Admin API Endpoints ────────────────────────────────────────────
mountP2Routes(app, { requireAdminAuth, db, dbGet, dbAll, parseJsonSafe });

// ─── Phase A3: Brain Provider Config Endpoints ────────────────────────────────
mountBrainConfigRoutes(app, { requireAdminAuth });

app.post('/api/admin/workers/run', requireAdminAuth, validateBody(schemas.workerAction), async (req, res) => {
    try {
        const normalized = validateAndFormatRow([req.body?.worker_id], ['string']);
        const workerName = String(normalized[0] || '').trim();
        const workerKey = workerName.replace(/^cron:/, '');
        const friendlyWorkerName = Object.keys(WORKER_CRON_MAP).find((name) => (
            name === workerName || name === workerKey || WORKER_CRON_MAP[name] === workerKey
        ));
        const mappedTask = WORKER_TASK_MAP[workerName]
            || WORKER_TASK_MAP[workerKey]
            || (friendlyWorkerName ? WORKER_TASK_MAP[friendlyWorkerName] : '')
            || (ALLOWED_TASKS.has(workerKey) ? workerKey : '')
            || String(req.body?.task || '').trim();
        if (!mappedTask) {
            // Fallback: trust the worker_id as the task name for admin override.
            // The worker_id is the worker_name from worker_status table; executor accepts the script name.
            const fallback = String(workerName || workerKey || '').trim();
            if (fallback) {
                // Verify the worker is known in worker_status to prevent arbitrary execution
                const known = await dbGet(
                    `SELECT 1 FROM worker_status WHERE worker_name = ? LIMIT 1`,
                    [fallback]
                ).catch(() => null);
                if (known) {
                    // Allow executor to handle directly via scripts/executor.js <task>
                    const direct = `node scripts/executor.js ${fallback}`;
                    runDetached(direct, (error, stdout, stderr) => {
                        if (error) {
                            res.status(500).json({ error: `Run failed: ${stderr || error.message}` });
                            return;
                        }
                        res.status(200).json({ success: true, task: fallback, output: String(stdout || '').slice(0, 800) });
                    });
                    return;
                }
            }
            res.status(400).json({ error: 'Missing workerName/task.' });
            return;
        }

        const policy = evaluateTaskSkillPolicy(mappedTask);
        if (!policy.allowed) {
            await logDecisionAudit({
                clientId: null,
                decisionType: 'task_execution_blocked',
                reportType: null,
                decisionPayload: {
                    source: 'admin-workers-run',
                    task: mappedTask,
                    reason: policy.reason,
                    missingSkills: policy.missingSkills,
                    disabledSkills: policy.disabledSkills,
                },
                skillExpected: policy.expectedSkills.join(',') || 'unmapped',
                skillUsed: 'blocked',
                complianceStatus: 'blocked',
                fallbackUsed: false,
                confidenceScore: 0,
            });

            res.status(403).json({
                error: `no-skill-no-action: ${mappedTask} blocked`,
                reason: policy.reason,
                expectedSkills: policy.expectedSkills,
                missingSkills: policy.missingSkills,
                disabledSkills: policy.disabledSkills,
            });
            return;
        }

        runDetached(`node scripts/executor.js ${mappedTask}`, (error, stdout, stderr) => {
            if (error) {
                res.status(500).json({ error: `Run failed: ${stderr || error.message}` });
                return;
            }
            res.status(200).json({ success: true, task: mappedTask, output: String(stdout || '').slice(0, 800) });
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/workers/pause', requireAdminAuth, validateBody(schemas.workerAction), async (req, res) => {
    try {
        const row = validateAndFormatRow([req.body?.worker_id, req.body?.mode], ['string', 'string']);
        const workerName = String(row[0] || '').trim();
        const mode = String(row[1] || 'pause').trim().toLowerCase();
        const workerKey = workerName.replace(/^cron:/, '');
        const cronNameHint = WORKER_CRON_MAP[workerName]
            || WORKER_CRON_MAP[workerKey]
            || String(req.body?.cronName || '').trim();
        if (!workerName) {
            res.status(400).json({ error: 'worker_id/cronName tidak valid.' });
            return;
        }

        // Try to fetch live cron list, but don't let a gateway outage break pause/resume.
        let jobs = [];
        try {
            const listRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 8000);
            const listPayload = parseJsonSafe(listRaw, {});
            jobs = Array.isArray(listPayload) ? listPayload : (listPayload.jobs || []);
        } catch (listErr) {
            // Gateway may be down — we will fall back to ADMIN_CRON_JOBS below.
        }

        // Try multiple candidates: map hint, worker_id, stripped key, then ADMIN_CRON_JOBS offline fallback.
        const candidates = Array.from(new Set([cronNameHint, workerName, workerKey].filter(Boolean)));
        let target = jobs.find((job) => candidates.includes(job.name));
        if (!target) {
            const adminJob = ADMIN_CRON_JOBS.find((job) => candidates.includes(job.name));
            if (adminJob) target = { id: adminJob.id, name: adminJob.name };
        }
        if (!target || !target.id) {
            res.status(404).json({ error: `Cron job ${candidates.join('/') || workerName} tidak ditemukan.` });
            return;
        }

        const cmd = mode === 'resume'
            ? `cd ${WORKSPACE} && openclaw cron enable ${target.id}`
            : `cd ${WORKSPACE} && openclaw cron disable ${target.id}`;
        try {
            await runCommand(cmd, 12000);
        } catch (cmdErr) {
            res.status(503).json({
                error: `Cron gateway tidak tersedia: ${cmdErr.message || cmdErr}`,
                cronName: target.name,
                cronId: target.id,
                mode,
            });
            return;
        }
        res.status(200).json({ success: true, cronName: target.name, cronId: target.id, mode });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/workers/reset', requireAdminAuth, validateBody(schemas.workerAction), async (req, res) => {
    try {
        const row = validateAndFormatRow([req.body?.worker_id], ['string']);
        const workerName = String(row[0] || '').trim();
        const workerKey = workerName.replace(/^cron:/, '');
        const cronNameHint = WORKER_CRON_MAP[workerName]
            || WORKER_CRON_MAP[workerKey]
            || String(req.body?.cronName || '').trim();

        if (!workerName) {
            res.status(400).json({ error: 'worker_id/cronName tidak valid.' });
            return;
        }

        // Resolve cron job (live list, fallback to ADMIN_CRON_JOBS if gateway is down).
        let jobs = [];
        try {
            const listRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 8000);
            const listPayload = parseJsonSafe(listRaw, {});
            jobs = Array.isArray(listPayload) ? listPayload : (listPayload.jobs || []);
        } catch (listErr) {
            // gateway offline — fall back to ADMIN_CRON_JOBS below
        }

        const candidates = Array.from(new Set([cronNameHint, workerName, workerKey].filter(Boolean)));
        let target = jobs.find((job) => candidates.includes(job.name));
        if (!target) {
            const adminJob = ADMIN_CRON_JOBS.find((job) => candidates.includes(job.name));
            if (adminJob) target = { id: adminJob.id, name: adminJob.name };
        }

        const cronReenabled = target && target.id;
        if (cronReenabled) {
            try {
                await runCommand(`cd ${WORKSPACE} && openclaw cron enable ${target.id}`, 12000);
            } catch (cmdErr) {
                res.status(503).json({
                    error: `Cron gateway tidak tersedia: ${cmdErr.message || cmdErr}`,
                    cronName: target.name,
                    cronId: target.id,
                });
                return;
            }
        }

        // Clear DB worker_status row (best-effort, do not block on missing row).
        const dbReset = await dbRun(
            `UPDATE worker_status
                SET status = 'active',
                    consecutive_failures = 0,
                    error_message = NULL,
                    disabled_at = NULL,
                    disabled_reason = NULL,
                    last_stale_marked_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
              WHERE worker_name = ? OR key LIKE ?`,
            [workerName, `${workerName}|%`]
        ).catch((dbErr) => ({ error: dbErr.message }));

        if (dbReset && dbReset.error) {
            res.status(500).json({
                error: `Reset DB gagal: ${dbReset.error}`,
                workerName,
                cronReenabled,
                cronName: target ? target.name : null,
                cronId: target ? target.id : null,
            });
            return;
        }

        res.status(200).json({
            success: true,
            workerName,
            cronReenabled: Boolean(cronReenabled),
            cronName: target ? target.name : null,
            cronId: target ? target.id : null,
            dbRowsUpdated: dbReset && typeof dbReset.changes === 'number' ? dbReset.changes : 0,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/clients/:id/pull-latest', requireAdminAuth, validateBody(schemas.clientPullLatest), async (req, res) => {
    const clientRef = String(req.params.id || '').trim();
    try {
        if (!clientRef) {
            res.status(400).json({ error: 'Missing client identifier.' });
            return;
        }

        const requestedSources = Array.isArray(req.body?.sources)
            ? req.body.sources.map((entry) => String(entry || '').trim()).filter(Boolean)
            : [];
        const cleanMapping = req.body?.cleanMapping !== false;

        if (cleanMapping) {
            await syncServiceSheets({ prune: false });
        }

        const report = await pullLatestClientMetrics(clientRef, requestedSources);
        const failed = report.result.filter((item) => item.status === 'failed');
        const statusCode = failed.length ? 207 : 200;
        const isSourceSuccess = (value) => {
            const key = String(value || '').toLowerCase();
            return key === 'ok' || key === 'success' || key === 'done';
        };

        res.status(statusCode).json({
            success: failed.length === 0,
            cleanMapping,
            ...report,
        });

        // Queue AI command: "new data synced, review and update strategy"
        queueAICommand('post-sync-review', clientRef, {
            sources: requestedSources,
            successCount: report.result.filter((i) => isSourceSuccess(i?.status)).length,
            failedCount: failed.length,
            hint: 'Data klien baru di-sync. Review dan update insight/strategi jika ada perubahan signifikan.',
        });

        const syncResultRows = Array.isArray(report?.result) ? report.result : [];
        const successCount = syncResultRows.filter((item) => isSourceSuccess(item?.status)).length;
        const sourceRef = `manual-sync:${Date.now()}`;

        if (successCount === 0) {
            recordLearningAuditEntry({
                clientId: clientRef,
                source: 'manual-sync',
                sourceRef,
                eventType: 'manual_sync_without_new_data',
                status: 'INCOMPLETE',
                detail: 'Manual sync selesai tetapi tidak ada source yang berhasil disinkronkan.',
                nextStep: 'cek credential/source sync lalu ulangi manual sync',
                alert: true,
                alertEventType: 'manual_sync_without_new_data',
                meta: {
                    requestedSources,
                    failedCount: failed.length,
                    totalSources: syncResultRows.length,
                },
            }).catch((err) => {
                console.warn('[manual-sync] failed to write learning audit:', err.message);
            });
        } else {
            triggerLearningPipelineAfterDataEvent({
                clientId: clientRef,
                source: 'manual-sync',
                sourceRef,
                triggeredBy: 'manual_sync',
                importRows: successCount,
                sheetUpdated: cleanMapping,
                detail: `Manual sync selesai. source_ok=${successCount}, source_failed=${failed.length}.`,
            }).catch((err) => {
                console.warn('[manual-sync] learning trigger failed:', err.message);
            });
        }
    } catch (error) {
        if (clientRef) {
            recordLearningAuditEntry({
                clientId: clientRef,
                source: 'manual-sync',
                sourceRef: `manual-sync-error:${Date.now()}`,
                eventType: 'manual_sync_runtime_error',
                status: 'ERROR',
                detail: `Manual sync error: ${String(error.message || error).slice(0, 800)}`,
                nextStep: 'cek source sync, credential, dan worker health sebelum retry',
                alert: true,
                alertEventType: 'manual_sync_runtime_error',
            }).catch((err) => {
                console.warn('[manual-sync] failed to write error audit:', err.message);
            });
        }
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/skills', requireAdminAuth, (_req, res) => {
    try {
        const dir = path.join(WORKSPACE, 'skills');
        const toggles = readSkillToggles();
        const skills = fs.readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => ({ name: entry.name, enabled: toggles[entry.name] !== false }))
            .sort((a, b) => a.name.localeCompare(b.name));
        res.status(200).json({ skills });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/learning-control-map', requireAdminAuth, async (_req, res) => {
    try {
        const requiredSkills = [
            'excel-data-import',
            'google-sheet-api',
            'data-analysis',
            'agency-os',
            'self-improving',
            'performance-reporter',
            'alert-engine',
            'supervision',
        ];

        const dir = path.join(WORKSPACE, 'skills');
        const toggles = readSkillToggles();
        const availableSkills = fs.existsSync(dir)
            ? fs.readdirSync(dir, { withFileTypes: true })
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name)
            : [];

        const availableNormalized = availableSkills.map((name) => ({
            name,
            token: normalizeSkillToken(name),
        }));

        const mappedSkills = requiredSkills.map((required) => {
            const requiredToken = normalizeSkillToken(required);

            const exact = availableNormalized.find((skill) => skill.token === requiredToken) || null;
            const fuzzy = exact || availableNormalized.find((skill) => (
                skill.token.includes(requiredToken) || requiredToken.includes(skill.token)
            )) || null;

            const resolvedName = fuzzy?.name || null;
            return {
                required,
                resolvedSkill: resolvedName,
                exists: Boolean(resolvedName),
                enabled: resolvedName ? toggles[resolvedName] !== false : false,
            };
        });

        const [auditSummaryRows, recentRows] = await Promise.all([
            dbAll(
                `SELECT status, COUNT(*) AS cnt
                 FROM client_learning_audit_log
                 WHERE created_at >= datetime('now', '-72 hours')
                 GROUP BY status`
            ).catch(() => []),
            dbAll(
                `SELECT client_id, source, event_type, status, severity, detail, created_at
                 FROM client_learning_audit_log
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`
            ).catch(() => []),
        ]);

        const auditSummary = {
            ok: 0,
            pending: 0,
            incomplete: 0,
            error: 0,
            stuck: 0,
            total: 0,
        };
        for (const row of auditSummaryRows || []) {
            const key = String(row?.status || '').toUpperCase();
            const count = Number(row?.cnt || 0);
            auditSummary.total += count;
            if (key === 'OK') auditSummary.ok += count;
            if (key === 'PENDING') auditSummary.pending += count;
            if (key === 'INCOMPLETE') auditSummary.incomplete += count;
            if (key === 'ERROR') auditSummary.error += count;
            if (key === 'STUCK') auditSummary.stuck += count;
        }

        const pipeline = [
            { key: 'IMPORT_DATA', label: 'Import Data', ownerSkill: 'excel-data-import' },
            { key: 'UPLOAD_TO_SHEET', label: 'Upload to Sheet', ownerSkill: 'google-sheet-api' },
            { key: 'UPDATE_DB_RAG', label: 'Update DB and RAG', ownerSkill: 'agency-os' },
            { key: 'MIRROR_DB_MEMORY', label: 'Worker Mirror DB <-> Memory', ownerSkill: 'self-improving' },
            { key: 'TRIGGER_AI_LEARNING', label: 'Trigger AI Learning Engine', ownerSkill: 'data-analysis' },
            { key: 'COMPOSE_STRATEGY_INSIGHT', label: 'Compose Strategy and Insight', ownerSkill: 'performance-reporter' },
            { key: 'ALERT_STATUS_UPDATE', label: 'Alert and Status Update', ownerSkill: 'alert-engine/supervision' },
        ].map((step) => ({
            ...step,
            status: auditSummary.error > 0 ? 'warning' : 'ready',
        }));

        const checklist = {
            dataStatusFresh: auditSummary.pending === 0,
            uploadSheetDbRagLogged: auditSummary.total > 0,
            learningAlerted: (auditSummary.pending + auditSummary.error + auditSummary.incomplete + auditSummary.stuck) > 0,
            historyCaptured: Array.isArray(recentRows) && recentRows.length > 0,
            ownerNextStep: 'import -> learning ulang -> approve strategi -> tracking outcome',
        };

        res.json({
            generatedAt: new Date().toISOString(),
            pipeline,
            skills: mappedSkills,
            auditSummary,
            checklist,
            recentAudits: recentRows,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/skills/toggle', requireAdminAuth, validateBody(schemas.skillToggle), (req, res) => {
    try {
        const row = validateAndFormatRow([req.body?.skillName || req.body?.skill_id || req.body?.name], ['string']);
        const skillName = String(row[0] || '').trim();
        const enabled = Boolean(req.body?.enabled);
        if (!skillName) {
            res.status(400).json({ error: 'Missing skillName.' });
            return;
        }
        const skillPath = path.join(WORKSPACE, 'skills', skillName);
        if (!fs.existsSync(skillPath)) {
            res.status(404).json({ error: `Skill not found: ${skillName}` });
            return;
        }
        const toggles = readSkillToggles();
        toggles[skillName] = enabled;
        writeSkillToggles(toggles);
        res.status(200).json({ success: true, skillName, enabled });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ─── Data Import Endpoint ──────────────────────────────────────────────────────
app.post('/api/admin/clients/:id/import-data', requireAdminAuth, upload.single('file'), async (req, res) => {
    const clientId = String(req.params.id || '').trim();
    try {
        const { format = 'csv', data, sheetId, tabName } = req.body || {};

        let csvData = data;
        let xlsxBuffer = null;
        let resolvedFormat = format;
        if (req.file) {
            const lowerName = String(req.file.originalname || '').toLowerCase();
            const isXlsxMime = /spreadsheetml|excel|vnd\.ms-excel/.test(String(req.file.mimetype || ''));
            const isXlsxExt = /\.xlsx$/.test(lowerName) || /\.xls$/.test(lowerName);
            if (isXlsxMime || isXlsxExt) {
                xlsxBuffer = req.file.buffer;
                resolvedFormat = 'xlsx';
            } else {
                csvData = req.file.buffer.toString('utf8');
            }
        }

        if (!clientId || (!csvData && !xlsxBuffer)) {
            return res.status(400).json({ error: 'Missing clientId or data/file' });
        }

        let importedRows = [];

        // Parse based on format
        if (resolvedFormat === 'xlsx') {
            importedRows = parseXLSX(xlsxBuffer);
        } else if (resolvedFormat === 'csv') {
            importedRows = await parseCSV(csvData);
        } else if (resolvedFormat === 'json') {
            importedRows = parseJSON(csvData);
        } else {
            return res.status(400).json({ error: `Unsupported format: ${resolvedFormat}. Use 'csv', 'json', or 'xlsx'` });
        }

        if (!importedRows || importedRows.length === 0) {
            return res.status(400).json({ error: 'No valid rows found in data' });
        }

        const sourceType = String(req.body?.sourceType || 'google-ads').trim();

        // Auto-resolve sheet_id from client DB if not provided
        let resolvedSheetId = sheetId || null;
        if (!resolvedSheetId) {
            const clientRow = await dbGet(`SELECT sheet_id FROM clients WHERE client_id=?`, [clientId]);
            if (clientRow?.sheet_id) resolvedSheetId = clientRow.sheet_id;
        }

        const sourceLabel = {
            'google-ads': 'Google Ads',
            'meta-ads': 'Meta Ads',
            'analytics': 'GA4',
            'gsc': 'GSC',
        }[sourceType] || sourceType;

        function buildTabNameFromDate(rawDate) {
            const normalized = normalizeDateString(rawDate);
            const dateObj = /^\d{4}-\d{2}-\d{2}$/.test(normalized)
                ? new Date(`${normalized}T00:00:00+07:00`)
                : new Date();
            const monthYear = dateObj.toLocaleDateString('en-US', {
                month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta',
            }).replace(/\s+/g, '_');
            return `${sourceLabel}_${monthYear}`;
        }

        // Build SOP tab name(s) based on actual row date(s) unless explicit tabName is set.
        let resolvedTabName = tabName || null;
        let resolvedTabNames = [];
        if (!resolvedTabName && resolvedSheetId) {
            const latestDateRow = importedRows
                .map((r) => r.date || r.Date || r.tanggal || r.Tanggal || r['segment date'] || r['tanggal hari'])
                .filter(Boolean)
                .map((d) => normalizeDateString(d))
                .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
                .sort()
                .pop();
            resolvedTabName = buildTabNameFromDate(latestDateRow || new Date().toISOString().split('T')[0]);
        }

        // Get Sheets auth if we have a sheet to push to
        let auth = null;
        if (resolvedSheetId) {
            try {
                const saPath = path.resolve(WORKSPACE, 'config', 'service_account.json');
                auth = new (require('googleapis').google.auth.GoogleAuth)({
                    keyFile: saPath,
                    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
                });
            } catch (e) {
                console.warn(`[Import] Sheets auth error:`, e.message);
            }
        }

        // Ingest to DB and push to Sheet.
        // If no explicit tabName is provided, auto-split rows by month from row date.
        let result;
        if (resolvedSheetId && auth && !tabName) {
            const groups = new Map();
            for (const row of importedRows) {
                const rawDate = row.date || row.Date || row.tanggal || row.Tanggal || row['segment date'] || row['tanggal hari'];
                const targetTab = buildTabNameFromDate(rawDate);
                if (!groups.has(targetTab)) groups.set(targetTab, []);
                groups.get(targetTab).push(row);
            }

            let totalNormalized = 0;
            let totalInserted = 0;
            let totalErrors = 0;
            for (const [targetTab, rows] of groups.entries()) {
                const partial = await ingestData(clientId, rows, resolvedSheetId, targetTab, auth);
                totalNormalized += Number(partial.normalized || 0);
                totalInserted += Number(partial.inserted || 0);
                totalErrors += Number(partial.errors || 0);
                resolvedTabNames.push(targetTab);
            }
            resolvedTabName = resolvedTabNames.length === 1 ? resolvedTabNames[0] : null;
            result = {
                normalized: totalNormalized,
                inserted: totalInserted,
                errors: totalErrors,
                message: `✅ Imported ${totalNormalized} rows, ${totalErrors} errors`,
            };
        } else {
            result = await ingestData(clientId, importedRows, resolvedSheetId, resolvedTabName, auth);
            if (resolvedTabName) resolvedTabNames = [resolvedTabName];
        }

        // Record to data_status table
        const dates = importedRows
            .map(r => r.date || r.Date || r.tanggal || r.Tanggal || r['segment date'] || r['tanggal hari'])
            .filter(Boolean)
            .map((d) => normalizeDateString(d))
            .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
            .sort();
        const lastDate = dates[dates.length - 1] || null;
        await recordDataImport(clientId, sourceType, result.normalized, lastDate).catch(() => {});

        // For meta-ads: also sync normalized rows into ads_snapshots so AI learning can read them.
        if (sourceType === 'meta-ads' && importedRows.length > 0) {
            const normKey = (val) => String(val || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
            for (const row of importedRows) {
                try {
                    const dateRaw = row.date || row.Date || row.tanggal || row['segment date'] || row['tanggal hari'];
                    const dateStr = (() => {
                        const s = String(dateRaw || '').trim();
                        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
                        const d = new Date(s);
                        return Number.isFinite(d.getTime()) ? d.toISOString().split('T')[0] : new Date().toISOString().split('T')[0];
                    })();
                    const parseN = (v) => { const n = parseFloat(String(v || '0').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) ? n : 0; };
                    const clicks = Math.round(parseN(row.clicks || row.klik || row.click || row[normKey('Klik')] || 0));
                    const impressions = Math.round(parseN(row.impressions || row.tayangan || row.impr || row[normKey('Tayangan')] || 0));
                    const spend = parseN(row['amount spent'] || row.spend || row.cost || row.biaya || row[normKey('Ad Spend (Rp)')] || 0);
                    const conversions = parseN(row.conversions || row.konversi || row.results || row[normKey('Konversi')] || 0);
                    const cpa = conversions > 0 ? Math.round(spend / conversions) : 0;
                    await dbRun(
                        `INSERT INTO ads_snapshots (client_id, platform, clicks, impressions, spend, conversions, cpa, timestamp)
                         VALUES (?, 'meta', ?, ?, ?, ?, ?, ?)`,
                        [clientId, clicks, impressions, spend, conversions, cpa, dateStr]
                    );
                } catch (snapErr) {
                    console.warn('[Import→ads_snapshots] meta row error:', snapErr.message);
                }
            }
        }

        res.status(200).json({
            success: true,
            clientId,
            format: resolvedFormat,
            normalized: result.normalized,
            inserted: result.inserted,
            errors: result.errors,
            sheetUpdated: !!(resolvedSheetId && auth),
            sheetTab: resolvedTabName || null,
            sheetTabs: resolvedTabNames,
            message: result.message + (resolvedSheetId && auth
                ? ` | 📋 Sheet tab: ${resolvedTabNames.length > 0 ? resolvedTabNames.join(', ') : (resolvedTabName || '-')}`
                : '')
        });

        // Trigger audited learning pipeline (DB + RAG log + dashboard alerts).
        const sourceRef = `${sourceType}:${Date.now()}`;
        triggerLearningPipelineAfterDataEvent({
            clientId,
            source: 'import-data',
            sourceRef,
            triggeredBy: 'post-import',
            importRows: Number(result.normalized || 0),
            sheetUpdated: !!(resolvedSheetId && auth),
            detail: `Import selesai (${sourceType}) rows=${Number(result.normalized || 0)} errors=${Number(result.errors || 0)}.`,
        }).catch((err) => {
            console.error(`[Import→AI] Failed audited learning trigger for ${clientId}:`, err.message);
        });

    } catch (error) {
        if (clientId) {
            recordLearningAuditEntry({
                clientId,
                source: 'import-data',
                sourceRef: `import-error:${Date.now()}`,
                eventType: 'import_runtime_error',
                status: 'ERROR',
                detail: `Import endpoint error: ${String(error.message || error).slice(0, 800)}`,
                nextStep: 'cek file input, source mapping, lalu retry import',
                alert: true,
                alertEventType: 'import_runtime_error',
            }).catch((err) => {
                console.warn('[import-data] failed to write error audit:', err.message);
            });
        }
        res.status(500).json({ error: error.message });
    }
});

// ─── Cron Status Endpoint ──────────────────────────────────────────────────────
app.get('/api/admin/cron/status', requireAdminAuth, async (_req, res) => {
    try {
        const report = await getCronStatusReport();
        res.status(200).json({ success: true, report });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ─── Import History (from client_data_status) ──────────────────────────────────
app.get('/api/admin/import-history', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(
            `SELECT ds.client_id, c.nama AS client_name, ds.platform, ds.row_count, ds.last_date, ds.last_import_at
             FROM client_data_status ds
             LEFT JOIN clients c ON c.client_id = ds.client_id
             WHERE ds.row_count > 0
             ORDER BY ds.last_import_at DESC
             LIMIT 100`
        );
        res.json({ history: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── Data Status (per client, all platforms) ───────────────────────────────────
app.get('/api/admin/clients/:id/data-status', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) return res.status(400).json({ error: 'Missing clientId' });
        const status = await getClientDataStatus(clientId);
        res.json({ success: true, clientId, status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Bulk: data status for all clients
app.get('/api/admin/clients-data-status', requireAdminAuth, async (_req, res) => {
    try {
        const all = await getAllClientsDataStatus();
        res.json({ success: true, data: all });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── AI Learning trigger ───────────────────────────────────────────────────────
app.post('/api/admin/clients/:id/ai-learn', requireAdminAuth, validateBody(schemas.aiLearn), async (req, res) => {
    const clientId = String(req.params.id || '').trim();
    try {
        if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

        const sourceRef = `manual-ai:${Date.now()}`;
        const result = await triggerLearningPipelineAfterDataEvent({
            clientId,
            source: 'manual-ai-learn',
            sourceRef,
            triggeredBy: 'manual_admin',
            detail: 'Manual trigger AI learning dari admin panel.',
        });

        res.json({ success: true, sourceRef, ...result });
    } catch (err) {
        if (clientId) {
            recordLearningAuditEntry({
                clientId,
                source: 'manual-ai-learn',
                sourceRef: `manual-ai-error:${Date.now()}`,
                eventType: 'manual_ai_runtime_error',
                status: 'ERROR',
                detail: `Manual AI trigger error: ${String(err.message || err).slice(0, 800)}`,
                nextStep: 'cek ai_learning_jobs dan retry trigger',
                alert: true,
                alertEventType: 'manual_ai_runtime_error',
            }).catch(() => null);
        }
        res.status(500).json({ error: err.message });
    }
});

// Check AI learning status for a client
app.get('/api/admin/clients/:id/ai-learn-status', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) return res.status(400).json({ error: 'Missing clientId' });
        const status = await getAILearningStatus(clientId);
        res.json({ success: true, clientId, ...status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── Client completeness check ───────────────────────────────────────────────
// GET /api/admin/clients/:id/completeness
// Returns warnings about missing config, data availability, readiness for learning
app.get('/api/admin/clients/:id/completeness', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) return res.status(400).json({ error: 'Missing clientId' });
        const result = await checkClientCompleteness(clientId);
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/clients-completeness — semua klien sekaligus
app.get('/api/admin/clients-completeness', requireAdminAuth, async (_req, res) => {
    try {
        const sqlite3 = require('sqlite3').verbose();
        const db2 = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
        db2.configure('busyTimeout', 5000);
        const clients = await new Promise((resolve, reject) =>
            db2.all("SELECT client_id FROM clients WHERE status != 'deleted'", [], (e, r) => e ? reject(e) : resolve(r || []))
        );
        db2.close();
        const results = await Promise.all(clients.map(c => checkClientCompleteness(c.client_id)));
        res.json({ success: true, count: results.length, data: results });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get AI insights for a client
app.get('/api/admin/clients/:id/ai-insights', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) return res.status(400).json({ error: 'Missing clientId' });
        const insights = await getClientInsights(clientId);
        res.json({ success: true, clientId, ...insights });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Download client report as PDF
app.get('/api/admin/clients/:id/report/download', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        if (!clientId) return res.status(400).json({ error: 'Missing clientId' });
        await sendClientReportDownload(res, clientId, req.query.format || 'pdf');
    } catch (err) {
        console.error('[Report-Download]', err);
        res.status(500).json({ error: `Report generation failed: ${err.message}` });
    }
});

// Bulk report generation (list available clients)
app.get('/api/admin/reports/available', requireAdminAuth, async (_req, res) => {
    try {
        const clients = await dbAll('SELECT client_id, nama, domain FROM clients ORDER BY nama');
        res.json({ clients, formats: ['pdf', 'docx'], timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


app.post('/api/admin/whatsapp/update', requireAdminAuth, validateBody(schemas.whatsappUpdate), async (req, res) => {
    try {
        const row = validateAndFormatRow([req.body?.clientId, req.body?.phone], ['string', 'string']);
        const clientId = String(row[0] || '').trim();
        const phone = String(row[1] || '').trim();
        if (!clientId) {
            res.status(400).json({ error: 'Missing clientId.' });
            return;
        }
        await dbAll(`SELECT 1 FROM clients WHERE client_id = ? LIMIT 1`, [clientId]).then((rows) => {
            if (!rows.length) throw new Error(`Client not found: ${clientId}`);
            return null;
        });
        const sanitizedPhone = phone.replace(/[^0-9+\-]/g, '').slice(0, 30);
        await new Promise((resolve, reject) => {
            db.run(`UPDATE clients SET telegram_chat_id = ? WHERE client_id = ?`, [sanitizedPhone || null, clientId], (err) => {
                if (err) return reject(err);
                resolve();
            });
        });
        res.status(200).json({ success: true, clientId, phone: sanitizedPhone || null });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/approvals/:id/action', requireAdminAuth, validateBody(schemas.queueAction), async (req, res) => {
    try {
        const id = Number(req.params.id);
        const action = String(req.body?.action || '').trim().toLowerCase();
        if (!['approve', 'reject'].includes(action)) {
            return res.status(400).json({ error: 'Action must be approve or reject.' });
        }
        const now = new Date().toISOString();
        const approvalStatus = action === 'approve' ? 'approved' : 'rejected';
        // Keep status='proposed' so runStrategyActionQueue picks it up (it filters WHERE status='proposed' AND approval_status='approved')
        const newStatus = action === 'approve' ? 'proposed' : 'rejected';
        await new Promise((resolve, reject) => {
            db.run(
                `UPDATE strategy_action_queue SET approval_status = ?, status = ?, approved_at = ? WHERE id = ?`,
                [approvalStatus, newStatus, now, id],
                (err) => err ? reject(err) : resolve()
            );
        });
        res.json({ success: true, id, status: approvalStatus });
        broadcast('queue-change', { id, action: approvalStatus, ts: now });
        broadcastToChannel('queues', { id, action: approvalStatus, item_type: 'approval', ts: now });
        broadcastToChannel('dashboard', { event: 'queue-change', id, action: approvalStatus, ts: now });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Execute approved actions via OpenClaw skills ────────────────────────────
app.post('/api/admin/approvals/execute', requireAdminAuth, validateBody(schemas.pagination), async (req, res) => {
    try {
        const { processQueues } = require('./queue-system');
        const result = await processQueues();
        const touched = Number(result?.dispatch?.dispatched || 0) + Number(result?.executorResult?.run || 0);
        broadcast('queue-change', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        broadcastToChannel('queues', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        broadcastToChannel('dashboard', { event: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        res.json({
            success: true,
            runner: 'queue-processor',
            message: 'Approved-action execution locked to queue-processor.',
            touched,
            result,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Available OpenClaw skills for execution ─────────────────────────────────
app.get('/api/admin/execution-skills', requireAdminAuth, (_req, res) => {
    try {
        const { listAvailableSkills, ACTION_AREA_TO_DIVISION, WORKER_HANDLERS } = require('./middleware/skill-executor');
        const skills = listAvailableSkills();
        const divisions = [...new Set(Object.values(ACTION_AREA_TO_DIVISION))];
        const workers = Object.keys(WORKER_HANDLERS);
        res.json({ skills, divisions, workers });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Real Ads/Meta execution via strategy-executor ───────────────────────────
app.post('/api/admin/strategy/execute', requireAdminAuth, validateBody(schemas.actionTrigger), async (req, res) => {
    try {
        const body = req.body || {};
        const approvedIds = [];

        const singleId = Number(body.id || 0);
        if (singleId > 0) approvedIds.push(singleId);

        if (Array.isArray(body.ids)) {
            for (const rawId of body.ids) {
                const id = Number(rawId || 0);
                if (id > 0 && !approvedIds.includes(id)) approvedIds.push(id);
            }
        }

        if (approvedIds.length > 0) {
            const placeholders = approvedIds.map(() => '?').join(',');
            await dbRun(
                `UPDATE strategy_action_queue
                 SET approval_status='approved',
                     queue_type='worker',
                     status='proposed',
                     approved_at=datetime('now'),
                     approval_note=COALESCE(approval_note, 'approved via /api/admin/strategy/execute')
                 WHERE id IN (${placeholders})`,
                approvedIds
            );
        }

        const { processQueues } = require('./queue-system');
        const result = await processQueues();
        const touched = Number(result?.dispatch?.dispatched || 0) + Number(result?.executorResult?.run || 0);
        broadcast('queue-change', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        broadcastToChannel('queues', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        broadcastToChannel('dashboard', { event: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        res.json({
            success: true,
            runner: 'queue-processor',
            approvedIds,
            touched,
            result,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Dry-run parse: preview what AI will do for a recommendation ─────────────
app.post('/api/admin/strategy/parse', requireAdminAuth, validateBody({ recommendation: (v) => validateRequired(v, 'Recommendation') }), async (req, res) => {
    try {
        const { parseRecommendationToOp } = require('./strategy-executor');
        const { recommendation, platform } = req.body || {};
        if (!recommendation) return res.status(400).json({ error: 'recommendation diperlukan' });
        const op = await parseRecommendationToOp(String(recommendation), { platform: platform || 'google_ads' });
        res.json({ success: true, op });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Action queue by division ────────────────────────────────────────────────

// ── Execution History (dedicated endpoint) ──────────────────────────────────
app.get('/api/admin/execution-history', requireAdminAuth, async (req, res) => {
    try {
        const division = String(req.query.division || '').trim();
        const clientId = String(req.query.client_id || '').trim();
        const status = String(req.query.status || '').trim(); // done, failed
        const limit = Math.min(Number(req.query.limit) || 100, 500);
        const offset = Number(req.query.offset) || 0;
        let where = `WHERE 1=1`;
        const params = [];
        if (division && division !== 'all') { where += ` AND saq.division = ?`; params.push(division); }
        if (clientId) { where += ` AND saq.client_id = ?`; params.push(clientId); }
        if (status === 'done') where += ` AND saq.status = 'done'`;
        else if (status === 'failed') where += ` AND saq.status = 'failed'`;
        else if (status === 'pending') where += ` AND saq.status IN ('pending','queued')`;
        else if (status === 'running') where += ` AND saq.status IN ('in_progress','running')`;
        // default: all statuses

        const items = await dbAll(
            `SELECT saq.id, saq.client_id, c.nama AS client_name, saq.action_area, saq.division,
                    saq.priority, saq.recommendation, saq.delegated_worker, saq.status,
                    saq.execution_skill, saq.execution_output, saq.last_result,
                    saq.last_run_at, saq.worker_completed_at, saq.created_at,
                    ROUND((julianday(COALESCE(saq.worker_completed_at, saq.last_run_at)) - julianday(saq.approved_at)) * 86400, 1) AS duration_secs
             FROM strategy_action_queue saq
             LEFT JOIN clients c ON c.client_id = saq.client_id
             ${where}
             ORDER BY COALESCE(saq.last_run_at, saq.worker_completed_at, saq.created_at) DESC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

        const summary = await dbAll(`SELECT status, division, COUNT(*) as count FROM strategy_action_queue GROUP BY status, division`);
        const total = await dbGet(`SELECT COUNT(*) as c FROM strategy_action_queue saq ${where}`, params);
        const dailyCounts = await dbAll(
            `SELECT DATE(COALESCE(last_run_at, created_at)) as day, status, COUNT(*) as count
             FROM strategy_action_queue
             GROUP BY day, status ORDER BY day DESC LIMIT 60`
        );

        res.json({ items, total: total ? total.c : 0, summary, dailyCounts, limit, offset, timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/actions/by-division', requireAdminAuth, async (req, res) => {
    try {
        const division = String(req.query.division || '').trim();
        const status = String(req.query.status || '').trim();
        let whereClause = 'WHERE 1=1';
        const params = [];
        if (division && division !== 'all') { whereClause += ' AND saq.division = ?'; params.push(division); }
        if (status) { whereClause += ' AND saq.status = ?'; params.push(status); }

        const rows = await dbAll(
            `SELECT saq.id, saq.client_id, c.nama AS client_name, saq.action_area, saq.division,
                    saq.priority, saq.recommendation, saq.delegated_worker, saq.status,
                    saq.approval_status, saq.execution_skill, saq.last_run_at, saq.last_result, saq.created_at
             FROM strategy_action_queue saq
             LEFT JOIN clients c ON c.client_id = saq.client_id
             ${whereClause}
             ORDER BY datetime(saq.created_at) DESC LIMIT 100`,
            params
        );

        // Summary per division
        const summary = await dbAll(
            `SELECT division, status, COUNT(*) as count FROM strategy_action_queue GROUP BY division, status`
        );

        res.json({ actions: rows, summary });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Admin Action: Manual Division Scoring ─────────────────────────────────────
app.post('/api/admin/action/score', requireAdminAuth, async (req, res) => {
    try {
        const { runDivisionScorecardDaily } = require('./division-scorecard-daily');
        const result = await runDivisionScorecardDaily();
        res.json({ success: true, message: 'Division scoring completed', result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Admin Action: Strategy Execute (alias) ────────────────────────────────────
app.post('/api/admin/action/strategy', requireAdminAuth, validateBody(schemas.actionTrigger), async (req, res) => {
    try {
        const body = req.body || {};
        const approvedIds = [];
        const singleId = Number(body.id || 0);
        if (singleId > 0) approvedIds.push(singleId);
        if (Array.isArray(body.ids)) {
            for (const rawId of body.ids) {
                const id = Number(rawId || 0);
                if (id > 0 && !approvedIds.includes(id)) approvedIds.push(id);
            }
        }
        if (approvedIds.length > 0) {
            const placeholders = approvedIds.map(() => '?').join(',');
            await dbRun(
                `UPDATE strategy_action_queue
                 SET approval_status='approved',
                     queue_type='worker',
                     status='proposed',
                     approved_at=datetime('now'),
                     approval_note=COALESCE(approval_note, 'approved via /api/admin/action/strategy')
                 WHERE id IN (${placeholders})`,
                approvedIds
            );
        }
        const { processQueues } = require('./queue-system');
        const result = await processQueues();
        const touched = Number(result?.dispatch?.dispatched || 0) + Number(result?.executorResult?.run || 0);
        broadcast('queue-change', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        broadcastToChannel('queues', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        broadcastToChannel('dashboard', { event: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
        res.json({ success: true, runner: 'queue-processor', approvedIds, touched, result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Admin AI Learning Status ───────────────────────────────────────────────────
app.get('/api/admin/ai-learning/status', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.query.clientId || '').trim();
        const params = clientId ? [clientId] : [];
        const jobs = await dbAll(`
            SELECT client_id, status, current_step, progress, error, triggered_by, result_summary,
                   created_at, started_at, completed_at
            FROM ai_learning_jobs
            ${clientId ? 'WHERE client_id = ?' : ''}
            ORDER BY created_at DESC LIMIT 50
        `, params);
        const stats = await dbGet(`
            SELECT
                COUNT(*) as total_jobs,
                COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed,
                COUNT(CASE WHEN status = 'running' THEN 1 END) as running,
                COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
                COUNT(CASE WHEN status = 'failed' THEN 1 END) as failed,
                MAX(created_at) as last_job_at
            FROM ai_learning_jobs
            ${clientId ? 'WHERE client_id = ?' : ''}
        `, params);
        res.json({ jobs, stats, clientId: clientId || null });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin AI Learning: Job Result ─────────────────────────────────────────────
app.get('/api/admin/ai-learning/result/:jobId', requireAdminAuth, async (req, res) => {
    try {
        const jobId = String(req.params.jobId || '').trim();
        if (!jobId) return res.status(400).json({ error: 'jobId required' });
        const job = await dbGet(`
            SELECT id, client_id, status, progress, current_step, result_summary,
                   error, triggered_by, created_at, started_at, completed_at
            FROM ai_learning_jobs WHERE id = ?
        `, [jobId]);
        if (!job) return res.status(404).json({ error: 'Job not found' });
        res.json({ job });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin AI Research (aggregate) ──────────────────────────────────────────────
app.get('/api/admin/ai-research', requireAdminAuth, async (req, res) => {
    try {
        const jobs = await dbAll(`
            SELECT id, client_id, research_type, summary, recommendations,
                   data, status, created_at, updated_at
            FROM ai_research ORDER BY created_at DESC LIMIT 50
        `).catch(() => []);
        const stats = await dbGet(`
            SELECT
                COUNT(*) as total,
                COUNT(CASE WHEN status='completed' THEN 1 END) as completed,
                COUNT(CASE WHEN status='running' THEN 1 END) as running,
                COUNT(CASE WHEN status='pending' THEN 1 END) as pending,
                COUNT(CASE WHEN status='failed' THEN 1 END) as failed,
                MAX(created_at) as last_job_at
            FROM ai_research
        `).catch(() => ({ total: 0, completed: 0, running: 0, pending: 0, failed: 0, last_job_at: null }));
        res.json({ jobs, stats });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin AI Research: Client-specific ────────────────────────────────────────
app.get('/api/admin/ai-research/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.clientId || '').trim();
        if (!clientId) return res.status(400).json({ error: 'clientId required' });
        const jobs = await dbAll(`
            SELECT id, research_type, summary, status, created_at, updated_at
            FROM ai_research WHERE client_id = ? ORDER BY created_at DESC LIMIT 50
        `, [clientId]).catch(() => []);
        const stats = await dbGet(`
            SELECT
                COUNT(*) as total,
                COUNT(CASE WHEN status='completed' THEN 1 END) as completed,
                COUNT(CASE WHEN status='running' THEN 1 END) as running,
                COUNT(CASE WHEN status='pending' THEN 1 END) as pending,
                COUNT(CASE WHEN status='failed' THEN 1 END) as failed,
                MAX(created_at) as last_job_at
            FROM ai_research WHERE client_id = ?
        `, [clientId]).catch(() => ({ total: 0, completed: 0, running: 0, pending: 0, failed: 0, last_job_at: null }));
        res.json({ clientId, jobs, stats });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin LLM Usage & Health (P0-6) ────────────────────────────────────────────
app.get('/api/admin/llm/usage', requireAdminAuth, async (req, res) => {
    try {
        const range = String(req.query.range || '7d');
        const source = String(req.query.source || '').trim();
        // Map range → days
        const days = range === '24h' ? 1 : range === '30d' ? 30 : 7;
        const where = `WHERE requested_at >= datetime('now', '-${days} days')`;
        const whereWithSource = source
            ? `WHERE requested_at >= datetime('now', '-${days} days') AND source = ?`
            : where;
        const params = source ? [source] : [];
        const summary = await dbGet(`
            SELECT
                COUNT(*) as total_calls,
                COUNT(CASE WHEN error IS NULL OR error = '' THEN 1 END) as success_calls,
                COUNT(CASE WHEN error IS NOT NULL AND error != '' THEN 1 END) as error_calls,
                COALESCE(SUM(cost_usd), 0) as total_cost_usd,
                COALESCE(SUM(prompt_tokens), 0) as total_prompt_tokens,
                COALESCE(SUM(response_tokens), 0) as total_response_tokens,
                COALESCE(AVG(duration_ms), 0) as avg_duration_ms,
                MAX(requested_at) as last_call_at
            FROM llm_calls ${whereWithSource}
        `, params);
        const byModel = await dbAll(`
            SELECT model,
                   COUNT(*) as calls,
                   COALESCE(SUM(cost_usd), 0) as cost,
                   COALESCE(AVG(duration_ms), 0) as avg_ms
            FROM llm_calls ${whereWithSource}
            GROUP BY model ORDER BY calls DESC
        `, params).catch(() => []);
        const bySource = await dbAll(`
            SELECT source,
                   COUNT(*) as calls,
                   COALESCE(SUM(cost_usd), 0) as cost
            FROM llm_calls ${whereWithSource}
            GROUP BY source ORDER BY calls DESC
        `, params).catch(() => []);
        const byDay = await dbAll(`
            SELECT DATE(requested_at) as day,
                   COUNT(*) as calls,
                   COALESCE(SUM(cost_usd), 0) as cost
            FROM llm_calls ${whereWithSource}
            GROUP BY DATE(requested_at)
            ORDER BY day DESC
            LIMIT ${days}
        `, params).catch(() => []);
        const recent = await dbAll(`
            SELECT id, model, source, prompt_tokens, response_tokens, cost_usd, duration_ms, error, requested_at
            FROM llm_calls ${whereWithSource}
            ORDER BY requested_at DESC LIMIT 30
        `, params).catch(() => []);
        res.json({ range, source: source || null, summary, byModel, bySource, byDay, recent });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin Winning Campaigns (P0-1) ────────────────────────────────────────────
app.get('/api/admin/winning-campaigns', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.query.clientId || '').trim();
        const bucket = String(req.query.bucket || '').trim();
        const limit = Math.min(parseInt(String(req.query.limit || '20'), 10) || 20, 200);

        // 1) Build campaign query with optional filters
        const cdWhere = [];
        const cdParams = [];
        if (clientId) { cdWhere.push('cd.client_id = ?'); cdParams.push(clientId); }
        if (bucket && bucket !== 'all') { cdWhere.push('cd.performance_bucket = ?'); cdParams.push(bucket); }
        const cdWhereSql = cdWhere.length ? 'WHERE ' + cdWhere.join(' AND ') : '';

        // 2) Top campaigns ranked by signal_quality (excluding 'learning' by default for actionability)
        const campaigns = await dbAll(`
            SELECT cd.id, cd.client_id, c.nama AS client_name, cd.campaign_id, cd.campaign_name,
                   cd.industry, cd.source_platform, cd.performance_bucket, cd.signal_quality,
                   cd.ctr, cd.cpc, cd.cvr, cd.cpa,
                   cd.impressions_total, cd.clicks_total, cd.spend_total, cd.conversions_total,
                   cd.top_keyword, cd.top_headline, cd.top_final_url, cd.dna_signature,
                   cd.sample_count, cd.latest_snapshot_at, cd.updated_at
            FROM campaign_dna cd
            LEFT JOIN clients c ON c.client_id = cd.client_id
            ${cdWhereSql}
            ORDER BY cd.signal_quality DESC, cd.spend_total DESC
            LIMIT ${limit}
        `, cdParams).catch(() => []);

        // 3) Summary aggregations
        const summaryRow = await dbGet(`
            SELECT
                COUNT(*) AS total_campaigns,
                SUM(CASE WHEN performance_bucket='winning' THEN 1 ELSE 0 END) AS winning,
                SUM(CASE WHEN performance_bucket='mixed' THEN 1 ELSE 0 END) AS mixed,
                SUM(CASE WHEN performance_bucket='learning' THEN 1 ELSE 0 END) AS learning,
                SUM(CASE WHEN performance_bucket='strong' THEN 1 ELSE 0 END) AS strong,
                SUM(CASE WHEN performance_bucket='losing' THEN 1 ELSE 0 END) AS losing,
                COALESCE(AVG(signal_quality), 0) AS avg_signal_quality,
                COALESCE(AVG(ctr), 0) AS avg_ctr,
                COALESCE(AVG(cpa), 0) AS avg_cpa,
                COALESCE(SUM(spend_total), 0) AS total_spend_30d,
                COALESCE(SUM(conversions_total), 0) AS total_conversions_30d,
                COUNT(DISTINCT client_id) AS total_clients,
                MAX(updated_at) AS last_updated_at
            FROM campaign_dna
            ${cdWhereSql}
        `, cdParams).catch(() => null) || {};

        const summary = {
            total_campaigns: Number(summaryRow.total_campaigns || 0),
            winning: Number(summaryRow.winning || 0),
            mixed: Number(summaryRow.mixed || 0),
            learning: Number(summaryRow.learning || 0),
            strong: Number(summaryRow.strong || 0),
            losing: Number(summaryRow.losing || 0),
            avg_signal_quality: Number(summaryRow.avg_signal_quality || 0),
            avg_ctr: Number(summaryRow.avg_ctr || 0),
            avg_cpa: Number(summaryRow.avg_cpa || 0),
            total_spend_30d: Number(summaryRow.total_spend_30d || 0),
            total_conversions_30d: Number(summaryRow.total_conversions_30d || 0),
            total_clients: Number(summaryRow.total_clients || 0),
            last_updated_at: summaryRow.last_updated_at || null,
        };

        // 4) Recent recommendations (per client, parsed)
        const recWhere = [];
        const recParams = [];
        if (clientId) { recWhere.push('r.client_id = ?'); recParams.push(clientId); }
        const recWhereSql = recWhere.length ? 'WHERE ' + recWhere.join(' AND ') : '';
        const rawRecs = await dbAll(`
            SELECT r.id, r.client_id, c.nama AS client_name, r.generated_at, r.status, r.applied_at, r.recommendations_json
            FROM winning_strategy_recommendations r
            LEFT JOIN clients c ON c.client_id = r.client_id
            ${recWhereSql}
            ORDER BY r.generated_at DESC
            LIMIT 30
        `, recParams).catch(() => []);

        const recommendations = rawRecs.map((r) => {
            let actions = [];
            try { actions = JSON.parse(r.recommendations_json || '[]'); } catch (_) { actions = []; }
            const actionList = Array.isArray(actions) ? actions : [];
            const high_priority_count = actionList.filter((a) => String(a?.priority || '').toLowerCase() === 'high' || String(a?.priority || '').toLowerCase() === 'critical').length;
            return {
                id: r.id,
                client_id: r.client_id,
                client_name: r.client_name || null,
                generated_at: r.generated_at,
                status: r.status || 'pending',
                applied_at: r.applied_at || null,
                actions: actionList,
                action_count: actionList.length,
                high_priority_count,
            };
        });

        // 5) Recommendation aggregate stats
        const recByStatus = await dbAll(`
            SELECT status, COUNT(*) AS c
            FROM winning_strategy_recommendations
            ${recWhereSql}
            GROUP BY status
        `, recParams).catch(() => []);

        const recByStatusMap = {};
        for (const row of recByStatus) recByStatusMap[String(row.status || 'unknown')] = Number(row.c || 0);

        // Action-type breakdown (parse JSON, extract action prefix like BID_MODIFIER, FOCUS_CITIES)
        const actionTypeMap = {};
        for (const r of rawRecs) {
            let actions = [];
            try { actions = JSON.parse(r.recommendations_json || '[]'); } catch (_) { actions = []; }
            for (const a of (Array.isArray(actions) ? actions : [])) {
                const actionStr = String(a?.action || '').trim();
                if (!actionStr) continue;
                const prefix = actionStr.split(':')[0].split('_').slice(0, 2).join('_').toUpperCase();
                actionTypeMap[prefix] = (actionTypeMap[prefix] || 0) + 1;
            }
        }
        const action_type_breakdown = Object.entries(actionTypeMap)
            .map(([action_prefix, count]) => ({ action_prefix, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

        // rec_stats.total = FULL count of recommendations in DB (not limited by rec LIMIT)
        const totalRecsRow = await dbGet(`
            SELECT COUNT(*) AS c
            FROM winning_strategy_recommendations
            ${recWhereSql}
        `, recParams).catch(() => ({ c: 0 }));
        const rec_stats = {
            total: Number(totalRecsRow.c || 0),
            pending: recByStatusMap.pending || 0,
            applied: recByStatusMap.applied || 0,
            rejected: recByStatusMap.rejected || 0,
            expired: recByStatusMap.expired || 0,
            last_generated_at: recommendations[0]?.generated_at || null,
            action_type_breakdown,
        };

        res.json({
            summary,
            campaigns,
            recommendations,
            rec_stats,
            filter: {
                clientId: clientId || null,
                bucket: bucket || 'all',
                limit,
            },
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Winning Recommendations: helpers ──────────────────────────────────────────
// Map raw action prefix (e.g. "BID_MODIFIER", "FOCUS_CITIES") to canonical
// action_area used by strategy-executor.js. Returns queue metadata: queue_type,
// approval_status default, primary metric, and humanized Indonesian text.
function parseWinningActionToQueue(rawAction, ctx = {}) {
    const action = String(rawAction || '').trim();
    if (!action) return null;
    const colonIdx = action.indexOf(':');
    const prefix = colonIdx > 0 ? action.slice(0, colonIdx).toUpperCase() : action.toUpperCase();
    const args = colonIdx > 0 ? action.slice(colonIdx + 1) : '';

    // action_area routing (mirrors strategy-executor.js routing)
    let action_area = 'Google Ads';
    if (prefix === 'SEO_FIX' || prefix === 'SEO_CONTENT' || prefix === 'SEO_BACKLINK') action_area = 'SEO/GSC/Backlink';
    else if (prefix === 'CONTENT_REWRITE' || prefix === 'CONTENT_NEW') action_area = 'Content/Promo';
    else if (prefix === 'META_BID' || prefix === 'META_CREATIVE' || prefix === 'META_AUDIENCE') action_area = 'Meta Ads';
    else if (prefix === 'WA_TEMPLATE' || prefix === 'WA_BROADCAST') action_area = 'general-strategy';
    else if (prefix === 'EMAIL_CAMPAIGN' || prefix === 'EMAIL_SEGMENT') action_area = 'general-strategy';
    else if (prefix === 'UI_UX_FIX' || prefix === 'LANDING_PAGE') action_area = 'UI/UX';

    // Primary metric untuk learning loop
    let primary_metric = 'cpa';
    if (prefix === 'BOOST_HOURS' || prefix === 'REDUCE_HOURS') primary_metric = 'spend';
    else if (prefix === 'FOCUS_CITIES') primary_metric = 'cpa';
    else if (prefix === 'FOCUS_KEYWORDS' || prefix === 'ADD_NEGATIVE') primary_metric = 'conversions';
    else if (prefix === 'MAXIMIZE_CONVERSIONS' || prefix === 'TARGET_CPA' || prefix === 'TARGET_ROAS') primary_metric = 'cpa';

    // Recommendation text (Indonesian humanized)
    const humanPrefix = {
        BID_MODIFIER: 'Ubah bid modifier',
        FOCUS_CITIES: 'Fokus ke kota',
        FOCUS_KEYWORDS: 'Fokus ke keyword',
        BOOST_HOURS: 'Tingkatkan bid di jam',
        REDUCE_HOURS: 'Kurangi bid di jam',
        MAXIMIZE_CONVERSIONS: 'Pakai strategi Maximize Conversions',
        TARGET_COMPETITOR: 'Bid di keyword competitor',
        TARGET_CPA: 'Set target CPA',
        TARGET_ROAS: 'Set target ROAS',
        ADD_NEGATIVE: 'Tambah negative keyword',
        SEO_FIX: 'Fix masalah SEO',
        SEO_CONTENT: 'Tambah konten SEO',
        SEO_BACKLINK: 'Bangun backlink',
        CONTENT_REWRITE: 'Rewrite konten',
        CONTENT_NEW: 'Buat konten baru',
        META_BID: 'Update bid Meta Ads',
        META_CREATIVE: 'Update creative Meta Ads',
        META_AUDIENCE: 'Update audience Meta Ads',
        WA_TEMPLATE: 'Update template WhatsApp',
        WA_BROADCAST: 'Kirim broadcast WhatsApp',
        EMAIL_CAMPAIGN: 'Kirim email campaign',
        EMAIL_SEGMENT: 'Update segment email',
        UI_UX_FIX: 'Fix UI/UX',
        LANDING_PAGE: 'Perbaiki landing page',
    };
    const human = humanPrefix[prefix] || prefix.toLowerCase().replace(/_/g, ' ');
    const recommendation = args ? `${human}: ${args}${ctx.campaign_name ? ` (campaign: ${ctx.campaign_name})` : ''}` : human;

    return {
        action_area,
        primary_metric,
        recommendation,
        prefix,
        args,
    };
}

// Risk → queue routing: low risk auto-executes via queue_type='worker',
// medium/high must wait for Boss approval via queue_type='human'.
function pickQueueRouting(priority) {
    const p = String(priority || '').toLowerCase();
    if (p === 'high' || p === 'critical') return { queue_type: 'human', approval_status: 'pending' };
    if (p === 'medium') return { queue_type: 'human', approval_status: 'pending' };
    return { queue_type: 'worker', approval_status: 'approved' };
}

// Get latest snapshot metric for learning loop (metric_value_before)
async function getLatestSnapshotMetric(clientId, campaignId, metricCol) {
    try {
        const row = await dbGet(
            `SELECT ${metricCol} AS v FROM ads_snapshots
             WHERE client_id = ? AND campaign_id = ?
             ORDER BY timestamp DESC LIMIT 1`,
            [clientId, campaignId]
        );
        return row?.v ?? null;
    } catch (e) { return null; }
}

// Find latest snapshot id for a client (used as strategy_action_queue.snapshot_id)
async function findLatestSnapshotId(clientId) {
    try {
        const row = await dbGet(
            `SELECT id FROM ads_snapshots WHERE client_id = ? ORDER BY timestamp DESC LIMIT 1`,
            [clientId]
        );
        return row?.id || 0;
    } catch (e) { return 0; }
}

// Create strategy_action_queue rows from a winning recommendation.
// Called when admin clicks Terapkan.
async function dispatchWinningRecommendation(winningId) {
    const rec = await dbGet(
        `SELECT id, client_id, recommendations_json FROM winning_strategy_recommendations WHERE id = ?`,
        [winningId]
    );
    if (!rec) return { ok: false, error: 'not found' };
    let actions = [];
    try { actions = JSON.parse(rec.recommendations_json || '[]'); } catch (e) { return { ok: false, error: 'bad json' }; }
    if (!Array.isArray(actions) || actions.length === 0) return { ok: false, error: 'empty' };

    const sourceRef = `winning_rec:${winningId}`;
    const snapshotId = await findLatestSnapshotId(rec.client_id);
    const created = [];

    for (const a of actions) {
        const parsed = parseWinningActionToQueue(a.action || '');
        if (!parsed) continue;
        const routing = pickQueueRouting(a.priority);
        const metricCol = parsed.primary_metric === 'spend' ? 'spend'
            : parsed.primary_metric === 'conversions' ? 'conversions' : 'cpa';
        const beforeVal = await getLatestSnapshotMetric(rec.client_id, a.campaign_id, metricCol);

        const r = await dbRun(`
            INSERT INTO strategy_action_queue
            (snapshot_id, client_id, report_type, action_area, priority, recommendation,
             status, approval_status, queue_type, division, expected_outcome,
             primary_metric, metric_value_before, source_ref, created_at, updated_at)
            VALUES (?, ?, 'winning-strategy', ?, ?, ?, 'proposed', ?, ?, 'bi',
                    ?, ?, ?, ?, datetime('now'), datetime('now'))
        `, [
            snapshotId,
            rec.client_id,
            parsed.action_area,
            String(a.priority || 'medium').toLowerCase(),
            parsed.recommendation + (a.expected_impact ? `. Dampak: ${a.expected_impact}` : ''),
            routing.approval_status,
            routing.queue_type,
            a.expected_impact || null,
            parsed.primary_metric,
            beforeVal,
            sourceRef,
        ]);
        created.push({
            id: r?.lastID,
            action_area: parsed.action_area,
            primary_metric: parsed.primary_metric,
            priority: String(a.priority || 'medium').toLowerCase(),
            queue_type: routing.queue_type,
            approval_status: routing.approval_status,
            metric_value_before: beforeVal,
        });
    }

    return { ok: true, created_count: created.length, queue_items: created, source_ref: sourceRef };
}

// ── Winning Recommendations: apply / skip ──────────────────────────────────
app.post('/api/admin/winning-recommendations/:id/apply', requireAdminAuth, async (req, res) => {
    try {
        const id = parseInt(String(req.params.id || ''), 10);
        if (!id) return res.status(400).json({ ok: false, error: 'id required' });
        const note = String(req.body?.note || '').trim();

        // Update winning rec status
        const result = await dbRun(`
            UPDATE winning_strategy_recommendations
            SET status = 'applied', applied_at = datetime('now')
            WHERE id = ? AND status = 'pending'
        `, [id]);
        if (result?.changes === 0) {
            return res.status(409).json({ ok: false, error: 'Recommendation not found or already applied/skipped' });
        }

        // Dispatch to strategy_action_queue for real execution via existing queue system
        const dispatch = await dispatchWinningRecommendation(id);

        // Audit log
        try {
            await dbRun(`INSERT INTO strategy_action_audit_log (client_id, action_area, action, note, source, created_at)
                         SELECT client_id, 'winning-recommendation', 'apply', ?, 'admin', datetime('now')
                         FROM winning_strategy_recommendations WHERE id = ?`,
                [note || `apply winning_rec #${id}`, id]);
        } catch (e) { /* audit table may not exist */ }

        res.json({
            ok: true,
            id,
            status: 'applied',
            note,
            queue: dispatch,
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/admin/winning-recommendations/:id/skip', requireAdminAuth, async (req, res) => {
    try {
        const id = parseInt(String(req.params.id || ''), 10);
        if (!id) return res.status(400).json({ ok: false, error: 'id required' });
        const reason = String(req.body?.reason || '').trim();
        const result = await dbRun(`
            UPDATE winning_strategy_recommendations
            SET status = 'skipped', applied_at = datetime('now')
            WHERE id = ? AND status = 'pending'
        `, [id]);
        if (result?.changes === 0) {
            return res.status(409).json({ ok: false, error: 'Recommendation not found or already applied/skipped' });
        }
        try {
            await dbRun(`INSERT INTO strategy_action_audit_log (client_id, action_area, action, note, source, created_at)
                         SELECT client_id, 'winning-recommendation', 'skip', ?, 'admin', datetime('now')
                         FROM winning_strategy_recommendations WHERE id = ?`,
                [reason || `skip winning_rec #${id}`, id]);
        } catch (e) {}
        res.json({ ok: true, id, status: 'skipped', reason });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ── Winning Recommendations: per-action direct execution ───────────────────
// Boss approves a single concrete action (pause / scale up / scale down)
// regardless of rec status. Always queue_type='human' (Boss confirmation required
// because these touch money).
app.post('/api/admin/winning-recommendations/:id/action', requireAdminAuth, async (req, res) => {
    try {
        const id = parseInt(String(req.params.id || ''), 10);
        if (!id) return res.status(400).json({ ok: false, error: 'id required' });
        const action = String(req.body?.action || '').toLowerCase();
        const campaignId = String(req.body?.campaign_id || '').trim();
        const campaignName = String(req.body?.campaign_name || '').trim();
        const value = req.body?.value ?? null;
        const note = String(req.body?.note || '').trim();

        const rec = await dbGet(
            `SELECT client_id FROM winning_strategy_recommendations WHERE id = ?`, [id]
        );
        if (!rec) return res.status(404).json({ ok: false, error: 'rec not found' });

        let recommendation = '';
        let action_area = 'Google Ads';
        let primary_metric = 'cpa';
        if (action === 'pause') {
            recommendation = `PAUSE campaign${campaignName ? `: ${campaignName}` : ''}${campaignId ? ` (id: ${campaignId})` : ''}${note ? `. Note: ${note}` : ''}`;
            primary_metric = 'spend';
        } else if (action === 'scale_up') {
            const pct = Number(value) || 20;
            recommendation = `SCALE UP budget campaign${campaignName ? `: ${campaignName}` : ''} +${pct}%${campaignId ? ` (id: ${campaignId})` : ''}${note ? `. Note: ${note}` : ''}`;
            primary_metric = 'cpa';
        } else if (action === 'scale_down') {
            const pct = Number(value) || 20;
            recommendation = `SCALE DOWN budget campaign${campaignName ? `: ${campaignName}` : ''} -${pct}%${campaignId ? ` (id: ${campaignId})` : ''}${note ? `. Note: ${note}` : ''}`;
            primary_metric = 'cpa';
        } else {
            return res.status(400).json({ ok: false, error: 'unknown action' });
        }

        const beforeVal = await getLatestSnapshotMetric(rec.client_id, campaignId, primary_metric);
        const snapshotId = await findLatestSnapshotId(rec.client_id);

        const r = await dbRun(`
            INSERT INTO strategy_action_queue
            (snapshot_id, client_id, report_type, action_area, priority, recommendation,
             status, approval_status, queue_type, division, primary_metric,
             metric_value_before, source_ref, created_at, updated_at)
            VALUES (?, ?, 'winning-direct-action', ?, 'high', ?, 'proposed',
                    'pending', 'human', 'bi', ?, ?, ?, datetime('now'), datetime('now'))
        `, [
            snapshotId,
            rec.client_id,
            action_area,
            recommendation,
            primary_metric,
            beforeVal,
            `winning_rec:${id}:direct:${action}`,
        ]);

        try {
            await dbRun(`INSERT INTO strategy_action_audit_log (client_id, action_area, action, note, source, created_at)
                         VALUES (?, ?, ?, ?, 'admin', datetime('now'))`,
                [rec.client_id, action_area, `winning_${action}`, `campaign: ${campaignName || campaignId}. ${note}`]);
        } catch (e) {}

        res.json({
            ok: true,
            queue_item_id: r?.lastID,
            action,
            action_area,
            approval_status: 'pending',
            queue_type: 'human',
            message: `Queued untuk approval Boss di /admin/queues. Item #${r?.lastID}.`,
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ── Winning Recommendations: show queue items created from this rec ─────────
app.get('/api/admin/winning-recommendations/:id/queue-items', requireAdminAuth, async (req, res) => {
    try {
        const id = parseInt(String(req.params.id || ''), 10);
        if (!id) return res.status(400).json({ ok: false, error: 'id required' });
        const sourceRef = `winning_rec:${id}`;
        const items = await dbAll(`
            SELECT id, client_id, action_area, priority, recommendation, status,
                   approval_status, queue_type, primary_metric, metric_value_before,
                   metric_value_after, metric_delta_pct, metric_status,
                   execution_output, last_result, last_run_at, worker_completed_at
            FROM strategy_action_queue
            WHERE source_ref = ? OR source_ref LIKE ?
            ORDER BY id DESC
        `, [sourceRef, `${sourceRef}:%`]);
        const summary = {
            total: items.length,
            pending_approval: items.filter(i => i.approval_status === 'pending' && i.queue_type === 'human').length,
            auto_worker: items.filter(i => i.queue_type === 'worker').length,
            done: items.filter(i => i.status === 'done').length,
            failed: items.filter(i => i.status === 'failed').length,
            with_metric_after: items.filter(i => i.metric_value_after !== null).length,
        };
        res.json({ ok: true, source_ref: sourceRef, summary, items });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ── Winning Recommendations: cross-division aggregate ──────────────────────
app.get('/api/admin/winning-queue-overview', requireAdminAuth, async (req, res) => {
    try {
        const items = await dbAll(`
            SELECT id, client_id, action_area, priority, recommendation, status,
                   approval_status, queue_type, primary_metric, metric_value_before,
                   metric_value_after, metric_delta_pct, metric_status, source_ref,
                   created_at, worker_completed_at
            FROM strategy_action_queue
            WHERE source_ref LIKE 'winning_rec:%'
            ORDER BY id DESC LIMIT 100
        `);
        const byArea = {};
        for (const it of items) {
            const a = it.action_area || 'unknown';
            if (!byArea[a]) byArea[a] = { total: 0, pending: 0, worker: 0, done: 0, failed: 0 };
            byArea[a].total++;
            if (it.approval_status === 'pending') byArea[a].pending++;
            if (it.queue_type === 'worker') byArea[a].worker++;
            if (it.status === 'done') byArea[a].done++;
            if (it.status === 'failed') byArea[a].failed++;
        }
        const winRate = items.filter(i => i.metric_status === 'success').length
            / Math.max(items.filter(i => i.metric_status !== 'pending' && i.metric_status !== null).length, 1);
        res.json({
            ok: true,
            total: items.length,
            by_action_area: byArea,
            win_rate: winRate,
            recent: items.slice(0, 10),
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ── Admin Keyword Research ─────────────────────────────────────────────────────
app.get('/api/admin/keyword-research/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.clientId || '').trim();
        if (!clientId) return res.status(400).json({ error: 'clientId required' });
        const [keywords, intelligence] = await Promise.all([
            dbAll(`SELECT id, keyword, status, gsc_position, gsc_clicks_30d, gsc_impressions_30d, url_publikasi, published_at
                   FROM keywords WHERE client_id = ? ORDER BY gsc_clicks_30d DESC LIMIT 100`, [clientId])
                .catch(() => []),
            dbAll(`SELECT id, keyword_text, match_type, priority, category, status, approval_status
                   FROM keyword_intelligence WHERE client_id = ? ORDER BY priority DESC LIMIT 100`, [clientId])
                .catch(() => [])
        ]);
        res.json({
            seo_keywords: keywords,
            keyword_intelligence: intelligence,
            total_keywords: keywords.length,
            total_intelligence: intelligence.length
        });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin Analytics ────────────────────────────────────────────────────────────
app.get('/api/admin/analytics/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.params.clientId || '').trim();
        if (!clientId) return res.status(400).json({ error: 'clientId required' });
        const [adsMetrics, convFunnel, attrEvents] = await Promise.all([
            dbAll(`SELECT date(timestamp) as date, SUM(spend) as spend, SUM(clicks) as clicks, SUM(impressions) as impressions, SUM(conversions) as conversions
                   FROM analytics_metrics WHERE client_id = ? AND timestamp >= datetime('now', '-30 days')
                   GROUP BY date(timestamp) ORDER BY date DESC`, [clientId]).catch(() => []),
            dbAll(`SELECT stage, COUNT(*) as count FROM conversion_funnel_snapshots WHERE client_id = ? GROUP BY stage`, [clientId]).catch(() => []),
            dbAll(`SELECT source, event_type, COUNT(*) as count FROM attribution_events WHERE client_id = ? AND created_at >= datetime('now', '-30 days') GROUP BY source, event_type`, [clientId]).catch(() => [])
        ]);
        res.json({ clientId, ads_metrics_30d: adsMetrics, conversion_funnel: convFunnel, attribution_events: attrEvents });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Dedicated Approvals GET endpoint ────────────────────────────────────────
app.get('/api/admin/approvals', requireAdminAuth, async (req, res) => {
    try {
        const status = String(req.query.status || '').trim().toLowerCase();
        const division = String(req.query.division || '').trim();
        let whereClause = '';
        const params = [];
        if (status === 'pending') { whereClause = `AND saq.approval_status = 'pending'`; }
        else if (status === 'approved') { whereClause = `AND saq.approval_status = 'approved'`; }
        else if (status === 'rejected') { whereClause = `AND saq.approval_status = 'rejected'`; }
        else if (status === 'done') { whereClause = `AND saq.status = 'done'`; }
        if (division && division !== 'all') { whereClause += ` AND saq.division = ?`; params.push(division); }

        const rows = await dbAll(
            `SELECT saq.id, saq.client_id, c.nama AS client_name, saq.action_area, saq.division, saq.priority,
                    saq.recommendation, saq.delegated_worker, saq.status, saq.approval_status,
                    saq.approval_requested_at, saq.approved_at, saq.created_at,
                    saq.last_run_at, saq.last_result, saq.execution_skill
             FROM strategy_action_queue saq
             LEFT JOIN clients c ON c.client_id = saq.client_id
             WHERE 1=1 ${whereClause}
             ORDER BY CASE 
               WHEN saq.approval_status = 'approved' AND saq.status = 'proposed' THEN 0
               WHEN saq.approval_status = 'pending' THEN 1
               WHEN saq.status = 'done' THEN 3
               ELSE 2 END,
                      datetime(saq.created_at) DESC
             LIMIT 200`,
            params
        );
        res.json({ approvals: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Dedicated Alerts endpoints ──────────────────────────────────────────────
// ─── Brain Status: AI self-awareness summary ──────────────────────────────────
// GET /api/admin/brain-status — Single endpoint that tells dashboard (and AI) what needs attention now
app.get('/api/admin/brain-status', requireAdminAuth, async (_req, res) => {
    try {
        const [
            queueStats, criticalAlerts, workerHealth,
            recentDone, stuckRunning, clientCount, learningJobs,
        ] = await Promise.all([
            // Queue breakdown
            dbAll(`SELECT status, approval_status, COUNT(*) as c FROM strategy_action_queue GROUP BY status, approval_status`).catch(() => []),
            // Critical/high open alerts
            dbAll(`SELECT event_type, severity, client_id, summary, last_seen_at FROM system_events WHERE status='open' AND severity IN ('critical','high') ORDER BY last_seen_at DESC LIMIT 10`).catch(() => []),
            // Worker health
            dbAll(`SELECT worker_name, status, last_run, consecutive_failures FROM worker_status ORDER BY last_run DESC`).catch(() => []),
            // Recent executions (last 24h)
            dbGet(`SELECT COUNT(*) as c FROM strategy_action_queue WHERE status='done' AND datetime(last_run_at) > datetime('now','-24 hours')`).catch(() => ({ c: 0 })),
            // Stuck 'running' > 30min
            dbGet(`SELECT COUNT(*) as c FROM strategy_action_queue WHERE status='running' AND datetime(updated_at) < datetime('now','-30 minutes')`).catch(() => ({ c: 0 })),
            // Active clients
            dbGet(`SELECT COUNT(*) as c FROM clients WHERE status != 'deleted'`).catch(() => ({ c: 0 })),
            // Recent AI learning jobs
            dbAll(`SELECT client_id, job_type, status, created_at FROM ai_learning_jobs ORDER BY created_at DESC LIMIT 5`).catch(() => []),
        ]);

        // Build attention list — what AI should focus on
        const attention = [];
        const approvedPending = queueStats.filter(r => r.approval_status === 'approved' && ['proposed','delegated','noted','in-progress'].includes(r.status));
        const totalPending = approvedPending.reduce((s, r) => s + r.c, 0);
        if (totalPending > 0) attention.push({ level: 'action', message: `${totalPending} strategy actions approved tapi belum selesai dieksekusi`, type: 'queue_pending' });
        if ((stuckRunning?.c || 0) > 0) attention.push({ level: 'warning', message: `${stuckRunning.c} action stuck di status 'running' >30 menit — akan auto-reset dalam 5 menit`, type: 'queue_stuck' });
        if (criticalAlerts.length > 0) attention.push({ level: 'critical', message: `${criticalAlerts.length} alert kritis aktif: ${[...new Set(criticalAlerts.map(a => a.event_type))].slice(0,3).join(', ')}`, type: 'alerts' });
        const deadWorkers = workerHealth.filter(w => w.consecutive_failures >= 3);
        if (deadWorkers.length > 0) attention.push({ level: 'critical', message: `${deadWorkers.length} worker error: ${deadWorkers.map(w => w.worker_name).join(', ')}`, type: 'worker_dead' });

        // Queue summary
        const queueSummary = {
            totalApprovedPending: totalPending,
            stuckRunning: stuckRunning?.c || 0,
            doneToday: recentDone?.c || 0,
            totalAll: queueStats.reduce((s, r) => s + r.c, 0),
            byStatus: queueStats.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + r.c; return acc; }, {}),
        };

        // Worker health summary
        const workerSummary = {
            total: workerHealth.length,
            healthy: workerHealth.filter(w => (w.consecutive_failures || 0) < 3).length,
            dead: deadWorkers.length,
            lastRun: workerHealth[0]?.last_run || null,
        };

        res.json({
            ok: attention.filter(a => a.level === 'critical').length === 0,
            attention,
            queue: queueSummary,
            workers: workerSummary,
            criticalAlerts: criticalAlerts.slice(0, 5),
            recentLearning: learningJobs,
            activeClients: clientCount?.c || 0,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/alerts', requireAdminAuth, async (req, res) => {
    try {
        const severity = String(req.query.severity || '').trim().toLowerCase();
        const status = String(req.query.status || req.query.status_group || '').trim().toLowerCase();
        const includeSnoozed = String(req.query.include_snoozed || '').trim().toLowerCase() === 'true';
        const hours = Math.min(Number(req.query.hours) || 48, 168);

        const where = [`last_seen_at >= datetime('now', ?)`];
        const params = [`-${hours} hours`];

        if (['critical', 'high', 'warning', 'info'].includes(severity)) {
            where.push('severity = ?');
            params.push(severity);
        } else {
            where.push(`severity IN ('critical', 'high', 'warning')`);
        }

        if (status === 'resolved') {
            where.push(`(status = 'resolved' OR resolved_at IS NOT NULL)`);
        } else if (status === 'open' || status === 'active' || status === 'unresolved') {
            where.push(`(status != 'resolved' AND resolved_at IS NULL)`);
        }

        // Filter out snoozed alerts unless explicitly included
        if (!includeSnoozed) {
            where.push(`(snoozed_until IS NULL OR snoozed_until < datetime('now'))`);
        }

        const rows = await dbAll(
            `SELECT id, event_id, event_type, severity, summary, source, client_id,
                    status, last_seen_at, detected_at, resolved_at,
                    acknowledged_at, acknowledged_by, acknowledged_note,
                    snoozed_until, resolved_by, resolution_note
             FROM system_events
             WHERE ${where.join(' AND ')}
             ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
                      datetime(last_seen_at) DESC
             LIMIT 200`,
            params,
        );
        res.json({ alerts: rows, total: rows.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Map event_type → suggested worker cron name
const EVENT_TYPE_WORKER_MAP = {
    cpa_spike: 'Ads-Patrol', cpa_drop: 'Ads-Patrol', budget_depleted: 'Ads-Patrol',
    budget_low: 'Ads-Patrol', roas_drop: 'Ads-Patrol', impression_drop: 'Ads-Patrol',
    click_drop: 'Ads-Patrol', conversion_drop: 'Analytics-Worker', funnel_anomaly: 'Analytics-Worker',
    bounce_rate_spike: 'Analytics-Worker', keyword_drop: 'SEO-Writer', keyword_rank_drop: 'SEO-Writer',
    indexing_failed: 'GSC-Indexer', gsc_error: 'GSC-Indexer', backlink_lost: 'Backlink-Proc',
    backlink_drop: 'Backlink-Proc', seo_content_pending: 'SEO-Writer', article_publish_failed: 'SEO-Writer',
    meta_cpa_spike: 'Meta-Patrol', meta_budget_depleted: 'Meta-Patrol',
    dashboard_stale: 'Dashboard-Gen',
};

app.post('/api/admin/alerts/:id/dismiss', requireAdminAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid alert id.' });
        const now = new Date().toISOString();
        const alert = await dbGet(`SELECT event_type, client_id FROM system_events WHERE id = ?`, [id]).catch(() => null);
        await new Promise((resolve, reject) => {
            db.run(
                `UPDATE system_events SET status = 'resolved', resolved_at = ? WHERE id = ?`,
                [now, id],
                function (err) { err ? reject(err) : resolve(this.changes); }
            );
        });
        const suggestedWorker = alert ? (EVENT_TYPE_WORKER_MAP[alert.event_type] || null) : null;
        res.json({ success: true, id, suggestedWorker, eventType: alert?.event_type || null });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== P0-11 ALERTS ACTION SUITE ==========
// 7 routes powering the full alert workflow: acknowledge, snooze, resolve-with-note,
// reopen, bulk, recent, types. All use `db.run(... cb)` callback style with
// `this.changes` (matches inline handler pattern in this file).

// 1) Acknowledge — mark alert as "seen & being investigated"
app.post('/api/admin/alerts/:id/acknowledge', requireAdminAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid alert id.' });
        const now = new Date().toISOString();
        const note = String(req.body?.note || '').trim().slice(0, 500) || null;
        const by = String(req.body?.by || 'admin').trim().slice(0, 100);
        const changes = await new Promise((resolve, reject) => {
            db.run(
                `UPDATE system_events
                 SET acknowledged_at = ?, acknowledged_by = ?, acknowledged_note = ?,
                     updated_at = ?
                 WHERE id = ?`,
                [now, by, note, now, id],
                function (err) { err ? reject(err) : resolve(this.changes); }
            );
        });
        if (!changes) return res.status(404).json({ error: 'Alert not found.' });
        res.json({ success: true, id, acknowledged_at: now, acknowledged_by: by, acknowledged_note: note });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2) Snooze — hide alert from default list until `snoozed_until`
app.post('/api/admin/alerts/:id/snooze', requireAdminAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid alert id.' });
        const hours = Math.min(Math.max(Number(req.body?.hours || 1), 1), 168); // cap 1 week
        const until = new Date(Date.now() + hours * 3600000).toISOString();
        const changes = await new Promise((resolve, reject) => {
            db.run(
                `UPDATE system_events
                 SET snoozed_until = ?, updated_at = datetime('now')
                 WHERE id = ?`,
                [until, id],
                function (err) { err ? reject(err) : resolve(this.changes); }
            );
        });
        if (!changes) return res.status(404).json({ error: 'Alert not found.' });
        res.json({ success: true, id, snoozed_until: until, hours });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 3) Resolve with note — close alert + capture why/how
app.post('/api/admin/alerts/:id/resolve-with-note', requireAdminAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid alert id.' });
        const note = String(req.body?.note || '').trim();
        if (!note) return res.status(400).json({ error: 'note wajib diisi.' });
        const noteSafe = note.slice(0, 1200);
        const by = String(req.body?.by || 'admin').trim().slice(0, 100);
        const now = new Date().toISOString();
        const changes = await new Promise((resolve, reject) => {
            db.run(
                `UPDATE system_events
                 SET status = 'resolved',
                     resolved_at = ?, resolved_by = ?, resolution_note = ?,
                     updated_at = ?
                 WHERE id = ?`,
                [now, by, noteSafe, now, id],
                function (err) { err ? reject(err) : resolve(this.changes); }
            );
        });
        if (!changes) return res.status(404).json({ error: 'Alert not found.' });
        res.json({ success: true, id, resolved_at: now, resolved_by: by, resolution_note: noteSafe });
        broadcastToChannel('notifications', { action: 'alert-resolved', id, level: 'resolved', ts: now });
        broadcastToChannel('dashboard', { event: 'alert-resolved', id, ts: now });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4) Reopen — undo a resolution, send back to open
app.post('/api/admin/alerts/:id/reopen', requireAdminAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid alert id.' });
        const changes = await new Promise((resolve, reject) => {
            db.run(
                `UPDATE system_events
                 SET status = 'open',
                     resolved_at = NULL,
                     resolved_by = NULL,
                     resolution_note = NULL,
                     updated_at = datetime('now')
                 WHERE id = ?`,
                [id],
                function (err) { err ? reject(err) : resolve(this.changes); }
            );
        });
        if (!changes) return res.status(404).json({ error: 'Alert not found.' });
        res.json({ success: true, id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5) Bulk — apply same action to many alerts (dismiss/acknowledge/snooze/reopen)
app.post('/api/admin/alerts/bulk', requireAdminAuth, async (req, res) => {
    try {
        const action = String(req.body?.action || '').trim().toLowerCase();
        const items = Array.isArray(req.body?.items) ? req.body.items : [];
        const note = String(req.body?.note || '').trim().slice(0, 1200) || null;
        const by = String(req.body?.by || 'admin').trim().slice(0, 100);
        if (!['dismiss', 'acknowledge', 'snooze', 'reopen'].includes(action)) {
            return res.status(400).json({ error: 'action tidak valid. Gunakan: dismiss|acknowledge|snooze|reopen.' });
        }
        if (!items.length) return res.status(400).json({ error: 'items wajib diisi (array of id or {id, hours}).' });
        const now = new Date().toISOString();
        const results = [];
        const failures = [];
        for (const item of items) {
            const id = Number(item?.id ?? item);
            if (!id) { failures.push({ id: null, error: 'Invalid id' }); continue; }
            try {
                let sql, params;
                if (action === 'dismiss') {
                    sql = `UPDATE system_events SET status='resolved', resolved_at=?, resolved_by=?, resolution_note=?, updated_at=? WHERE id=?`;
                    params = [now, by, note, now, id];
                } else if (action === 'acknowledge') {
                    sql = `UPDATE system_events SET acknowledged_at=?, acknowledged_by=?, acknowledged_note=?, updated_at=? WHERE id=?`;
                    params = [now, by, note, now, id];
                } else if (action === 'snooze') {
                    const hours = Math.min(Math.max(Number(item?.hours || 1), 1), 168);
                    const until = new Date(Date.now() + hours * 3600000).toISOString();
                    sql = `UPDATE system_events SET snoozed_until=?, updated_at=? WHERE id=?`;
                    params = [until, now, id];
                } else { // reopen
                    sql = `UPDATE system_events SET status='open', resolved_at=NULL, resolved_by=NULL, resolution_note=NULL, updated_at=? WHERE id=?`;
                    params = [now, id];
                }
                const changes = await new Promise((resolve, reject) => {
                    db.run(sql, params, function (err) { err ? reject(err) : resolve(this.changes); });
                });
                if (!changes) failures.push({ id, error: 'Not found' });
                else results.push({ id, action });
            } catch (e) { failures.push({ id, error: e.message }); }
        }
        res.json({
            success: true,
            action,
            total: items.length,
            succeeded: results.length,
            failed: failures.length,
            results,
            failures,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6) Recent — quick snapshot of latest N alerts (no hours filter)
app.get('/api/admin/alerts/recent', requireAdminAuth, async (req, res) => {
    try {
        const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 100);
        const rows = await dbAll(
            `SELECT id, event_id, event_type, severity, summary, source, client_id,
                    status, detected_at, last_seen_at, resolved_at,
                    acknowledged_at, acknowledged_by, snoozed_until,
                    resolved_by, resolution_note
             FROM system_events
             ORDER BY datetime(detected_at) DESC
             LIMIT ?`,
            [limit]
        );
        res.json({ alerts: rows, count: rows.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 7) Types — distinct event types with counts (for filter dropdown)
app.get('/api/admin/alerts/types', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(
            `SELECT event_type, COUNT(*) AS count, MAX(detected_at) AS last_seen
             FROM system_events
             GROUP BY event_type
             ORDER BY count DESC`
        );
        res.json({ types: rows, count: rows.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/actions/run-task', authorizeAction, (req, res) => {
    const task = String(req.body?.task || '').trim();
    if (!ALLOWED_TASKS.has(task)) {
        res.status(400).json({ error: `Task not allowed: ${task}` });
        return;
    }

    const policy = evaluateTaskSkillPolicy(task);
    if (!policy.allowed) {
        logDecisionAudit({
            clientId: null,
            decisionType: 'task_execution_blocked',
            reportType: null,
            decisionPayload: {
                source: 'action-router',
                task,
                reason: policy.reason,
                missingSkills: policy.missingSkills,
                disabledSkills: policy.disabledSkills,
            },
            skillExpected: policy.expectedSkills.join(',') || 'unmapped',
            skillUsed: 'blocked',
            complianceStatus: 'blocked',
            fallbackUsed: false,
            confidenceScore: 0,
        }).catch(() => {});

        res.status(403).json({
            error: `no-skill-no-action: ${task} blocked`,
            reason: policy.reason,
            expectedSkills: policy.expectedSkills,
            missingSkills: policy.missingSkills,
            disabledSkills: policy.disabledSkills,
        });
        return;
    }

    runDetached(`node scripts/executor.js ${task}`, (error, stdout, stderr) => {
        if (error) {
            res.status(500).json({ error: `Task failed: ${stderr || error.message}` });
            return;
        }
        res.status(200).json({ message: `Task ${task} executed.`, output: String(stdout || '').slice(0, 500) });
    });
});

app.post('/api/action/run-task', authorizeAction, (req, res) => {
    req.url = '/api/actions/run-task';
    req.app.handle(req, res);
});

app.post('/api/actions/run-cron-job', authorizeAction, (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) {
        res.status(400).json({ error: 'Missing cron job name.' });
        return;
    }

    const mappedTask = resolveTaskByCronName(name);
    if (!mappedTask) {
        res.status(403).json({ error: `no-skill-no-action: cron ${name} not mapped to task skill policy` });
        return;
    }

    const policy = evaluateTaskSkillPolicy(mappedTask);
    if (!policy.allowed) {
        logDecisionAudit({
            clientId: null,
            decisionType: 'task_execution_blocked',
            reportType: null,
            decisionPayload: {
                source: 'cron-router',
                cronName: name,
                task: mappedTask,
                reason: policy.reason,
                missingSkills: policy.missingSkills,
                disabledSkills: policy.disabledSkills,
            },
            skillExpected: policy.expectedSkills.join(',') || 'unmapped',
            skillUsed: 'blocked',
            complianceStatus: 'blocked',
            fallbackUsed: false,
            confidenceScore: 0,
        }).catch(() => {});

        res.status(403).json({
            error: `no-skill-no-action: ${mappedTask} blocked`,
            reason: policy.reason,
            expectedSkills: policy.expectedSkills,
            missingSkills: policy.missingSkills,
            disabledSkills: policy.disabledSkills,
        });
        return;
    }

    resolveCronJobIdByName(name, (lookupError, jobId) => {
        if (lookupError) {
            res.status(500).json({ error: `Failed to resolve cron job: ${lookupError.message}` });
            return;
        }
        if (!jobId) {
            res.status(404).json({ error: `Cron job not found: ${name}` });
            return;
        }

        runDetached(`openclaw cron run ${jobId}`, (runError, stdout, stderr) => {
            if (runError) {
                res.status(500).json({ error: `Cron run failed: ${stderr || runError.message}` });
                return;
            }
            res.status(200).json({ message: `Cron job ${name} (${jobId}) triggered.`, output: String(stdout || '').slice(0, 500) });
        });
    });
});

app.post('/api/action/run-cron-job', authorizeAction, (req, res) => {
    req.url = '/api/actions/run-cron-job';
    req.app.handle(req, res);
});

app.get('/api/admin/skill-compliance', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(
            `SELECT decision_type, skill_expected, skill_used, compliance_status, created_at
             FROM decision_skill_audit
             ORDER BY datetime(created_at) DESC
             LIMIT 5000`
        );

        const total = rows.length;
        const byStatus = { ok: 0, fallback: 0, blocked: 0, other: 0 };
        const bySkill = new Map();
        const byWorker = new Map();

        function addSkillStat(skill, status) {
            const key = String(skill || '').trim();
            if (!key) return;
            if (!bySkill.has(key)) {
                bySkill.set(key, { skill: key, total: 0, ok: 0, fallback: 0, blocked: 0, other: 0 });
            }
            const row = bySkill.get(key);
            row.total += 1;
            if (status === 'ok') row.ok += 1;
            else if (status === 'fallback') row.fallback += 1;
            else if (status === 'blocked') row.blocked += 1;
            else row.other += 1;
        }

        for (const row of rows) {
            const status = String(row.compliance_status || 'other').toLowerCase();
            if (status === 'ok') byStatus.ok += 1;
            else if (status === 'fallback') byStatus.fallback += 1;
            else if (status === 'blocked') byStatus.blocked += 1;
            else byStatus.other += 1;

            const worker = String(row.decision_type || 'unknown');
            if (!byWorker.has(worker)) {
                byWorker.set(worker, { worker, total: 0, ok: 0, fallback: 0, blocked: 0, other: 0 });
            }
            const workerRow = byWorker.get(worker);
            workerRow.total += 1;
            if (status === 'ok') workerRow.ok += 1;
            else if (status === 'fallback') workerRow.fallback += 1;
            else if (status === 'blocked') workerRow.blocked += 1;
            else workerRow.other += 1;

            const usedSkills = String(row.skill_used || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .filter((s) => s !== 'blocked');

            if (usedSkills.length) {
                usedSkills.forEach((skill) => addSkillStat(skill, status));
            } else {
                String(row.skill_expected || '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .forEach((skill) => addSkillStat(skill, status));
            }
        }

        const skillRows = [...bySkill.values()]
            .map((row) => ({
                ...row,
                complianceRate: row.total ? Number(((row.ok / row.total) * 100).toFixed(2)) : 0,
                fallbackRate: row.total ? Number(((row.fallback / row.total) * 100).toFixed(2)) : 0,
                blockedRate: row.total ? Number(((row.blocked / row.total) * 100).toFixed(2)) : 0,
            }))
            .sort((a, b) => b.total - a.total);

        const workerRows = [...byWorker.values()]
            .map((row) => ({
                ...row,
                complianceRate: row.total ? Number(((row.ok / row.total) * 100).toFixed(2)) : 0,
                fallbackRate: row.total ? Number(((row.fallback / row.total) * 100).toFixed(2)) : 0,
                blockedRate: row.total ? Number(((row.blocked / row.total) * 100).toFixed(2)) : 0,
            }))
            .sort((a, b) => b.total - a.total);

        res.status(200).json({
            generatedAt: new Date().toISOString(),
            summary: {
                total,
                ok: byStatus.ok,
                fallback: byStatus.fallback,
                blocked: byStatus.blocked,
                other: byStatus.other,
                complianceRate: total ? Number(((byStatus.ok / total) * 100).toFixed(2)) : 0,
            },
            bySkill: skillRows,
            byWorker: workerRows,
        });
    } catch (error) {
        res.status(500).json({ error: `Failed to build skill compliance payload: ${error.message}` });
    }
});

app.post('/chat', (req, res) => {
    try {
        const { message } = req.body || {};
        if (!message || typeof message !== 'string') {
            return res.status(400).json({ error: 'message wajib diisi.' });
        }
        const logPath = '/root/.openclaw/workspace/chat-inbox.json';
        let log = [];
        try {
            const raw = fs.readFileSync(logPath, 'utf8') || '[]';
            const parsed = JSON.parse(raw);
            log = Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            // Corrupted log → start fresh, don't crash the request
            log = [];
        }
        log.push({ timestamp: new Date().toISOString(), message: String(message).slice(0, 4000) });
        // Cap log to last 500 entries
        if (log.length > 500) log = log.slice(-500);
        try {
            fs.writeFileSync(logPath, JSON.stringify(log, null, 2));
        } catch (writeErr) {
            console.error('[chat] failed to persist log:', writeErr.message);
        }
        res.status(200).json({ status: 'ok', logged: true });
    } catch (err) {
        res.status(500).json({ error: `Gagal memproses chat: ${err.message}` });
    }
});

// ─── COCKPIT API: Clients ──────────────────────────────────────────────────

app.get('/api/admin/clients', requireAdminAuth, async (req, res) => {
    try {
        const q = String(req.query?.q || '').trim().toLowerCase();
        const page = Math.max(1, Number.parseInt(String(req.query?.page || '1'), 10) || 1);
        const pageSizeRaw = Number.parseInt(String(req.query?.pageSize || '12'), 10) || 12;
        const pageSize = Math.min(50, Math.max(5, pageSizeRaw));
        const offset = (page - 1) * pageSize;

        const whereClauses = [];
        const whereValues = [];
        if (q) {
            const like = `%${q}%`;
            whereClauses.push('(LOWER(c.nama) LIKE ? OR LOWER(c.domain) LIKE ? OR LOWER(c.layanan) LIKE ?)');
            whereValues.push(like, like, like);
        }
        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

        const totalRow = await dbGet(
            `SELECT COUNT(*) AS total FROM clients c ${whereSql}`,
            whereValues
        );
        const total = Number(totalRow?.total || 0);

        const clients = await dbAll(`
                 SELECT c.client_id, c.nama, c.domain, c.status, c.layanan, c.sheet_id,
                     c.drive_folder_id, c.ga4_property_id, c.gsc_site_url,
                     c.google_ads_customer_id, c.meta_ad_account_id, c.email_reporting,
                     c.telegram_chat_id, c.created_at, c.access_key, c.ads_paused,
                     (SELECT COUNT(*) FROM keywords WHERE client_id = c.client_id AND status = 'published') as articles_published,
                     (SELECT COUNT(*) FROM keywords WHERE client_id = c.client_id AND status = 'pending') as keywords_pending
            FROM clients c
            ${whereSql}
            ORDER BY c.created_at DESC
            LIMIT ? OFFSET ?
        `, [...whereValues, pageSize, offset]);

        const clientIds = clients.map((c) => c.client_id).filter(Boolean);
        if (!clientIds.length) {
            return res.json({
                clients: [],
                pagination: {
                    page,
                    pageSize,
                    total,
                    totalPages: Math.max(1, Math.ceil(total / pageSize)),
                },
            });
        }

        const idPlaceholders = clientIds.map(() => '?').join(', ');

        const [adsSyncRows, gscSyncRows, auditSyncRows, strategyRows, adsCampaignRows, dailyHealthRows, adsProfileRows, google30dRows, meta30dRows] = await Promise.all([
            dbAll(`
                SELECT client_id,
                       MAX(timestamp) AS last_ads_sync,
                       MAX(CASE WHEN ${GOOGLE_ADS_PLATFORM_SQL} THEN timestamp ELSE NULL END) AS last_google_ads_sync
                FROM ads_snapshots
                WHERE client_id IN (${idPlaceholders})
                GROUP BY client_id
            `, clientIds),
            dbAll(`
                SELECT client_id, MAX(last_gsc_check) AS last_gsc_sync
                FROM keywords
                WHERE client_id IN (${idPlaceholders})
                GROUP BY client_id
            `, clientIds),
            dbAll(`
                SELECT client_id, service, MAX(created_at) AS last_sync
                FROM sheet_write_audit
                WHERE status = 'success'
                  AND client_id IN (${idPlaceholders})
                GROUP BY client_id, service
            `, clientIds).catch(() => []),
            dbAll(`
                SELECT client_id,
                       SUM(CASE WHEN status = 'proposed' THEN 1 ELSE 0 END) AS proposed_total,
                       SUM(CASE WHEN approval_status = 'pending' AND status = 'proposed' THEN 1 ELSE 0 END) AS pending_total,
                       MIN(CASE WHEN approval_status = 'pending' AND status = 'proposed' THEN created_at END) AS oldest_pending_at,
                       SUM(CASE WHEN approval_status = 'pending' AND status = 'proposed' AND datetime(created_at) < datetime('now', '-72 hours') THEN 1 ELSE 0 END) AS urgent_total
                FROM strategy_action_queue
                WHERE client_id IN (${idPlaceholders})
                GROUP BY client_id
            `, clientIds).catch(() => []),
            dbAll(`
                SELECT client_id,
                       COALESCE(campaign_id, '') AS campaign_id,
                       COALESCE(campaign_name, '') AS campaign_name,
                       campaign_status,
                       last_seen_at
                FROM (
                    SELECT client_id,
                           campaign_id,
                           campaign_name,
                           campaign_status,
                           timestamp AS last_seen_at,
                           ROW_NUMBER() OVER (
                               PARTITION BY client_id, COALESCE(campaign_id, ''), COALESCE(campaign_name, '')
                               ORDER BY datetime(timestamp) DESC
                           ) AS rn
                    FROM ads_snapshots
                    WHERE client_id IN (${idPlaceholders})
                      AND (platform IS NULL OR platform IN ('google_ads', 'google-ads', 'ads', 'google'))
                ) latest_campaigns
                WHERE rn = 1
                ORDER BY client_id, datetime(last_seen_at) DESC
            `, clientIds).catch(() => []),
            dbAll(`
                SELECT client_id,
                       date_key,
                       total_spend,
                       total_clicks,
                       total_conversions,
                       avg_cpa,
                       alerts_json,
                       health_score,
                       status,
                       recorded_at
                FROM (
                    SELECT client_id,
                           date_key,
                           total_spend,
                           total_clicks,
                           total_conversions,
                           avg_cpa,
                           alerts_json,
                           health_score,
                           status,
                           recorded_at,
                           ROW_NUMBER() OVER (
                               PARTITION BY client_id
                               ORDER BY date(date_key) DESC, datetime(recorded_at) DESC
                           ) AS rn
                    FROM ads_daily_health
                    WHERE client_id IN (${idPlaceholders})
                ) latest_daily_health
                WHERE rn = 1
            `, clientIds).catch(() => []),
            dbAll(`
                SELECT client_id,
                       target_cpa,
                       daily_budget,
                       budget_change_policy,
                       updated_at
                FROM client_ads_profile
                WHERE client_id IN (${idPlaceholders})
            `, clientIds).catch(() => []),
            dbAll(
                buildGoogleAdsTotalsQuery({
                    whereSql: `client_id IN (${idPlaceholders}) AND datetime(timestamp) >= datetime('now', '-30 days')`,
                    groupBy: ['client_id'],
                }),
                clientIds
            ).catch(() => []),
            dbAll(`
                SELECT client_id,
                       COALESCE(SUM(spend), 0) AS spend,
                       COALESCE(SUM(conversions), 0) AS conversions,
                       COALESCE(SUM(clicks), 0) AS clicks,
                       COALESCE(SUM(impressions), 0) AS impressions
                FROM ads_snapshots
                WHERE client_id IN (${idPlaceholders})
                  AND datetime(timestamp) >= datetime('now', '-30 days')
                  AND LOWER(COALESCE(platform, '')) IN ('meta-ads', 'meta_ads', 'meta', 'facebook_ads')
                GROUP BY client_id
            `, clientIds).catch(() => []),
        ]);

        const adsSyncByClient = new Map((adsSyncRows || []).map((r) => [r.client_id, r.last_ads_sync]));
        const gscSyncByClient = new Map((gscSyncRows || []).map((r) => [r.client_id, r.last_gsc_sync]));
        const auditSyncByClient = new Map();
        for (const row of (auditSyncRows || [])) {
            const key = `${row.client_id}:${String(row.service || '').toLowerCase()}`;
            auditSyncByClient.set(key, row.last_sync);
        }
        const strategySummaryByClient = new Map((strategyRows || []).map((r) => [r.client_id, {
            proposedCount: Number(r.proposed_total || 0),
            pendingCount: Number(r.pending_total || 0),
            oldestPendingAt: r.oldest_pending_at || null,
            urgentCount: Number(r.urgent_total || 0),
        }]));
        const adsCampaignSummaryByClient = new Map();
        const adsCampaignsByClient = new Map();
        for (const row of (adsCampaignRows || [])) {
            const key = row.client_id;
            if (!key) continue;
            const current = adsCampaignSummaryByClient.get(key) || {
                campaignCount: 0,
                activeCampaigns: 0,
                pausedCampaigns: 0,
                unknownCampaigns: 0,
                lastSeenAt: null,
            };
            current.campaignCount += 1;

            const campaignStatus = String(row.campaign_status || '').toUpperCase();
            if (campaignStatus === 'PAUSED') current.pausedCampaigns += 1;
            else if (campaignStatus === 'ENABLED' || campaignStatus === 'ACTIVE') current.activeCampaigns += 1;
            else current.unknownCampaigns += 1;

            const seenAt = row.last_seen_at || null;
            if (seenAt && (!current.lastSeenAt || Date.parse(seenAt) > Date.parse(current.lastSeenAt))) {
                current.lastSeenAt = seenAt;
            }

            const campaignId = String(row.campaign_id || '').trim();
            if (!campaignId) continue; // skip rows with no campaign_id (null rows from failed polls)

            const campaignList = adsCampaignsByClient.get(key) || [];
            campaignList.push({
                campaign_id: campaignId,
                campaign_name: String(row.campaign_name || '').trim() || campaignId,
                campaign_status: row.campaign_status ? String(row.campaign_status).toUpperCase() : null,
                last_seen_at: seenAt,
            });
            adsCampaignsByClient.set(key, campaignList);

            adsCampaignSummaryByClient.set(key, current);
        }
        const dailyHealthByClient = new Map();
        for (const row of (dailyHealthRows || [])) {
            const alerts = parseJsonSafe(row.alerts_json, []);
            dailyHealthByClient.set(row.client_id, {
                dateKey: row.date_key || null,
                totalSpend: Number(row.total_spend || 0),
                totalClicks: Number(row.total_clicks || 0),
                totalConversions: Number(row.total_conversions || 0),
                avgCpa: row.avg_cpa != null ? Number(row.avg_cpa) : null,
                healthScore: row.health_score != null ? Number(row.health_score) : null,
                status: row.status ? String(row.status).toUpperCase() : null,
                recordedAt: row.recorded_at || null,
                alerts: Array.isArray(alerts)
                    ? alerts.slice(0, 3).map((alert) => ({
                        type: String(alert?.type || alert?.code || 'ALERT'),
                        severity: String(alert?.severity || row.status || 'INFO').toUpperCase(),
                        message: String(alert?.message || alert?.note || alert?.type || 'Perlu perhatian'),
                    }))
                    : [],
            });
        }
        const budgetSummaryByClient = new Map((adsProfileRows || []).map((row) => [row.client_id, {
            dailyBudget: row.daily_budget != null ? Number(row.daily_budget) : null,
            targetCpa: row.target_cpa != null ? Number(row.target_cpa) : null,
            budgetChangePolicy: row.budget_change_policy ? String(row.budget_change_policy) : null,
            updatedAt: row.updated_at || null,
        }]));
        const ads30dByClient = buildAdsMetricSummaryMap({
            googleRows: google30dRows,
            metaRows: meta30dRows,
            syncRows: adsSyncRows,
        });

        function statusFrom({ configured, paused = false, lastSync }) {
            if (!configured) return 'not-configured';
            if (paused) return 'paused';
            if (!lastSync) return 'no-data';
            const lastMs = Date.parse(lastSync);
            if (!Number.isFinite(lastMs)) return 'no-data';
            const ageHours = (Date.now() - lastMs) / (1000 * 60 * 60);
            if (ageHours <= 48) return 'active';
            return 'stale';
        }

        const enrichedClients = clients.map((c) => {
            const adsLastSync = adsSyncByClient.get(c.client_id) || null;
            const gscLastSync = gscSyncByClient.get(c.client_id) || auditSyncByClient.get(`${c.client_id}:gsc`) || null;
            const ga4LastSync = auditSyncByClient.get(`${c.client_id}:analytics`) || null;
            const metaLastSync = auditSyncByClient.get(`${c.client_id}:meta-ads`) || auditSyncByClient.get(`${c.client_id}:meta`) || null;
            const strategySummary = strategySummaryByClient.get(c.client_id) || {
                proposedCount: 0,
                pendingCount: 0,
                oldestPendingAt: null,
                urgentCount: 0,
            };
            const adsCampaignSummary = adsCampaignSummaryByClient.get(c.client_id) || {
                campaignCount: 0,
                activeCampaigns: 0,
                pausedCampaigns: 0,
                unknownCampaigns: 0,
                lastSeenAt: adsLastSync,
            };
            // Deduplicate by campaign_name — synthetic IDs (backfill) may have date-suffixed IDs for the same campaign
            const rawCampaigns = (adsCampaignsByClient.get(c.client_id) || []).filter((campaign) => campaign.campaign_name);
            const seenCampaignNames = new Set();
            const adsCampaigns = rawCampaigns.filter((campaign) => {
                if (seenCampaignNames.has(campaign.campaign_name)) return false;
                seenCampaignNames.add(campaign.campaign_name);
                return true;
            });
            const dailyHealthCheckpoint = dailyHealthByClient.get(c.client_id) || null;
            const budgetSummary = budgetSummaryByClient.get(c.client_id) || null;
            const ads30dSummary = ads30dByClient.get(c.client_id) || createAdsMetricSummary(c.client_id);
            const adsPaused = Number(c.ads_paused || 0) === 1
                || (adsCampaignSummary.campaignCount > 0 && adsCampaignSummary.activeCampaigns === 0 && adsCampaignSummary.pausedCampaigns > 0);

            const sourceStatus = {
                googleAds: statusFrom({
                    configured: Boolean(c.google_ads_customer_id),
                    paused: adsPaused,
                    lastSync: adsLastSync,
                }),
                ga4: statusFrom({
                    configured: Boolean(c.ga4_property_id),
                    lastSync: ga4LastSync,
                }),
                gsc: statusFrom({
                    configured: Boolean(c.gsc_site_url),
                    lastSync: gscLastSync,
                }),
                metaAds: statusFrom({
                    configured: Boolean(c.meta_ad_account_id),
                    lastSync: metaLastSync,
                }),
            };

            return {
                ...c,
                spend_30d: Number(ads30dSummary.spend_30d || 0),
                conversions_30d: Number(ads30dSummary.conv_30d || 0),
                google_spend_30d: Number(ads30dSummary.google_spend_30d || 0),
                google_conversions_30d: Number(ads30dSummary.google_conv_30d || 0),
                meta_spend_30d: Number(ads30dSummary.meta_spend_30d || 0),
                strategyRecommendationCount: strategySummary.pendingCount,
                pendingApprovalCount: strategySummary.pendingCount,
                proposedRecommendationCount: strategySummary.proposedCount,
                pendingRecommendationOldestAt: strategySummary.oldestPendingAt,
                urgentPendingRecommendationCount: strategySummary.urgentCount,
                adsCampaignSummary,
                adsCampaigns,
                dailyHealthCheckpoint,
                budgetSummary,
                sourceStatus,
                sourceLastSync: {
                    googleAds: adsLastSync,
                    ga4: ga4LastSync,
                    gsc: gscLastSync,
                    metaAds: metaLastSync,
                },
            };
        });

        res.json({
            clients: enrichedClients,
            pagination: {
                page,
                pageSize,
                total,
                totalPages: Math.max(1, Math.ceil(total / pageSize)),
            },
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients-sync-matrix', requireAdminAuth, async (req, res) => {
    try {
        const q = String(req.query?.q || '').trim().toLowerCase();
        const statusFilter = String(req.query?.status || 'all').trim().toLowerCase();
        const rawIds = String(req.query?.ids || '').trim();
        const requestedIds = rawIds
            .split(',')
            .map((entry) => String(entry || '').trim())
            .filter(Boolean)
            .slice(0, 150);

        const whereClauses = [];
        const whereValues = [];
        if (requestedIds.length > 0) {
            const placeholders = requestedIds.map(() => '?').join(', ');
            whereClauses.push(`c.client_id IN (${placeholders})`);
            whereValues.push(...requestedIds);
        }
        if (q) {
            const like = `%${q}%`;
            whereClauses.push('(LOWER(c.client_id) LIKE ? OR LOWER(c.nama) LIKE ? OR LOWER(c.domain) LIKE ?)');
            whereValues.push(like, like, like);
        }
        if (statusFilter && statusFilter !== 'all') {
            whereClauses.push('LOWER(c.status) = ?');
            whereValues.push(statusFilter);
        }

        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
        const clients = await dbAll(
            `SELECT c.client_id, c.nama, c.domain, c.status,
                    c.memory_path, c.rag_path,
                    c.drive_folder_id, c.drive_ads_id, c.drive_seo_id,
                    c.drive_analytics_id, c.drive_meta_id, c.drive_docs_id,
                    c.sheet_id, c.created_at
             FROM clients c
             ${whereSql}
             ORDER BY c.created_at DESC
             LIMIT 150`,
            whereValues,
        );

        const warmStrategyPath = path.join(MEMORY_TIERING_ROOT, 'WARM', 'strategy-patterns.md');
        const coldLessonsPath = path.join(MEMORY_TIERING_ROOT, 'COLD', 'lessons-learned.md');
        const warmStrategyUpdatedAt = safePathModifiedAt(warmStrategyPath);
        const coldLessonsUpdatedAt = safePathModifiedAt(coldLessonsPath);

        if (!clients.length) {
            return res.json({
                generatedAt: new Date().toISOString(),
                clients: [],
                summary: {
                    total: 0,
                    healthy: 0,
                    warning: 0,
                    critical: 0,
                    avgSyncScore: 0,
                    flaggedClients: 0,
                },
                workerHealth: {
                    total: 0,
                    healthy: 0,
                    stale: 0,
                    failing: 0,
                    latestRunAt: null,
                },
                tiering: {
                    rootPath: MEMORY_TIERING_ROOT,
                    rootExists: safePathExists(MEMORY_TIERING_ROOT),
                    warmStrategyPath,
                    warmStrategyExists: safePathExists(warmStrategyPath),
                    coldLessonsPath,
                    coldLessonsExists: safePathExists(coldLessonsPath),
                    lastUpdated: {
                        warmStrategyAt: warmStrategyUpdatedAt,
                        coldLessonsAt: coldLessonsUpdatedAt,
                    },
                },
            });
        }

        const clientIds = clients.map((client) => client.client_id).filter(Boolean);
        const idPlaceholders = clientIds.map(() => '?').join(', ');

        const [
            divisionRows,
            legacyStrategyRows,
            strategySnapshotRows,
            deepInsightRows,
            executionRows,
            memoryRows,
            importRows,
            sheetAuditRows,
            serviceSheetRows,
            workerRows,
        ] = await Promise.all([
            dbAll(
                `SELECT client_id, COUNT(*) AS score_rows, MAX(created_at) AS last_division_sync
                 FROM division_scores
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id, COUNT(*) AS legacy_strategy_count, MAX(generated_at) AS last_legacy_strategy_sync
                 FROM client_strategies
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id, COUNT(*) AS strategy_snapshot_count, MAX(created_at) AS last_strategy_snapshot_sync
                 FROM client_strategy_snapshots
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id, COUNT(*) AS deep_insight_count, MAX(updated_at) AS last_deep_insight_sync
                 FROM client_deep_insights
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id, COUNT(*) AS execution_events, MAX(created_at) AS last_execution_sync
                 FROM strategy_action_audit_log
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id, COUNT(*) AS memory_entries, MAX(updated_at) AS last_memory_sync
                 FROM client_memory_index
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id,
                        SUM(COALESCE(row_count, 0)) AS total_rows,
                        MAX(COALESCE(last_import_at, updated_at)) AS last_data_sync
                 FROM client_data_status
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id,
                        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success_writes,
                        COUNT(*) AS write_count,
                        MAX(created_at) AS last_sheet_sync
                 FROM sheet_write_audit
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT client_id,
                        COUNT(*) AS service_sheet_count,
                        SUM(CASE WHEN COALESCE(sheet_id, '') != '' THEN 1 ELSE 0 END) AS linked_sheet_count
                 FROM service_sheets
                 WHERE client_id IN (${idPlaceholders})
                 GROUP BY client_id`,
                clientIds,
            ).catch(() => []),
            dbAll(
                `SELECT worker_name, status, last_run, last_success, consecutive_failures
                 FROM worker_status`,
            ).catch(() => []),
        ]);

        const toMap = (rows) => {
            const map = new Map();
            for (const row of rows || []) {
                if (!row?.client_id) continue;
                map.set(row.client_id, row);
            }
            return map;
        };

        const divisionByClient = toMap(divisionRows);
        const executionByClient = toMap(executionRows);
        const memoryByClient = toMap(memoryRows);
        const importByClient = toMap(importRows);
        const sheetAuditByClient = toMap(sheetAuditRows);
        const serviceSheetByClient = toMap(serviceSheetRows);

        const strategyByClient = new Map();
        const mergeStrategyRows = (rows, countField, lastSyncField) => {
            for (const row of rows || []) {
                if (!row?.client_id) continue;
                const current = strategyByClient.get(row.client_id) || {
                    client_id: row.client_id,
                    legacy_strategy_count: 0,
                    strategy_snapshot_count: 0,
                    deep_insight_count: 0,
                    last_legacy_strategy_sync: null,
                    last_strategy_snapshot_sync: null,
                    last_deep_insight_sync: null,
                    strategy_count: 0,
                    last_strategy_sync: null,
                };
                current[countField] = Number(row[countField] || 0);
                current[lastSyncField] = row[lastSyncField] || null;
                current.strategy_count = Number(current.legacy_strategy_count || 0)
                    + Number(current.strategy_snapshot_count || 0)
                    + Number(current.deep_insight_count || 0);
                current.last_strategy_sync = newestTimestamp([
                    current.last_legacy_strategy_sync,
                    current.last_strategy_snapshot_sync,
                    current.last_deep_insight_sync,
                ]);
                strategyByClient.set(row.client_id, current);
            }
        };

        mergeStrategyRows(legacyStrategyRows, 'legacy_strategy_count', 'last_legacy_strategy_sync');
        mergeStrategyRows(strategySnapshotRows, 'strategy_snapshot_count', 'last_strategy_snapshot_sync');
        mergeStrategyRows(deepInsightRows, 'deep_insight_count', 'last_deep_insight_sync');

        const matrixRows = clients.map((client) => {
            const division = divisionByClient.get(client.client_id) || null;
            const strategy = strategyByClient.get(client.client_id) || null;
            const execution = executionByClient.get(client.client_id) || null;
            const memory = memoryByClient.get(client.client_id) || null;
            const imported = importByClient.get(client.client_id) || null;
            const sheetAudit = sheetAuditByClient.get(client.client_id) || null;
            const serviceSheet = serviceSheetByClient.get(client.client_id) || null;
            const strategyArtifactCount = Number(strategy?.strategy_count || 0);
            const legacyStrategyCount = Number(strategy?.legacy_strategy_count || 0);
            const strategySnapshotCount = Number(strategy?.strategy_snapshot_count || 0);
            const deepInsightCount = Number(strategy?.deep_insight_count || 0);

            const memoryArtifacts = resolveClientMemoryArtifacts(client);
            const profilePath = memoryArtifacts.profilePath;
            const ragPath = memoryArtifacts.ragDir;
            const hotPath = path.join(MEMORY_TIERING_ROOT, 'HOT', String(client.client_id || '').trim());

            const profileExists = safePathExists(profilePath);
            const ragExists = safePathExists(ragPath);
            const hotExists = safePathExists(hotPath);

            const ragFileCount = ragExists ? countFilesRecursive(ragPath, 3, 250) : 0;
            const hotFileCount = hotExists ? countFilesRecursive(hotPath, 4, 250) : 0;

            const serviceFolderCount = [
                client.drive_ads_id,
                client.drive_seo_id,
                client.drive_analytics_id,
                client.drive_meta_id,
                client.drive_docs_id,
            ].filter(Boolean).length;

            const dbCoverage = {
                clientRow: true,
                divisionScore: Number(division?.score_rows || 0) > 0,
                strategy: strategyArtifactCount > 0,
                strategySnapshots: strategySnapshotCount > 0,
                deepInsights: deepInsightCount > 0,
                execution: Number(execution?.execution_events || 0) > 0,
                memoryIndex: Number(memory?.memory_entries || 0) > 0,
                dataImports: Number(imported?.total_rows || 0) > 0,
            };

            const ragCoverage = {
                profilePath,
                profileExists,
                ragPath,
                ragExists,
                ragFileCount,
                hotPath,
                hotExists,
                hotFileCount,
            };

            const driveCoverage = {
                rootFolderId: client.drive_folder_id || null,
                rootMapped: Boolean(client.drive_folder_id),
                sheetId: client.sheet_id || null,
                sheetMapped: Boolean(client.sheet_id),
                serviceFolderCount,
                serviceSheetCount: Number(serviceSheet?.service_sheet_count || 0),
                linkedSheetCount: Number(serviceSheet?.linked_sheet_count || 0),
            };

            const lastSync = {
                divisionScoreAt: division?.last_division_sync || null,
                strategyAt: strategy?.last_strategy_sync || null,
                executionAt: execution?.last_execution_sync || null,
                memoryIndexAt: memory?.last_memory_sync || null,
                dataImportAt: imported?.last_data_sync || null,
                sheetWriteAt: sheetAudit?.last_sheet_sync || null,
            };

            const flags = [];
            const addFlag = (code, severity, message) => {
                flags.push({ code, severity, message });
            };

            if (!driveCoverage.rootMapped) addFlag('drive-root-missing', 'critical', 'Drive root folder belum terhubung.');
            if (!driveCoverage.sheetMapped && driveCoverage.serviceSheetCount === 0) addFlag('sheet-mapping-missing', 'warning', 'Sheet reporting belum terhubung.');
            if (!ragCoverage.profileExists) addFlag('rag-profile-missing', 'critical', 'File profil RAG belum tersedia.');
            if (!ragCoverage.ragExists) addFlag('rag-folder-missing', 'critical', 'Folder RAG klien belum tersedia.');
            if (ragCoverage.ragExists && ragCoverage.ragFileCount < 2) addFlag('rag-content-thin', 'warning', 'Konten RAG masih terlalu tipis (<2 file).');
            if (!ragCoverage.hotExists) addFlag('hot-memory-missing', 'warning', 'Tier HOT belum memiliki folder client.');
            if (dbCoverage.strategy && !dbCoverage.execution) addFlag('execution-history-missing', 'warning', 'Strategi ada tetapi jejak eksekusi belum tercatat.');
            if (dbCoverage.strategy && !dbCoverage.memoryIndex) addFlag('memory-index-missing', 'warning', 'Strategi ada tetapi memory index belum terbentuk.');
            if (!dbCoverage.dataImports) addFlag('data-import-missing', 'warning', 'Belum ada data import pada client_data_status.');

            const freshestSync = newestTimestamp([
                lastSync.divisionScoreAt,
                lastSync.strategyAt,
                lastSync.executionAt,
                lastSync.memoryIndexAt,
                lastSync.dataImportAt,
                lastSync.sheetWriteAt,
            ]);
            if (freshestSync && !isFreshWithinHours(freshestSync, 72)) {
                addFlag('sync-stale', 'warning', 'Sinkronisasi terakhir lebih dari 72 jam lalu.');
            }

            const dbChecks = [
                dbCoverage.divisionScore,
                dbCoverage.strategy,
                dbCoverage.strategySnapshots,
                dbCoverage.deepInsights,
                dbCoverage.execution,
                dbCoverage.memoryIndex,
                dbCoverage.dataImports,
            ];
            const ragChecks = [
                ragCoverage.profileExists,
                ragCoverage.ragExists,
                ragCoverage.hotExists,
                ragCoverage.ragFileCount >= 2,
            ];
            const driveChecks = [
                driveCoverage.rootMapped,
                driveCoverage.sheetMapped || driveCoverage.serviceSheetCount > 0,
                driveCoverage.serviceFolderCount >= 2,
            ];

            const ratio = (checks) => {
                if (!checks.length) return 0;
                const ok = checks.filter(Boolean).length;
                return Math.round((ok / checks.length) * 100);
            };

            const dbScore = ratio(dbChecks);
            const ragScore = ratio(ragChecks);
            const driveScore = ratio(driveChecks);
            const syncScore = Math.max(0, Math.min(100, Math.round((dbScore * 0.45) + (ragScore * 0.3) + (driveScore * 0.25))));

            const criticalCount = flags.filter((flag) => flag.severity === 'critical').length;
            const warningCount = flags.filter((flag) => flag.severity === 'warning').length;
            const riskLevel = criticalCount > 0 ? 'critical' : warningCount > 0 ? 'warning' : 'healthy';

            return {
                client_id: client.client_id,
                nama: client.nama,
                domain: client.domain,
                status: client.status,
                syncScore,
                riskLevel,
                flags,
                dbCoverage,
                ragCoverage,
                driveCoverage,
                metrics: {
                    strategyCount: strategyArtifactCount,
                    legacyStrategyCount,
                    strategySnapshotCount,
                    deepInsightCount,
                    executionEvents: Number(execution?.execution_events || 0),
                    memoryEntries: Number(memory?.memory_entries || 0),
                    dataRows: Number(imported?.total_rows || 0),
                    successfulSheetWrites: Number(sheetAudit?.success_writes || 0),
                    sheetWrites: Number(sheetAudit?.write_count || 0),
                },
                lastSync,
            };
        });

        const avgSyncScore = matrixRows.length
            ? Math.round(matrixRows.reduce((sum, row) => sum + Number(row.syncScore || 0), 0) / matrixRows.length)
            : 0;
        const criticalCount = matrixRows.filter((row) => row.riskLevel === 'critical').length;
        const warningCount = matrixRows.filter((row) => row.riskLevel === 'warning').length;
        const healthyCount = matrixRows.filter((row) => row.riskLevel === 'healthy').length;

        const workerHealth = {
            total: workerRows.length,
            healthy: 0,
            stale: 0,
            failing: 0,
            latestRunAt: newestTimestamp((workerRows || []).map((row) => row.last_run || row.last_success)),
        };
        for (const worker of workerRows || []) {
            const workerStatus = String(worker?.status || '').toLowerCase();
            const failures = Number(worker?.consecutive_failures || 0);
            const stale = !isFreshWithinHours(worker?.last_run || worker?.last_success, 48);
            const failing = failures >= 3 || workerStatus.includes('fail') || workerStatus.includes('error');
            if (failing) workerHealth.failing += 1;
            else if (stale) workerHealth.stale += 1;
            else workerHealth.healthy += 1;
        }

        res.json({
            generatedAt: new Date().toISOString(),
            clients: matrixRows,
            summary: {
                total: matrixRows.length,
                healthy: healthyCount,
                warning: warningCount,
                critical: criticalCount,
                avgSyncScore,
                flaggedClients: matrixRows.filter((row) => row.flags.length > 0).length,
            },
            workerHealth,
            tiering: {
                rootPath: MEMORY_TIERING_ROOT,
                rootExists: safePathExists(MEMORY_TIERING_ROOT),
                warmStrategyPath,
                warmStrategyExists: safePathExists(warmStrategyPath),
                coldLessonsPath,
                coldLessonsExists: safePathExists(coldLessonsPath),
                lastUpdated: {
                    warmStrategyAt: warmStrategyUpdatedAt,
                    coldLessonsAt: coldLessonsUpdatedAt,
                },
            },
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id/dashboard', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const client = await dbGet(
            `SELECT client_id AS id, nama, domain, status, kpi_targets
             FROM clients
             WHERE client_id = ?`,
            [id]
        );
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const [latestScore, prevScore, ads7d, pendingActions, marketResearchSummary] = await Promise.all([
            dbGet(`SELECT * FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1`, [id]),
            dbGet(`SELECT * FROM division_scores WHERE client_id = ? ORDER BY datetime(created_at) DESC LIMIT 1 OFFSET 1`, [id]),
            dbGet(
                buildGoogleAdsTotalsQuery({
                    whereSql: "client_id = ? AND datetime(timestamp) >= datetime('now', '-7 days')",
                }),
                [id]
            ),
            dbAll(
                `SELECT id, action_area, priority, recommendation, expected_outcome
                 FROM strategy_action_queue
                 WHERE client_id = ? AND approval_status = 'pending' AND status = 'proposed'
                 ORDER BY CASE priority
                    WHEN 'critical' THEN 0
                    WHEN 'high' THEN 1
                    WHEN 'medium' THEN 2
                    ELSE 3
                 END, datetime(created_at) DESC
                 LIMIT 5`,
                [id]
            ),
            dbGet(
                `SELECT id, research_date, summary, recommendations_json, created_at
                 FROM competitor_research
                 WHERE client_id = ?
                 ORDER BY datetime(COALESCE(research_date, created_at)) DESC
                 LIMIT 1`,
                [id]
            ).catch(() => null),
        ]);

        const kpi = parseJsonSafe(client.kpi_targets, {});
        const spend = Number(ads7d?.spend || 0);
        const conversions = Number(ads7d?.conversions || 0);
        const cpaCurrent = conversions > 0 ? spend / conversions : 0;

        const currentScores = {
            seo: Number(latestScore?.seo_score || 0),
            google_ads: Number(latestScore?.google_ads_score || 0),
            meta_ads: Number(latestScore?.meta_ads_score || 0),
            analytics: Number(latestScore?.analytics_score || 0),
            bi: Number(latestScore?.bi_score || 0),
            overall: Number(latestScore?.overall_score || 0),
        };

        const prevScores = {
            seo: Number(prevScore?.seo_score || currentScores.seo),
            google_ads: Number(prevScore?.google_ads_score || currentScores.google_ads),
            meta_ads: Number(prevScore?.meta_ads_score || currentScores.meta_ads),
            analytics: Number(prevScore?.analytics_score || currentScores.analytics),
            bi: Number(prevScore?.bi_score || currentScores.bi),
        };

        const division_scores = {
            seo: { score: currentScores.seo, trend: Math.round(currentScores.seo - prevScores.seo), health: currentScores.seo >= 70 ? 'green' : currentScores.seo >= 50 ? 'yellow' : 'red' },
            google_ads: { score: currentScores.google_ads, trend: Math.round(currentScores.google_ads - prevScores.google_ads), health: currentScores.google_ads >= 70 ? 'green' : currentScores.google_ads >= 50 ? 'yellow' : 'red' },
            meta_ads: { score: currentScores.meta_ads, trend: Math.round(currentScores.meta_ads - prevScores.meta_ads), health: currentScores.meta_ads >= 70 ? 'green' : currentScores.meta_ads >= 50 ? 'yellow' : 'red' },
            analytics: { score: currentScores.analytics, trend: Math.round(currentScores.analytics - prevScores.analytics), health: currentScores.analytics >= 70 ? 'green' : currentScores.analytics >= 50 ? 'yellow' : 'red' },
            bi: { score: currentScores.bi, trend: Math.round(currentScores.bi - prevScores.bi), health: currentScores.bi >= 70 ? 'green' : currentScores.bi >= 50 ? 'yellow' : 'red' },
        };

        const kpi_targets = {
            cpa: {
                target: Number(kpi.cpa_target || 0),
                current: Number(cpaCurrent.toFixed(2)),
                status: Number(kpi.cpa_target || 0) > 0 && cpaCurrent > Number(kpi.cpa_target || 0) ? 'over' : 'ok',
            },
            roas: {
                target: Number(kpi.roas_target || 0),
                current: Number(kpi.roas_current || 0),
                status: Number(kpi.roas_target || 0) > 0 && Number(kpi.roas_current || 0) < Number(kpi.roas_target || 0) ? 'below' : 'ok',
            },
        };

        const recommendations = pendingActions.map((a) => ({
            id: a.id,
            priority: a.priority,
            area: a.action_area,
            action: a.recommendation,
            estimated_impact: a.expected_outcome || '',
        }));

        const active_goals = [
            {
                name: 'CPA Target',
                target: kpi_targets.cpa.target,
                current: kpi_targets.cpa.current,
                gap: kpi_targets.cpa.target > 0
                    ? `${(((kpi_targets.cpa.current - kpi_targets.cpa.target) / kpi_targets.cpa.target) * 100).toFixed(1)}%`
                    : '0%',
            },
        ];

        res.json({
            client,
            division_scores,
            kpi_targets,
            recommendations,
            active_goals,
            market_research_summary: marketResearchSummary
                ? {
                    id: marketResearchSummary.id,
                    research_date: marketResearchSummary.research_date || marketResearchSummary.created_at,
                    summary: marketResearchSummary.summary || '',
                    recommendations: parseJsonSafe(marketResearchSummary.recommendations_json, []).slice(0, 3),
                }
                : null,
            strategy_health: { score: currentScores.overall, status: currentScores.overall >= 70 ? 'green' : currentScores.overall >= 50 ? 'yellow' : 'red' },
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id/ads-detail', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const [rows7d, rowsPrev7d, campaigns, queueRows, reconciliationRow] = await Promise.all([
            dbGet(
                buildGoogleAdsTotalsQuery({
                    whereSql: "client_id = ? AND datetime(timestamp) >= datetime('now', '-7 days')",
                }),
                [id]
            ),
            dbGet(
                buildGoogleAdsTotalsQuery({
                    whereSql: "client_id = ? AND datetime(timestamp) < datetime('now', '-7 days') AND datetime(timestamp) >= datetime('now', '-14 days')",
                }),
                [id]
            ),
            dbAll(
                buildGoogleAdsCampaignBreakdownQuery({
                    whereSql: "client_id = ? AND datetime(timestamp) >= datetime('now', '-7 days')",
                    limit: 20,
                }),
                [id]
            ),
            dbAll(
                `SELECT id, action_area, priority, recommendation, approval_status
                 FROM strategy_action_queue
                 WHERE client_id = ?
                   AND status = 'proposed'
                   AND (action_area LIKE '%ads%' OR action_area LIKE '%keyword%' OR action_area LIKE '%bid%' OR action_area LIKE '%landing%')
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`,
                [id]
            ),
                        dbGet(
                                `SELECT service, status, issue_type, source_latest_at, sheet_latest_at, lag_hours, note, created_at
                                 FROM daily_reconciliation_audit
                                 WHERE client_id = ?
                                     AND service = 'google-ads'
                                 ORDER BY datetime(created_at) DESC
                                 LIMIT 1`,
                                [id]
                        ).catch(() => null),
        ]);

        const spend = Number(rows7d?.spend || 0);
        const conv = Number(rows7d?.conversions || 0);
        const cpa = conv > 0 ? spend / conv : 0;
        const prevSpend = Number(rowsPrev7d?.spend || 0);
        const prevConv = Number(rowsPrev7d?.conversions || 0);
        const prevCpa = prevConv > 0 ? prevSpend / prevConv : 0;

        const campaign_breakdown = campaigns.map((c) => {
            const conversions = Number(c.conversions || 0);
            const spendVal = Number(c.spend || 0);
            return {
                campaign_name: c.campaign_name || '(unknown)',
                campaign_status: c.campaign_status ? String(c.campaign_status).toUpperCase() : null,
                last_seen_at: c.last_seen_at || null,
                spend: spendVal,
                impressions: Number(c.impressions || 0),
                clicks: Number(c.clicks || 0),
                conversions,
                cpa: conversions > 0 ? Number((spendVal / conversions).toFixed(2)) : null,
            };
        });

        const alerts = campaign_breakdown
            .filter((c) => c.cpa !== null && cpa > 0 && c.cpa > cpa * 1.8)
            .slice(0, 5)
            .map((c) => `${c.campaign_name} CPA ${c.cpa.toFixed(0)} di atas rata-rata ${cpa.toFixed(0)}`);

        res.json({
            kpi: {
                spend_7d: spend,
                conversions_7d: conv,
                cpa_7d: Number(cpa.toFixed(2)),
                trend: {
                    spend_pct: prevSpend > 0 ? Number((((spend - prevSpend) / prevSpend) * 100).toFixed(1)) : 0,
                    conv_pct: prevConv > 0 ? Number((((conv - prevConv) / prevConv) * 100).toFixed(1)) : 0,
                    cpa_pct: prevCpa > 0 ? Number((((cpa - prevCpa) / prevCpa) * 100).toFixed(1)) : 0,
                },
            },
            campaign_breakdown,
            alerts,
            action_queue: queueRows,
            reconciliation: reconciliationRow
                ? {
                    service: reconciliationRow.service,
                    status: reconciliationRow.status,
                    issue_type: reconciliationRow.issue_type,
                    source_latest_at: reconciliationRow.source_latest_at,
                    sheet_latest_at: reconciliationRow.sheet_latest_at,
                    lag_hours: reconciliationRow.lag_hours != null ? Number(reconciliationRow.lag_hours) : null,
                    note: reconciliationRow.note || '',
                    created_at: reconciliationRow.created_at || null,
                }
                : null,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id/seo-detail', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const [keywords, organicNow, organicPrev, backlinks, queueRows, keywordSummary] = await Promise.all([
            dbAll(
                `SELECT keyword, gsc_position, gsc_clicks_30d, gsc_impressions_30d
                 FROM keywords
                 WHERE client_id = ?
                 ORDER BY COALESCE(gsc_clicks_30d, 0) DESC
                 LIMIT 20`,
                [id]
            ),
            dbGet(
                `SELECT COALESCE(SUM(organic_users),0) AS organic_users
                 FROM daily_funnel_audit
                 WHERE client_id = ?
                   AND datetime(created_at) >= datetime('now', '-30 days')`,
                [id]
            ),
            dbGet(
                `SELECT COALESCE(SUM(organic_users),0) AS organic_users
                 FROM daily_funnel_audit
                 WHERE client_id = ?
                   AND datetime(created_at) < datetime('now', '-30 days')
                   AND datetime(created_at) >= datetime('now', '-60 days')`,
                [id]
            ),
            dbGet(
                `SELECT COUNT(*) AS total
                 FROM backlink_submissions
                 WHERE client_id = ?`,
                [id]
            ),
            dbAll(
                `SELECT id, action_area, priority, recommendation, approval_status
                 FROM strategy_action_queue
                 WHERE client_id = ?
                   AND status = 'proposed'
                   AND (action_area LIKE '%seo%' OR action_area LIKE '%content%' OR action_area LIKE '%backlink%')
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`,
                [id]
            ),
            dbGet(
                `SELECT
                    COUNT(*) AS total_keywords,
                    SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_keywords,
                    SUM(CASE WHEN status IN ('published', 'indexed') THEN 1 ELSE 0 END) AS published_keywords,
                    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_keywords
                 FROM keywords
                 WHERE client_id = ?`,
                [id]
            ),
        ]);

        const organicCurrent = Number(organicNow?.organic_users || 0);
        const organicPrevious = Number(organicPrev?.organic_users || 0);
        const totalKeywords = Number(keywordSummary?.total_keywords || 0);
        const pendingKeywords = Number(keywordSummary?.pending_keywords || 0);
        const publishedKeywords = Number(keywordSummary?.published_keywords || 0);
        const failedKeywords = Number(keywordSummary?.failed_keywords || 0);

        res.json({
            summary: {
                organic_traffic_30d: organicCurrent,
                organic_trend_pct: organicPrevious > 0
                    ? Number((((organicCurrent - organicPrevious) / organicPrevious) * 100).toFixed(1))
                    : 0,
                indexed_keywords: publishedKeywords,
                total_keywords: totalKeywords,
                pending_keywords: pendingKeywords,
                published_keywords: publishedKeywords,
                failed_keywords: failedKeywords,
                backlinks_total: Number(backlinks?.total || 0),
            },
            top_keywords: keywords.map((k) => ({
                keyword: k.keyword,
                position: Number(k.gsc_position || 0),
                clicks: Number(k.gsc_clicks_30d || 0),
                impressions: Number(k.gsc_impressions_30d || 0),
            })),
            action_queue: queueRows,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// CHANNELS DIVISION SUMMARY ENDPOINTS
// Aggregated cross-client data for /admin/channels/{slug} pages
// ============================================================================

app.get('/api/admin/channels/google-ads/summary', requireAdminAuth, async (req, res) => {
    try {
        const [totals7d, totalsPrev7d, topCampaigns, topClients, actionCount, reconciliation] = await Promise.all([
            dbGet(
                `SELECT
                    COALESCE(SUM(spend),0) AS spend,
                    COALESCE(SUM(conversions),0) AS conversions,
                    COALESCE(SUM(clicks),0) AS clicks,
                    COALESCE(SUM(impressions),0) AS impressions
                 FROM ads_snapshots
                 WHERE LOWER(COALESCE(platform,'')) LIKE '%google%'
                   AND datetime(timestamp) >= datetime('now','-7 days')`
            ),
            dbGet(
                `SELECT
                    COALESCE(SUM(spend),0) AS spend,
                    COALESCE(SUM(conversions),0) AS conversions
                 FROM ads_snapshots
                 WHERE LOWER(COALESCE(platform,'')) LIKE '%google%'
                   AND datetime(timestamp) < datetime('now','-7 days')
                   AND datetime(timestamp) >= datetime('now','-14 days')`
            ),
            dbAll(
                `SELECT campaign_id, campaign_name, client_id,
                        COALESCE(SUM(spend),0) AS spend,
                        COALESCE(SUM(conversions),0) AS conversions,
                        COALESCE(SUM(clicks),0) AS clicks,
                        COALESCE(SUM(impressions),0) AS impressions,
                        MAX(campaign_status) AS campaign_status
                 FROM ads_snapshots
                 WHERE LOWER(COALESCE(platform,'')) LIKE '%google%'
                   AND datetime(timestamp) >= datetime('now','-7 days')
                 GROUP BY campaign_id, campaign_name, client_id
                 ORDER BY spend DESC
                 LIMIT 10`
            ),
            dbAll(
                `SELECT client_id,
                        COALESCE(SUM(spend),0) AS spend,
                        COALESCE(SUM(conversions),0) AS conversions
                 FROM ads_snapshots
                 WHERE LOWER(COALESCE(platform,'')) LIKE '%google%'
                   AND datetime(timestamp) >= datetime('now','-7 days')
                 GROUP BY client_id
                 ORDER BY spend DESC
                 LIMIT 10`
            ),
            dbGet(
                `SELECT COUNT(*) AS pending
                 FROM strategy_action_queue
                 WHERE approval_status='pending' AND status='proposed'
                   AND (action_area LIKE '%ads%' OR action_area LIKE '%keyword%' OR action_area LIKE '%bid%')`
            ),
            dbGet(
                `SELECT service, status, issue_type, lag_hours, note, created_at
                 FROM daily_reconciliation_audit
                 WHERE service='google-ads'
                 ORDER BY datetime(created_at) DESC
                 LIMIT 1`
            ).catch(() => null),
        ]);

        const spend = Number(totals7d?.spend || 0);
        const conv = Number(totals7d?.conversions || 0);
        const cpa = conv > 0 ? spend / conv : 0;
        const prevSpend = Number(totalsPrev7d?.spend || 0);
        const prevConv = Number(totalsPrev7d?.conversions || 0);
        const prevCpa = prevConv > 0 ? prevSpend / prevConv : 0;

        // Enrich client rows with names
        const clientIds = topClients.map((c) => c.client_id).filter(Boolean);
        const clientNames = clientIds.length
            ? await dbAll(`SELECT client_id, nama FROM clients WHERE client_id IN (${clientIds.map(() => '?').join(',')})`, clientIds)
            : [];
        const nameMap = new Map(clientNames.map((c) => [c.client_id, c.nama]));

        const alerts = [];
        if (cpa > 0 && prevCpa > 0 && cpa > prevCpa * 1.25) {
            alerts.push(`CPA naik ${(((cpa - prevCpa) / prevCpa) * 100).toFixed(1)}% vs 7d sebelumnya.`);
        }
        if (reconciliation && String(reconciliation.status || '').toLowerCase() !== 'ok') {
            alerts.push(`Reconciliation: ${reconciliation.issue_type || 'anomaly'} (${reconciliation.status}).`);
        }
        if (Number(actionCount?.pending || 0) > 5) {
            alerts.push(`${actionCount.pending} strategy action Google Ads menunggu approval.`);
        }

        res.json({
            kpi: {
                spend_7d: spend,
                conversions_7d: conv,
                cpa_7d: Number(cpa.toFixed(2)),
                clicks_7d: Number(totals7d?.clicks || 0),
                impressions_7d: Number(totals7d?.impressions || 0),
                trend: {
                    spend_pct: prevSpend > 0 ? Number((((spend - prevSpend) / prevSpend) * 100).toFixed(1)) : 0,
                    conv_pct: prevConv > 0 ? Number((((conv - prevConv) / prevConv) * 100).toFixed(1)) : 0,
                    cpa_pct: prevCpa > 0 ? Number((((cpa - prevCpa) / prevCpa) * 100).toFixed(1)) : 0,
                },
                pending_actions: Number(actionCount?.pending || 0),
            },
            top_rows: topCampaigns.map((c) => ({
                id: c.campaign_id,
                name: c.campaign_name || '(unknown)',
                client_id: c.client_id,
                client_name: nameMap.get(c.client_id) || c.client_id,
                spend: Number(c.spend || 0),
                conversions: Number(c.conversions || 0),
                clicks: Number(c.clicks || 0),
                impressions: Number(c.impressions || 0),
                cpa: Number(c.conversions || 0) > 0 ? Number((Number(c.spend || 0) / Number(c.conversions || 1)).toFixed(2)) : null,
                campaign_status: c.campaign_status ? String(c.campaign_status).toUpperCase() : null,
            })),
            client_breakdown: topClients.map((c) => ({
                client_id: c.client_id,
                client_name: nameMap.get(c.client_id) || c.client_id,
                spend: Number(c.spend || 0),
                conversions: Number(c.conversions || 0),
            })),
            alerts,
            reconciliation: reconciliation
                ? {
                    status: reconciliation.status,
                    issue_type: reconciliation.issue_type,
                    lag_hours: reconciliation.lag_hours != null ? Number(reconciliation.lag_hours) : null,
                    note: reconciliation.note,
                    created_at: reconciliation.created_at,
                }
                : null,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[channels/google-ads/summary] error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// META ADS CHANNEL SUMMARY
// ============================================================================

app.get('/api/admin/channels/meta-ads/summary', requireAdminAuth, async (req, res) => {
    try {
        const [totals7d, totalsPrev7d, topCampaigns, topClients, actionCount, metaPixel] = await Promise.all([
            dbGet(
                `SELECT
                    COALESCE(SUM(spend),0) AS spend,
                    COALESCE(SUM(conversions),0) AS conversions,
                    COALESCE(SUM(clicks),0) AS clicks,
                    COALESCE(SUM(impressions),0) AS impressions,
                    COALESCE(SUM(reach),0) AS reach
                 FROM meta_ads_snapshots
                 WHERE datetime(created_at) >= datetime('now','-7 days')`
            ),
            dbGet(
                `SELECT
                    COALESCE(SUM(spend),0) AS spend,
                    COALESCE(SUM(conversions),0) AS conversions
                 FROM meta_ads_snapshots
                 WHERE datetime(created_at) < datetime('now','-7 days')
                   AND datetime(created_at) >= datetime('now','-14 days')`
            ),
            dbAll(
                `SELECT campaign_id, campaign_name, client_id,
                        COALESCE(SUM(spend),0) AS spend,
                        COALESCE(SUM(conversions),0) AS conversions,
                        COALESCE(SUM(clicks),0) AS clicks,
                        COALESCE(SUM(impressions),0) AS impressions,
                        COALESCE(SUM(reach),0) AS reach,
                        COALESCE(AVG(cpm),0) AS cpm,
                        COALESCE(AVG(frequency),0) AS frequency,
                        MAX(campaign_status) AS campaign_status
                 FROM meta_ads_snapshots
                 WHERE datetime(created_at) >= datetime('now','-7 days')
                 GROUP BY campaign_id, campaign_name, client_id
                 ORDER BY spend DESC
                 LIMIT 10`
            ),
            dbAll(
                `SELECT client_id,
                        COALESCE(SUM(spend),0) AS spend,
                        COALESCE(SUM(conversions),0) AS conversions,
                        COALESCE(SUM(impressions),0) AS impressions,
                        COALESCE(SUM(reach),0) AS reach
                 FROM meta_ads_snapshots
                 WHERE datetime(created_at) >= datetime('now','-7 days')
                 GROUP BY client_id
                 ORDER BY spend DESC
                 LIMIT 10`
            ),
            dbGet(
                `SELECT COUNT(*) AS pending
                 FROM strategy_action_queue
                 WHERE approval_status='pending' AND status='proposed'
                   AND (action_area LIKE '%meta%' OR action_area LIKE '%facebook%')`
            ),
            dbGet(
                `SELECT c.client_id, c.meta_pixel_id
                 FROM clients c
                 WHERE c.status = 'active' AND c.meta_pixel_id IS NOT NULL AND c.meta_pixel_id != ''
                 LIMIT 5`
            ).catch(() => null),
        ]);

        const spend = Number(totals7d?.spend || 0);
        const conv = Number(totals7d?.conversions || 0);
        const cpa = conv > 0 ? spend / conv : 0;
        const prevSpend = Number(totalsPrev7d?.spend || 0);
        const prevConv = Number(totalsPrev7d?.conversions || 0);
        const prevCpa = prevConv > 0 ? prevSpend / prevConv : 0;

        const clientIds = topClients.map((c) => c.client_id).filter(Boolean);
        const clientNames = clientIds.length
            ? await dbAll(`SELECT client_id, nama FROM clients WHERE client_id IN (${clientIds.map(() => '?').join(',')})`, clientIds)
            : [];
        const nameMap = new Map(clientNames.map((c) => [c.client_id, c.nama]));

        const alerts = [];
        if (cpa > 0 && prevCpa > 0 && cpa > prevCpa * 1.25) {
            alerts.push(`CPA naik ${(((cpa - prevCpa) / prevCpa) * 100).toFixed(1)}% vs 7d sebelumnya.`);
        }
        if (Number(actionCount?.pending || 0) > 3) {
            alerts.push(`${actionCount.pending} strategy action Meta Ads menunggu approval.`);
        }
        if (spend > 50000 && conv === 0) {
            alerts.push(`Spend Rp${spend.toLocaleString('id-ID')} tanpa konversi. Cek creative & audience.`);
        }

        res.json({
            kpi: {
                spend_7d: spend,
                conversions_7d: conv,
                cpa_7d: Number(cpa.toFixed(2)),
                clicks_7d: Number(totals7d?.clicks || 0),
                impressions_7d: Number(totals7d?.impressions || 0),
                reach_7d: Number(totals7d?.reach || 0),
                trend: {
                    spend_pct: prevSpend > 0 ? Number((((spend - prevSpend) / prevSpend) * 100).toFixed(1)) : 0,
                    conv_pct: prevConv > 0 ? Number((((conv - prevConv) / prevConv) * 100).toFixed(1)) : 0,
                    cpa_pct: prevCpa > 0 ? Number((((cpa - prevCpa) / prevCpa) * 100).toFixed(1)) : 0,
                },
                pending_actions: Number(actionCount?.pending || 0),
            },
            top_rows: topCampaigns.map((c) => ({
                id: c.campaign_id,
                name: c.campaign_name || '(unknown)',
                client_id: c.client_id,
                client_name: nameMap.get(c.client_id) || c.client_id,
                spend: Number(c.spend || 0),
                conversions: Number(c.conversions || 0),
                clicks: Number(c.clicks || 0),
                impressions: Number(c.impressions || 0),
                reach: Number(c.reach || 0),
                cpm: Number(c.cpm || 0),
                frequency: Number(c.frequency || 0),
                cpa: Number(c.conversions || 0) > 0 ? Number((Number(c.spend || 0) / Number(c.conversions || 1)).toFixed(2)) : null,
                campaign_status: c.campaign_status ? String(c.campaign_status).toUpperCase() : null,
            })),
            client_breakdown: topClients.map((c) => ({
                client_id: c.client_id,
                client_name: nameMap.get(c.client_id) || c.client_id,
                spend: Number(c.spend || 0),
                conversions: Number(c.conversions || 0),
                impressions: Number(c.impressions || 0),
                reach: Number(c.reach || 0),
            })),
            alerts,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[channels/meta-ads/summary] error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/channels/seo/summary', requireAdminAuth, async (req, res) => {
    try {
        const [keywordSummary, organicNow, organicPrev, backlinks, topKeywords, topClients, actionCount] = await Promise.all([
            dbGet(
                `SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published,
                    SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
                    SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
                    SUM(CASE WHEN status='indexed' THEN 1 ELSE 0 END) AS indexed
                 FROM keywords`
            ),
            dbGet(
                `SELECT COALESCE(SUM(organic_users),0) AS organic_users
                 FROM daily_funnel_audit
                 WHERE datetime(created_at) >= datetime('now','-30 days')`
            ),
            dbGet(
                `SELECT COALESCE(SUM(organic_users),0) AS organic_users
                 FROM daily_funnel_audit
                 WHERE datetime(created_at) < datetime('now','-30 days')
                   AND datetime(created_at) >= datetime('now','-60 days')`
            ),
            dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN submission_status='verified' THEN 1 ELSE 0 END) AS verified
                 FROM backlink_submissions`
            ),
            dbAll(
                `SELECT keyword, client_id,
                        COALESCE(gsc_position,0) AS position,
                        COALESCE(gsc_clicks_30d,0) AS clicks,
                        COALESCE(gsc_impressions_30d,0) AS impressions
                 FROM keywords
                 WHERE COALESCE(gsc_clicks_30d,0) > 0
                 ORDER BY gsc_clicks_30d DESC
                 LIMIT 10`
            ),
            dbAll(
                `SELECT client_id,
                        COUNT(*) AS total,
                        SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published,
                        SUM(CASE WHEN status='indexed' THEN 1 ELSE 0 END) AS indexed
                 FROM keywords
                 GROUP BY client_id
                 ORDER BY published DESC
                 LIMIT 10`
            ),
            dbGet(
                `SELECT COUNT(*) AS pending
                 FROM strategy_action_queue
                 WHERE approval_status='pending' AND status='proposed'
                   AND (action_area LIKE '%seo%' OR action_area LIKE '%content%' OR action_area LIKE '%backlink%')`
            ),
        ]);

        const organicCurrent = Number(organicNow?.organic_users || 0);
        const organicPrevious = Number(organicPrev?.organic_users || 0);
        const totalKw = Number(keywordSummary?.total || 0);
        const publishedKw = Number(keywordSummary?.published || 0);
        const indexedKw = Number(keywordSummary?.indexed || 0);

        const clientIds = topClients.map((c) => c.client_id).filter(Boolean);
        const clientNames = clientIds.length
            ? await dbAll(`SELECT client_id, nama FROM clients WHERE client_id IN (${clientIds.map(() => '?').join(',')})`, clientIds)
            : [];
        const nameMap = new Map(clientNames.map((c) => [c.client_id, c.nama]));
        const keywordClients = [...new Set(topKeywords.map((k) => k.client_id).filter(Boolean))];
        const keywordClientNames = keywordClients.length
            ? await dbAll(`SELECT client_id, nama FROM clients WHERE client_id IN (${keywordClients.map(() => '?').join(',')})`, keywordClients)
            : [];
        const kwNameMap = new Map(keywordClientNames.map((c) => [c.client_id, c.nama]));

        const alerts = [];
        if (organicPrevious > 0 && organicCurrent < organicPrevious * 0.8) {
            alerts.push(`Organic traffic turun ${(((organicPrevious - organicCurrent) / organicPrevious) * 100).toFixed(1)}% vs 30d sebelumnya.`);
        }
        if (Number(actionCount?.pending || 0) > 5) {
            alerts.push(`${actionCount.pending} strategy action SEO menunggu approval.`);
        }
        if (Number(backlinks?.total || 0) === 0) {
            alerts.push('Belum ada backlink submission tercatat.');
        }

        res.json({
            kpi: {
                total_keywords: totalKw,
                published_keywords: publishedKw,
                indexed_keywords: indexedKw,
                pending_keywords: Number(keywordSummary?.pending || 0),
                failed_keywords: Number(keywordSummary?.failed || 0),
                organic_traffic_30d: organicCurrent,
                organic_trend_pct: organicPrevious > 0
                    ? Number((((organicCurrent - organicPrevious) / organicPrevious) * 100).toFixed(1))
                    : 0,
                backlinks_total: Number(backlinks?.total || 0),
                backlinks_verified: Number(backlinks?.verified || 0),
                pending_actions: Number(actionCount?.pending || 0),
            },
            top_rows: topKeywords.map((k) => ({
                keyword: k.keyword,
                client_id: k.client_id,
                client_name: kwNameMap.get(k.client_id) || k.client_id,
                position: Number(k.position || 0),
                clicks: Number(k.clicks || 0),
                impressions: Number(k.impressions || 0),
            })),
            client_breakdown: topClients.map((c) => ({
                client_id: c.client_id,
                client_name: nameMap.get(c.client_id) || c.client_id,
                total: Number(c.total || 0),
                published: Number(c.published || 0),
                indexed: Number(c.indexed || 0),
            })),
            alerts,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[channels/seo/summary] error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/channels/whatsapp/summary', requireAdminAuth, async (req, res) => {
    try {
        const [gateway, notifStats, dispatcherRows, clients] = await Promise.all([
            dbGet(`SELECT connected, last_check, instance_id, error_message FROM wa_gateway_status ORDER BY id DESC LIMIT 1`).catch(() => null),
            dbAll(
                `SELECT status, COUNT(*) AS n
                 FROM notification_queue
                 WHERE LOWER(COALESCE(message,'')) LIKE '%whatsapp%' OR LOWER(COALESCE(message,'')) LIKE '%wa %'
                 GROUP BY status`
            ).catch(() => []),
            dbAll(
                `SELECT name, enabled FROM cron_jobs WHERE name LIKE '%notif%' OR name LIKE '%dispatcher%'`
            ).catch(() => []),
            dbAll(
                `SELECT c.client_id, c.nama, c.telegram_chat_id
                 FROM clients c
                 WHERE c.status = 'active'`
            ).catch(() => []),
        ]);

        const totalClients = clients.length;
        const configuredClients = clients.filter((c) => c.telegram_chat_id).length;
        const notifMap = Object.fromEntries((notifStats || []).map((r) => [String(r.status || '').toLowerCase(), Number(r.n || 0)]));
        const sent = (notifMap.sent || 0) + (notifMap.archived || 0);
        const pending = notifMap.pending || 0;
        const failed = notifMap.failed || 0;

        const dispatcherEnabled = (dispatcherRows || []).some((r) => /dispatcher/i.test(r.name) && r.enabled !== 0);

        const alerts = [];
        if (!gateway || Number(gateway.connected) !== 1) {
            alerts.push('WA gateway belum terkoneksi. Transport saat ini via Telegram fallback.');
        }
        if (failed > 0) {
            alerts.push(`${failed} notifikasi WhatsApp gagal kirim.`);
        }
        if (pending > 10) {
            alerts.push(`${pending} notifikasi WhatsApp masih pending.`);
        }

        res.json({
            kpi: {
                gateway_connected: gateway ? Number(gateway.connected) === 1 : false,
                gateway_last_check: gateway?.last_check || null,
                gateway_instance: gateway?.instance_id || null,
                gateway_error: gateway?.error_message || null,
                total_clients: totalClients,
                configured_clients: configuredClients,
                notif_sent: sent,
                notif_pending: pending,
                notif_failed: failed,
                dispatcher_cron_enabled: dispatcherEnabled,
                transport_mode: 'telegram-fallback',
                pending_actions: 0,
            },
            top_rows: (clients || []).slice(0, 10).map((c) => ({
                client_id: c.client_id,
                client_name: c.nama,
                phone: c.telegram_chat_id || null,
                status: c.telegram_chat_id ? 'configured' : 'unconfigured',
            })),
            client_breakdown: (clients || []).map((c) => ({
                client_id: c.client_id,
                client_name: c.nama,
                phone: c.telegram_chat_id || null,
                status: c.telegram_chat_id ? 'configured' : 'unconfigured',
            })),
            alerts,
            note: 'WA transport dialihkan sementara via queue + Telegram fallback hingga connector WA aktif penuh.',
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[channels/whatsapp/summary] error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/channels/email/summary', requireAdminAuth, async (req, res) => {
    try {
        const [sent30d, prev30d, templateStats, recentSent, actionCount] = await Promise.all([
            dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN opened=1 THEN 1 ELSE 0 END) AS opened,
                        SUM(CASE WHEN clicked=1 THEN 1 ELSE 0 END) AS clicked,
                        SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS replied,
                        SUM(CASE WHEN bounced=1 THEN 1 ELSE 0 END) AS bounced
                 FROM sent_emails
                 WHERE datetime(sent_at) >= datetime('now','-30 days')`
            ),
            dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN opened=1 THEN 1 ELSE 0 END) AS opened,
                        SUM(CASE WHEN replied=1 THEN 1 ELSE 0 END) AS replied
                 FROM sent_emails
                 WHERE datetime(sent_at) < datetime('now','-30 days')
                   AND datetime(sent_at) >= datetime('now','-60 days')`
            ),
            dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) AS active
                 FROM email_templates`
            ),
            dbAll(
                `SELECT id, client_id, subject, sent_at, opened, clicked, replied, bounced
                 FROM sent_emails
                 ORDER BY datetime(sent_at) DESC
                 LIMIT 10`
            ),
            dbGet(
                `SELECT COUNT(*) AS pending
                 FROM strategy_action_queue
                 WHERE approval_status='pending' AND status='proposed'
                   AND action_area LIKE '%email%'`
            ),
        ]);

        const total30d = Number(sent30d?.total || 0);
        const opened30d = Number(sent30d?.opened || 0);
        const clicked30d = Number(sent30d?.clicked || 0);
        const replied30d = Number(sent30d?.replied || 0);
        const bounced30d = Number(sent30d?.bounced || 0);
        const openRate = total30d > 0 ? Number(((opened30d / total30d) * 100).toFixed(1)) : 0;
        const clickRate = total30d > 0 ? Number(((clicked30d / total30d) * 100).toFixed(1)) : 0;
        const replyRate = total30d > 0 ? Number(((replied30d / total30d) * 100).toFixed(1)) : 0;
        const bounceRate = total30d > 0 ? Number(((bounced30d / total30d) * 100).toFixed(1)) : 0;

        const prevTotal = Number(prev30d?.total || 0);
        const prevOpened = Number(prev30d?.opened || 0);
        const prevReply = Number(prev30d?.replied || 0);
        const volumeTrendPct = prevTotal > 0 ? Number((((total30d - prevTotal) / prevTotal) * 100).toFixed(1)) : 0;
        const openTrendPct = prevOpened > 0 ? Number((((opened30d - prevOpened) / prevOpened) * 100).toFixed(1)) : 0;

        // Enrich client names
        const clientIds = [...new Set(recentSent.map((r) => r.client_id).filter(Boolean))];
        const clientNames = clientIds.length
            ? await dbAll(`SELECT client_id, nama FROM clients WHERE client_id IN (${clientIds.map(() => '?').join(',')})`, clientIds)
            : [];
        const nameMap = new Map(clientNames.map((c) => [c.client_id, c.nama]));

        const alerts = [];
        if (bounceRate > 5) {
            alerts.push(`Bounce rate tinggi: ${bounceRate}% (30d).`);
        }
        if (Number(actionCount?.pending || 0) > 0) {
            alerts.push(`${actionCount.pending} strategy action email menunggu approval.`);
        }
        if (total30d === 0 && prevTotal === 0) {
            alerts.push('Belum ada email yang terkirim dalam 60 hari terakhir.');
        }

        res.json({
            kpi: {
                sent_30d: total30d,
                opened_30d: opened30d,
                clicked_30d: clicked30d,
                replied_30d: replied30d,
                bounced_30d: bounced30d,
                open_rate_pct: openRate,
                click_rate_pct: clickRate,
                reply_rate_pct: replyRate,
                bounce_rate_pct: bounceRate,
                volume_trend_pct: volumeTrendPct,
                open_trend_pct: openTrendPct,
                templates_total: Number(templateStats?.total || 0),
                templates_active: Number(templateStats?.active || 0),
                pending_actions: Number(actionCount?.pending || 0),
            },
            top_rows: recentSent.map((r) => ({
                id: r.id,
                client_id: r.client_id,
                client_name: nameMap.get(r.client_id) || r.client_id,
                subject: r.subject,
                sent_at: r.sent_at,
                opened: Number(r.opened || 0) === 1,
                clicked: Number(r.clicked || 0) === 1,
                replied: Number(r.replied || 0) === 1,
                bounced: Number(r.bounced || 0) === 1,
            })),
            client_breakdown: [],
            alerts,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[channels/email/summary] error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/clients/:id/seo-keywords', requireAdminAuth, validateBody(schemas.seoKeywords), async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const manualInput = String(req.body?.input || '').trim();
        const sheetUrl = String(req.body?.sheetUrl || '').trim();

        if (!id) return res.status(400).json({ error: 'Missing client id.' });
        if ((!manualInput && !sheetUrl) || (manualInput && sheetUrl)) {
            return res.status(400).json({ error: 'Isi tepat satu sumber keyword: daftar manual atau Google Sheet.' });
        }

        const client = await dbGet(
            `SELECT client_id, nama, domain, layanan
             FROM clients
             WHERE client_id = ?`,
            [id]
        );
        if (!client) return res.status(404).json({ error: 'Client not found.' });

        const seoService = await dbGet(
            `SELECT 1 AS enabled
             FROM service_sheets
             WHERE client_id = ?
               AND service = 'seo'
             LIMIT 1`,
            [id]
        ).catch(() => null);

        const hasSeoService = String(client.layanan || '').toLowerCase().includes('seo') || Boolean(seoService?.enabled);
        if (!hasSeoService) {
            return res.status(400).json({ error: 'Client ini belum memiliki layanan SEO aktif.' });
        }

        const domain = normalizeClientDomain(client.domain || '') || String(client.domain || '').trim();
        if (!domain) {
            return res.status(400).json({ error: 'Domain client belum terisi. Lengkapi domain sebelum input keyword SEO.' });
        }

        let source = 'manual';
        let saved = 0;
        let duplicates = 0;

        if (sheetUrl) {
            source = 'sheet';
            const importResult = await importKeywordsFromSheet(sheetUrl, client.client_id, domain);
            if (!importResult?.success) {
                return res.status(400).json({ error: importResult?.error || 'Import Google Sheet gagal.' });
            }
            saved = Number(importResult.imported || 0);
            duplicates = Number(importResult.duplicates || 0);
        } else {
            const inputResult = await handleKeywordInput(client.client_id, domain, manualInput);
            saved = Number(inputResult?.saved || 0);
            duplicates = Number(inputResult?.duplicates || 0);
        }

        const queueRow = await dbGet(
            `SELECT COUNT(*) AS count
             FROM keywords
             WHERE client_id = ?
               AND status = 'pending'`,
            [client.client_id]
        );

        res.json({
            success: true,
            source,
            client_id: client.client_id,
            client_name: client.nama || client.client_id,
            domain,
            saved,
            duplicates,
            queueTotal: Number(queueRow?.count || 0),
        });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Gagal input keyword SEO.' });
    }
});

app.get('/api/admin/clients/:id/learning', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();

        const [patterns, audits, experiments, playbookApps] = await Promise.all([
            dbAll(
                `SELECT pattern_text, confidence, evidence, times_repeated, confirmed_at
                 FROM strategy_patterns
                 WHERE client_id = ?
                 ORDER BY confidence DESC, times_repeated DESC
                 LIMIT 20`,
                [id]
            ).catch(() => []),
            dbAll(
                `SELECT source, event_type, status, severity, detail, created_at
                 FROM client_learning_audit_log
                 WHERE client_id = ?
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`,
                [id]
            ).catch(() => []),
            dbAll(
                `SELECT id, action_area, recommendation, status, created_at
                 FROM strategy_action_queue
                 WHERE client_id = ? AND status IN ('running', 'proposed')
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`,
                [id]
            ).catch(() => []),
            dbAll(
                `SELECT pa.id, pa.playbook_id, pb.name, pa.status, pa.applied_at, pa.result_score
                 FROM playbook_applications pa
                 LEFT JOIN playbook_bank pb ON pb.id = pa.playbook_id
                 WHERE pa.client_id = ?
                 ORDER BY datetime(pa.applied_at) DESC
                 LIMIT 20`,
                [id]
            ).catch(() => []),
        ]);

        res.json({
            client_id: id,
            winning_patterns: patterns,
            learning_audits: audits,
            experiments_running: experiments,
            playbook_applications: playbookApps,
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id/playbooks', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const client = await dbGet(`SELECT layanan FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const serviceText = String(client.layanan || '').toLowerCase();
        const industryHints = ['property', 'travel', 'ecommerce', 'b2b'];
        const hint = industryHints.find((h) => serviceText.includes(h)) || null;

        const playbooks = hint
            ? await dbAll(
                `SELECT * FROM playbook_bank
                 WHERE status = 'active' AND lower(industry) LIKE ?
                 ORDER BY success_rate DESC, updated_at DESC
                 LIMIT 50`,
                [`%${hint}%`]
            )
            : await dbAll(
                `SELECT * FROM playbook_bank
                 WHERE status = 'active'
                 ORDER BY success_rate DESC, updated_at DESC
                 LIMIT 50`
            );

        res.json({
            client_id: id,
            count: playbooks.length,
            playbooks: playbooks.map((p) => ({
                ...p,
                phases: parseJsonSafe(p.phases_json, []),
                winning_patterns: parseJsonSafe(p.winning_patterns_json, []),
                failed_patterns: parseJsonSafe(p.failed_patterns_json, []),
                kpi_targets: parseJsonSafe(p.kpi_targets_json, {}),
            })),
            generated_at: new Date().toISOString(),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const client = await dbGet('SELECT * FROM clients WHERE client_id = ?', [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });
        const [adsnaps, keywords, backlinks, auditRows, learningAuditRows, spend30dRow, convToday] = await Promise.all([
            dbAll('SELECT * FROM ads_snapshots WHERE client_id = ? ORDER BY timestamp DESC LIMIT 30', [id]),
            dbAll('SELECT keyword, status, url_publikasi AS url, created_at FROM keywords WHERE client_id = ? ORDER BY created_at DESC LIMIT 20', [id]),
            dbAll('SELECT * FROM backlink_submissions WHERE client_id = ? ORDER BY submitted_at DESC LIMIT 20', [id]),
            dbAll('SELECT service, status, note, created_at FROM sheet_write_audit WHERE client_id = ? ORDER BY created_at DESC LIMIT 20', [id]),
            dbAll(
                `SELECT id, source, source_ref, event_type, status, severity, detail,
                        next_step, import_rows, sheet_updated, learning_job_id,
                        learning_status, meta_json, created_at
                 FROM client_learning_audit_log
                 WHERE client_id = ?
                 ORDER BY datetime(created_at) DESC
                 LIMIT 30`,
                [id],
            ).catch(() => []),
            // Proper 30-day aggregated spend using dedup logic
            dbGet(
                buildGoogleAdsTotalsQuery({
                    whereSql: "client_id = ? AND datetime(timestamp) >= datetime('now', '-30 days')",
                }),
                [id]
            ).catch(() => null),
            // Meta ads 30d
            dbGet(
                `SELECT COALESCE(SUM(spend),0) AS spend, COALESCE(SUM(conversions),0) AS conversions,
                        COALESCE(SUM(clicks),0) AS clicks, COALESCE(SUM(impressions),0) AS impressions
                 FROM ads_snapshots
                 WHERE client_id = ? AND timestamp >= datetime('now','-30 days')
                   AND LOWER(COALESCE(platform,'')) IN ('meta-ads','meta_ads','meta','facebook_ads')`,
                [id]
            ).catch(() => null),
        ]);
        const spend_30d = Number(spend30dRow?.spend || 0);
        const conversions_30d = Number(spend30dRow?.conversions || 0);
        const clicks_30d = Number(spend30dRow?.clicks || 0) + Number(convToday?.clicks || 0);
        const meta_spend_30d = Number(convToday?.spend || 0);
        res.json({ client, adsnaps, keywords, backlinks, auditRows, learningAuditRows, spend_30d, conversions_30d, clicks_30d, meta_spend_30d });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id/learning-audit', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        if (!id) return res.status(400).json({ error: 'Missing client id.' });

        const limitRaw = Number.parseInt(String(req.query.limit || '60'), 10);
        const limit = Math.min(200, Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 60));

        const rows = await dbAll(
            `SELECT id, client_id, source, source_ref, event_type, status, severity, detail,
                    next_step, import_rows, sheet_updated, learning_job_id, learning_status,
                    meta_json, created_at
             FROM client_learning_audit_log
             WHERE client_id = ?
             ORDER BY datetime(created_at) DESC
             LIMIT ?`,
            [id, limit],
        ).catch(() => []);

        res.json({ client_id: id, audits: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/clients/:id/open-dashboard', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const client = await dbGet('SELECT client_id, nama, domain, access_key FROM clients WHERE client_id = ?', [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const slug = slugify(client.domain || client.nama || client.client_id);
        const publicClient = findClientByAccessKey(client.access_key) || {
            id: client.client_id,
            slug,
            nama: client.nama,
        };
        const token = createAccessToken(publicClient);

        res.setHeader('Set-Cookie', `access_token=${encodeURIComponent(token)}; Max-Age=${60 * 60 * 12}; Path=/; SameSite=Lax`);

        // Canonical client route: no-sidebar dashboard scoped by client ID.
        res.redirect(302, `/beriklanos/clients/detail/${encodeURIComponent(client.client_id)}`);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/clients/:id', requireAdminAuth, validateBody(schemas.clientUpdate), async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const before = await dbGet('SELECT * FROM clients WHERE client_id = ?', [id]);
        if (!before) return res.status(404).json({ error: 'Client not found.' });
        const allowed = ['nama','email_reporting','telegram_chat_id','ga4_property_id',
                         'gsc_site_url','google_ads_customer_id','meta_ad_account_id','status','gtm_id'];
        const updates = [];
        const values = [];
        for (const key of allowed) {
            if (req.body[key] !== undefined) {
                const normalized = normalizeClientIntegrationValue(key, req.body[key]);
                updates.push(`${key} = ?`);
                values.push(normalized);
            }
        }
        if (!updates.length) return res.status(400).json({ error: 'No valid fields to update.' });
        values.push(id);
        await new Promise((resolve, reject) => {
            db.run(`UPDATE clients SET ${updates.join(', ')} WHERE client_id = ?`, values,
                (err) => err ? reject(err) : resolve());
        });
        const updated = await dbGet('SELECT * FROM clients WHERE client_id = ?', [id]);
        const changedFields = allowed.filter((key) => before[key] !== updated[key]);
        if (changedFields.length) {
            const statusChanged = changedFields.includes('status');
            await emitSystemEvent({
                clientId: id,
                eventType: statusChanged ? 'client_status_changed' : 'client_profile_updated',
                severity: 'info',
                source: 'admin-dashboard',
                summary: statusChanged
                    ? `Status klien ${updated.nama || id} diubah menjadi ${updated.status || 'active'}`
                    : `Data klien ${updated.nama || id} diperbarui`,
                payload: {
                    changedFields,
                    before: Object.fromEntries(changedFields.map((key) => [key, before[key] ?? null])),
                    after: Object.fromEntries(changedFields.map((key) => [key, updated[key] ?? null])),
                },
                dedupeKey: `admin-client-update:${id}:${changedFields.sort().join(',')}`,
                cooldownMinutes: 0,
            }).catch(() => null);
        }
        await syncDomainMapping().catch((error) => {
            console.warn('[client-update] domain mapping sync warning:', error.message);
        });
        res.json({ success: true, client: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/clients/:id/services/stop', requireAdminAuth, validateBody(schemas.clientServiceStop), async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const service = String(req.body?.service || '').trim().toLowerCase();
        const validServices = new Set(['seo', 'google-ads', 'analytics', 'gsc', 'meta-ads', 'backlink']);
        if (!id) return res.status(400).json({ error: 'Missing client id.' });
        if (!validServices.has(service)) return res.status(400).json({ error: 'Invalid service.' });

        const row = await dbGet('SELECT client_id, layanan FROM clients WHERE client_id = ?', [id]);
        if (!row) return res.status(404).json({ error: 'Client not found.' });

        const current = parseServices(row.layanan);
        if (!current.includes(service)) {
            return res.status(200).json({ success: true, message: 'Service already stopped.', layanan: current });
        }

        const nextServices = current.filter((s) => s !== service);
        const updates = ['layanan = ?'];
        const values = [JSON.stringify(nextServices)];

        if (service === 'google-ads') {
            updates.push('google_ads_customer_id = NULL');
            updates.push('ads_paused = 1');
        }
        if (service === 'analytics') updates.push('ga4_property_id = NULL');
        if (service === 'gsc') updates.push('gsc_site_url = NULL');
        if (service === 'meta-ads') updates.push('meta_ad_account_id = NULL');

        values.push(id);
        await new Promise((resolve, reject) => {
            db.run(`UPDATE clients SET ${updates.join(', ')} WHERE client_id = ?`, values, (err) => {
                if (err) reject(err);
                else resolve();
            });
        });

        await new Promise((resolve) => {
            db.run('DELETE FROM service_sheets WHERE client_id = ? AND LOWER(service) = ?', [id, service], () => resolve());
        });

        await syncDomainMapping().catch((error) => {
            console.warn('[client-service-stop] domain mapping sync warning:', error.message);
        });

        const updated = await dbGet('SELECT * FROM clients WHERE client_id = ?', [id]);
        res.json({ success: true, client: updated, layanan: nextServices });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/clients/:id', requireAdminAuth, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        if (!id) return res.status(400).json({ error: 'Missing client id.' });

        const existing = await dbGet('SELECT client_id, nama, domain FROM clients WHERE client_id = ?', [id]);
        if (!existing) return res.status(404).json({ error: 'Client not found.' });

        const existingTables = await dbAll("SELECT name FROM sqlite_master WHERE type='table'");
        const tableSet = new Set((existingTables || []).map((t) => t.name));
        const deleteTargets = [
            'service_sheets',
            'client_objectives',
            'client_pages',
            'sheet_write_audit',
            'ads_snapshots',
            'keywords',
            'backlink_submissions',
            'clients',
        ].filter((name) => tableSet.has(name));

        await new Promise((resolve, reject) => {
            db.serialize(() => {
                db.run('BEGIN TRANSACTION');
                for (const table of deleteTargets) {
                    db.run(`DELETE FROM ${table} WHERE client_id = ?`, [id]);
                }
                db.run('COMMIT', (err) => {
                    if (err) reject(err);
                    else resolve();
                });
            });
        });

        await syncDomainMapping().catch((error) => {
            console.warn('[client-delete] domain mapping sync warning:', error.message);
        });

        res.json({ success: true, deleted: existing, tables: deleteTargets });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/clients/onboard', requireAdminAuth, validateBody(schemas.clientOnboard), async (req, res) => {
    try {
        const { nama, domain, layanan, email_reporting, ga4_property_id,
                gsc_site_url, google_ads_customer_id, meta_ad_account_id,
                telegram_chat_id, whatsapp_number } = req.body || {};
        if (!nama || !domain) return res.status(400).json({ error: 'nama dan domain wajib diisi.' });
        const normalizedDomain = normalizeClientDomain(domain);
        if (!normalizedDomain) return res.status(400).json({ error: 'Domain tidak valid.' });
        const safeNama = String(nama).slice(0, 100).replace(/[<>"']/g, '');
        const serviceStr = Array.isArray(layanan) ? layanan.join(',') : String(layanan || 'seo,analytics');
        const whatsapp = String(telegram_chat_id || whatsapp_number || '').trim();

        const { onboardClient } = require('./client-onboarding');
        const result = await onboardClient(
            safeNama,
            normalizedDomain,
            serviceStr,
            String(email_reporting || ''),
            whatsapp,
        );
        if (result && result.error && !result.clientId) return res.status(500).json({ error: result.error });

        // Update optional credentials
        if (result && result.clientId) {
            const credUpdates = [];
            const credValues = [];
            const normalizedGa4PropertyId = normalizeGa4PropertyId(ga4_property_id);
            const normalizedGscSiteUrl = normalizeGscSiteUrl(gsc_site_url);
            const normalizedGoogleAdsCustomerId = normalizeGoogleAdsCustomerId(google_ads_customer_id);
            const normalizedMetaAdAccountId = normalizeMetaAdAccountId(meta_ad_account_id);

            if (normalizedGa4PropertyId) { credUpdates.push('ga4_property_id = ?'); credValues.push(normalizedGa4PropertyId); }
            if (normalizedGscSiteUrl) { credUpdates.push('gsc_site_url = ?'); credValues.push(normalizedGscSiteUrl); }
            if (normalizedGoogleAdsCustomerId) { credUpdates.push('google_ads_customer_id = ?'); credValues.push(normalizedGoogleAdsCustomerId); }
            if (normalizedMetaAdAccountId) { credUpdates.push('meta_ad_account_id = ?'); credValues.push(normalizedMetaAdAccountId); }
            if (credUpdates.length) {
                credValues.push(result.clientId);
                await new Promise((resolve) => {
                    db.run(`UPDATE clients SET ${credUpdates.join(', ')} WHERE client_id = ?`, credValues, resolve);
                });
            }

            await syncDomainMapping().catch((error) => {
                console.warn('[client-onboard] domain mapping sync warning:', error.message);
            });

            // Auto-trigger historical ads sync if Google Ads customer ID is provided
            if (normalizedGoogleAdsCustomerId && result.clientId) {
                try {
                    const { triggerAdsOnboardBackfill } = require('./ads-monitor');
                    // Fire-and-forget: fills last 90 days into the client's Google Ads sheet
                    triggerAdsOnboardBackfill(result.clientId)
                        .then((r) => console.log(`[Onboard-Backfill] Sheet filled for ${result.clientId}:`, JSON.stringify(r)))
                        .catch((e) => console.warn(`[Onboard-Backfill] Sheet fill failed for ${result.clientId}:`, e.message));
                } catch (syncLoadErr) {
                    console.warn(`[Onboard-Backfill] Could not load ads-monitor:`, syncLoadErr.message);
                }
            }

            // Build integration connection checklist so admin immediately sees what is not connected yet.
            const clientCred = await dbGet(
                `SELECT ga4_property_id, gsc_site_url, google_ads_customer_id, meta_ad_account_id
                 FROM clients
                 WHERE client_id = ?`,
                [result.clientId]
            );

            const integrationStatus = {
                google_ads: {
                    connected: Boolean(String(clientCred?.google_ads_customer_id || '').trim()),
                    value: clientCred?.google_ads_customer_id || null,
                    note: String(clientCred?.google_ads_customer_id || '').trim()
                        ? 'Connected'
                        : 'Belum connect. Hubungkan akun Google Ads via menu Akun & Kredensial (OAuth).',
                },
                meta_ads: {
                    connected: Boolean(String(clientCred?.meta_ad_account_id || '').trim()),
                    value: clientCred?.meta_ad_account_id || null,
                    note: String(clientCred?.meta_ad_account_id || '').trim()
                        ? 'Connected'
                        : 'Belum connect. Hubungkan akun Meta Ads via menu Akun & Kredensial.',
                },
                ga4: {
                    connected: Boolean(String(clientCred?.ga4_property_id || '').trim()),
                    value: clientCred?.ga4_property_id || null,
                    note: String(clientCred?.ga4_property_id || '').trim()
                        ? 'Connected'
                        : 'Belum connect. Isi GA4 Property ID saat siap analitik.',
                },
                gsc: {
                    connected: Boolean(String(clientCred?.gsc_site_url || '').trim()),
                    value: clientCred?.gsc_site_url || null,
                    note: String(clientCred?.gsc_site_url || '').trim()
                        ? 'Connected'
                        : 'Belum connect. Isi GSC Site URL saat siap indexing monitor.',
                },
            };

            result.normalizedDomain = normalizedDomain;
            result.domainMappingSynced = true;

            const notConnected = Object.entries(integrationStatus)
                .filter(([, v]) => !v.connected)
                .map(([k]) => k);

            result.integrationStatus = integrationStatus;
            result.integrationPending = notConnected;
            result.integrationSummary = notConnected.length
                ? `Onboarding sukses. Akun belum connect: ${notConnected.join(', ')}.`
                : 'Onboarding sukses. Semua akun utama sudah connected.';

            const onboardingQueue = await dbAll(
                `SELECT step, status, error_message, created_at, completed_at, next_step
                 FROM client_onboarding_queue
                 WHERE client_id = ?
                 ORDER BY id ASC`,
                [result.clientId]
            ).catch(() => []);
            const backgroundCountRow = await dbGet(
                `SELECT COUNT(*) AS total FROM client_background WHERE client_id = ?`,
                [result.clientId]
            ).catch(() => ({ total: 0 }));
            result.onboardingQueue = onboardingQueue;
            result.backgroundContextRows = Number(backgroundCountRow?.total || 0);

            // Auto-provision Google Drive folders (fire-and-forget)
            try {
                const { provisionClientDrive } = require('./drive-provisioner');
                provisionClientDrive(result.clientId, safeNama)
                    .then(r => console.log(`[Drive] Provisioned for ${result.clientId}:`, JSON.stringify(r)))
                    .catch(e => console.warn(`[Drive] Provision failed for ${result.clientId}:`, e.message));
            } catch (driveLoadErr) {
                console.warn('[Drive] Could not load drive-provisioner:', driveLoadErr.message);
            }

            // Schedule AI Learning (data-first: queue a job, worker runs it when data is ready)
            // Only queue if at least one integration is connected (data-first gate)
            const hasAnyData = Object.values(integrationStatus).some(v => v.connected);
            try {
                const { ensureAILearningTables } = require('./middleware/ai-learning-engine');
                await ensureAILearningTables();
                const existingJob = await dbGet(
                    `SELECT id FROM ai_learning_jobs WHERE client_id=? AND status='pending'`,
                    [result.clientId]
                );
                if (!existingJob) {
                    await dbRun(
                        `INSERT INTO ai_learning_jobs (client_id, status, triggered_by, created_at)
                         VALUES (?, 'pending', 'onboard', datetime('now'))`,
                        [result.clientId]
                    );
                    result.aiLearning = hasAnyData
                        ? 'scheduled' : 'queued_no_data';
                    console.log(`[Onboard] AI Learning queued for ${result.clientId} (hasData=${hasAnyData})`);
                }
            } catch (learnErr) {
                console.warn('[Onboard] AI Learning queue failed (non-fatal):', learnErr.message);
            }
        }
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── HISTORICAL ADS SYNC API ─────────────────────────────────────────────

// Sync all historical ads data for a specific client (or all)
app.post('/api/admin/clients/:id/sync-ads', requireAdminAuth, validateBody(schemas.syncAds), async (req, res) => {
    try {
        const clientId = req.params.id;
        const { daysBack } = req.body || {};
        const { syncHistoricalAdsData } = require('./ads-monitor');
        const result = await syncHistoricalAdsData({
            clientId: clientId === 'all' ? null : clientId,
            daysBack: daysBack ? parseInt(daysBack, 10) : 365,
        });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/clients/:id/campaigns/:campaignId/status', requireAdminAuth, validateBody(schemas.campaignStatus), async (req, res) => {
    try {
        const clientId = String(req.params.id || '').trim();
        const campaignId = String(req.params.campaignId || '').trim();
        const requestedStatus = String(req.body?.status || '').trim().toLowerCase();
        const dryRun = req.body?.dryRun === true || String(req.body?.dryRun || req.query?.dryRun || '').trim().toLowerCase() === 'true';

        if (!clientId) return res.status(400).json({ error: 'Client ID wajib diisi.' });
        if (!/^\d+$/.test(campaignId)) return res.status(400).json({ error: 'Campaign ID tidak valid untuk kontrol langsung.' });
        if (!['pause', 'resume'].includes(requestedStatus)) {
            return res.status(400).json({ error: 'Status campaign harus pause atau resume.' });
        }

        const client = await dbGet(
            `SELECT client_id, nama, google_ads_customer_id
             FROM clients
             WHERE client_id = ?
             LIMIT 1`,
            [clientId]
        );
        if (!client) return res.status(404).json({ error: 'Klien tidak ditemukan.' });

        const accountId = String(client.google_ads_customer_id || '').replace(/-/g, '').trim();
        if (!accountId) {
            return res.status(400).json({ error: 'Customer ID Google Ads belum dikonfigurasi untuk klien ini.' });
        }

        const campaign = await dbGet(
            `SELECT campaign_name,
                    campaign_status,
                    MAX(datetime(timestamp)) AS last_seen_at
             FROM ads_snapshots
             WHERE client_id = ?
               AND CAST(campaign_id AS TEXT) = ?
               AND (platform IS NULL OR platform IN ('google_ads', 'google-ads', 'ads', 'google'))`,
            [clientId, campaignId]
        );
        if (!campaign?.campaign_name) {
            return res.status(404).json({ error: 'Campaign tidak ditemukan untuk klien ini.' });
        }

        const scriptPath = path.join(WORKSPACE, 'skills', 'openclaw-google-ads', 'scripts', 'mutate_google_ads.py');
        if (!fs.existsSync(scriptPath)) {
            return res.status(500).json({ error: 'Script mutate Google Ads tidak ditemukan.' });
        }

        const command = requestedStatus === 'pause' ? 'pause-campaign' : 'resume-campaign';
        const targetStatus = requestedStatus === 'pause' ? 'PAUSED' : 'ENABLED';
        const scriptArgs = ['--account', accountId];
        if (!dryRun) scriptArgs.push('--confirm');
        scriptArgs.push(command, campaignId);

        const result = await runExecFile('python3', [scriptPath, ...scriptArgs], {
            cwd: WORKSPACE,
            timeout: 120000,
        });

        if (!dryRun) {
            await emitSystemEvent({
                clientId,
                eventType: requestedStatus === 'pause' ? 'google_ads_campaign_paused' : 'google_ads_campaign_resumed',
                severity: 'info',
                source: 'admin-dashboard',
                summary: `${requestedStatus === 'pause' ? 'Pause' : 'Resume'} campaign ${campaign.campaign_name} untuk ${client.nama || clientId}`,
                dedupeKey: `admin-campaign-control:${clientId}:${campaignId}:${targetStatus}`,
                cooldownMinutes: 0,
                payload: {
                    client_id: clientId,
                    client_name: client.nama || clientId,
                    campaign_id: campaignId,
                    campaign_name: campaign.campaign_name,
                    previous_status: campaign.campaign_status ? String(campaign.campaign_status).toUpperCase() : null,
                    requested_status: targetStatus,
                    last_seen_at: campaign.last_seen_at || null,
                    output: result.stdout || result.stderr || null,
                },
            }).catch(() => null);
        }

        res.json({
            success: true,
            dryRun,
            client_id: clientId,
            client_name: client.nama || clientId,
            campaign_id: campaignId,
            campaign_name: campaign.campaign_name,
            status: targetStatus,
            last_seen_at: campaign.last_seen_at || null,
            output: result.stdout || result.stderr || '',
            message: dryRun
                ? `Dry-run ${requestedStatus === 'pause' ? 'pause' : 'resume'} berhasil. Tidak ada perubahan live; status live tetap menunggu aksi nyata dan snapshot Ads berikutnya.`
                : `${requestedStatus === 'pause' ? 'Pause' : 'Resume'} campaign dikirim. Status live akan tervalidasi penuh pada snapshot Ads berikutnya.`,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Sync all clients at once
app.post('/api/admin/sync-ads', requireAdminAuth, validateBody(schemas.syncAds), async (req, res) => {
    try {
        const { daysBack } = req.body || {};
        const { syncHistoricalAdsData } = require('./ads-monitor');
        const result = await syncHistoricalAdsData({
            daysBack: daysBack ? parseInt(daysBack, 10) : 365,
        });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── CREDENTIAL MANAGEMENT API ────────────────────────────────────────────

// Overview all credentials across all clients
app.get('/api/admin/credentials', requireAdminAuth, async (_req, res) => {
    try {
        const overview = await getCredentialOverview(db);
        res.json({ credentials: overview });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// P0-19 Credentials: rich admin view (per-client credentials + health check history + status + summary)
app.get('/api/admin/credentials/rich', requireAdminAuth, async (req, res) => {
    try {
        const clientFilter = String(req.query.client_id || '').toLowerCase();
        const platformFilter = String(req.query.platform || '').toLowerCase();
        const statusFilter = String(req.query.status || '').toLowerCase(); // 'valid' | 'invalid' | ''
        const limit = Math.min(parseInt(String(req.query.limit || '100'), 10) || 100, 500);

        // 1) Credentials (from getCredentialOverview shape + filter)
        const credWhere = [];
        const credParams = [];
        if (clientFilter) { credWhere.push('LOWER(cc.client_id) = ?'); credParams.push(clientFilter); }
        if (platformFilter) { credWhere.push('LOWER(cc.platform) = ?'); credParams.push(platformFilter); }
        if (statusFilter === 'valid') { credWhere.push('cc.is_valid = 1'); }
        else if (statusFilter === 'invalid') { credWhere.push('cc.is_valid = 0'); }
        const credWhereSql = credWhere.length ? 'WHERE ' + credWhere.join(' AND ') : '';
        const credentials = await dbAll(`
            SELECT cc.id, cc.client_id, cc.platform, cc.is_valid, cc.is_active,
                   cc.account_id, cc.last_error, cc.last_checked_at, cc.last_data_at,
                   cc.google_email, cc.notes,
                   CASE WHEN cc.refresh_token IS NOT NULL THEN 1 ELSE 0 END AS has_own_token,
                   CASE WHEN cc.secret_encrypted IS NOT NULL AND cc.secret_encrypted != '' THEN 1 ELSE 0 END AS has_secret,
                   cl.nama AS client_name, cl.domain AS client_domain
            FROM client_credentials cc
            LEFT JOIN clients cl ON cl.client_id = cc.client_id
            ${credWhereSql}
            ORDER BY cl.nama ASC, cc.platform ASC
        `, credParams);

        // 2) Recent health checks (from credential_checks table)
        // Note: credential_checks has no scope column; only platform filter applied here.
        const chkWhere = [];
        const chkParams = [];
        if (platformFilter) { chkWhere.push('LOWER(ch.platform) = ?'); chkParams.push(platformFilter); }
        const chkWhereSql = chkWhere.length ? 'WHERE ' + chkWhere.join(' AND ') : '';
        const health_checks = await dbAll(`
            SELECT ch.id, ch.platform, ch.scope, ch.client_id,
                   ch.is_valid, ch.response_ms, ch.error_message, ch.checked_at
            FROM credential_checks ch
            ${chkWhereSql}
            ORDER BY ch.checked_at DESC
            LIMIT ${limit}
        `, chkParams);

        // 3) Status snapshot (from credential_status table — fresh platform-level checks)
        const credential_status = await dbAll(`
            SELECT s.key, s.credential_name, s.is_valid, s.error, s.checked_at
            FROM credential_status s
            ORDER BY s.is_valid ASC, s.credential_name ASC
        `);

        // 4) Aggregations
        const totalCred = credentials.length;
        const validCred = credentials.filter(c => c.is_valid === 1).length;
        const invalidCred = credentials.filter(c => c.is_valid === 0).length;
        const activeCred = credentials.filter(c => c.is_active === 1).length;
        const ownTokenCred = credentials.filter(c => c.has_own_token === 1).length;
        const byPlatform = {};
        for (const c of credentials) {
            const p = c.platform || 'unknown';
            if (!byPlatform[p]) byPlatform[p] = { total: 0, valid: 0, invalid: 0 };
            byPlatform[p].total += 1;
            if (c.is_valid === 1) byPlatform[p].valid += 1;
            else byPlatform[p].invalid += 1;
        }
        const byClient = {};
        for (const c of credentials) {
            const k = c.client_id || 'global';
            if (!byClient[k]) byClient[k] = { client_id: k, client_name: c.client_name || null, total: 0, valid: 0, invalid: 0 };
            byClient[k].total += 1;
            if (c.is_valid === 1) byClient[k].valid += 1;
            else byClient[k].invalid += 1;
        }
        const chkTotal = health_checks.length;
        const chkValid = health_checks.filter(c => c.is_valid === 1).length;
        const chkLast24h = health_checks.filter(c => {
            if (!c.checked_at) return false;
            const diff = Date.now() - new Date(c.checked_at).getTime();
            return diff >= 0 && diff < 24 * 60 * 60 * 1000;
        }).length;
        const statusAllValid = credential_status.length > 0 && credential_status.every(s => s.is_valid === 1);
        const statusInvalidList = credential_status.filter(s => s.is_valid === 0).map(s => ({
            credential_name: s.credential_name,
            key: s.key,
            error: s.error,
            checked_at: s.checked_at,
        }));

        const summary = {
            credential_total: totalCred,
            credential_valid: validCred,
            credential_invalid: invalidCred,
            credential_active: activeCred,
            credential_with_own_token: ownTokenCred,
            credential_valid_pct: totalCred > 0 ? Math.round((validCred / totalCred) * 100) : 0,
            by_platform: byPlatform,
            by_client: Object.values(byClient),
            health_check_total: chkTotal,
            health_check_valid: chkValid,
            health_check_valid_pct: chkTotal > 0 ? Math.round((chkValid / chkTotal) * 100) : 0,
            health_check_last_24h: chkLast24h,
            status_total: credential_status.length,
            status_all_valid: statusAllValid,
            status_invalid: statusInvalidList,
            unique_clients: Object.keys(byClient).length,
        };

        res.status(200).json({
            credentials,
            health_checks,
            credential_status,
            summary,
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error('[credentials-rich] error:', err);
        res.status(500).json({ error: err.message });
    }
});

// Get credentials for a specific client
app.get('/api/admin/clients/:id/credentials', requireAdminAuth, async (req, res) => {
    try {
        const creds = await getClientCredentials(db, String(req.params.id));
        res.json({ credentials: creds });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add or update a credential for a client
app.post('/api/admin/clients/:id/credentials', requireAdminAuth, validateBody(schemas.credentialUpsert), async (req, res) => {
    try {
        const clientId = String(req.params.id).trim();
        const { platform, account_id, refresh_token, google_email, notes } = req.body || {};
        if (!platform) return res.status(400).json({ error: 'platform wajib diisi (google_ads, ga4, gsc, meta_ads).' });
        
        const validPlatforms = ['google_ads', 'ga4', 'gsc', 'meta_ads', 'search_console'];
        if (!validPlatforms.includes(platform)) {
            return res.status(400).json({ error: `Platform tidak valid. Pilih: ${validPlatforms.join(', ')}` });
        }
        
        await upsertCredential(db, {
            client_id: clientId,
            platform,
            account_id: account_id || null,
            refresh_token: refresh_token || null,
            google_email: google_email || null,
            notes: notes || null,
        });
        
        // Also sync to clients table main fields
        const fieldMap = { google_ads: 'google_ads_customer_id', ga4: 'ga4_property_id', gsc: 'gsc_site_url', meta_ads: 'meta_ad_account_id' };
        if (account_id && fieldMap[platform]) {
            await new Promise((resolve) => {
                db.run(`UPDATE clients SET ${fieldMap[platform]} = ? WHERE client_id = ?`, [account_id, clientId], resolve);
            });
        }
        
        res.json({ success: true, message: `Credential ${platform} berhasil disimpan.` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Toggle credential active/inactive
app.put('/api/admin/credentials/:credId/toggle', requireAdminAuth, validateBody(schemas.credentialToggle), async (req, res) => {
    try {
        const credId = Number(req.params.credId);
        const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : true;
        await toggleCredential(db, credId, isActive);
        res.json({ success: true, is_active: isActive });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete a credential
app.delete('/api/admin/credentials/:credId', requireAdminAuth, async (req, res) => {
    try {
        const credId = Number(req.params.credId);
        await deleteCredential(db, credId);
        res.json({ success: true, message: 'Credential dihapus.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── OAuth Flow: Generate URL ─────────────────────────────────────────────
app.get('/api/admin/credentials/oauth/url', requireAdminAuth, (req, res) => {
    try {
        const platform = req.query.platform || 'all';
        const PLATFORM_SCOPES = {
            google_ads: ['https://www.googleapis.com/auth/adwords'],
            ga4: ['https://www.googleapis.com/auth/analytics.readonly'],
            gsc: ['https://www.googleapis.com/auth/webmasters.readonly'],
            google_sheets: ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive'],
            all: [
                'https://www.googleapis.com/auth/adwords',
                'https://www.googleapis.com/auth/analytics.readonly',
                'https://www.googleapis.com/auth/webmasters.readonly',
            ],
        };
        const scopes = PLATFORM_SCOPES[platform] || PLATFORM_SCOPES.all;
        const secrets = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'config/client_secret.json'), 'utf8'));
        const { client_id: cid, client_secret: csec, redirect_uris } = secrets.installed;
        const { google } = require('googleapis');
        // Use callback page as redirect URI if server is running on localhost
        const callbackUri = redirect_uris[0]; // http://localhost — registered in Google Console
        const oAuth2Client = new google.auth.OAuth2(cid, csec, callbackUri);
        const authUrl = oAuth2Client.generateAuthUrl({
            access_type: 'offline',
            prompt: 'consent',
            scope: scopes,
            redirect_uri: callbackUri,
        });
        res.json({ url: authUrl, platform, scopes, callbackUri });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── OAuth Flow: Exchange code for tokens ─────────────────────────────────
app.post('/api/admin/credentials/oauth/exchange', requireAdminAuth, validateBody(schemas.oauthExchange), async (req, res) => {
    try {
        const { code, client_id: clientId, platform, account_id } = req.body || {};
        if (!code) return res.status(400).json({ error: 'Authorization code wajib diisi.' });
        if (!clientId) return res.status(400).json({ error: 'Client ID wajib diisi.' });
        if (!platform) return res.status(400).json({ error: 'Platform wajib diisi.' });

        const secrets = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'config/client_secret.json'), 'utf8'));
        const { client_id: cid, client_secret: csec, redirect_uris } = secrets.installed;
        const { google } = require('googleapis');
        const oAuth2Client = new google.auth.OAuth2(cid, csec, redirect_uris[0]);

        const { tokens } = await oAuth2Client.getToken(code);
        if (!tokens || !tokens.refresh_token) {
            return res.status(400).json({ error: 'Google tidak memberikan refresh_token. Pastikan consent screen muncul dengan prompt=consent.' });
        }

        // Detect email from token
        let email = null;
        try {
            oAuth2Client.setCredentials(tokens);
            const oauth2 = google.oauth2({ version: 'v2', auth: oAuth2Client });
            const userInfo = await oauth2.userinfo.get();
            email = userInfo.data.email || null;
        } catch (_) { /* email detection optional */ }

        // Save to DB
        await upsertCredential(db, {
            client_id: clientId,
            platform,
            account_id: account_id || null,
            refresh_token: tokens.refresh_token,
            google_email: email,
            notes: `OAuth connected via dashboard at ${new Date().toISOString()}`,
        });

        // Mark as valid immediately since we just got fresh tokens
        await new Promise((resolve) => {
            db.run(`UPDATE client_credentials SET is_valid = 1, last_error = NULL, last_checked_at = datetime('now') WHERE client_id = ? AND platform = ? AND account_id ${account_id ? '= ?' : 'IS NULL'}`,
                account_id ? [clientId, platform, account_id] : [clientId, platform], resolve);
        });

        const overview = await getCredentialOverview(db);
        res.json({ success: true, email, message: `Token ${platform} berhasil disimpan${email ? ' untuk ' + email : ''}.`, credentials: overview });
    } catch (err) {
        const msg = err.message || String(err);
        res.status(500).json({ error: `Gagal exchange token: ${msg}` });
    }
});

// Validate all credentials (trigger health check)
app.post('/api/admin/credentials/check', requireAdminAuth, validateBody(schemas.credentialCheck), async (_req, res) => {
    try {
        const { exec: execChild } = require('child_process');
        const output = await new Promise((resolve, reject) => {
            execChild(`cd ${WORKSPACE} && node scripts/auth-generator.js --check`, { timeout: 60000 }, (err, stdout, stderr) => {
                if (err && !stdout) return reject(err);
                resolve(stdout + (stderr || ''));
            });
        });
        // Re-fetch after check
        const overview = await getCredentialOverview(db);
        res.json({ success: true, output, credentials: overview });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── P0-20 KEYWORD MINER API ─────────────────────────────────────────────
// Two read-only admin endpoints with filtering + summary.
//   GET /api/admin/keywords/intelligence  — AI keyword opportunities (discover/negative/match_type)
//   GET /api/admin/keywords/seo           — SEO keyword tracking (GSC submit/index)
try {
    registerKeywordRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth);
    console.log('[keyword-routes] Mounted /api/admin/keywords/{intelligence,seo,zero-cpc,bulk-action}');
} catch (kErr) {
    console.error('[keyword-routes] FAILED to mount:', kErr.message);
}

// ─── OPENCLAW CONTROLLER ADMIN ROUTES ─────────────────────────────────────
// Read-only + run endpoints for the central openclaw-controller orchestrator.
//   GET  /api/admin/openclaw-controller/status       — worker_status snapshot + aggregates
//   GET  /api/admin/openclaw-controller/recent-runs  — worker_status + related system_events
//   GET  /api/admin/openclaw-controller/stages       — 5-stage manifest (ai-learning -> memory-index)
//   GET  /api/admin/openclaw-controller/clients      — per-client impact (queue items + freshness)
//   GET  /api/admin/openclaw-controller/queue-impact — 7-day queue breakdown by type/area/approval
//   POST /api/admin/openclaw-controller/run          — spawn executor.js detached (admin only)
try {
    registerOpenClawControllerRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth);
    console.log('[openclaw-controller-routes] Mounted /api/admin/openclaw-controller/{status,recent-runs,stages,clients,queue-impact,run}');
} catch (ocErr) {
    console.error('[openclaw-controller-routes] FAILED to mount:', ocErr.message);
}

// ─── P0-21 INVOICING API ─────────────────────────────────────────────────
// Read + write endpoints for client invoices (IDR amounts, status, paid tracking)
//   GET    /api/admin/invoicing          — list with filters (client_id, status, overdue_only)
//   GET    /api/admin/invoicing/:id      — single invoice with client info
//   POST   /api/admin/invoicing          — create draft invoice (auto invoice_number)
//   PATCH  /api/admin/invoicing/:id      — partial update
//   POST   /api/admin/invoicing/:id/mark-paid — convenience to record payment
//   POST   /api/admin/invoicing/:id/cancel    — soft-cancel an unpaid invoice
try {
    registerInvoicingRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth);
    console.log('[invoicing-routes] Mounted /api/admin/invoicing');
} catch (iErr) {
    console.error('[invoicing-routes] FAILED to mount:', iErr.message);
}

// ─── P0-22 TEAMS API ────────────────────────────────────────────────────
// Read + write endpoints for team management (members + client assignments)
//   GET    /api/admin/teams                         — list teams with member/client counts
//   GET    /api/admin/teams/:id                     — single team with members + assignments
//   POST   /api/admin/teams                         — create team
//   PATCH  /api/admin/teams/:id                     — partial update
//   POST   /api/admin/teams/:id/members             — add member
//   DELETE /api/admin/teams/:id/members/:memberId   — remove member
//   POST   /api/admin/teams/:id/clients             — assign client to team
//   DELETE /api/admin/teams/:id/clients/:clientId   — unassign client
try {
    registerTeamsRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth);
    console.log('[teams-routes] Mounted /api/admin/teams');
} catch (tErr) {
    console.error('[teams-routes] FAILED to mount:', tErr.message);
}

// ─── P0-23 TAGS API ─────────────────────────────────────────────────────
// Read + write endpoints for tag management (tags + polymorphic assignments)
//   GET    /api/admin/tags                              — list tags with usage_count + filters
//   GET    /api/admin/tags/:id                          — single tag with assignments
//   POST   /api/admin/tags                              — create tag
//   PATCH  /api/admin/tags/:id                          — partial update
//   DELETE /api/admin/tags/:id                          — hard delete (cascade assignments)
//   POST   /api/admin/tags/:id/assign                   — assign tag to target (idempotent)
//   DELETE /api/admin/tags/:id/assign/:assignmentId     — remove assignment
//   GET    /api/admin/tags/targets/:targetType/:targetId — list tags for a target
try {
    registerTagsRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth);
    console.log('[tags-routes] Mounted /api/admin/tags');
} catch (tgErr) {
    console.error('[tags-routes] FAILED to mount:', tgErr.message);
}

// ─── COCKPIT API: Crons ───────────────────────────────────────────────────



app.get('/api/admin/crons', requireAdminAuth, async (req, res) => {
    try {
        // Use OpenClaw cron list for full job list, with fallback to hardcoded ADMIN_CRON_JOBS
        let jobs;
        try {
            const cronRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 12000);
            const cronPayload = parseJsonSafe(cronRaw, {});
            const rawJobs = Array.isArray(cronPayload) ? cronPayload : (cronPayload.jobs || []);
            const stateMap = readAdminCronState();
            jobs = rawJobs.map((j) => ({
                ...j,
                enabled: stateMap[j.name] !== undefined ? stateMap[j.name] : (j.enabled !== false),
            }));
        } catch {
            jobs = hydrateAdminCronJobs();
        }
        res.json({ jobs });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/crons/run', requireAdminAuth, validateBody(schemas.cronRun), async (req, res) => {
    try {
        // Accept both `name` and `job_name` for client compatibility
        const cronName = String(req.body?.name || req.body?.job_name || '').trim();
        if (!cronName) return res.status(400).json({ error: 'Missing cron name.' });

        // Try full cron list first, then fallback to ADMIN_CRON_JOBS
        let job;
        try {
            const cronRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 12000);
            const cronPayload = parseJsonSafe(cronRaw, {});
            const rawJobs = Array.isArray(cronPayload) ? cronPayload : (cronPayload.jobs || []);
            job = rawJobs.find(j => j.name === cronName);
        } catch {}
        if (!job) job = ADMIN_CRON_JOBS.find(j => j.name === cronName);
        if (!job) return res.status(404).json({ error: `Cron not found: ${cronName}` });

        const stateMap = readAdminCronState();
        const enabled = stateMap[cronName] !== undefined ? stateMap[cronName] : (job.enabled !== false);
        if (!enabled) return res.status(409).json({ error: `Cron ${cronName} is paused. Enable first.` });
        
        // Execute the script directly
        const script = job.script || job.command || '';
        if (!script) return res.status(400).json({ error: `No script configured for ${cronName}` });
        require('child_process').exec(`node /root/.openclaw/workspace/${script}`, (err, stdout, stderr) => {
             console.log(`[Manual Cron Run] ${cronName}:`, stdout?.slice(0, 200), err ? stderr : '');
        });
        
        res.json({ success: true, cronName, script });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


app.post('/api/admin/crons/toggle', requireAdminAuth, validateBody(schemas.cronToggle), async (req, res) => {
    try {
        // Accept both `name` and `job_name` for client compatibility
        const cronName = String(req.body?.name || req.body?.job_name || '').trim();
        const enable = typeof req.body?.enabled === 'boolean'
            ? req.body.enabled
            : Boolean(req.body?.enable);
        if (!cronName) return res.status(400).json({ error: 'Missing cron name.' });
        const friendlyCronName = Object.keys(WORKER_CRON_MAP).find((name) => (
            name === cronName || WORKER_CRON_MAP[name] === cronName
        )) || '';
        const candidateNames = new Set([
            cronName,
            friendlyCronName,
            friendlyCronName ? WORKER_CRON_MAP[friendlyCronName] : '',
        ].filter(Boolean));
        let job = null;
        try {
            const cronRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 12000);
            const cronPayload = parseJsonSafe(cronRaw, {});
            const rawJobs = Array.isArray(cronPayload) ? cronPayload : (cronPayload.jobs || []);
            job = rawJobs.find((item) => candidateNames.has(String(item.name || item.key || '').trim())) || null;
        } catch {}
        if (!job) {
            const list = hydrateAdminCronJobs();
            job = list.find((item) => candidateNames.has(String(item.name || item.key || '').trim())) || null;
        }
        if (!job) return res.status(404).json({ error: `Cron not found: ${cronName}` });

        const stateMap = readAdminCronState();
        stateMap[job.name] = enable;
        writeAdminCronState(stateMap);

        res.json({ success: true, cronName: job.name, requestedName: cronName, cronId: job.id, enabled: enable });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/cron/execute — run a specific cron or all crons
app.post('/api/admin/cron/execute', requireAdminAuth, async (req, res) => {
    try {
        const { cronId, action } = req.body || {};

        if (action === 'run-all') {
            // Run critical agency OS crons
            const criticalCrons = [
                'openclaw-controller',
                'strategist-action-runner',
                'memory-indexer',
                'ads-monitor',
                'cns-watcher',
            ];
            const triggered = [];
            for (const name of criticalCrons) {
                try {
                    await runCommand(`cd ${WORKSPACE} && openclaw cron run ${name} 2>/dev/null || echo "not-found"`, 8000);
                    triggered.push(name);
                } catch {}
            }
            return res.json({ success: true, triggered });
        }

        if (!cronId) return res.status(400).json({ error: 'cronId or action required' });

        // Look up the cron job
        let job = null;
        try {
            const cronRaw = await runCommand(`cd ${WORKSPACE} && ${buildCronListCommand()}`, 12000);
            const cronPayload = parseJsonSafe(cronRaw, {});
            const rawJobs = Array.isArray(cronPayload) ? cronPayload : (cronPayload.jobs || []);
            job = rawJobs.find(j => j.name === cronId || j.id === cronId);
        } catch {}
        if (!job) job = ADMIN_CRON_JOBS.find(j => j.name === cronId);
        if (!job) return res.status(404).json({ error: `Cron not found: ${cronId}` });

        const script = job.script || job.command || '';
        if (!script) return res.status(400).json({ error: `No script configured for ${job.name}` });

        // Fire and return immediately (don't wait)
        require('child_process').exec(
            script.startsWith('node ') ? `cd ${WORKSPACE} && ${script}` : `cd ${WORKSPACE} && node ${script}`,
            (err, stdout, stderr) => {
                console.log(`[Manual Cron Execute] ${job.name}:`, stdout?.slice(0, 200), err ? stderr : '');
            }
        );

        res.json({ success: true, triggered: [job.name] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── COCKPIT API: Logs ────────────────────────────────────────────────────

app.get('/api/admin/logs', requireAdminAuth, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit || '100'), 500);
        const level = String(req.query.level || '').toUpperCase();
        const levelFilter = level ? `AND UPPER(level) = '${level.replace(/'/g, '')}'` : '';
        const [cnsLogs, systemLogs, eventLogs] = await Promise.all([
            dbAll(`SELECT 'cns' as source, level, message, created_at as ts, worker_name as worker
                   FROM cns_alerts WHERE 1=1 ${levelFilter} ORDER BY created_at DESC LIMIT ?`, [limit]),
            dbAll(`SELECT 'system' as source, 'INFO' as level, status as worker, task_name as message, last_run as ts
                   FROM system_logs ORDER BY last_run DESC LIMIT ?`, [40]),
            dbAll(`SELECT 'event' as source, UPPER(severity) as level, COALESCE(source, event_type) as worker,
                          summary as message, last_seen_at as ts
                   FROM system_events
                   WHERE 1=1 ${level ? `AND UPPER(severity) = '${level.replace(/'/g, '')}'` : ''}
                   ORDER BY datetime(last_seen_at) DESC LIMIT ?`, [limit]),
        ]);
        const combined = [...cnsLogs, ...systemLogs, ...eventLogs]
            .sort((a, b) => new Date(b.ts || 0) - new Date(a.ts || 0))
            .slice(0, limit);
        res.json({ logs: combined });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── COCKPIT API: Insights (moved to end of file, this stub removed) ─────────

app.get('/api/admin/access-readiness', requireAdminAuth, async (_req, res) => {
    try {
        const envSet = (k) => Boolean(process.env[k] && String(process.env[k]).trim());
        const hasAll = (keys) => keys.every((k) => envSet(k));
        const telegramToken = String(
            process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT || process.env.TELEGRAM_TOKEN || ''
        ).trim();
        const telegramChatId = String(
            process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_CHAT || ''
        ).trim();

        const checks = {
            gwsInstalled: false,
            gwsAuthenticated: false,
            gscInstalled: false,
            gscAuthenticated: false,
            googleAdsDirectReady: false,
            googleAdsApiReachable: false,
            ga4Ready: false,
            ga4Authenticated: false,
            metaReady: false,
            metaApiReachable: false,
            telegramConfigured: false,
            telegramApiReachable: false,
        };

        const details = {
            telegram: {
                connected: false,
                defaultChatId: telegramChatId || null,
                botUsername: null,
                botId: null,
            },
            gws: {
                connected: false,
                user: null,
                scopes: [],
                scopeCount: 0,
            },
            gsc: {
                connected: false,
                credentialPath: null,
                scopes: null,
                properties: [],
            },
            googleAds: {
                connected: false,
                customerCount: 0,
                customers: [],
                managerAccountId: process.env.GOOGLE_ADS_MANAGER_ACCOUNT_ID || null,
            },
            ga4: {
                connected: false,
                propertyConfigured: envSet('GA4_PROPERTY_ID'),
                propertyId: process.env.GA4_PROPERTY_ID || null,
                accountCount: 0,
                accounts: [],
            },
            metaAds: {
                connected: false,
                accountCount: 0,
                accounts: [],
            },
        };

        try {
            const out = await runCommand('command -v gws >/dev/null && echo yes || echo no', 3000);
            checks.gwsInstalled = out.trim() === 'yes';
        } catch {}

        if (checks.gwsInstalled) {
            try {
                const out = await runCommand('gws auth status', 5000);
                const parsed = parseJsonSafe(out, {});
                checks.gwsAuthenticated = parsed && parsed.auth_method && parsed.auth_method !== 'none';
                details.gws.connected = Boolean(checks.gwsAuthenticated);
                details.gws.user = parsed?.user || null;
                details.gws.scopes = Array.isArray(parsed?.scopes) ? parsed.scopes : [];
                details.gws.scopeCount = Number(parsed?.scope_count || details.gws.scopes.length || 0);
            } catch {}
        }

        try {
            const out = await runCommand('command -v gsc >/dev/null && echo yes || echo no', 3000);
            checks.gscInstalled = out.trim() === 'yes';
        } catch {}

        if (checks.gscInstalled) {
            try {
                const whoamiRaw = await runCommand('gsc auth whoami --output json', 7000);
                const whoami = parseJsonSafe(whoamiRaw, []);
                checks.gscAuthenticated = Array.isArray(whoami) && whoami.length > 0;
                details.gsc.connected = checks.gscAuthenticated;
                if (checks.gscAuthenticated) {
                    details.gsc.credentialPath = whoami[0]?.path || null;
                    details.gsc.scopes = whoami[0]?.scopes || null;
                    try {
                        const siteRaw = await runCommand('gsc site list --output json', 10000);
                        const sites = parseJsonSafe(siteRaw, []);
                        details.gsc.properties = Array.isArray(sites)
                            ? sites.slice(0, 10).map((s) => ({
                                siteUrl: s.siteUrl,
                                permissionLevel: s.permissionLevel,
                            }))
                            : [];
                    } catch {}
                }
            } catch {}
        }

        checks.googleAdsDirectReady = hasAll([
            'GOOGLE_ADS_DEVELOPER_TOKEN',
            'GOOGLE_ADS_CLIENT_ID',
            'GOOGLE_ADS_CLIENT_SECRET',
            'GOOGLE_ADS_REFRESH_TOKEN',
        ]);

        checks.ga4Ready = hasAll([
            'GOOGLE_CLIENT_ID',
            'GOOGLE_CLIENT_SECRET',
            'GOOGLE_REFRESH_TOKEN',
        ]);

        checks.metaReady = envSet('META_ACCESS_TOKEN');
        checks.telegramConfigured = Boolean(telegramToken && telegramChatId);

        const detailJobs = [];

        if (checks.telegramConfigured) {
            detailJobs.push((async () => {
                try {
                    const me = await httpsJson(`https://api.telegram.org/bot${telegramToken}/getMe`, { timeout: 8000 });
                    if (me?.ok && me?.result) {
                        checks.telegramApiReachable = true;
                        details.telegram.connected = true;
                        details.telegram.botUsername = me.result.username || null;
                        details.telegram.botId = me.result.id || null;
                    }
                } catch {}
            })());
        }

        if (checks.googleAdsDirectReady) {
            detailJobs.push((async () => {
                try {
                    const tokenBody = new URLSearchParams({
                        client_id: String(process.env.GOOGLE_ADS_CLIENT_ID || ''),
                        client_secret: String(process.env.GOOGLE_ADS_CLIENT_SECRET || ''),
                        refresh_token: String(process.env.GOOGLE_ADS_REFRESH_TOKEN || ''),
                        grant_type: 'refresh_token',
                    }).toString();
                    const tokenRes = await httpsJson('https://oauth2.googleapis.com/token', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: tokenBody,
                        timeout: 12000,
                    });
                    const accessToken = tokenRes?.access_token;
                    if (!accessToken) return;
                    const adsRes = await httpsJson('https://googleads.googleapis.com/v23/customers:listAccessibleCustomers', {
                        headers: {
                            Authorization: `Bearer ${accessToken}`,
                            'developer-token': String(process.env.GOOGLE_ADS_DEVELOPER_TOKEN || ''),
                        },
                        timeout: 12000,
                    });
                    const resourceNames = Array.isArray(adsRes?.resourceNames) ? adsRes.resourceNames : [];
                    checks.googleAdsApiReachable = true;
                    details.googleAds.connected = true;
                    details.googleAds.customerCount = resourceNames.length;
                    details.googleAds.customers = resourceNames.slice(0, 20).map((rn) => ({
                        resourceName: rn,
                        customerId: String(rn).split('/').pop() || null,
                    }));
                } catch {}
            })());
        }

        if (checks.ga4Ready) {
            detailJobs.push((async () => {
                try {
                    const tokenBody = new URLSearchParams({
                        client_id: String(process.env.GOOGLE_CLIENT_ID || ''),
                        client_secret: String(process.env.GOOGLE_CLIENT_SECRET || ''),
                        refresh_token: String(process.env.GOOGLE_REFRESH_TOKEN || ''),
                        grant_type: 'refresh_token',
                    }).toString();
                    const tokenRes = await httpsJson('https://oauth2.googleapis.com/token', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: tokenBody,
                        timeout: 12000,
                    });
                    const accessToken = tokenRes?.access_token;
                    if (!accessToken) return;
                    const gaRes = await httpsJson('https://analyticsadmin.googleapis.com/v1alpha/accountSummaries?pageSize=20', {
                        headers: { Authorization: `Bearer ${accessToken}` },
                        timeout: 12000,
                    });
                    const accountSummaries = Array.isArray(gaRes?.accountSummaries) ? gaRes.accountSummaries : [];
                    checks.ga4Authenticated = true;
                    details.ga4.connected = true;
                    details.ga4.accountCount = accountSummaries.length;
                    details.ga4.accounts = accountSummaries.slice(0, 20).map((acc) => ({
                        name: acc.name || null,
                        displayName: acc.displayName || null,
                    }));
                } catch {}
            })());
        }

        if (checks.metaReady) {
            detailJobs.push((async () => {
                try {
                    const token = encodeURIComponent(String(process.env.META_ACCESS_TOKEN || ''));
                    const metaRes = await httpsJson(
                        `https://graph.facebook.com/v20.0/me/adaccounts?fields=id,account_id,name,account_status,currency,timezone_name&limit=20&access_token=${token}`,
                        { timeout: 12000 }
                    );
                    const data = Array.isArray(metaRes?.data) ? metaRes.data : [];
                    checks.metaApiReachable = true;
                    details.metaAds.connected = true;
                    details.metaAds.accountCount = data.length;
                    details.metaAds.accounts = data.slice(0, 20).map((acc) => ({
                        id: acc.id || null,
                        accountId: acc.account_id || null,
                        name: acc.name || null,
                        status: acc.account_status || null,
                        currency: acc.currency || null,
                    }));
                } catch {}
            })());
        }

        if (detailJobs.length) await Promise.all(detailJobs);

        const readiness = {
            googleWorkspaceDriveSheetsDocs: checks.gwsInstalled && checks.gwsAuthenticated,
            googleSearchConsole: checks.gscInstalled && checks.gscAuthenticated,
            googleAds: checks.googleAdsDirectReady && checks.googleAdsApiReachable,
            googleAnalyticsGa4: checks.ga4Authenticated,
            metaAds: checks.metaReady && checks.metaApiReachable,
            telegramNotifications: checks.telegramConfigured && checks.telegramApiReachable,
        };

        const total = Object.keys(readiness).length;
        const ready = Object.values(readiness).filter(Boolean).length;
        const score = Math.round((ready / total) * 100);

        res.json({
            success: true,
            score,
            readiness,
            checks,
            details,
            nextSteps: [
                !checks.gwsAuthenticated ? 'Run: gws auth setup && gws auth login' : null,
                !checks.gscAuthenticated ? 'Run: gsc auth login --client-secret /path/to/client_secret.json' : null,
                !checks.googleAdsDirectReady ? 'Set GOOGLE_ADS_* env vars for direct Google Ads API access' : null,
                !checks.ga4Ready ? 'Set GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN env vars for GA4 OAuth access' : null,
                (checks.ga4Ready && !checks.ga4Authenticated) ? 'Verify GA4 OAuth token and Analytics Admin API permission' : null,
                !checks.metaReady ? 'Set META_ACCESS_TOKEN for Meta Marketing API control' : null,
                (checks.metaReady && !checks.metaApiReachable) ? 'Verify META_ACCESS_TOKEN permissions: ads_read + ads_management' : null,
                !checks.telegramConfigured ? 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID' : null,
            ].filter(Boolean),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── COCKPIT API: Command ─────────────────────────────────────────────────

const SAFE_COMMANDS = new Set([
    'seo','ads','meta-ads','analytics','analytics-daily','gsc','backlink',
    'watchdog','health-digest','seo-competitor','conversion-funnel',
    'landing-page-audit','budget-pacing','owner-brief-am','owner-brief-pm',
    'report-daily','memory-indexer','cns-watcher','strategist-daily',
    'master-analysis','dashboard',
]);

// ══════════════════════════════════════════════════════════════
// ✨ UNIFIED AI TERMINAL — Chat + Exec (No Extra LLM)
// ══════════════════════════════════════════════════════════════
app.post('/api/admin/chat-terminal', requireAdminAuth, handleTerminalChat);
app.get('/api/admin/chat-terminal/history', requireAdminAuth, getTerminalHistory);
app.post('/api/admin/chat-terminal/clear', requireAdminAuth, clearTerminalHistory);

// ══════════════════════════════════════════════════════════════
// 🧠 BRAIN DIRECT ACCESS — Chat with Beriklan AI (Full Memory)
// ══════════════════════════════════════════════════════════════
app.post('/api/admin/ask-brain', requireAdminAuth, async (req, res) => {
  try {
    const { message, pollId } = req.body;
    
    if (pollId) {
      // User checking for response
      const result = await getFromBrain(pollId);
      return res.json(result);
    }

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'message required' });
    }

    // Send to brain
    const result = await sendToBrain(message, 'dashboard-terminal');
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/brain/status', requireAdminAuth, async (req, res) => {
  try {
    const status = await getBrainStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/brain/memory', requireAdminAuth, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit || 100), 500);
    const history = await getConversationHistory(limit);
    res.json(history);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// 📚 RAG Query Engine — Semantic search for recommendations
// ══════════════════════════════════════════════════════════════
app.post('/api/admin/rag/query', requireAdminAuth, async (req, res) => {
  try {
    const { query, clientId, limit } = req.body;
    if (!query || typeof query !== 'string') {
      return res.status(400).json({ error: 'query required' });
    }
    const result = await ragQueryEngine.runQuery(query, clientId, { limit: limit || 5 });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/rag/learn', requireAdminAuth, async (req, res) => {
  try {
    const result = await ragPatternLearner.runPatternLearner();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/rag/status', requireAdminAuth, async (req, res) => {
  try {
    const stats = await ragQueryEngine.getSemanticSearchStats();
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// Legacy Command Endpoint (kept for backward compat)
// ══════════════════════════════════════════════════════════════

app.post('/api/admin/command', requireAdminAuth, async (req, res) => {
    try {
        const input = String(req.body?.command || '').trim();
        const mode = String(req.body?.mode || 'exec').toLowerCase();

        if (mode === 'send') {
            // Write to openclaw chat-inbox.json for AI to process
            const inboxPath = `${WORKSPACE}/chat-inbox.json`;
            let inbox = [];
            try { inbox = JSON.parse(fs.readFileSync(inboxPath, 'utf8') || '[]'); } catch {}
            if (!Array.isArray(inbox)) inbox = [];
            inbox.push({ timestamp: new Date().toISOString(), message: input, source: 'cockpit-admin' });
            if (inbox.length > 200) inbox = inbox.slice(-200);
            fs.writeFileSync(inboxPath, JSON.stringify(inbox, null, 2));
            return res.json({ success: true, mode: 'send', message: 'Command sent to OpenClaw AI.' });
        }

        // mode === 'exec' — run a safe executor task
        const taskMatch = input.match(/^(?:run\s+)?([a-z][a-z0-9-]*)$/i);
        const task = taskMatch ? taskMatch[1].toLowerCase() : '';
        if (!task || !SAFE_COMMANDS.has(task)) {
            return res.status(400).json({ error: `Unknown or unsafe command: "${input}". Use: run <task>` });
        }
        
        await logDecisionAudit({
            clientId: null,
            decisionType: 'admin_command',
            reportType: null,
            decisionPayload: { source: 'cockpit-admin', command: input, mode: mode, task: task },
            complianceStatus: 'ok',
            skillExpected: 'none',
            skillUsed: 'direct-exec',
            fallbackUsed: false,
            confidenceScore: 1
        }).catch(() => {});

        const output = await runCommand(`cd ${WORKSPACE} && node scripts/executor.js ${task}`, 60000)
            .catch(e => `[ERROR] ${e.message}`);
        res.json({ success: true, mode: 'exec', task, output: String(output).slice(0, 2000) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// Legacy Maton endpoints (kept for backward compatibility only)
// ══════════════════════════════════════════════════════════════
app.get('/api/admin/maton/connections', requireAdminAuth, async (_req, res) => {
    res.json({
        configured: false,
        deprecated: true,
        mode: 'direct-api',
        message: 'Maton gateway is disabled. OpenClaw now uses direct integrations.',
        connections: [],
    });
});

app.post('/api/admin/maton/connect', requireAdminAuth, async (req, res) => {
    try {
        const service = String(req.body?.service || req.body?.app || '').trim();
        if (!service) return res.status(400).json({ error: 'service required' });

        const directSteps = {
            'google-ads': {
                mode: 'direct-env',
                instructions: [
                    'Set GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN',
                    'Set GOOGLE_ADS_MANAGER_ACCOUNT_ID and GOOGLE_ADS_CLIENT_ACCOUNT_ID',
                ],
            },
            'google-analytics': {
                mode: 'direct-env',
                instructions: [
                    'Set GA4_PROPERTY_ID, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN',
                ],
            },
            'google-sheets': {
                mode: 'cli-auth',
                command: 'gws auth login --no-launch-browser',
                instructions: ['Complete auth in browser, then recheck /api/admin/access-readiness'],
            },
            'google-drive': {
                mode: 'cli-auth',
                command: 'gws auth login --no-launch-browser',
                instructions: ['Complete auth in browser, then recheck /api/admin/access-readiness'],
            },
            'gsc': {
                mode: 'cli-auth',
                command: 'gsc auth login --no-launch-browser --client-secret /path/to/client_secret.json',
                instructions: ['Complete auth in browser, then recheck /api/admin/access-readiness'],
            },
            'meta-ads': {
                mode: 'direct-env',
                instructions: ['Set META_ACCESS_TOKEN and META_AD_ACCOUNT_ID'],
            },
        };

        const guide = directSteps[service];
        if (!guide) return res.status(400).json({ error: `Unknown service: ${service}` });

        res.json({
            service,
            deprecated: true,
            migrated: true,
            gateway: 'direct-api',
            message: `Maton disabled. Use direct setup for ${service}.`,
            ...guide,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// PROMPT LIBRARY — Read/write per-task AI prompts
// ══════════════════════════════════════════════════════════════
const PROMPTS_PATH = `${WORKSPACE}/memory/openclaw-prompts.json`;

// GET /api/admin/prompts — return all prompts
app.get('/api/admin/prompts', requireAdminAuth, (req, res) => {
    try {
        const raw = fs.existsSync(PROMPTS_PATH) ? fs.readFileSync(PROMPTS_PATH, 'utf8') : '{}';
        const data = JSON.parse(raw);
        res.json({ prompts: data.prompts || {}, meta: data._meta || {} });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/admin/prompts/:task — update a single prompt's system field
app.put('/api/admin/prompts/:task', requireAdminAuth, validateBody(schemas.promptsUpdate), (req, res) => {
    try {
        const { task } = req.params;
        const { system, name, emoji, division } = req.body || {};
        if (!system) return res.status(400).json({ error: 'system prompt required' });

        const raw = fs.existsSync(PROMPTS_PATH) ? fs.readFileSync(PROMPTS_PATH, 'utf8') : '{}';
        const data = JSON.parse(raw);
        if (!data.prompts) data.prompts = {};
        if (!data.prompts[task]) data.prompts[task] = { name: task, division: division || 'Custom' };

        data.prompts[task].system = system;
        if (name) data.prompts[task].name = name;
        if (emoji) data.prompts[task].emoji = emoji;
        if (division) data.prompts[task].division = division;
        if (!data._meta) data._meta = {};
        data._meta.updated = new Date().toISOString();

        fs.writeFileSync(PROMPTS_PATH, JSON.stringify(data, null, 2));
        res.json({ success: true, task, prompt: data.prompts[task] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/admin/prompts/:task — delete a prompt
app.delete('/api/admin/prompts/:task', requireAdminAuth, (req, res) => {
    try {
        const { task } = req.params;
        const raw = fs.existsSync(PROMPTS_PATH) ? fs.readFileSync(PROMPTS_PATH, 'utf8') : '{}';
        const data = JSON.parse(raw);
        if (!data.prompts || !data.prompts[task]) {
            return res.status(404).json({ error: `Prompt "${task}" not found.` });
        }
        delete data.prompts[task];
        if (!data._meta) data._meta = {};
        data._meta.updated = new Date().toISOString();
        fs.writeFileSync(PROMPTS_PATH, JSON.stringify(data, null, 2));
        res.json({ success: true, task });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════
// CLIENT FOLDER STRUCTURE
// ══════════════════════════════════════════════════════════════

// GET /api/admin/clients/:id/folders — return workspace folder structure for client
app.get('/api/admin/clients/:id/folders', requireAdminAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const client = await dbGet(`SELECT * FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const domain = client.domain || client.nama || id;
        const slug = domain.replace(/https?:\/\//g, '').replace(/[^a-z0-9.]+/gi, '-').replace(/^-+|-+$/g, '');

        const folders = [
            { path: `memory/clients/${domain}.md`, type: 'file', label: 'Business Context (RAG Profile)', icon: '🧠' },
            { path: `memory/clients/${domain}_goals.md`, type: 'file', label: 'Client Goals & KPIs', icon: '🎯' },
            { path: `memory/clients/${domain}/`, type: 'dir', label: 'Client Memory Folder', icon: '📁' },
            { path: `memory/clients/${domain}_rag/`, type: 'dir', label: 'RAG Knowledge Base', icon: '📚' },
            { path: `public/clients/${slug}.html`, type: 'file', label: 'Client Dashboard Page', icon: '🖥️' },
            { path: `public/data/${slug}.json`, type: 'file', label: 'Dashboard Data (JSON)', icon: '📊' },
        ];

        const enriched = folders.map(f => {
            const abs = `${WORKSPACE}/${f.path}`;
            return {
                ...f,
                exists: fs.existsSync(abs),
                url: f.type === 'file' ? `/${f.path.replace('public/', '')}` : null,
            };
        });

        const driveLinks = [];
        if (client.drive_folder_id) {
            driveLinks.push({ label: 'Google Drive Folder', url: `https://drive.google.com/drive/folders/${client.drive_folder_id}`, icon: '📂' });
        }
        if (client.sheet_id) {
            driveLinks.push({ label: 'Reporting Sheet', url: `https://docs.google.com/spreadsheets/d/${client.sheet_id}`, icon: '📋' });
        }

        res.json({
            client_id: id,
            domain,
            workspace_folders: enriched,
            drive_links: driveLinks,
            divisions: JSON.parse(client.layanan || '[]'),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/shortcuts', requireAdminAuth, (req, res) => {
    res.json({
        shortcuts: [
            { label: 'Sync All Ads', action: 'POST', endpoint: '/api/admin/sync-ads', payload: { daysBack: 7 } },
            { label: 'Run Daily Report', action: 'POST', endpoint: '/api/admin/command', payload: { command: 'run report-daily', mode: 'exec' } },
            { label: 'Check Worker Health', action: 'GET', endpoint: '/api/health/workers-status' },
            { label: 'Run Dashboard Gen', action: 'POST', endpoint: '/api/admin/command', payload: { command: 'run dashboard-gen', mode: 'exec' } }
        ]
    });
});

// ===== GOOGLE DRIVE PROVISIONER =====

// GET /api/admin/clients/:id/drive-links — all Drive folder links for a client
app.get('/api/admin/clients/:id/drive-links', requireAdminAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const client = await dbGet(`SELECT * FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const driveBase = 'https://drive.google.com/drive/folders/';
        const links = {
            root:       client.drive_folder_id      ? { id: client.drive_folder_id,      url: driveBase + client.drive_folder_id,      label: client.nama || id } : null,
            ads:        client.drive_ads_id         ? { id: client.drive_ads_id,         url: driveBase + client.drive_ads_id,         label: 'Google Ads' }       : null,
            seo:        client.drive_seo_id         ? { id: client.drive_seo_id,         url: driveBase + client.drive_seo_id,         label: 'SEO' }              : null,
            analytics:  client.drive_analytics_id  ? { id: client.drive_analytics_id,   url: driveBase + client.drive_analytics_id,   label: 'Analytics' }        : null,
            meta:       client.drive_meta_id        ? { id: client.drive_meta_id,        url: driveBase + client.drive_meta_id,        label: 'Meta' }             : null,
            docs:       client.drive_docs_id        ? { id: client.drive_docs_id,        url: driveBase + client.drive_docs_id,        label: 'Dokumen Klien' }    : null,
            sheet:      client.sheet_id             ? { id: client.sheet_id,             url: `https://docs.google.com/spreadsheets/d/${client.sheet_id}`, label: 'Reporting Sheet' } : null,
        };
        const provisioned = Object.values(links).filter(v => v !== null && v.id !== 'sheet_id').length > 1;
        res.json({ ok: true, client_id: id, nama: client.nama, provisioned, links });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Alias for older admin UI: GET /api/admin/clients/:id/drive
app.get('/api/admin/clients/:id/drive', requireAdminAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const client = await dbGet(`SELECT * FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const links = [
            { name: client.nama || id, folder_id: client.drive_folder_id, division: 'utama' },
            { name: 'Google Ads', folder_id: client.drive_ads_id, division: 'ads' },
            { name: 'SEO', folder_id: client.drive_seo_id, division: 'seo' },
            { name: 'Analytics', folder_id: client.drive_analytics_id, division: 'analytics' },
            { name: 'Meta Ads', folder_id: client.drive_meta_id, division: 'meta' },
            { name: 'Dokumen Klien', folder_id: client.drive_docs_id, division: 'docs' },
        ].filter((item) => Boolean(item.folder_id));

        res.json({ ok: true, links });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/clients/:id/provision-drive — create Drive folder structure for a client
app.post('/api/admin/clients/:id/provision-drive', requireAdminAuth, validateBody(schemas.provisionDrive), async (req, res) => {
    try {
        const { id } = req.params;
        const client = await dbGet(`SELECT client_id, nama FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const { provisionClientDrive } = require('./drive-provisioner');
        const result = await provisionClientDrive(client.client_id, client.nama);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Alias for older admin UI: POST /api/admin/clients/:id/drive/provision
app.post('/api/admin/clients/:id/drive/provision', requireAdminAuth, validateBody(schemas.provisionDrive), async (req, res) => {
    try {
        const { id } = req.params;
        const client = await dbGet(`SELECT client_id, nama FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const { provisionClientDrive } = require('./drive-provisioner');
        const result = await provisionClientDrive(client.client_id, client.nama);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== LAPORAN OTOMATIS (B6) =====

// GET /api/admin/clients/:id/report-settings
app.get('/api/admin/clients/:id/report-settings', requireAdminAuth, async (req, res) => {
    try {
        const c = await dbGet(
            `SELECT client_id, nama, telegram_chat_id, email_reporting,
                    report_schedule, report_channel, report_time, report_enabled
             FROM clients WHERE client_id = ?`,
            [req.params.id]
        );
        if (!c) return res.status(404).json({ error: 'Client not found' });
        res.json({ ok: true, settings: c });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/admin/clients/:id/report-settings
app.put('/api/admin/clients/:id/report-settings', requireAdminAuth, validateBody(schemas.reportSettings), async (req, res) => {
    try {
        const { id } = req.params;
        const { report_schedule, report_channel, report_time, report_enabled, telegram_chat_id } = req.body || {};
        const updates = [];
        const vals = [];
        const allowed = { report_schedule: ['daily','weekly','monthly'], report_channel: ['telegram','whatsapp'] };

        if (report_schedule !== undefined) {
            if (!allowed.report_schedule.includes(report_schedule)) return res.status(400).json({ error: 'Invalid report_schedule' });
            updates.push('report_schedule = ?'); vals.push(report_schedule);
        }
        if (report_channel !== undefined) {
            if (!allowed.report_channel.includes(report_channel)) return res.status(400).json({ error: 'Invalid report_channel' });
            updates.push('report_channel = ?'); vals.push(report_channel);
        }
        if (report_time !== undefined) { updates.push('report_time = ?'); vals.push(String(report_time).slice(0, 5)); }
        if (report_enabled !== undefined) { updates.push('report_enabled = ?'); vals.push(report_enabled ? 1 : 0); }
        if (telegram_chat_id !== undefined) { updates.push('telegram_chat_id = ?'); vals.push(String(telegram_chat_id || '').trim() || null); }

        if (updates.length === 0) return res.status(400).json({ error: 'Nothing to update' });
        vals.push(id);
        await new Promise((resolve, reject) => {
            db.run(`UPDATE clients SET ${updates.join(', ')} WHERE client_id = ?`, vals, (err) => err ? reject(err) : resolve());
        });
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Alias for admin client modal: update email + WhatsApp/Telegram contact
app.put('/api/admin/clients/:id/contact', requireAdminAuth, validateBody(schemas.clientContact), async (req, res) => {
    try {
        const { id } = req.params;
        const client = await dbGet(`SELECT client_id, email_reporting, telegram_chat_id FROM clients WHERE client_id = ?`, [id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });

        const nextEmail = req.body?.email !== undefined
            ? (String(req.body.email || '').trim() || null)
            : (client.email_reporting || null);
        const nextPhone = req.body?.wa !== undefined || req.body?.telegram_chat_id !== undefined
            ? (String(req.body.wa || req.body.telegram_chat_id || '').trim() || null)
            : (client.telegram_chat_id || null);

        await dbRun(
            `UPDATE clients SET email_reporting = ?, telegram_chat_id = ? WHERE client_id = ?`,
            [nextEmail, nextPhone, id]
        );
        res.json({ ok: true, email_reporting: nextEmail, telegram_chat_id: nextPhone });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/admin/clients/:id/report/send — kirim laporan sekarang (test/manual)
app.post('/api/admin/clients/:id/report/send', requireAdminAuth, validateBody(schemas.reportSend), async (req, res) => {
    try {
        const c = await dbGet(`SELECT * FROM clients WHERE client_id = ?`, [req.params.id]);
        if (!c) return res.status(404).json({ error: 'Client not found' });
        res.json({ ok: true, message: 'Laporan sedang dikirim...' });
        // Fire and forget
        setImmediate(async () => {
            try {
                const { sendWeeklyReports } = require('./client-report-sender');
                await sendWeeklyReports(req.params.id);
            } catch (e) {
                console.error('[Report-Send] Error:', e.message);
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Alias for admin client modal: POST /api/admin/clients/:id/report/test-send
app.post('/api/admin/clients/:id/report/test-send', requireAdminAuth, validateBody(schemas.reportSend), async (req, res) => {
    try {
        const c = await dbGet(`SELECT * FROM clients WHERE client_id = ?`, [req.params.id]);
        if (!c) return res.status(404).json({ error: 'Client not found' });
        res.json({ ok: true, message: 'Laporan percobaan sedang dikirim...' });
        setImmediate(async () => {
            try {
                const { sendWeeklyReports } = require('./client-report-sender');
                await sendWeeklyReports(req.params.id);
            } catch (e) {
                console.error('[Report-Test-Send] Error:', e.message);
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/clients/:id/report/log
app.get('/api/admin/clients/:id/report/log', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(
            `SELECT id, channel, schedule_type, status, message_preview, error_msg, sent_at
             FROM client_report_log
             WHERE client_id = ?
             ORDER BY sent_at DESC LIMIT 20`,
            [req.params.id]
        );
        res.json({ ok: true, logs: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/sheet-audit — log penulisan sheet 7 hari terakhir
app.get('/api/admin/sheet-audit', requireAdminAuth, (req, res) => {
    db.all(
        `SELECT id, client_id, service, sheet_id, status, note, created_at
         FROM sheet_write_audit
         WHERE created_at >= datetime('now', '-7 days')
         ORDER BY created_at DESC LIMIT 200`,
        [],
        (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ ok: true, rows: rows || [] });
        }
    );
});

app.get('/api/admin/health-summary', requireAdminAuth, async (_req, res) => {
    // Alias to comprehensive quick mode
    _req.url = '/api/admin/comprehensive?quick=true';
    _req.app.handle(_req, res);
});

// GET /api/admin/settings — read all or specific key
app.get('/api/admin/settings', requireAdminAuth, (req, res) => {
    const key = req.query.key;
    if (key) {
        db.get(`SELECT key, value, updated_at FROM app_settings WHERE key = ?`, [key], (err, row) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ key, value: row ? row.value : null, updated_at: row ? row.updated_at : null });
        });
    } else {
        db.all(`SELECT key, value, updated_at FROM app_settings ORDER BY key`, [], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            const settings = {};
            (rows || []).forEach(r => settings[r.key] = r.value);
            res.json({ settings, rows: rows || [] });
        });
    }
});

// PUT /api/admin/settings — upsert a setting
app.put('/api/admin/settings', requireAdminAuth, validateBody(schemas.settings), (req, res) => {
    const { key, value } = req.body;
    if (!key || typeof key !== 'string') return res.status(400).json({ error: 'key is required' });
    const safeValue = String(value ?? '');
    db.run(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [key, safeValue],
        (err) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ success: true, key, value: safeValue });
        }
    );
});

// ─── Sheet Column Config ──────────────────────────────────────────────────────
// Ensure table exists at startup
db.run(`CREATE TABLE IF NOT EXISTS sheet_column_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT NOT NULL,
    source TEXT NOT NULL,
    selected_columns TEXT NOT NULL DEFAULT '[]',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(client_id, source)
)`);

const SHEET_CATALOG_PATH = path.join(WORKSPACE, 'config', 'sheet-column-catalog.json');

// GET /api/admin/sheet-columns/catalog — semua kolom tersedia per source
app.get('/api/admin/sheet-columns/catalog', requireAdminAuth, (req, res) => {
    try {
        const catalog = JSON.parse(fs.readFileSync(SHEET_CATALOG_PATH, 'utf8'));
        res.json({ ok: true, catalog });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/admin/clients/:id/sheet-columns — kolom terpilih per client per source
app.get('/api/admin/clients/:id/sheet-columns', requireAdminAuth, (req, res) => {
    const { id } = req.params;
    try {
        const catalog = JSON.parse(fs.readFileSync(SHEET_CATALOG_PATH, 'utf8'));
        db.all('SELECT source, selected_columns FROM sheet_column_config WHERE client_id = ?', [id], (err, rows) => {
            if (err) return res.status(500).json({ error: err.message });
            const configs = {};
            // Start with defaults from catalog
            for (const [src, def] of Object.entries(catalog)) {
                if (src.startsWith('_')) continue;
                configs[src] = { selected: def.default_selected || [], columns: def.columns, label: def.label, worker: def.worker, skill: def.skill };
            }
            // Override with saved preferences
            for (const row of rows) {
                if (configs[row.source]) {
                    configs[row.source].selected = JSON.parse(row.selected_columns);
                }
            }
            res.json({ ok: true, client_id: id, configs });
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/clients/:id/sheet-columns — simpan pilihan kolom
app.post('/api/admin/clients/:id/sheet-columns', requireAdminAuth, express.json(), (req, res) => {
    const { id } = req.params;
    const { source, selected_columns } = req.body;
    if (!source || !Array.isArray(selected_columns)) return res.status(400).json({ error: 'source dan selected_columns diperlukan' });
    db.run(
        `INSERT INTO sheet_column_config (client_id, source, selected_columns, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(client_id, source) DO UPDATE SET selected_columns=excluded.selected_columns, updated_at=CURRENT_TIMESTAMP`,
        [id, source, JSON.stringify(selected_columns)],
        (err) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ ok: true, client_id: id, source, selected_columns });
        }
    );
});

// GET /api/admin/sheet-columns/catalog/:source — kolom tersedia untuk 1 source
app.get('/api/admin/sheet-columns/catalog/:source', requireAdminAuth, (req, res) => {
    try {
        const catalog = JSON.parse(fs.readFileSync(SHEET_CATALOG_PATH, 'utf8'));
        const source = req.params.source;
        if (!catalog[source]) return res.status(404).json({ error: `Source '${source}' tidak ditemukan` });
        res.json({ ok: true, source, ...catalog[source] });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ===== GSC INDEXING MONITOR =====

// GET /api/admin/gsc/indexing-status
// Returns unified list of all submitted/checked URLs with their GSC verdict
app.get('/api/admin/gsc/indexing-status', requireAdminAuth, async (req, res) => {
    const { clientId, verdict, limit = 200, offset = 0 } = req.query;
    const verdictFilter = verdict && verdict !== 'all' ? `%${verdict}%` : null;

    try {
        // Each UNION branch needs its own params — build one set and duplicate
        const branchParams = [];
        let clientWhere = '';
        if (clientId) {
            clientWhere = 'AND src.client_id = ?';
            branchParams.push(clientId);
        }
        let verdictWhere = '';
        if (verdictFilter) {
            verdictWhere = 'AND src.gsc_verdict LIKE ?';
            branchParams.push(verdictFilter);
        }

        const sql = `
            SELECT
                'keyword' AS source_type,
                COALESCE(k.id, 'rowid:' || k.rowid) AS source_id,
                k.client_id,
                c.nama AS client_name,
                k.keyword AS label,
                k.url_publikasi AS url,
                COALESCE(k.gsc_submitted, 0) AS gsc_submitted,
                k.gsc_verdict,
                k.gsc_position,
                k.gsc_clicks_30d AS clicks,
                k.gsc_impressions_30d AS impressions,
                k.published_at AS created_at,
                k.last_gsc_check
            FROM keywords k
            JOIN clients c ON k.client_id = c.client_id
            WHERE k.status = 'published'
              AND COALESCE(k.url_publikasi, '') != ''
              ${clientWhere ? clientWhere.replace('src.client_id', 'k.client_id') : ''}
              ${verdictWhere ? verdictWhere.replace('src.gsc_verdict', 'k.gsc_verdict') : ''}

            UNION ALL

            SELECT
                'page' AS source_type,
                CAST(cp.id AS TEXT) AS source_id,
                cp.client_id,
                c.nama AS client_name,
                COALESCE(cp.page_label, 'Halaman') AS label,
                cp.page_url AS url,
                COALESCE(cp.gsc_submitted, 0) AS gsc_submitted,
                cp.gsc_verdict,
                cp.gsc_position,
                cp.gsc_clicks_30d AS clicks,
                cp.gsc_impressions_30d AS impressions,
                cp.created_at,
                cp.last_gsc_check
            FROM client_pages cp
            JOIN clients c ON cp.client_id = c.client_id
            WHERE cp.is_active = 1
              AND COALESCE(cp.gsc_verdict, '') != ''
              ${clientWhere ? clientWhere.replace('src.client_id', 'cp.client_id') : ''}
              ${verdictWhere ? verdictWhere.replace('src.gsc_verdict', 'cp.gsc_verdict') : ''}

            ORDER BY last_gsc_check DESC
            LIMIT ? OFFSET ?
        `;
        // params: [branchParams for keywords, branchParams for pages, limit, offset]
        const mainParams = [...branchParams, ...branchParams, Number(limit), Number(offset)];

        const summaryParams = clientId ? [clientId, clientId] : [];
        const summarySql = `
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN gsc_verdict LIKE '%Indexed%' AND gsc_verdict NOT LIKE '%Not%' THEN 1 ELSE 0 END) AS indexed,
                SUM(CASE WHEN gsc_verdict LIKE '%Not Indexed%' THEN 1 ELSE 0 END) AS not_indexed,
                SUM(CASE WHEN gsc_verdict LIKE '%Submitted%' OR gsc_verdict LIKE '%Pending%' THEN 1 ELSE 0 END) AS submitted,
                SUM(CASE WHEN gsc_verdict IS NULL OR gsc_verdict = '' THEN 1 ELSE 0 END) AS unchecked
            FROM (
                SELECT k.gsc_verdict FROM keywords k
                WHERE k.status = 'published' AND COALESCE(k.url_publikasi,'') != ''
                  ${clientId ? "AND k.client_id = ?" : ""}
                UNION ALL
                SELECT cp.gsc_verdict FROM client_pages cp
                WHERE cp.is_active = 1
                  ${clientId ? "AND cp.client_id = ?" : ""}
            )
        `;

        const [rows, summary] = await Promise.all([
            dbAll(sql, mainParams),
            dbGet(summarySql, summaryParams),
        ]);

        res.json({ ok: true, summary, rows, total: rows.length });
    } catch (e) {
        console.error('[GSC-status]', e.message);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/gsc/resubmit
// Manually resubmit a single URL to GSC Indexing API
app.post('/api/admin/gsc/resubmit', requireAdminAuth, express.json(), async (req, res) => {
    const { url, sourceType, sourceId } = req.body || {};
    if (!url) return res.status(400).json({ error: 'url required' });

    try {
        const { submitUrlToGSC } = require('./gsc-submission');
        // Extract client info from DB first
        let clientId = null;
        let keyword = url;
        if (sourceType === 'keyword' && sourceId) {
            const kw = await dbGet(
                `SELECT client_id, keyword FROM keywords WHERE id = ? OR rowid = ?`,
                [sourceId, String(sourceId).replace('rowid:', '')]
            );
            if (kw) { clientId = kw.client_id; keyword = kw.keyword; }
        } else if (sourceType === 'page' && sourceId) {
            const pg = await dbGet(
                `SELECT client_id, page_label FROM client_pages WHERE id = ?`,
                [sourceId]
            );
            if (pg) { clientId = pg.client_id; keyword = pg.page_label || url; }
        }

        const result = await submitUrlToGSC(sourceType === 'keyword' ? sourceId : null, url, keyword, clientId);

        if (sourceType === 'page' && sourceId) {
            await new Promise((resolve) => {
                db.run(
                    `UPDATE client_pages SET gsc_submitted = 1, last_gsc_check = CURRENT_TIMESTAMP WHERE id = ?`,
                    [sourceId],
                    resolve
                );
            });
        }

        res.json({ ok: true, url, result });
    } catch (e) {
        console.error('[GSC-resubmit]', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ===== LP AUDIT ENGINE =====

// POST /api/admin/lp-audit/assign-task
// Assign a human task to strategy_action_queue for a specific client
app.post('/api/admin/lp-audit/assign-task', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, taskName, assignedTo, priority } = req.body || {};
        if (!clientId || !taskName) {
            res.status(400).json({ error: 'clientId and taskName are required' });
            return;
        }

        const safePriority = ['low', 'medium', 'high', 'urgent'].includes(String(priority || '').toLowerCase())
            ? String(priority).toLowerCase()
            : 'medium';

        const result = await dbRun(
            `INSERT INTO strategy_action_queue
             (snapshot_id, client_id, report_type, action_area, recommendation, priority, approval_status, queue_type, created_at, status)
             VALUES (0, ?, 'lp-audit-task', 'lp-audit', ?, ?, 'pending', 'human', datetime('now'), 'proposed')`,
            [String(clientId), String(taskName), safePriority]
        );

        res.status(200).json({
            ok: true,
            message: 'Task assigned successfully',
            taskId: result.lastID,
            clientId,
            taskName,
            priority: safePriority,
            assignedTo: assignedTo || null,
        });
    } catch (e) {
        res.status(500).json({ error: `Failed to assign task: ${e.message}` });
    }
});

// GET /api/admin/lp-audit/summary
// Returns latest LP audit snapshot summary per client
app.get('/api/admin/lp-audit/summary', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(`
            SELECT
                s.client_id,
                c.nama AS client_name,
                COUNT(*) AS total_pages,
                SUM(CASE WHEN s.severity='CRITICAL' THEN 1 ELSE 0 END) AS critical,
                SUM(CASE WHEN s.severity='WARNING' THEN 1 ELSE 0 END) AS warning,
                SUM(CASE WHEN s.severity='OK' THEN 1 ELSE 0 END) AS ok_pages,
                ROUND(AVG(s.bounce_rate)*100,1) AS avg_bounce_pct,
                MAX(s.audit_date) AS last_audit
            FROM lp_audit_snapshots s
            JOIN clients c ON s.client_id = c.client_id
            WHERE s.audit_date >= datetime('now', '-14 days')
            GROUP BY s.client_id
            ORDER BY critical DESC, warning DESC
        `);
        res.json({ ok: true, clients: rows });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/admin/lp-audit/pages?clientId=&severity=&limit=
// Returns LP audit detail per page for a client
app.get('/api/admin/lp-audit/pages', requireAdminAuth, async (req, res) => {
    const { clientId, severity, limit = 50 } = req.query;

    try {
        const whereClauses = [];
        const params = [];
        if (clientId) { whereClauses.push('s.client_id = ?'); params.push(clientId); }
        if (severity && severity !== 'all') { whereClauses.push('s.severity = ?'); params.push(severity); }
        const whereSql = whereClauses.length ? 'WHERE ' + whereClauses.join(' AND ') : '';

        const rows = await dbAll(`
            SELECT
                s.id, s.landing_page AS url, s.client_id,
                ROUND(s.bounce_rate*100,1) AS bounce_pct,
                ROUND(s.avg_duration_s,0) AS avg_duration_s,
                s.conversions, s.prev_conversions,
                ROUND(s.conversion_delta_pct,1) AS conversion_delta_pct,
                s.severity, s.diagnosis, s.audit_date AS checked_at
            FROM lp_audit_snapshots s
            ${whereSql}
            ORDER BY s.audit_date DESC
            LIMIT ?
        `, [...params, Number(limit)]);

        let actions = [];
        if (clientId) {
            actions = await dbAll(`
                SELECT id, recommendation, approval_status, created_at
                FROM strategy_action_queue
                WHERE client_id = ? AND action_area = 'landing-page'
                ORDER BY created_at DESC LIMIT 10
            `, [clientId]);
        }

        res.json({ ok: true, rows, actions });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/lp-audit/run
// Manually trigger LP audit for a specific client or all
app.post('/api/admin/lp-audit/run', requireAdminAuth, validateBody(schemas.lpAuditRun), express.json(), async (req, res) => {
    try {
        const { runLandingPageAudit } = require('./landing-page-optimizer');
        res.json({ ok: true, message: 'LP Audit dimulai, refresh dalam 30 detik' });
        // Run async after response sent
        setImmediate(async () => {
            try { await runLandingPageAudit(); } catch (e) { console.error('[LP-Audit manual]', e.message); }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ─── AI Control endpoints ───────────────────────────────────────────────────
app.get('/api/ai/system-context', requireAdminAuth, async (_req, res) => {
    try {
        const [workerRows, queueStats, alerts, clients] = await Promise.all([
            dbAll(`SELECT name, status, last_run FROM workers ORDER BY name`).catch(()=>[]),
            dbAll(`SELECT division, COUNT(*) as count FROM action_queue WHERE status='pending' GROUP BY division`).catch(()=>[]),
            dbAll(`SELECT id, title, severity, created_at FROM alerts WHERE dismissed=0 ORDER BY created_at DESC LIMIT 10`).catch(()=>[]),
            dbAll(`SELECT client_id, nama, health_score FROM clients WHERE aktif=1 ORDER BY nama`).catch(()=>[])
        ]);
        res.json({
            workers: workerRows,
            pending_by_division: queueStats,
            recent_alerts: alerts,
            active_clients: clients,
            admin_pages: [
                'dashboard','clients','strategy','queues','learning','exec-history',
                'market','workers','skills','terminal','gsc-monitor','lp-audit',
                'supervision','alerts','credentials','logs'
            ],
            capabilities: [
                'run_worker','approve_queue_item','reject_queue_item',
                'trigger_learning','pause_worker','get_client_status'
            ],
            generated_at: new Date().toISOString()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/ai/execute', requireAdminAuth, validateBody(schemas.aiExecute), async (req, res) => {
    const { action, params = {}, confirmed = false } = req.body || {};
    if (!action) return res.status(400).json({ error: 'action diperlukan' });

    const ACTIONS = {
        run_worker:         { desc: 'Menjalankan worker', confirm_msg: (p) => `Jalankan worker "${p.worker_id||p.name}"?` },
        approve_queue_item: { desc: 'Menyetujui item antrian', confirm_msg: (p) => `Setujui item antrian ${p.queue_id}?` },
        reject_queue_item:  { desc: 'Menolak item antrian', confirm_msg: (p) => `Tolak item antrian ${p.queue_id}?` },
        trigger_learning:   { desc: 'Memulai proses pembelajaran AI', confirm_msg: (p) => `Mulai learning untuk klien ${p.client_id}?` },
        pause_worker:       { desc: 'Menjeda worker', confirm_msg: (p) => `Jeda worker "${p.worker_id||p.name}"?` },
        get_client_status:  { desc: 'Melihat status klien', confirm_msg: () => null }
    };

    if (!ACTIONS[action]) return res.status(400).json({ error: `Action tidak dikenal: ${action}` });
    const meta = ACTIONS[action];
    const confirmMsg = meta.confirm_msg(params);

    if (confirmMsg && !confirmed) {
        return res.json({ needs_confirmation: true, confirm_message: confirmMsg, action, params });
    }

    try {
        let result;
        if (action === 'run_worker') {
            const { execSync } = require('child_process');
            const wid = params.worker_id || params.name;
            execSync(`pm2 restart ${wid}`, { timeout: 8000 });
            result = { ok: true, message: `Worker ${wid} direstart` };
        } else if (action === 'approve_queue_item') {
            await dbRun(`UPDATE action_queue SET status='approved', approved_at=? WHERE id=?`, [Date.now(), params.queue_id]);
            result = { ok: true, message: `Item ${params.queue_id} disetujui` };
        } else if (action === 'reject_queue_item') {
            await dbRun(`UPDATE action_queue SET status='rejected' WHERE id=?`, [params.queue_id]);
            result = { ok: true, message: `Item ${params.queue_id} ditolak` };
        } else if (action === 'trigger_learning') {
            await dbRun(`INSERT INTO worker_jobs (type, params, status, created_at) VALUES ('ai_learn', ?, 'pending', ?)`,
                [JSON.stringify({ client_id: params.client_id }), Date.now()]);
            result = { ok: true, message: `Learning dijadwalkan untuk klien ${params.client_id}` };
        } else if (action === 'pause_worker') {
            const { execSync } = require('child_process');
            execSync(`pm2 stop ${params.worker_id||params.name}`, { timeout: 8000 });
            result = { ok: true, message: `Worker ${params.worker_id||params.name} dijeda` };
        } else if (action === 'get_client_status') {
            const row = await dbGet(`SELECT * FROM clients WHERE client_id=? OR nama LIKE ?`,
                [params.client_id, `%${params.name||''}%`]);
            result = { ok: true, client: row };
        }
        res.json({ ok: true, action, result });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Keep API responses JSON even when body parsing/upload fails.
app.use((err, req, res, next) => {
    if (!err) {
        next();
        return;
    }
    if (res.headersSent) {
        next(err);
        return;
    }

    if (err.type === 'entity.too.large' || err.name === 'PayloadTooLargeError' || err.status === 413) {
        res.status(413).json({
            error: 'Payload terlalu besar. Maksimal 25MB.',
            code: 'PAYLOAD_TOO_LARGE',
        });
        return;
    }

    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
                error: 'Ukuran file melebihi batas 25MB.',
                code: 'FILE_TOO_LARGE',
            });
            return;
        }
        res.status(400).json({ error: err.message, code: 'UPLOAD_ERROR' });
        return;
    }

    if (err instanceof SyntaxError && Object.prototype.hasOwnProperty.call(err, 'body')) {
        res.status(400).json({ error: 'JSON tidak valid.', code: 'INVALID_JSON' });
        return;
    }

    console.error('[chat-server] unhandled error:', err);
    res.status(err.status || 500).json({
        error: err.expose ? err.message : 'Internal server error',
        code: 'INTERNAL_ERROR',
    });
});

// ══════════════════════════════════════════════════════════════════════
//  MISSING ENDPOINTS — Briefing, Division Scores, Strategy, Learning,
//  Market, Supervision, LP Loop, Queues, Alerts
// ══════════════════════════════════════════════════════════════════════

// ── Daily Briefing ────────────────────────────────────────────────────
function normalizeBriefMode(value) {
    return String(value || '').trim().toLowerCase() === 'evening' ? 'evening' : 'morning';
}

function normalizeBriefChannel(value) {
    const key = String(value || '').trim().toLowerCase();
    if (key === 'telegram' || key === 'whatsapp' || key === 'both') return key;
    return 'both';
}

app.get('/api/admin/briefing', requireAdminAuth, async (_req, res) => {
    try {
        const [divScores, pendingQ, alerts, workers] = await Promise.all([
            dbAll(`SELECT ds.client_id, c.nama as client_name,
                          ds.seo_score, ds.google_ads_score, ds.meta_ads_score,
                          ds.analytics_score, ds.bi_score, ds.overall_score, ds.created_at
                   FROM division_scores ds
                   JOIN clients c ON c.client_id = ds.client_id
                   WHERE ds.id IN (SELECT MAX(id) FROM division_scores GROUP BY client_id)
                   ORDER BY ds.overall_score DESC`).catch(() => []),
            dbAll(`SELECT division, COUNT(*) as count FROM strategy_action_queue
                   WHERE approval_status='pending' GROUP BY division`).catch(() => []),
            dbAll(`SELECT * FROM cns_alerts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 5`).catch(() => []),
            dbAll(`SELECT * FROM worker_status ORDER BY last_run DESC`).catch(() => []),
        ]);

        const crossDiv = ['seo', 'google_ads', 'meta_ads', 'analytics', 'bi'].map(div => {
            const scores = divScores.map(r => r[div+'_score']).filter(v => v != null);
            return {
                division: div,
                avg_score: scores.length ? Math.round(scores.reduce((a,b)=>a+b,0)/scores.length) : 0,
                name: {seo:'SEO',google_ads:'Google Ads',meta_ads:'Meta Ads',analytics:'Analytics',bi:'Strategy'}[div]
            };
        });

        res.json({
            divisions: crossDiv,
            pending_approvals: pendingQ,
            alerts: alerts,
            workers: workers,
            generated_at: new Date().toISOString()
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/briefing/send', requireAdminAuth, validateBody(schemas.briefSend), async (req, res) => {
    try {
        const mode = normalizeBriefMode(req.body?.mode);
        const channel = normalizeBriefChannel(req.body?.channel);

        if (channel === 'both') {
            const { runBriefingOrchestrator } = require('./briefing-orchestrator');
            const orchestrator = await runBriefingOrchestrator({
                mode,
                dispatchOnly: false,
                dryRun: false,
            });

            const dispatch = orchestrator?.dispatch || {};
            const message = `Daily brief ${mode} dispatched (sent=${Number(dispatch.sent || 0)}, partial=${Number(dispatch.partial || 0)}, skipped=${Number(dispatch.skipped || 0)}, failed=${Number(dispatch.failed || 0)}).`;
            res.json({
                ok: true,
                mode,
                channel,
                message,
                dispatch,
                orchestrator,
            });
            return;
        }

        const deliveries = [];
        if (channel === 'telegram') {
            const { runOwnerBrief } = require('./owner-brief');
            const result = await runOwnerBrief(mode);
            deliveries.push({ channel: 'telegram', target: 'owner', result });
        }

        if (channel === 'whatsapp') {
            if (mode === 'evening') {
                const { runDailyClientBrief } = require('./daily-client-brief');
                const result = await runDailyClientBrief({});
                deliveries.push({ channel: 'whatsapp', target: 'active-clients', result });
            } else {
                const { runClientWABrief } = require('./owner-brief');
                const result = await runClientWABrief(mode);
                deliveries.push({ channel: 'whatsapp', target: 'active-clients', result });
            }
        }

        const waResult = deliveries.find((row) => row.channel === 'whatsapp')?.result || {};
        const waSent = Number(waResult.sent || 0);
        const waFailed = Number(waResult.failed || 0);
        const waSkipped = Number(waResult.skipped || 0);
        const ownerResult = deliveries.find((row) => row.channel === 'telegram')?.result || {};
        const ownerStatus = String(ownerResult.status || 'unknown');

        const message = channel === 'telegram'
            ? `Daily brief ${mode} via Telegram: owner status=${ownerStatus}.`
            : `Daily brief ${mode} via WhatsApp: sent=${waSent}, failed=${waFailed}, skipped=${waSkipped}.`;

        res.json({
            ok: true,
            mode,
            channel,
            message,
            deliveries,
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── Division Scores ───────────────────────────────────────────────────
app.get('/api/admin/division-scores', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, days = 30 } = req.query;
        let rows;
        if (clientId) {
            rows = await dbAll(`SELECT * FROM division_scores WHERE client_id=?
                                ORDER BY created_at DESC LIMIT ?`, [clientId, Number(days)]);
        } else {
            rows = await dbAll(`SELECT ds.*, c.nama as client_name
                                FROM division_scores ds JOIN clients c ON c.client_id=ds.client_id
                                WHERE ds.id IN (SELECT MAX(id) FROM division_scores GROUP BY client_id)
                                ORDER BY ds.overall_score DESC`);
        }
        // Cross-division aggregates
        const divKeys = ['seo_score','google_ads_score','meta_ads_score','analytics_score','bi_score'];
        const aggregates = divKeys.map(k => {
            const vals = rows.map(r=>r[k]).filter(v=>v!=null);
            return { key: k, avg: vals.length ? Math.round(vals.reduce((a,b)=>a+b,0)/vals.length) : 0 };
        });
        // History for trend chart (last 12 months, per division)
        const histWhere = clientId ? 'AND client_id=?' : '';
        const histParams = clientId ? [clientId, clientId, clientId, clientId, clientId] : [];
        const history = await dbAll(`
            SELECT strftime('%Y-%m', created_at) as date, 'SEO' as division, ROUND(AVG(seo_score)) as score
            FROM division_scores WHERE created_at >= date('now','-12 months') ${histWhere} GROUP BY strftime('%Y-%m',created_at)
            UNION ALL
            SELECT strftime('%Y-%m', created_at), 'Ads', ROUND(AVG(google_ads_score))
            FROM division_scores WHERE created_at >= date('now','-12 months') ${histWhere} GROUP BY strftime('%Y-%m',created_at)
            UNION ALL
            SELECT strftime('%Y-%m', created_at), 'Meta', ROUND(AVG(meta_ads_score))
            FROM division_scores WHERE created_at >= date('now','-12 months') ${histWhere} GROUP BY strftime('%Y-%m',created_at)
            UNION ALL
            SELECT strftime('%Y-%m', created_at), 'Analytics', ROUND(AVG(analytics_score))
            FROM division_scores WHERE created_at >= date('now','-12 months') ${histWhere} GROUP BY strftime('%Y-%m',created_at)
            UNION ALL
            SELECT strftime('%Y-%m', created_at), 'Strategy', ROUND(AVG(bi_score))
            FROM division_scores WHERE created_at >= date('now','-12 months') ${histWhere} GROUP BY strftime('%Y-%m',created_at)
            ORDER BY date ASC`, histParams).catch(() => []);
        const roundedScores = rows.map(r => ({
            ...r,
            seo_score: Math.round(r.seo_score || 0),
            google_ads_score: Math.round(r.google_ads_score || 0),
            meta_ads_score: Math.round(r.meta_ads_score || 0),
            analytics_score: Math.round(r.analytics_score || 0),
            bi_score: Math.round(r.bi_score || 0),
            overall_score: Math.round(r.overall_score || 0)
        }));
        res.json({ scores: roundedScores, aggregates, history });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Strategy Evolve Loop ──────────────────────────────────────────────
app.get('/api/admin/strategy/evolve', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const where = clientId ? 'WHERE css.client_id=?' : '';
        const params = clientId ? [clientId] : [];
        const snapshots = await dbAll(`
            SELECT css.id, css.client_id, css.report_type, css.division, css.executive_summary, css.created_at,
                   c.nama as client_name,
                   COALESCE(COUNT(saq.id),0) as total_actions,
                   COALESCE(SUM(CASE WHEN saq.status='done' THEN 1 ELSE 0 END),0) as done_actions,
                   COALESCE(SUM(CASE WHEN saq.status='failed' THEN 1 ELSE 0 END),0) as failed_actions,
                   COALESCE(SUM(CASE WHEN saq.approval_status='pending' THEN 1 ELSE 0 END),0) as pending_approvals
            FROM client_strategy_snapshots css
            JOIN clients c ON c.client_id = css.client_id
            LEFT JOIN strategy_action_queue saq ON saq.snapshot_id = css.id
            ${where}
            GROUP BY css.id
            ORDER BY css.created_at DESC
            LIMIT 20`, params);
        const strategies = snapshots.map(s => {
            const total = s.total_actions || 0;
            const done  = s.done_actions  || 0;
            const failed = s.failed_actions || 0;
            const pending = s.pending_approvals || 0;
            let current_phase = 'hypothesize';
            if (total === 0)                              current_phase = 'hypothesize';
            else if (pending > 0 && done === 0)           current_phase = 'test';
            else if (done > 0 && done < total * 0.4)      current_phase = 'measure';
            else if (done >= total * 0.4 && done < total * 0.75) current_phase = 'learn';
            else if (done >= total * 0.75 && failed > done * 0.3) current_phase = 'implement';
            else if (done >= total * 0.75)                current_phase = 'maintain';
            const outcome = failed >= total * 0.5 ? 'loss' : done >= total * 0.75 ? 'win' : null;
            // Sanitize insight: strip raw JSON
            let current_insight = s.executive_summary || null;
            if (current_insight && current_insight.startsWith('{')) {
                try { const p = JSON.parse(current_insight); current_insight = p.summary || p.text || null; } catch {}
            }
            if (current_insight) current_insight = current_insight.replace(/[{}"\[\]]/g, '').slice(0, 200).trim();
            const divLabel = { bi:'Strategy','analytics':'Analytics','ads':'Google Ads','seo':'SEO','meta':'Meta Ads' };
            return {
                id: s.id, client_id: s.client_id, client_name: s.client_name,
                strategy_name: `${divLabel[s.division] || (s.division||'').toUpperCase()} — ${(s.report_type||'').replace(/_/g,' ')}`,
                division: s.division || 'bi',
                current_phase, outcome,
                started_at: s.created_at,
                current_insight,
                total_actions: total, done_actions: done,
            };
        });
        res.json({ strategies });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Strategy Proof by Data ────────────────────────────────────────────
app.get('/api/admin/strategy/proof', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, division, outcome } = req.query;
        let q = `SELECT saq.*, c.nama as client_name
                 FROM strategy_action_queue saq
                 JOIN clients c ON c.client_id = saq.client_id
                 WHERE saq.metric_value_before IS NOT NULL`;
        const params = [];
        if (clientId) { q += ' AND saq.client_id=?'; params.push(clientId); }
        if (division)  { q += ' AND saq.division=?'; params.push(division); }
        q += ' ORDER BY saq.metric_checked_at DESC, saq.updated_at DESC LIMIT 50';
        const rows = await dbAll(q, params);
        const proofs = rows.map(r => {
            const delta = parseFloat(r.metric_delta_pct || 0);
            const po = delta > 10 ? 'win' : delta < -10 ? 'loss' : 'neutral';
            if (outcome && po !== outcome) return null;
            const before = r.metric_value_before != null ? Number(r.metric_value_before) : null;
            const after  = r.metric_value_after  != null ? Number(r.metric_value_after)  : null;
            const recText = r.recommendation ? String(r.recommendation).replace(/[{}"\[\]]/g,'').slice(0,120) : (r.action_area||'');
            return {
                id: r.id,
                strategy_name: recText,
                division: r.division,
                client_name: r.client_name,
                outcome: po,
                measured_at: r.metric_checked_at || r.updated_at,
                notes: r.last_result ? String(r.last_result).slice(0,200) : null,
                metrics: [{
                    label: r.primary_metric || r.action_area || 'Metrik Utama',
                    before: before != null ? (Number.isInteger(before) ? before : before.toFixed(2)) : '–',
                    after:  after  != null ? (Number.isInteger(after)  ? after  : after.toFixed(2))  : '–',
                    delta_pct: delta.toFixed(1),
                }],
            };
        }).filter(Boolean);
        res.json({ proofs });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Strategy Advance Phase ────────────────────────────────────────────
app.post('/api/admin/strategy/advance', requireAdminAuth, async (req, res) => {
    try {
        const { strategyId, phase } = req.body || {};
        if (!strategyId || !phase) return res.status(400).json({ error: 'strategyId dan phase diperlukan' });
        const snap = await dbGet(`SELECT id, client_id, report_type FROM client_strategy_snapshots WHERE id=?`, [Number(strategyId)]);
        if (!snap) return res.status(404).json({ error: 'Strategi tidak ditemukan' });
        await dbRun(`INSERT INTO strategy_action_audit_log
                     (action_id, client_id, report_type, event_type, risk_level, status_before, status_after, created_at)
                     VALUES (?,?,?,'phase_advance','low','auto',?,datetime('now'))`,
                    [snap.id, snap.client_id, snap.report_type, phase]);
        res.json({ ok: true, phase, strategyId: snap.id });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Playbooks (list + generate + apply) ───────────────────────────────
app.get('/api/admin/playbooks', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(`SELECT * FROM playbooks ORDER BY win_rate DESC, updated_at DESC`);
        res.json({ playbooks: rows.map(r => ({
            ...r,
            strategies: parseJsonSafe(r.strategies_json, []),
            metadata:   parseJsonSafe(r.metadata_json, {}),
        }))});
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/playbooks/generate', requireAdminAuth, validateBody(schemas.playbookGenerate), async (req, res) => {
    try {
        const { niche, client_id } = req.body || {};
        if (!niche) return res.status(400).json({ error: 'niche diperlukan' });
        // Queue an AI job to generate playbook
        await dbRun(`INSERT OR IGNORE INTO playbooks (niche, title, division, strategies_json) VALUES (?,?,?,?)`,
            [niche, `Playbook: ${niche}`, 'bi', '[]']);
        res.json({ ok: true, message: `Playbook untuk niche "${niche}" dijadwalkan` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/playbooks/apply', requireAdminAuth, async (req, res) => {
    try {
        // Accept both field name conventions (frontend sends strategyId / clientId)
        const body = req.body || {};
        const playbook_id = body.playbook_id || body.strategyId;
        const client_id   = body.client_id   || body.clientId;
        const strategy_idx = body.strategy_idx || 0;
        if (!playbook_id || !client_id) return res.status(400).json({ error: 'playbook_id & client_id wajib' });
        // Try numeric ID first, then niche name
        const pb = await dbGet(`SELECT * FROM playbooks WHERE id=? OR niche=?`, [Number(playbook_id)||0, String(playbook_id)]);
        if (!pb) return res.status(404).json({ error: 'Playbook tidak ditemukan' });
        const strategies = parseJsonSafe(pb.strategies_json, []);
        const strat = strategies[strategy_idx] || strategies[0];
        const recText = strat ? (typeof strat === 'string' ? strat : JSON.stringify(strat)) : `Terapkan playbook ${pb.title}`;
        const snap = await dbGet(`SELECT id FROM client_strategy_snapshots WHERE client_id=? ORDER BY id DESC LIMIT 1`, [client_id]);
        const snapId = snap?.id || 0;
        await dbRun(`INSERT INTO strategy_action_queue
            (snapshot_id, client_id, report_type, action_area, priority, recommendation, expected_outcome, division, approval_status, queue_type)
            VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [snapId, client_id, 'playbook_apply', pb.division||'bi', 'high',
             recText.slice(0, 500), strat?.expected_outcome||'', pb.division||'bi', 'pending', 'brain']);
        res.json({ ok: true, success: true, message: `Strategi dari playbook "${pb.title}" masuk antrian persetujuan` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Strategy Timeline ─────────────────────────────────────────────────
app.get('/api/admin/strategy/timeline', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, limit = 20 } = req.query;
        const where = clientId ? 'WHERE saq.client_id=?' : '';
        const params = clientId ? [clientId, Number(limit)] : [Number(limit)];
        const rows = await dbAll(`SELECT saq.*, c.nama as client_name
                                  FROM strategy_action_queue saq
                                  JOIN clients c ON c.client_id=saq.client_id
                                  ${where} ORDER BY saq.created_at DESC LIMIT ?`, params);
        res.json({ timeline: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Learning ──────────────────────────────────────────────────────────
app.get('/api/admin/learning/confidence', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const where = clientId ? 'WHERE client_id=?' : '';
        const params = clientId ? [clientId] : [];
        const jobs = await dbAll(`SELECT * FROM ai_learning_jobs ${where} ORDER BY created_at DESC LIMIT 10`, params);
        const divScores = await dbAll(`SELECT * FROM division_scores ${where} ORDER BY created_at DESC LIMIT 5`, params);
        const confidence = ['seo','google_ads','meta_ads','analytics','bi'].map(div => {
            const latest = divScores[0];
            return { division: div, score: latest ? (latest[div+'_score']||0) : 0 };
        });
        res.json({ confidence, jobs, latest_run: jobs[0]?.completed_at || null });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/learning/monthly', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const where = clientId ? 'WHERE client_id=?' : '';
        const params = clientId ? [clientId] : [];
        const rows = await dbAll(`SELECT strftime('%Y-%m', created_at) as month,
                                         AVG(overall_score) as avg_score, COUNT(*) as snapshots
                                  FROM division_scores ${where}
                                  GROUP BY month ORDER BY month DESC LIMIT 12`, params);
        res.json({ monthly: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/learning/patterns', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(`SELECT action_area, division, COUNT(*) as count,
                                         AVG(metric_delta_pct) as avg_delta,
                                         SUM(CASE WHEN metric_status='improved' THEN 1 ELSE 0 END) as wins
                                  FROM strategy_action_queue
                                  WHERE metric_status IS NOT NULL
                                  GROUP BY action_area, division ORDER BY wins DESC LIMIT 20`);
        res.json({ patterns: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/learning/trigger/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.params;
        const existing = await dbGet(`SELECT id FROM ai_learning_jobs WHERE client_id=? AND status='pending'`, [clientId]);
        if (existing) return res.json({ ok: true, message: 'Learning sudah antri', job_id: existing.id });
        await dbRun(`INSERT INTO ai_learning_jobs (client_id, status, triggered_by, created_at)
                     VALUES (?, 'pending', 'manual', datetime('now'))`, [clientId]);
        res.json({ ok: true, message: `AI Learning dijadwalkan untuk ${clientId}` });
        broadcastToChannel('learning', { action: 'learning-triggered', client_id: clientId, ts: Date.now() });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Market Research / Competitors ─────────────────────────────────────
app.get('/api/admin/competitive-alerts', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, unread } = req.query;
        let q = `SELECT ca.*, c.nama as client_name FROM competitive_alerts ca
                 JOIN clients c ON c.client_id=ca.client_id WHERE 1=1`;
        const params = [];
        if (clientId) { q += ' AND ca.client_id=?'; params.push(clientId); }
        if (unread === '1') { q += ' AND ca.is_read=0'; }
        q += ' ORDER BY ca.created_at DESC LIMIT 50';
        const rows = await dbAll(q, params);
        res.json({ alerts: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/competitive-alerts/read-all', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.body || {};
        const q = clientId
            ? `UPDATE competitive_alerts SET is_read=1 WHERE client_id=?`
            : `UPDATE competitive_alerts SET is_read=1`;
        await dbRun(q, clientId ? [clientId] : []);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/competitors/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(`SELECT * FROM competitor_registry WHERE client_id=? AND is_active=1 ORDER BY created_at DESC`, [req.params.clientId]);
        res.json({ competitors: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/competitors/:clientId/add', requireAdminAuth, validateBody(schemas.competitorsAdd), async (req, res) => {
    try {
        const { domain, name, notes } = req.body || {};
        if (!domain) return res.status(400).json({ error: 'domain diperlukan' });
        await dbRun(`INSERT OR REPLACE INTO competitor_registry (client_id, competitor_domain, competitor_name, notes, is_active) VALUES (?,?,?,?,1)`,
            [req.params.clientId, domain, name||domain, notes||'']);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/admin/competitors/:clientId/:domain', requireAdminAuth, async (req, res) => {
    try {
        await dbRun(`UPDATE competitor_registry SET is_active=0 WHERE client_id=? AND competitor_domain=?`,
            [req.params.clientId, req.params.domain]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/market-research/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const clientId = req.params.clientId;
        const gaps = await dbAll(`SELECT k.*, c.nama as client_name FROM keywords k
                                  JOIN clients c ON c.client_id=k.client_id
                                  WHERE k.client_id=? ORDER BY k.created_at DESC LIMIT 50`, [clientId]);
        const competitorSnaps = await dbAll(`SELECT * FROM competitor_snapshots WHERE client_id=? ORDER BY snapshot_date DESC LIMIT 20`, [clientId]).catch(()=>[]);
        const latestResearch = await dbGet(
            `SELECT id, client_id, niche, research_date, summary, recommendations_json, data_json, created_at
             FROM competitor_research
             WHERE client_id = ?
             ORDER BY datetime(COALESCE(research_date, created_at)) DESC
             LIMIT 1`,
            [clientId]
        ).catch(() => null);

        const recentResearch = await dbAll(
            `SELECT id, niche, research_date, summary, recommendations_json, created_at
             FROM competitor_research
             WHERE client_id = ?
             ORDER BY datetime(COALESCE(research_date, created_at)) DESC
             LIMIT 5`,
            [clientId]
        ).catch(() => []);

        res.json({
            keyword_gaps: gaps,
            competitor_snapshots: competitorSnaps,
            market_research_summary: latestResearch
                ? {
                    id: latestResearch.id,
                    niche: latestResearch.niche,
                    research_date: latestResearch.research_date || latestResearch.created_at,
                    summary: latestResearch.summary || '',
                    recommendations: parseJsonSafe(latestResearch.recommendations_json, []).slice(0, 5),
                    data_preview: parseJsonSafe(latestResearch.data_json, {}),
                }
                : null,
            market_research_recent: recentResearch.map((row) => ({
                id: row.id,
                niche: row.niche,
                research_date: row.research_date || row.created_at,
                summary: row.summary || '',
                recommendations_count: parseJsonSafe(row.recommendations_json, []).length,
            })),
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/niche-comparison/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const client = await dbGet(`SELECT niche_category, niche FROM clients WHERE client_id=?`, [req.params.clientId]);
        const niche = client?.niche_category || client?.niche || 'general';
        const benchmarks = await dbAll(`SELECT * FROM niche_benchmarks WHERE niche=? OR niche='general' ORDER BY niche`, [niche]);
        const clientScore = await dbGet(`SELECT * FROM division_scores WHERE client_id=? ORDER BY created_at DESC LIMIT 1`, [req.params.clientId]);
        res.json({ niche, benchmarks, client_scores: clientScore });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/competitor-intelligence/run', requireAdminAuth, async (req, res) => {
    try {
        const { client_id } = req.body || {};
        // Queue job
        await dbRun(`INSERT INTO ai_learning_jobs (client_id, status, triggered_by, current_step, created_at)
                     VALUES (?, 'pending', 'manual', 'competitor_scan', datetime('now'))`, [client_id || 'all']);
        res.json({ ok: true, message: 'Competitor intelligence scan dijadwalkan' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Memory write (admin only) ─────────────────────────────────────────
// Writes a single file under <WORKSPACE>/memory/clients/<client_id>/.
// Used by the Market Research admin page ("Edit Profile" button).
const fsp = require('fs/promises');
const memPath = require('path');
const ALLOWED_MEMORY_FILES = new Set(['profile.md', 'business_context.md', 'goals.md']);
app.post('/api/admin/memory/save', requireAdminAuth, async (req, res) => {
    try {
        const { client_id, filename, content } = req.body || {};
        if (!client_id || !filename || typeof content !== 'string') {
            return res.status(400).json({ ok: false, error: 'client_id, filename, content required' });
        }
        if (!ALLOWED_MEMORY_FILES.has(filename)) {
            return res.status(400).json({ ok: false, error: 'filename not allowed' });
        }
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(client_id)) {
            return res.status(400).json({ ok: false, error: 'invalid client_id' });
        }
        const dir = memPath.join(WORKSPACE, 'memory', 'clients', client_id);
        await fsp.mkdir(dir, { recursive: true });
        const filepath = memPath.join(dir, filename);
        await fsp.writeFile(filepath, content, 'utf-8');
        console.log(`[memory-save] wrote ${filepath} (${content.length} bytes)`);
        res.json({ ok: true, path: filepath, bytes: content.length });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── Supervision ───────────────────────────────────────────────────────
app.get('/api/admin/supervision', requireAdminAuth, async (req, res) => {
    try {
        const [logs, workers, credChecks, divScores] = await Promise.all([
            dbAll(`SELECT * FROM supervision_log ORDER BY created_at DESC LIMIT 30`),
            dbAll(`SELECT * FROM worker_status ORDER BY last_run DESC`).catch(()=>[]),
            dbAll(`SELECT * FROM credential_status ORDER BY updated_at DESC`).catch(()=>[]),
            dbAll(`SELECT * FROM division_scores ORDER BY created_at DESC LIMIT 1`),
        ]);
        const workerHealth = workers.filter(w => w.status === 'ok' || w.status === 'running').length;
        const health_score = workers.length ? Math.round((workerHealth / workers.length) * 100) : 70;

        res.json({
            health_score,
            health_notes: [
                `${workerHealth}/${workers.length} workers aktif`,
                `${credChecks.filter(c=>c.status==='active').length} kredensial aktif`,
                `${logs.filter(l=>l.status==='error').length} error dalam 30 log terakhir`,
            ],
            workers: workers.map(w => ({ name: w.worker_name||w.name, status: w.status, last_run: w.last_run })),
            credentials: credChecks.map(c => ({ platform: c.platform, status: c.status, client_name: c.client_id, updated_at: c.updated_at })),
            execution_health: {
                total_runs: logs.length,
                errors: logs.filter(l=>l.status==='error').length,
                auto_fixed: logs.filter(l=>l.auto_fixed).length,
            },
            recent_logs: logs.slice(0, 20).map(l => ({
                level: l.status === 'error' ? 'error' : 'info',
                message: `[${l.check_type}] ${l.detail || l.layer}`,
                created_at: l.created_at
            })),
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Queue tabs (brain / human / worker) ───────────────────────────────
app.get('/api/admin/queues/stats', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(`SELECT queue_type, division, approval_status, COUNT(*) as count
                                  FROM strategy_action_queue
                                  WHERE approval_status='pending'
                                  GROUP BY queue_type, division`);
        const summary = await dbGet(
            `SELECT
                SUM(CASE WHEN approval_status='pending' AND created_at < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale_24h,
                SUM(CASE WHEN approval_status='pending' AND created_at < datetime('now','-72 hours') THEN 1 ELSE 0 END) AS stale_72h,
                SUM(CASE WHEN status='done' AND last_run_at > datetime('now','-24 hours') THEN 1 ELSE 0 END) AS completed_24h
             FROM strategy_action_queue
             WHERE status NOT IN ('rejected')`
        ).catch(() => null);
        const stats = { brain: 0, human: 0, worker: 0 };
        rows.forEach(r => { stats[r.queue_type] = (stats[r.queue_type]||0) + r.count; });
        res.json({
            stats: {
                ...stats,
                stale_24h: Number(summary?.stale_24h || 0),
                stale_72h: Number(summary?.stale_72h || 0),
                completed_24h: Number(summary?.completed_24h || 0),
            },
            raw: rows,
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/queues/:type', requireAdminAuth, async (req, res) => {
    try {
        const type = req.params.type;
        if (!['brain','human','worker'].includes(type)) return res.status(400).json({ error: 'type tidak valid' });
        const { division, status = 'pending', limit = 50 } = req.query;
        let q = `SELECT saq.*, c.nama as client_name
                 FROM strategy_action_queue saq JOIN clients c ON c.client_id=saq.client_id
                 WHERE saq.queue_type=? AND saq.approval_status=?`;
        const params = [type, status];
        if (division) { q += ' AND saq.division=?'; params.push(division); }
        q += ' ORDER BY CASE saq.priority WHEN \'critical\' THEN 0 WHEN \'high\' THEN 1 WHEN \'medium\' THEN 2 ELSE 3 END, saq.created_at DESC LIMIT ?';
        params.push(Number(limit));
        const rows = await dbAll(q, params);

        // Also fetch stats for this queue type
        const statsRow = await dbGet(`SELECT
            SUM(CASE WHEN queue_type=? AND approval_status='pending' THEN 1 ELSE 0 END) AS human,
            SUM(CASE WHEN queue_type='brain' AND approval_status='pending' THEN 1 ELSE 0 END) AS brain,
            SUM(CASE WHEN queue_type='worker' AND approval_status='pending' THEN 1 ELSE 0 END) AS worker,
            SUM(CASE WHEN approval_status='pending' AND created_at < datetime('now','-24 hours') THEN 1 ELSE 0 END) AS stale_24h,
            SUM(CASE WHEN status='done' AND last_run_at > datetime('now','-24 hours') THEN 1 ELSE 0 END) AS completed_24h
         FROM strategy_action_queue`, [type]).catch(() => null);
        const stats = {
            brainCount: Number(statsRow?.brain || 0),
            humanCount: Number(statsRow?.human || 0),
            workerCount: Number(statsRow?.worker || 0),
            stale24h: Number(statsRow?.stale_24h || 0),
            stale72h: 0,
            doneLastDay: Number(statsRow?.completed_24h || 0),
            failedLastDay: 0,
        };

        res.json({ items: rows, total: rows.length, stats, hasMore: rows.length >= Number(limit) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Bulk Queue Action ──────────────────────────────────────────────────────────
app.post('/api/admin/queues/bulk', requireAdminAuth, async (req, res) => {
    try {
        const { action, itemIds, reason } = req.body || {};
        if (!itemIds || !Array.isArray(itemIds) || itemIds.length === 0) {
            return res.status(400).json({ error: 'itemIds array required' });
        }
        const placeholders = itemIds.map(() => '?').join(',');
        if (action === 'approve') {
            await dbRun(`UPDATE strategy_action_queue SET approval_status='approved', approved_at=datetime('now'), approval_note=? WHERE id IN (${placeholders})`, [reason||'bulk approved', ...itemIds]);
        } else if (action === 'reject') {
            await dbRun(`UPDATE strategy_action_queue SET approval_status='rejected', approval_note=? WHERE id IN (${placeholders})`, [reason||'bulk rejected', ...itemIds]);
        } else {
            return res.status(400).json({ error: 'action must be approve or reject' });
        }
        res.json({ ok: true, count: itemIds.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/queues/:id/approve', requireAdminAuth, async (req, res) => {
    try {
        const { note, decision } = req.body || {};
        await dbRun(`UPDATE strategy_action_queue SET approval_status='approved', approved_at=datetime('now'), approval_note=? WHERE id=?`,
            [note||decision||'approved', req.params.id]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/queues/reject/:id', requireAdminAuth, async (req, res) => {
    try {
        const { reason, decision } = req.body || {};
        await dbRun(`UPDATE strategy_action_queue SET approval_status='rejected', approval_note=? WHERE id=?`,
            [reason||decision||'', req.params.id]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Alerts (mark read) ────────────────────────────────────────────────
app.post('/api/admin/alerts/:id/read', requireAdminAuth, async (req, res) => {
    try {
        // Try cns_alerts first, then competitive_alerts
        await dbRun(`UPDATE cns_alerts SET resolved_at=datetime('now') WHERE alert_id=?`, [req.params.id]).catch(()=>{});
        await dbRun(`UPDATE competitive_alerts SET is_read=1 WHERE id=?`, [req.params.id]).catch(()=>{});
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/alerts/mark-all-read', requireAdminAuth, async (_req, res) => {
    try {
        await Promise.all([
            dbRun(`UPDATE cns_alerts SET resolved_at=datetime('now') WHERE resolved_at IS NULL`).catch(()=>{}),
            dbRun(`UPDATE competitive_alerts SET is_read=1 WHERE is_read=0`).catch(()=>{}),
        ]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Extended alerts list (merges cns_alerts + competitive_alerts)
app.get('/api/admin/alerts', requireAdminAuth, async (req, res) => {
    try {
        const [cns, comp] = await Promise.all([
            dbAll(`SELECT alert_id as id, worker_name as source, level as severity,
                          message as title, NULL as details, created_at,
                          CASE WHEN resolved_at IS NOT NULL THEN 1 ELSE 0 END as read
                   FROM cns_alerts ORDER BY created_at DESC LIMIT 30`).catch(()=>[]),
            dbAll(`SELECT ca.id, ca.competitor_domain as source, ca.severity,
                          ca.title, ca.detail as details, ca.created_at,
                          ca.is_read as read, c.nama as client_name
                   FROM competitive_alerts ca JOIN clients c ON c.client_id=ca.client_id
                   ORDER BY ca.created_at DESC LIMIT 30`).catch(()=>[]),
        ]);
        const all = [...cns, ...comp].sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
        res.json({ alerts: all });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── LP Audit Loop/Pipeline endpoints ─────────────────────────────────
app.get('/api/admin/lp-audit/loop', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        if (!clientId) return res.status(400).json({ error: 'clientId diperlukan' });
        // Join lp audit snapshots with strategy_action_queue
        const rows = await dbAll(`
            SELECT saq.id, saq.recommendation as strategy_title, saq.status as step,
                   saq.approval_status, saq.metric_value_before as result_bounce_before,
                   saq.metric_value_after as result_bounce_after, saq.metric_delta as result_conv_delta,
                   saq.created_at,
                   lp.landing_page as page_url, lp.diagnosis
            FROM strategy_action_queue saq
            LEFT JOIN lp_audit_snapshots lp ON lp.client_id=saq.client_id
            WHERE saq.client_id=? AND saq.action_area IN ('lp','landing_page','analytics','lp_audit')
            ORDER BY saq.created_at DESC LIMIT 20`, [clientId]);
        // Remap step from approval_status
        const mapped = rows.map(r => ({
            ...r,
            step: r.approval_status === 'approved' ? (r.step === 'done' ? 'done' : 'approved')
                    : r.approval_status === 'pending' ? 'created' : 'executing'
        }));
        res.json({ items: mapped });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/lp-audit/pipeline', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const whereClause = clientId ? 'WHERE lp.client_id=?' : '';
        const params = clientId ? [clientId] : [];
        const rows = await dbAll(`
            SELECT lp.landing_page as page_url, lp.severity, lp.diagnosis,
                   lp.bounce_rate as bounce_before,
                   saq.metric_value_after as bounce_after,
                   saq.recommendation as strategy_title,
                   CASE WHEN saq.id IS NULL THEN 'audit'
                        WHEN saq.status='done' THEN 'done'
                        WHEN saq.approval_status='approved' THEN 'executing'
                        WHEN saq.approval_status='pending' THEN 'created'
                        ELSE 'audit' END as stage
            FROM lp_audit_snapshots lp
            LEFT JOIN strategy_action_queue saq ON saq.client_id=lp.client_id
                AND saq.action_area IN ('lp','landing_page','analytics','lp_audit')
            ${whereClause}
            ORDER BY lp.audit_date DESC LIMIT 30`, params);
        res.json({ items: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/lp-audit/push-to-strategy', requireAdminAuth, validateBody(schemas.lpAuditPush), async (req, res) => {
    try {
        const { client_id, page_url, diagnosis, bounce_rate, severity } = req.body || {};
        if (!client_id || !page_url) return res.status(400).json({ error: 'client_id & page_url wajib' });
        const snap = await dbGet(`SELECT id FROM client_strategy_snapshots WHERE client_id=? ORDER BY id DESC LIMIT 1`, [client_id]).catch(()=>null);
        const rec = `Perbaiki LP: ${page_url}. Bounce rate ${bounce_rate||'?'}%. Diagnosis: ${diagnosis||'–'}`;
        await dbRun(`INSERT INTO strategy_action_queue
            (snapshot_id, client_id, report_type, action_area, priority, recommendation,
             expected_outcome, division, approval_status, queue_type, metric_value_before)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            [snap?.id||0, client_id, 'lp_audit', 'lp_audit', severity==='CRITICAL'?'high':'medium',
             rec, 'Bounce rate turun, konversi naik', 'analytics', 'pending', 'human', bounce_rate||0]);
        res.json({ ok: true, message: 'Strategi LP dibuat dan masuk antrian persetujuan' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/lp-audit/ai-analysis', requireAdminAuth, validateBody(schemas.lpAuditAI), async (req, res) => {
    try {
        const { client_id } = req.body || {};
        await dbRun(`INSERT INTO ai_learning_jobs (client_id, status, triggered_by, current_step, created_at)
                     VALUES (?, 'pending', 'manual', 'lp_analysis', datetime('now'))`, [client_id||'all']);
        res.json({ ok: true, message: 'AI LP analysis dijadwalkan' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Credentials test-all ──────────────────────────────────────────────
app.post('/api/admin/credentials/test-all', requireAdminAuth, async (_req, res) => {
    try {
        const allCreds = await dbAll(`SELECT * FROM client_credentials WHERE is_active=1`).catch(()=>[]);
        // Just return count; actual testing is async
        res.json({ ok: true, tested: allCreds.length, message: 'Test credential dijadwalkan' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Insights list ─────────────────────────────────────────────────────
app.get('/api/admin/insights', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, limit = 30 } = req.query;
        const where = clientId ? 'WHERE client_id=?' : '';
        const params = clientId ? [clientId, Number(limit)] : [Number(limit)];
        const rows = await dbAll(`SELECT * FROM client_deep_insights ${where} ORDER BY updated_at DESC LIMIT ?`, params).catch(()=>[]);
        res.json({ insights: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Supervision: circuit breaker reset ──────────────────────────────────────
app.post('/api/admin/supervision/reset/:worker', requireAdminAuth, validateBody(schemas.supervisionReset), async (req, res) => {
    try {
        const workerName = String(req.params.worker || '').trim();
        if (!workerName) return res.status(400).json({ error: 'worker name diperlukan' });
        await dbRun(
            `UPDATE worker_status SET consecutive_failures=0, status='unknown', error_message=NULL, updated_at=CURRENT_TIMESTAMP WHERE worker_name=?`,
            [workerName]
        );
        res.json({ ok: true, message: `Circuit breaker ${workerName} direset` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Outbound Pipeline API ──────────────────────────────────────────────────

// GET /api/admin/outbound/dashboard — pipeline summary (supports ?client_id= filter)
app.get('/api/admin/outbound/dashboard', requireAdminAuth, async (req, res) => {
    try {
        const clientId = req.query.client_id || null;
        const cWhere = clientId ? 'WHERE client_id = ?' : '';
        const cParam = clientId ? [clientId] : [];
        const hot      = (await dbGet(`SELECT COUNT(*) AS c FROM prospect_database ${cWhere ? cWhere + ' AND score_hot=1' : 'WHERE score_hot=1'}`, cParam))?.c || 0;
        const warm     = (await dbGet(`SELECT COUNT(*) AS c FROM prospect_database ${cWhere ? cWhere + ' AND score_warm=1' : 'WHERE score_warm=1'}`, cParam))?.c || 0;
        const cold     = (await dbGet(`SELECT COUNT(*) AS c FROM prospect_database ${cWhere ? cWhere + ' AND score_cold=1 AND score_hot=0 AND score_warm=0' : 'WHERE score_cold=1 AND score_hot=0 AND score_warm=0'}`, cParam))?.c || 0;
        const total    = (await dbGet(`SELECT COUNT(*) AS c FROM prospect_database ${cWhere}`, cParam))?.c || 0;
        const unscored = (await dbGet(`SELECT COUNT(*) AS c FROM prospect_database ${cWhere ? cWhere + ' AND last_scored_at IS NULL' : 'WHERE last_scored_at IS NULL'}`, cParam))?.c || 0;
        const todayStr = new Date().toISOString().slice(0, 10);
        const analyticsWhere = clientId ? 'WHERE report_date=? AND client_id=?' : 'WHERE report_date=?';
        const analyticsParams = clientId ? [todayStr, clientId] : [todayStr];
        const analytics = await dbGet(`SELECT * FROM outbound_daily_analytics ${analyticsWhere} ORDER BY created_at DESC LIMIT 1`, analyticsParams) || {};
        const analyticsNorm = {
            date: analytics.report_date,
            maps_scraped: analytics.prospects_scraped,
            websites_enriched: analytics.prospects_enriched,
            prospects_scored: analytics.prospects_scored,
            emails_sent: analytics.emails_sent,
            emails_opened: analytics.emails_opened,
            emails_replied: analytics.emails_clicked,
        };
        const emailWhere = clientId ? 'WHERE se.client_id = ?' : '';
        const emailParam = clientId ? [clientId] : [];
        const recentEmails = await dbAll(
            `SELECT se.id, se.client_id, se.prospect_id, se.subject, se.sent_at, se.opened, se.replied, se.bounced, p.business_name, p.email AS to_email
             FROM sent_emails se LEFT JOIN prospect_database p ON se.prospect_id=p.id
             ${emailWhere} ORDER BY se.sent_at DESC LIMIT 5`, emailParam
        ) || [];
        const recentEmailsNorm = recentEmails.map(e => ({
            ...e,
            to_email: e.to_email || '–',
            status: e.bounced ? 'bounced' : e.replied ? 'replied' : e.opened ? 'opened' : 'sent',
        }));
        const recentProspects = await dbAll(
            `SELECT id, client_id, business_name, email, phone, website, source, score_hot, score_warm, score_cold, last_scored_at FROM prospect_database ${cWhere} ORDER BY created_at DESC LIMIT 8`, cParam
        ) || [];
        res.json({ ok: true, prospects: { hot, warm, cold, total, unscored }, analytics: analyticsNorm, recentEmails: recentEmailsNorm, recentProspects });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/outbound/prospects?score=hot|warm|cold|all&client_id=&search=&page=&limit=
app.get('/api/admin/outbound/prospects', requireAdminAuth, async (req, res) => {
    try {
        const { client_id, score, search, page = 1, limit = 50 } = req.query;
        const offset = (Number(page) - 1) * Number(limit);
        const conds = [];
        const params = [];
        if (client_id) { conds.push('p.client_id = ?'); params.push(client_id); }
        if (score === 'hot') { conds.push('p.score_hot = 1'); }
        else if (score === 'warm') { conds.push('p.score_warm = 1 AND (p.score_hot = 0 OR p.score_hot IS NULL)'); }
        else if (score === 'cold') { conds.push('p.score_cold = 1 AND (p.score_hot = 0 OR p.score_hot IS NULL) AND (p.score_warm = 0 OR p.score_warm IS NULL)'); }
        if (search) { conds.push('(p.business_name LIKE ? OR p.email LIKE ? OR p.location LIKE ?)'); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
        const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const rows = await dbAll(`
            SELECT p.id, p.client_id, c.nama AS client_name, p.business_name, p.location,
                   p.contact_name, p.phone, p.email, p.website,
                   p.instagram_handle, p.tiktok_handle, p.linkedin_url,
                   p.score_hot, p.score_warm, p.score_cold,
                   p.source, p.last_scored_at, p.created_at, p.updated_at
            FROM prospect_database p
            LEFT JOIN clients c ON c.client_id = p.client_id
            ${where}
            ORDER BY p.score_hot DESC, p.score_warm DESC, p.created_at DESC
            LIMIT ? OFFSET ?`, [...params, Number(limit), offset]);
        const total = (await dbAll(`SELECT COUNT(*) AS n FROM prospect_database p ${where}`, params))[0]?.n || 0;
        res.json({ ok: true, rows, total, page: Number(page), limit: Number(limit) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/outbound/emails?limit=20&client_id=
app.get('/api/admin/outbound/emails', requireAdminAuth, async (req, res) => {
    try {
        const { client_id } = req.query;
        const limit = Math.min(Number(req.query.limit) || 20, 100);
        const where = client_id ? 'WHERE se.client_id = ?' : '';
        const params = client_id ? [client_id, limit] : [limit];
        const rows = await dbAll(
            `SELECT se.id, se.client_id, se.subject, se.sent_at, se.opened, se.replied, se.bounced,
                    p.business_name, p.email AS to_email
             FROM sent_emails se LEFT JOIN prospect_database p ON se.prospect_id=p.id
             ${where} ORDER BY se.sent_at DESC LIMIT ?`,
            params
        );
        const rowsNorm = (rows || []).map(e => ({
            ...e,
            to_email: e.to_email || '–',
            status: e.bounced ? 'bounced' : e.replied ? 'replied' : e.opened ? 'opened' : 'sent',
        }));
        res.json({ ok: true, emails: rowsNorm });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/outbound/pipeline/run — trigger a specific step or full pipeline
app.post('/api/admin/outbound/pipeline/run', requireAdminAuth, validateBody(schemas.outboundPipeline), async (req, res) => {
    try {
        const { step, client_id, clientId, dryRun } = req.body || {};
        const resolvedClientId = client_id || clientId || null;
        const STEP_MAP = {
            orchestrator: 'scripts/outbound/orchestrator.js',
            research:     'scripts/outbound/prospect-research.js',
            maps_scrape:  'scripts/outbound/google-maps-scraper.js',
            web_enrich:   'scripts/outbound/website-contact-extractor.js',
            social:       'scripts/outbound/social-handle-extract.js',
            score:        'scripts/outbound/prospect-score.js',
            email_send:   'scripts/outbound/email-sender-with-pdf.js',
            report:       'scripts/outbound/daily-report.js',
        };
        const scriptPath = STEP_MAP[step] || STEP_MAP['orchestrator'];
        const args = [resolvedClientId ? `--client-id=${resolvedClientId}` : '--all-clients', dryRun ? '--dry-run' : ''].filter(Boolean).join(' ');
        const cmd = `cd ${WORKSPACE} && node ${scriptPath} ${args} > /tmp/outbound-${step||'orchestrator'}.log 2>&1 &`;
        await runCommand(cmd, 5000).catch(() => {});
        res.json({ ok: true, message: `Step '${step || 'orchestrator'}' dijalankan di background.`, logFile: `/tmp/outbound-${step||'orchestrator'}.log` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/outbound/log?step=score — tail log file
app.get('/api/admin/outbound/log', requireAdminAuth, async (req, res) => {
    try {
        const step = String(req.query.step || 'orchestrator').replace(/[^a-z_\-]/g, '');
        const logFile = `/tmp/outbound-${step}.log`;
        const { execSync } = require('child_process');
        const lines = execSync(`tail -80 ${logFile} 2>/dev/null || echo "(log kosong)"`, { encoding: 'utf8' });
        res.json({ ok: true, step, lines });
    } catch (e) { res.json({ ok: true, step: req.query.step, lines: '(belum ada log)' }); }
});

// ─── Outbound: Client Activation ─────────────────────────────────────────────

// GET /api/admin/outbound/clients — list all clients with outbound status
app.get('/api/admin/outbound/clients', requireAdminAuth, async (req, res) => {
    try {
        const clients = await dbAll(`
            SELECT c.client_id, c.nama, c.layanan, c.status AS client_status,
                   COALESCE(s.outbound_enabled, 0) AS outbound_enabled,
                   s.sender_name, s.sender_email, s.smtp_host, s.smtp_port, s.smtp_security,
                   s.daily_email_limit, s.daily_dm_limit, s.worker_mode,
                   s.email_cooldown_hours, s.dm_cooldown_hours, s.layanan_outbound,
                   (SELECT COUNT(*) FROM outbound_campaigns oc WHERE oc.client_id = c.client_id AND oc.status = 'active') AS active_campaigns,
                   (SELECT COUNT(*) FROM prospect_database pd WHERE pd.client_id = c.client_id) AS total_prospects
            FROM clients c
            LEFT JOIN outbound_settings s ON s.client_id = c.client_id
            WHERE c.status = 'active'
            ORDER BY c.nama
        `);
        res.json({ ok: true, clients });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/outbound/clients/:clientId/activate — enable outbound for client
app.post('/api/admin/outbound/clients/:clientId/activate', requireAdminAuth, express.json(), async (req, res) => {
    try {
        const { clientId } = req.params;
        const { sender_name, sender_email, smtp_host, smtp_port, smtp_security,
                daily_email_limit, daily_dm_limit, worker_mode, layanan_outbound } = req.body || {};
        // Validate clientId
        const client = await dbGet(`SELECT client_id, nama FROM clients WHERE client_id = ?`, [clientId]);
        if (!client) return res.status(404).json({ error: 'Client tidak ditemukan' });
        const layananJson = Array.isArray(layanan_outbound) && layanan_outbound.length > 0
            ? JSON.stringify(layanan_outbound) : null;
        await dbRun(`
            INSERT INTO outbound_settings
                (client_id, outbound_enabled, sender_name, sender_email, smtp_host, smtp_port,
                 smtp_security, daily_email_limit, daily_dm_limit, worker_mode, layanan_outbound, updated_at)
            VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(client_id) DO UPDATE SET
                outbound_enabled = 1,
                sender_name = COALESCE(excluded.sender_name, outbound_settings.sender_name),
                sender_email = COALESCE(excluded.sender_email, outbound_settings.sender_email),
                smtp_host = COALESCE(excluded.smtp_host, outbound_settings.smtp_host),
                smtp_port = COALESCE(excluded.smtp_port, outbound_settings.smtp_port),
                smtp_security = COALESCE(excluded.smtp_security, outbound_settings.smtp_security),
                daily_email_limit = COALESCE(excluded.daily_email_limit, outbound_settings.daily_email_limit),
                daily_dm_limit = COALESCE(excluded.daily_dm_limit, outbound_settings.daily_dm_limit),
                worker_mode = COALESCE(excluded.worker_mode, outbound_settings.worker_mode),
                layanan_outbound = COALESCE(excluded.layanan_outbound, outbound_settings.layanan_outbound),
                updated_at = CURRENT_TIMESTAMP
        `, [clientId, sender_name||null, sender_email||null, smtp_host||null,
            smtp_port||587, smtp_security||'starttls',
            daily_email_limit||50, daily_dm_limit||20, worker_mode||'auto', layananJson]);
        res.json({ ok: true, message: `Outbound diaktifkan untuk ${client.nama}` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/outbound/clients/:clientId/deactivate — disable outbound
app.post('/api/admin/outbound/clients/:clientId/deactivate', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.params;
        await dbRun(`UPDATE outbound_settings SET outbound_enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE client_id = ?`, [clientId]);
        res.json({ ok: true, message: 'Outbound dinonaktifkan' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Outbound: Campaign Management ───────────────────────────────────────────

// GET /api/admin/outbound/campaigns — list campaigns with target counts
app.get('/api/admin/outbound/campaigns', requireAdminAuth, async (req, res) => {
    try {
        const filterClientId = req.query.client_id || req.query.clientId || null;
        const campaigns = await dbAll(`
            SELECT oc.id, oc.client_id, c.nama AS client_name,
                   oc.campaign_name, oc.offer, oc.target_segment, oc.message_angle,
                   oc.channels_json, oc.worker_mode, oc.approval_status, oc.status,
                   oc.start_date, oc.end_date, oc.notes, oc.created_at,
                   (SELECT COUNT(*) FROM outbound_campaign_targets t WHERE t.campaign_id = oc.id) AS total_targets,
                   (SELECT COUNT(*) FROM outbound_campaign_targets t WHERE t.campaign_id = oc.id AND t.state='sent') AS sent_count,
                   (SELECT COUNT(*) FROM outbound_campaign_targets t WHERE t.campaign_id = oc.id AND t.state='replied') AS replied_count,
                   (SELECT COUNT(*) FROM outbound_campaign_targets t WHERE t.campaign_id = oc.id AND t.state='converted') AS converted_count
            FROM outbound_campaigns oc
            JOIN clients c ON c.client_id = oc.client_id
            ${filterClientId ? 'WHERE oc.client_id = ?' : ''}
            ORDER BY oc.created_at DESC
        `, filterClientId ? [filterClientId] : []);
        res.json({ ok: true, campaigns });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/outbound/campaigns — create new campaign
app.post('/api/admin/outbound/campaigns', requireAdminAuth, validateBody(schemas.outboundCampaign), async (req, res) => {
    try {
        const {
            client_id, campaign_name, offer, target_segment, message_angle,
            channels, worker_mode, start_date, end_date, notes
        } = req.body || {};
        if (!client_id || !campaign_name) return res.status(400).json({ error: 'client_id dan campaign_name wajib diisi' });
        const client = await dbGet(`SELECT client_id FROM clients WHERE client_id = ?`, [client_id]);
        if (!client) return res.status(404).json({ error: 'Client tidak ditemukan' });
        const id = `outbound_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
        const channels_json = JSON.stringify(Array.isArray(channels) ? channels : ['email']);
        await dbRun(`
            INSERT INTO outbound_campaigns
                (id, client_id, campaign_name, offer, target_segment, message_angle,
                 channels_json, worker_mode, approval_status, status, start_date, end_date, notes, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'active', ?, ?, ?, 'admin')
        `, [id, client_id, campaign_name, offer||null, target_segment||null,
            message_angle||null, channels_json, worker_mode||'auto',
            start_date||null, end_date||null, notes||null]);
        // Auto-enroll all existing HOT/WARM prospects of this client into the campaign
        const enrolled = await dbRun(`
            INSERT OR IGNORE INTO outbound_campaign_targets
                (campaign_id, target_type, target_ref_id, platform, priority, state)
            SELECT ?, 'prospect', pd.id, 'email', 
                   CASE WHEN pd.score_hot = 1 THEN 90 WHEN pd.score_warm = 1 THEN 60 ELSE 30 END,
                   'not_contacted'
            FROM prospect_database pd
            WHERE pd.client_id = ?
              AND pd.email IS NOT NULL AND pd.email <> ''
              AND (pd.score_hot = 1 OR pd.score_warm = 1)
        `, [id, client_id]);
        res.json({ ok: true, campaign_id: id, message: `Kampanye dibuat dan ${enrolled.changes || 0} prospek di-enroll otomatis.` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/admin/outbound/campaigns/:id/status — change campaign status
app.patch('/api/admin/outbound/campaigns/:id/status', requireAdminAuth, validateBody(schemas.outboundCampaignStatus), async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body || {};
        const allowed = ['draft','active','paused','completed','archived'];
        if (!allowed.includes(status)) return res.status(400).json({ error: 'Status tidak valid' });
        const result = await dbRun(`UPDATE outbound_campaigns SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [status, id]);
        if (!result.changes) return res.status(404).json({ error: 'Kampanye tidak ditemukan' });
        res.json({ ok: true, message: `Status kampanye diubah ke ${status}` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Outbound: DNC Management ────────────────────────────────────────────────

// GET /api/admin/outbound/dnc — list DNC entries for a client
app.get('/api/admin/outbound/dnc', requireAdminAuth, async (req, res) => {
    try {
        const { client_id, search, page = 1, limit = 50 } = req.query;
        const offset = (Number(page) - 1) * Number(limit);
        let where = 'WHERE d.is_active = 1';
        const params = [];
        if (client_id) { where += ' AND d.client_id = ?'; params.push(client_id); }
        if (search) { where += ' AND (d.contact_key LIKE ? OR d.reason LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
        const rows = await dbAll(`
            SELECT d.id, d.client_id, c.nama AS client_name, d.channel, d.contact_key,
                   d.source, d.reason, d.created_at
            FROM outbound_do_not_contact d
            LEFT JOIN clients c ON c.client_id = d.client_id
            ${where}
            ORDER BY d.created_at DESC
            LIMIT ? OFFSET ?`, [...params, Number(limit), offset]);
        const total = (await dbAll(`SELECT COUNT(*) AS n FROM outbound_do_not_contact d ${where}`, params))[0]?.n || 0;
        res.json({ ok: true, rows, total, page: Number(page), limit: Number(limit) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/outbound/dnc — add DNC entry
app.post('/api/admin/outbound/dnc', requireAdminAuth, validateBody(schemas.outboundDNC), async (req, res) => {
    try {
        const { client_id, contact_key, channel = 'all', reason = '' } = req.body || {};
        if (!client_id || !contact_key) return res.status(400).json({ error: 'client_id dan contact_key wajib' });
        const key = contact_key.trim().toLowerCase();
        await dbRun(`
            INSERT INTO outbound_do_not_contact (client_id, channel, contact_key, source, reason, is_active)
            VALUES (?, ?, ?, 'manual', ?, 1)
            ON CONFLICT(client_id, channel, contact_key) DO UPDATE SET
                is_active = 1, reason = excluded.reason, updated_at = CURRENT_TIMESTAMP`,
            [client_id, channel, key, reason]);
        res.json({ ok: true, message: 'Ditambahkan ke DNC' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/outbound/dnc/:id — remove DNC entry (soft delete)
app.delete('/api/admin/outbound/dnc/:id', requireAdminAuth, async (req, res) => {
    try {
        const result = await dbRun(`UPDATE outbound_do_not_contact SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [req.params.id]);
        if (!result.changes) return res.status(404).json({ error: 'DNC entry tidak ditemukan' });
        res.json({ ok: true, message: 'Dihapus dari DNC' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Outbound: Email Preview ──────────────────────────────────────────────────

// GET /api/admin/outbound/email-preview — render template with prospect sample data
app.get('/api/admin/outbound/email-preview', requireAdminAuth, async (req, res) => {
    try {
        const { template_id, prospect_id } = req.query;
        if (!template_id) return res.status(400).json({ error: 'template_id wajib' });
        const tpl = await dbAll(`SELECT * FROM email_templates WHERE id = ? AND is_active = 1`, [template_id]);
        if (!tpl.length) return res.status(404).json({ error: 'Template tidak ditemukan' });
        const t = tpl[0];

        // Use prospect sample or dummy data
        let prospect = { business_name: 'Contoh Bisnis Anda', contact_name: 'Bapak/Ibu', email: 'prospek@email.com', address: 'Bandung, Jawa Barat' };
        if (prospect_id) {
            const rows = await dbAll(`SELECT * FROM prospect_database WHERE id = ?`, [prospect_id]);
            if (rows.length) prospect = rows[0];
        }

        const replace = (s) => (s || '')
            .replace(/\{\{contact_name\}\}/gi, prospect.contact_name || prospect.business_name || 'Bapak/Ibu')
            .replace(/\{\{company\}\}/gi, prospect.business_name || 'Bisnis Anda')
            .replace(/\{\{business_name\}\}/gi, prospect.business_name || 'Bisnis Anda')
            .replace(/\{\{address\}\}/gi, prospect.address || '')
            .replace(/\{\{offer\}\}/gi, t.cta_text || 'Penawaran Kami')
            .replace(/\{\{cta_link\}\}/gi, t.cta_url || '#')
            .replace(/\{\{cta_text\}\}/gi, t.cta_text || 'Lihat Penawaran');

        res.json({
            ok: true,
            template_name: t.template_name,
            subject: replace(t.subject_template),
            body_html: replace(t.body_template),
            prospect_used: prospect.business_name || '(sample)',
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/outbound/templates — list email templates
app.get('/api/admin/outbound/templates', requireAdminAuth, async (req, res) => {
    try {
        const { client_id } = req.query;
        let where = 'WHERE is_active = 1';
        const params = [];
        if (client_id) { where += ' AND client_id = ?'; params.push(client_id); }
        const rows = await dbAll(`SELECT id, template_name, subject_template, style_variant, client_id FROM email_templates ${where} ORDER BY template_name`, params);
        res.json({ ok: true, rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Outbound: PDF Offer Letter Upload ───────────────────────────────────────

const OFFER_PDF_DIR = path.join(WORKSPACE, 'uploads', 'offer-letters');
(() => { try { fs.mkdirSync(OFFER_PDF_DIR, { recursive: true }); } catch(_){} })();

const pdfStorage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, OFFER_PDF_DIR),
    filename: (_req, file, cb) => {
        const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
        cb(null, `${Date.now()}_${safe}`);
    }
});
const pdfUpload = multer({
    storage: pdfStorage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    fileFilter: (_req, file, cb) => {
        if (file.mimetype === 'application/pdf') cb(null, true);
        else cb(new Error('Hanya file PDF yang diizinkan'));
    }
});

// POST /api/admin/outbound/upload-pdf
app.post('/api/admin/outbound/upload-pdf', requireAdminAuth, pdfUpload.single('pdf'), (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'File PDF diperlukan' });
        const url = `/api/admin/outbound/offer-pdf/${req.file.filename}`;
        res.json({ ok: true, filename: req.file.filename, url, size: req.file.size });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/outbound/offer-pdf/:filename — serve uploaded PDF
app.get('/api/admin/outbound/offer-pdf/:filename', requireAdminAuth, (req, res) => {
    const safe = path.basename(req.params.filename);
    const filepath = path.join(OFFER_PDF_DIR, safe);
    if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'File tidak ditemukan' });
    res.sendFile(filepath);
});

// GET /api/admin/outbound/offer-pdfs — list uploaded PDFs
app.get('/api/admin/outbound/offer-pdfs', requireAdminAuth, (req, res) => {
    try {
        const files = fs.readdirSync(OFFER_PDF_DIR)
            .filter(f => f.endsWith('.pdf'))
            .map(f => {
                const stat = fs.statSync(path.join(OFFER_PDF_DIR, f));
                return { filename: f, url: `/api/admin/outbound/offer-pdf/${f}`, size: stat.size, created_at: stat.birthtime };
            })
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        res.json({ ok: true, files });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/outbound/offer-pdf/:filename — delete uploaded PDF
app.delete('/api/admin/outbound/offer-pdf/:filename', requireAdminAuth, (req, res) => {
    try {
        const safe = path.basename(req.params.filename);
        const filepath = path.join(OFFER_PDF_DIR, safe);
        if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'File tidak ditemukan' });
        fs.unlinkSync(filepath);
        res.json({ ok: true, message: 'File dihapus' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/outbound/schedules — get outbound cron schedules
app.get('/api/admin/outbound/schedules', requireAdminAuth, async (req, res) => {
    try {
        const OUTBOUND_IDS = [10, 11, 12, 13, 14, 15, 16, 17];
        const state = readAdminCronState();
        const jobs = ADMIN_CRON_JOBS.filter(j => OUTBOUND_IDS.includes(j.id)).map(j => ({
            id: j.id, name: j.name, script: j.script,
            schedule: (state[j.name] && state[j.name].schedule) || j.schedule,
            enabled: state[j.name] ? state[j.name].enabled !== false : true,
            last_run: state[j.name]?.last_run || null,
        }));
        res.json({ ok: true, jobs });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/admin/outbound/schedules/:id — update schedule or enabled state
app.patch('/api/admin/outbound/schedules/:id', requireAdminAuth, express.json(), async (req, res) => {
    try {
        const jobId = Number(req.params.id);
        const job = ADMIN_CRON_JOBS.find(j => j.id === jobId);
        if (!job) return res.status(404).json({ error: 'Cron job tidak ditemukan' });
        const { schedule, enabled } = req.body || {};
        const state = readAdminCronState();
        if (!state[job.name]) state[job.name] = {};
        if (schedule !== undefined) {
            // Basic cron expression validation (5 fields)
            const parts = String(schedule).trim().split(/\s+/);
            if (parts.length !== 5) return res.status(400).json({ error: 'Format cron harus 5 field (menit jam hari bulan minggu)' });
            state[job.name].schedule = schedule.trim();
        }
        if (enabled !== undefined) state[job.name].enabled = Boolean(enabled);
        writeAdminCronState(state);
        res.json({ ok: true, message: `Jadwal ${job.name} diperbarui` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Missing API Endpoints (vanilla JS parity) ──────────────────────────────────

// Notifications - count by level
app.get('/api/admin/notifications/count-by-level', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`
            SELECT status as level, COUNT(*) as count
            FROM notification_queue
            GROUP BY status
        `).catch(() => []);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Notifications - alert types
app.get('/api/admin/notifications/alert-types', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`
            SELECT event_type as alertType, COUNT(*) as count
            FROM system_events
            WHERE last_seen_at >= datetime('now', '-7 days')
            GROUP BY event_type
            ORDER BY count DESC
        `).catch(() => []);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Notifications - preferences GET
app.get('/api/admin/notification/preferences', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.query.clientId || '').trim() || null;
        const userId = req.user?.id || req.user?.user_id || null;
        let row;
        if (clientId) {
            row = await dbGet(`SELECT * FROM notification_preferences WHERE client_id = ?`, [clientId]);
        } else if (userId) {
            row = await dbGet(`SELECT * FROM notification_preferences WHERE user_id = ?`, [userId]);
        }
        res.json(row || { preferences: {}, clientId, userId });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Notifications - preferences POST
app.post('/api/admin/notification/preferences', requireAdminAuth, async (req, res) => {
    try {
        const clientId = String(req.body?.clientId || '').trim() || null;
        const userId = req.user?.id || req.user?.user_id || null;
        const preferences = req.body?.preferences || {};
        if (!clientId && !userId) {
            return res.status(400).json({ error: 'clientId or user context required' });
        }
        const existing = clientId
            ? await dbGet(`SELECT id FROM notification_preferences WHERE client_id = ?`, [clientId])
            : await dbGet(`SELECT id FROM notification_preferences WHERE user_id = ?`, [userId]);
        if (existing) {
            await dbRun(
                `UPDATE notification_preferences SET preferences = ?, updated_at = datetime('now') WHERE id = ?`,
                [JSON.stringify(preferences), existing.id]
            );
        } else {
            await dbRun(
                `INSERT INTO notification_preferences (client_id, user_id, preferences, created_at, updated_at)
                 VALUES (?, ?, ?, datetime('now'), datetime('now'))`,
                [clientId || null, userId || null, JSON.stringify(preferences)]
            );
        }
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/notification/send-email
app.post('/api/admin/notification/send-email', requireAdminAuth, async (req, res) => {
    try {
        const { to, subject, body, clientId, attachmentUrl } = req.body || {};

        if (!to || !subject) {
            return res.status(400).json({ error: 'to and subject are required' });
        }

        const cfg = {
            host: process.env.SMTP_HOST || 'smtp.hostinger.com',
            port: Number(process.env.SMTP_PORT || 465),
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
        };

        const transporter = nodemailer.createTransport({
            host: cfg.host,
            port: cfg.port,
            secure: true,
            auth: { user: cfg.user, pass: cfg.pass },
        });

        const mailOpts = {
            from: process.env.SMTP_FROM || cfg.user,
            to: String(to).trim(),
            subject: String(subject),
            text: String(body || ''),
            ...(attachmentUrl ? { attachments: [{ path: String(attachmentUrl) }] } : {}),
        };

        const info = await transporter.sendMail(mailOpts);

        await dbRun(
            `INSERT INTO notification_queue (client_name, message, status, created_at, sent_at, dispatched_at, delivered_at)
             VALUES (?, ?, 'sent', datetime('now'), datetime('now'), datetime('now'), datetime('now'))`,
            [clientId || null, `Email to ${to}: ${subject}`]
        );

        res.json({ success: true, messageId: info.messageId, accepted: info.accepted, rejected: info.rejected });
    } catch (e) {
        console.error('[/api/admin/notification/send-email]', e);
        res.status(500).json({ error: `Failed to send email: ${e.message}` });
    }
});

// POST /api/admin/notification/test
app.post('/api/admin/notification/test', requireAdminAuth, async (req, res) => {
    try {
        const testTo = String(req.body?.to || process.env.SMTP_USER || 'agency@beriklan.co.id').trim();
        const testSubject = `OpenClaw Notification Test ${new Date().toISOString()}`;
        const testBody = req.body?.body || 'This is a test notification from OpenClaw Agency OS. If you receive this, the notification system is working correctly.';

        if (!isSmtpReady()) {
            return res.status(503).json({ error: 'SMTP not configured. Check SMTP credentials in .env.smtp' });
        }

        const result = await sendEmail(testTo, testSubject, testBody);

        res.json({
            success: true,
            preview: testBody.slice(0, 200),
            to: testTo,
            messageId: result.messageId || null,
        });
    } catch (e) {
        console.error('[/api/admin/notification/test]', e);
        res.status(500).json({ error: `Test failed: ${e.message}` });
    }
});

// Reports - status
app.get('/api/admin/reports/status', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`
            SELECT client_id, status, COUNT(*) as count,
                   MAX(created_at) as last_generated
            FROM report_cache
            GROUP BY client_id, status
            ORDER BY last_generated DESC
        `).catch(() => []);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Reports - logs
app.get('/api/admin/reports/logs', requireAdminAuth, async (req, res) => {
    try {
        const limit = Number(req.query.limit || 200);
        const rows = await dbAll(`
            SELECT id, client_id, report_type, period_key, status,
                   error_message, created_at, updated_at
            FROM report_cache
            ORDER BY created_at DESC
            LIMIT ?
        `, [limit]).catch(() => []);
        res.json({ logs: rows, count: rows.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Reports - send all
app.post('/api/admin/reports/send-all', requireAdminAuth, async (req, res) => {
    try {
        const { type = 'weekly' } = req.body || {};
        await dbRun(`INSERT INTO briefing_dispatch_queue (client_id, channel, status, created_at)
                     SELECT client_id, 'email', 'pending', datetime('now')
                     FROM clients WHERE status='active'`);
        res.json({ ok: true, message: `Report ${type} dijadwalkan untuk semua klien aktif` });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Reports - send all approved items from approval queue
app.post('/api/admin/reports/approval/send-all', requireAdminAuth, async (req, res) => {
    try {
        const { sendWeeklyReports } = require('./client-report-sender');
        const rows = await dbAll(`SELECT DISTINCT client_id FROM report_approval_queue WHERE status='approved' AND sent_at IS NULL`);
        let sent = 0; let failed = [];
        for (const row of rows) {
            try {
                await sendWeeklyReports(row.client_id);
                await dbRun(`UPDATE report_approval_queue SET sent_at=datetime('now') WHERE client_id=? AND status='approved' AND sent_at IS NULL`, [row.client_id]);
                sent++;
            } catch (e) { failed.push({ client_id: row.client_id, error: e.message }); }
        }
        res.json({ ok: true, sent, failed: failed.length, failed_details: failed });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Reports - send single approved item by queue id
app.post('/api/admin/reports/approval/send/:id', requireAdminAuth, async (req, res) => {
    try {
        const { sendWeeklyReports } = require('./client-report-sender');
        const item = await dbGet(`SELECT * FROM report_approval_queue WHERE id=? AND status='approved' AND sent_at IS NULL`, [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Approved item tidak ditemukan atau sudah dikirim' });
        await sendWeeklyReports(item.client_id);
        await dbRun(`UPDATE report_approval_queue SET sent_at=datetime('now') WHERE id=?`, [item.id]);
        res.json({ ok: true, client_id: item.client_id });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Reports - retry a failed log entry
app.post('/api/admin/reports/logs/:id/retry', requireAdminAuth, async (req, res) => {
    try {
        const { sendWeeklyReports } = require('./client-report-sender');
        const log = await dbGet(`SELECT * FROM client_report_log WHERE id=?`, [req.params.id]);
        if (!log) return res.status(404).json({ error: 'Log tidak ditemukan' });
        await sendWeeklyReports(log.client_id);
        res.json({ ok: true, client_id: log.client_id });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Briefing - history
app.get('/api/admin/briefing/history', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, type = 'all', limit = 50 } = req.query;
        let sql = `SELECT bda.*, c.nama as client_name
                   FROM briefing_dispatch_audit bda
                   LEFT JOIN clients c ON c.client_id=bda.client_id
                   WHERE 1=1`;
        const params = [];
        if (clientId) { sql += ' AND bda.client_id=?'; params.push(clientId); }
        if (type && type !== 'all') { sql += ' AND bda.channel=?'; params.push(type); }
        sql += ' ORDER BY bda.created_at DESC LIMIT ?';
        params.push(Number(limit));
        const rows = await dbAll(sql, params).catch(() => []);
        res.json({ history: rows, count: rows.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Briefing - resend
app.post('/api/admin/briefing/:id/resend', requireAdminAuth, async (req, res) => {
    try {
        const briefing = await dbGet(`SELECT * FROM briefing_dispatch_audit WHERE id=?`, [req.params.id]);
        if (!briefing) return res.status(404).json({ error: 'Briefing tidak ditemukan' });
        await dbRun(`INSERT INTO briefing_dispatch_queue (client_id, channel, status, created_at)
                     VALUES (?, ?, 'pending', datetime('now'))`,
            [briefing.client_id, briefing.channel || 'email']);
        res.json({ ok: true, message: 'Briefing dijadwalkan ulang' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Clients - workers
app.get('/api/admin/clients/:id/workers', requireAdminAuth, async (req, res) => {
    try {
        const workers = await dbAll(`
            SELECT worker_name, status, last_run, last_success, consecutive_failures
            FROM worker_status
            WHERE client_id=? OR client_id=(SELECT nama FROM clients WHERE client_id=?)
            ORDER BY last_run DESC
        `, [req.params.id, req.params.id]).catch(() => []);
        res.json(workers);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Clients - articles
app.get('/api/admin/clients/:id/articles', requireAdminAuth, async (req, res) => {
    try {
        const articles = await dbAll(`
            SELECT keyword as title, url_target, article_published_date as published_date,
                   status, position, conversions
            FROM keywords
            WHERE client_id=? AND article_published_date IS NOT NULL
            ORDER BY article_published_date DESC
            LIMIT 100
        `, [req.params.id]).catch(() => []);
        res.json({ articles, count: articles.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Onboarding jobs
app.get('/api/admin/onboarding-jobs', requireAdminAuth, async (req, res) => {
    try {
        const { page = 1, pageSize = 50 } = req.query;
        const offset = (Number(page) - 1) * Number(pageSize);
        const jobs = await dbAll(`
            SELECT * FROM onboarding_jobs
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
        `, [Number(pageSize), offset]).catch(() => []);
        const total = await dbGet(`SELECT COUNT(*) as c FROM onboarding_jobs`).catch(() => ({ c: 0 }));
        res.json({ jobs, total: total.c, page: Number(page), pageSize: Number(pageSize) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/onboarding-jobs/:jobId', requireAdminAuth, async (req, res) => {
    try {
        const job = await dbGet(`SELECT * FROM onboarding_jobs WHERE id=?`, [req.params.jobId]);
        if (!job) return res.status(404).json({ error: 'Job tidak ditemukan' });
        res.json(job);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Queues - stale triage
app.get('/api/admin/queues/stale-triage', requireAdminAuth, async (req, res) => {
    try {
        const { itemLimit = 100, clientLimit = 10 } = req.query;
        const items = await dbAll(`
            SELECT saq.*, c.nama as client_name
            FROM strategy_action_queue saq
            LEFT JOIN clients c ON c.client_id=saq.client_id
            WHERE saq.approval_status='pending'
              AND saq.created_at < datetime('now', '-24 hours')
            ORDER BY saq.created_at ASC
            LIMIT ?
        `, [Number(itemLimit)]).catch(() => []);
        const clients = await dbAll(`
            SELECT c.client_id, c.nama, COUNT(*) as stale_count,
                   MIN(saq.created_at) as oldest_pending
            FROM clients c
            JOIN strategy_action_queue saq ON saq.client_id=c.client_id
            WHERE saq.approval_status='pending'
              AND saq.created_at < datetime('now', '-24 hours')
            GROUP BY c.client_id
            ORDER BY oldest_pending ASC
            LIMIT ?
        `, [Number(clientLimit)]).catch(() => []);
        res.json({ items, clients, totalItems: items.length, totalClients: clients.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Queues - keyword intelligence
app.get('/api/admin/queues/keyword-intelligence', requireAdminAuth, async (req, res) => {
    try {
        const limit = Number(req.query.limit || 250);
        const items = await dbAll(`
            SELECT * FROM keyword_intelligence_queue
            ORDER BY created_at DESC
            LIMIT ?
        `, [limit]).catch(() => []);
        res.json({ items, total: items.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Queues - negative keywords
app.get('/api/admin/queues/negative-keywords', requireAdminAuth, async (req, res) => {
    try {
        const limit = Number(req.query.limit || 250);
        const items = await dbAll(`
            SELECT * FROM negative_keyword_queue
            ORDER BY created_at DESC
            LIMIT ?
        `, [limit]).catch(() => []);
        res.json({ items, total: items.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Queues - ads approvals
app.get('/api/admin/queues/ads-approvals', requireAdminAuth, async (req, res) => {
    try {
        const limit = Number(req.query.limit || 250);
        const items = await dbAll(`
            SELECT saq.*, c.nama as client_name
            FROM strategy_action_queue saq
            LEFT JOIN clients c ON c.client_id=saq.client_id
            WHERE saq.division IN ('google_ads', 'google-ads')
              AND saq.approval_status='pending'
            ORDER BY CASE saq.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
                     saq.created_at DESC
            LIMIT ?
        `, [limit]).catch(() => []);
        res.json({ items, total: items.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Queues - execution status
app.get('/api/admin/queues/:id/execution-status', requireAdminAuth, async (req, res) => {
    try {
        const item = await dbGet(`SELECT * FROM strategy_action_queue WHERE id=?`, [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Queue item tidak ditemukan' });
        const history = await dbAll(`
            SELECT * FROM execution_log
            WHERE queue_item_id=?
            ORDER BY created_at DESC
            LIMIT 20
        `, [req.params.id]).catch(() => []);
        res.json({ item, history, count: history.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Skills - usage
app.get('/api/admin/skills/usage', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`
            SELECT skill_name, COUNT(*) as invocation_count,
                   SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) as success_count,
                   MAX(created_at) as last_run
            FROM skill_trigger_log
            WHERE created_at >= datetime('now', '-30 days')
            GROUP BY skill_name
            ORDER BY invocation_count DESC
        `).catch(() => []);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Worker logs
app.get('/api/admin/worker-logs', requireAdminAuth, async (req, res) => {
    try {
        const limit = Number(req.query.limit || 200);
        const rows = await dbAll(`
            SELECT wl.*, w.nama as worker_name
            FROM worker_log wl
            LEFT JOIN worker_status w ON w.worker_name=wl.worker_name
            ORDER BY wl.created_at DESC
            LIMIT ?
        `, [limit]).catch(() => []);
        res.json({ logs: rows, count: rows.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Cron - linux status
app.get('/api/admin/cron/linux', requireAdminAuth, async (_req, res) => {
    try {
        const { execSync } = require('child_process');
        const crons = execSync("crontab -l 2>/dev/null || echo ''").toString().trim().split('\n');
        res.json({ crons: crons.filter(c => c && !c.startsWith('#')) });
    } catch (e) {
        res.json({ crons: [], error: e.message });
    }
});

// Market - search competitors
app.post('/api/admin/market/search-competitors', requireAdminAuth, validateBody(schemas.marketSearch), async (req, res) => {
    try {
        const { keyword, clientId } = req.body || {};
        if (!keyword) return res.status(400).json({ error: 'keyword required' });
        const result = await dbRun(`
            INSERT INTO competitor_research (client_id, niche, status, created_at)
            VALUES (?, ?, 'pending', datetime('now'))
        `, [clientId || 'global', keyword]);
        res.json({ ok: true, jobId: result.lastID, message: 'Competitor search queued' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Market - niche benchmarks
app.get('/api/admin/niche-benchmarks', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`SELECT * FROM niche_benchmarks ORDER BY niche`).catch(() => []);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Market - results
app.get('/api/admin/market/results/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const rows = await dbAll(`
            SELECT * FROM competitor_research
            WHERE client_id=?
            ORDER BY created_at DESC
            LIMIT 20
        `, [req.params.clientId]).catch(() => []);
        res.json({ results: rows, count: rows.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Market - auto-run toggle
app.post('/api/admin/market/auto-run/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const { enabled } = req.body || {};
        await dbRun(`INSERT OR REPLACE INTO market_auto_run (client_id, enabled, updated_at)
                     VALUES (?, ?, datetime('now'))`, [req.params.clientId, enabled ? 1 : 0]);
        res.json({ ok: true, enabled: Boolean(enabled) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Market - export
app.get('/api/admin/market/export/:clientId', requireAdminAuth, async (req, res) => {
    try {
        const clientId = req.params.clientId;
        const format = String(req.query.format || 'json').toLowerCase();

        const client = await dbGet('SELECT client_id, nama, domain FROM clients WHERE client_id = ?', [clientId]);
        if (!client) {
            res.status(404).json({ error: 'Client not found' });
            return;
        }

        const [keywords, competitors, gaps, research] = await Promise.all([
            dbAll(`SELECT keyword, status, gsc_position as position, gsc_clicks_30d as volume, url_publikasi as url_target,
                          published_at as article_published_date, NULL as conversions, NULL as revenue
                   FROM keywords WHERE client_id = ? ORDER BY gsc_clicks_30d DESC LIMIT 500`, [clientId]),
            dbAll(`SELECT competitor_domain, competitor_name, NULL as our_position, NULL as their_position,
                          NULL as gap_score, NULL as keywords_won, NULL as keywords_lost, notes, created_at
                   FROM competitor_registry WHERE client_id = ? AND is_active = 1`, [clientId]),
            dbAll(`SELECT k.keyword, k.gsc_position as position, k.gsc_clicks_30d as volume, k.url_publikasi as url_target
                   FROM keywords k WHERE k.client_id = ? AND k.gsc_position > 10 ORDER BY k.gsc_clicks_30d DESC LIMIT 200`, [clientId]),
            dbAll(`SELECT id, niche, research_date, summary, recommendations_json, data_json, created_at
                   FROM competitor_research WHERE client_id = ? ORDER BY created_at DESC LIMIT 10`, [clientId]),
        ]);

        const payload = {
            client: { id: client.client_id, name: client.nama, domain: client.domain },
            exported_at: new Date().toISOString(),
            keywords: keywords.map(k => ({
                keyword: k.keyword,
                status: k.status,
                position: k.position,
                volume: k.volume,
                url_target: k.url_target,
                article_published_date: k.article_published_date,
                conversions: k.conversions,
                revenue: k.revenue,
            })),
            competitors: competitors.map(c => ({
                domain: c.competitor_domain,
                name: c.competitor_name,
                our_position: c.our_position,
                their_position: c.their_position,
                gap_score: c.gap_score,
                keywords_won: c.keywords_won,
                keywords_lost: c.keywords_lost,
                notes: c.notes,
            })),
            gaps: gaps.map(g => ({
                keyword: g.keyword,
                position: g.position,
                volume: g.volume,
                conversions: g.conversions,
                url_target: g.url_target,
            })),
            research: research.map(r => ({
                id: r.id,
                niche: r.niche,
                research_date: r.research_date || r.created_at,
                summary: r.summary,
                recommendations: parseJsonSafe(r.recommendations_json, []),
            })),
            summary: {
                keywords_count: keywords.length,
                competitors_count: competitors.length,
                gaps_count: gaps.length,
                research_count: research.length,
            },
        };

        if (format === 'csv') {
            const lines = ['Keyword,Status,Position,Volume,URL,Article Date,Conversions,Revenue'];
            for (const k of keywords) {
                lines.push(`"${(k.keyword || '').replace(/"/g, '""')}","${k.status || ''}",${k.position || ''},${k.volume || ''},"${(k.url_target || '').replace(/"/g, '""')}","${k.article_published_date || ''}",${k.conversions || ''},${k.revenue || ''}`);
            }
            const csv = lines.join('\n');
            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', `attachment; filename="market-research-${clientId}.csv"`);
            res.send(csv);
        } else {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Content-Disposition', `attachment; filename="market-research-${clientId}.json"`);
            res.json(payload);
        }
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// LP Audit - analyze
app.get('/api/admin/lp-audit/analyze', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const pages = await dbAll(`
            SELECT * FROM landing_page_audit
            WHERE client_id=? OR ?='all'
            ORDER BY created_at DESC
            LIMIT 50
        `, [clientId || '', clientId || 'all']).catch(() => []);
        res.json({ pages, count: pages.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// LP Audit - export
app.get('/api/admin/lp-audit/export', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, format = 'html' } = req.query;
        const pages = await dbAll(`
            SELECT * FROM landing_page_audit
            WHERE client_id=? OR ?='all'
            ORDER BY created_at DESC
        `, [clientId || '', clientId || 'all']).catch(() => []);
        if (format === 'json') {
            res.json({ pages });
        } else {
            const html = pages.map(p => `<tr><td>${p.url}</td><td>${p.score}</td><td>${p.issues}</td></tr>`).join('');
            res.send(`<table>${html}</table>`);
        }
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Outbound - scrape prospects
app.post('/api/admin/outbound/prospects/scrape', requireAdminAuth, validateBody(schemas.outboundScrape), async (req, res) => {
    try {
        const { clientId, keyword } = req.body || {};
        const jobId = Date.now();
        await dbRun(`INSERT INTO outbound_scrape_jobs (client_id, keyword, status, created_at)
                     VALUES (?, ?, 'running', datetime('now'))`, [clientId || '', keyword || '']);
        res.json({ ok: true, jobId, message: 'Scraping started' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Outbound - scrape status
app.get('/api/admin/outbound/prospects/scrape-status', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const job = await dbGet(`
            SELECT * FROM outbound_scrape_jobs
            WHERE client_id=? OR client_id=''
            ORDER BY created_at DESC LIMIT 1
        `, [clientId || '']).catch(() => null);
        res.json(job || { status: 'idle', message: 'No scrape job found' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Outbound - import prospects
app.post('/api/admin/outbound/prospects/import', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, prospects } = req.body || {};
        if (!Array.isArray(prospects)) return res.status(400).json({ error: 'prospects array required' });
        for (const p of prospects) {
            await dbRun(`INSERT INTO prospect_database (client_id, name, email, score_hot, created_at)
                         VALUES (?, ?, ?, ?, datetime('now'))`,
                [clientId || '', p.name || '', p.email || '', p.score || 0]);
        }
        res.json({ ok: true, count: prospects.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Outbound - SMTP profiles
app.get('/api/admin/outbound/smtp-profiles', requireAdminAuth, async (req, res) => {
    try {
        const { clientId } = req.query;
        const profiles = await dbAll(`
            SELECT * FROM outbound_smtp_profiles
            WHERE client_id=? OR ?='all'
            ORDER BY created_at DESC
        `, [clientId || '', clientId || '']).catch(() => []);
        res.json(profiles);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/outbound/smtp-profiles/:id/activate', requireAdminAuth, async (req, res) => {
    try {
        await dbRun(`UPDATE outbound_smtp_profiles SET is_active=1 WHERE id=?`, [req.params.id]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Outbound - campaigns DELETE
app.delete('/api/admin/outbound/campaigns/:id', requireAdminAuth, async (req, res) => {
    try {
        await dbRun(`DELETE FROM outbound_campaigns WHERE id=?`, [req.params.id]);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Outbound - campaigns PUT
app.put('/api/admin/outbound/campaigns/:id', requireAdminAuth, async (req, res) => {
    try {
        const { campaign_name, status } = req.body || {};
        const updates = [];
        const params = [];
        if (campaign_name !== undefined) { updates.push('campaign_name=?'); params.push(campaign_name); }
        if (status !== undefined) { updates.push('status=?'); params.push(status); }
        if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
        params.push(req.params.id);
        await dbRun(`UPDATE outbound_campaigns SET ${updates.join(',')} WHERE id=?`, params);
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Tasks - export
app.get('/api/admin/tasks/export/json', requireAdminAuth, async (_req, res) => {
    try {
        const tasks = await dbAll(`SELECT * FROM tasks ORDER BY created_at DESC`).catch(() => []);
        res.json({ tasks });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/tasks/export/markdown', requireAdminAuth, async (_req, res) => {
    try {
        const tasks = await dbAll(`SELECT * FROM tasks ORDER BY created_at DESC`).catch(() => []);
        const md = tasks.map(t => `- [${t.status === 'done' ? 'x' : ' '}] ${t.title} (${t.priority})`).join('\n');
        res.type('text/markdown').send(`# Task Tracker\n\n${md}`);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Diagnosis - status, report, run
app.get('/api/admin/diagnosis/:id/status', requireAdminAuth, async (req, res) => {
    try {
        const diag = await dbGet(`SELECT * FROM client_diagnosis WHERE client_id=? ORDER BY created_at DESC LIMIT 1`,
            [req.params.id]).catch(() => null);
        res.json(diag || { status: 'unknown', message: 'No diagnosis found' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/diagnosis/:id/report', requireAdminAuth, async (req, res) => {
    try {
        const { format = 'markdown' } = req.query;
        const diag = await dbGet(`SELECT * FROM client_diagnosis WHERE client_id=? ORDER BY created_at DESC LIMIT 1`,
            [req.params.id]).catch(() => null);
        if (!diag) return res.status(404).json({ error: 'Diagnosis not found' });
        if (format === 'json') {
            res.json(diag);
        } else {
            res.type('text/markdown').send(`# Diagnosis Report\n\n${diag.report || 'No report content'}`);
        }
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/diagnosis/:id/run', requireAdminAuth, async (req, res) => {
    try {
        await dbRun(`INSERT INTO ai_learning_jobs (client_id, status, triggered_by, current_step, created_at)
                     VALUES (?,'pending','manual','diagnosis',datetime('now'))`, [req.params.id]);
        res.json({ ok: true, message: 'Diagnosis triggered' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Campaign Diagnosis API
app.post('/api/admin/campaign/diagnosis', requireAdminAuth, async (req, res) => {
    try {
        const diagnosis = require('./campaign-diagnosis-engine');
        const result = await diagnosis.runCampaignDiagnosis();
        res.json({ success: true, result });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Proactive Telegram API
app.post('/api/admin/telegram/proactive', requireAdminAuth, async (req, res) => {
    try {
        const proactive = require('./proactive-telegram');
        const result = await proactive.main();
        res.json({ success: true, result });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Self-Healing API
app.post('/api/admin/system/self-heal', requireAdminAuth, async (req, res) => {
    try {
        const selfHeal = require('./agency-self-heal');
        const timeoutMs = 30000;
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Self-heal timeout after 30s')), timeoutMs));
        const result = await Promise.race([selfHeal.main(), timeoutPromise]);
        res.json({ success: true, result });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Ad Creative Generator API
app.post('/api/admin/ads/generate', requireAdminAuth, async (req, res) => {
    try {
        const { clientId, product, tone } = req.body;
        const generator = require('./ads-creative-generator');
        const result = await generator.generateForClient({ clientId, product, tone });
        res.json({ success: true, result });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Playbooks - apply
// Strategy - playbook to queue
app.post('/api/admin/strategy/playbook-to-queue', requireAdminAuth, async (req, res) => {
    try {
        const { playbookId, clientId } = req.body || {};
        const playbook = await dbGet(`SELECT * FROM playbooks WHERE id=?`, [playbookId]).catch(() => null);
        if (!playbook) return res.status(404).json({ error: 'Playbook not found' });
        const strategies = JSON.parse(playbook.strategies_json || '[]');
        for (const s of strategies) {
            await dbRun(`INSERT INTO strategy_action_queue (client_id, action_area, recommendation, priority, approval_status, created_at)
                         VALUES (?,'strategy',?,'medium','pending',datetime('now'))`,
                [clientId, s.action || JSON.stringify(s)]);
        }
        res.json({ ok: true, count: strategies.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Dashboard - combined (heavy, cached)
app.get('/api/admin/dashboard-combined', requireAdminAuth, async (_req, res) => {
    try {
        const [dashboard, divisions] = await Promise.all([
            dbGet(`SELECT MAX(created_at) as ts FROM division_scores`).catch(() => null),
            dbAll(`SELECT division, ROUND(AVG(score)) as avg_score FROM division_scores GROUP BY division`).catch(() => []),
        ]);
        const lite = await getDashboardLiteData().catch(() => null);
        res.json({
            dashboard: dashboard || {},
            lite: lite || {},
            divisions,
            timestamp: new Date().toISOString(),
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Credentials - quota & AI awareness
app.get('/api/admin/credentials/quota', requireAdminAuth, async (_req, res) => {
    try {
        const rows = await dbAll(`SELECT platform, COUNT(*) as used FROM credentials GROUP BY platform`).catch(() => []);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/credentials/ai-awareness', requireAdminAuth, async (_req, res) => {
    try {
        const awareness = await dbAll(`SELECT * FROM credential_ai_awareness ORDER BY updated_at DESC LIMIT 20`).catch(() => []);
        res.json(awareness);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Clients - generate report
app.get('/api/admin/clients/:id/generate-report', requireAdminAuth, async (req, res) => {
    try {
        const { format = 'pdf' } = req.query;
        const client = await dbGet(`SELECT * FROM clients WHERE client_id=?`, [req.params.id]);
        if (!client) return res.status(404).json({ error: 'Client not found' });
        await dbRun(`INSERT INTO report_cache (client_id, report_type, period_key, status, created_at)
                     VALUES (?,'client_report',?,'pending',datetime('now'))`,
            [req.params.id, format]);
        res.json({ ok: true, message: 'Report generation queued' });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Helper: get dashboard-lite data (reused by dashboard-combined)
async function getDashboardLiteData() {
    const [clientCount, queueStats, workerRows, alertRows] = await Promise.all([
        dbGet(`SELECT COUNT(*) as c FROM clients WHERE status='active'`),
        dbGet(`SELECT
            SUM(CASE WHEN queue_type='brain' AND approval_status='pending' THEN 1 ELSE 0 END) AS brain,
            SUM(CASE WHEN queue_type='human' AND approval_status='pending' THEN 1 ELSE 0 END) AS human,
            SUM(CASE WHEN queue_type='worker' AND approval_status='pending' THEN 1 ELSE 0 END) AS worker
         FROM strategy_action_queue`),
        dbAll(`SELECT worker_name, status, last_run FROM worker_status`),
        dbGet(`SELECT COUNT(*) as c FROM cns_alerts WHERE resolved_at IS NULL AND severity IN ('critical','high')`),
    ]);
    const workers = workerRows || [];
    return {
        activeClients: clientCount?.c || 0,
        queue: {
            pending: Number(queueStats?.human || 0),
            brain: Number(queueStats?.brain || 0),
            worker: Number(queueStats?.worker || 0),
        },
        workers: {
            total: workers.length,
            failing: workers.filter(w => /error|fail/i.test(String(w.status))).length,
        },
        alerts: { critical: Number(alertRows?.c || 0) },
    };
}

ensurePerformanceIndexes()
    .catch((err) => {
        console.warn('[startup] index setup warning:', err.message);
    })
    .finally(() => {
        const http = require('http');
        const { execSync } = require('child_process');

        // P9.3: Preflight port-in-use check + safe EADDRINUSE handler.
        // The previous boot path did a bare server.listen() with no error handler, so
        // a leftover process holding port 3000 turned into a hard uncaughtException
        // and PM2 was forced to restart-loop. Probe the port first, kill any stale
        // listener, then bind. If EADDRINUSE persists after the kill attempt, exit
        // cleanly so PM2 can manage the restart (visible in logs, not a crash).
        function probePort(port) {
            return new Promise((resolve) => {
                const probe = http.createServer();
                probe.once('error', (err) => resolve({ busy: err.code === 'EADDRINUSE', err }));
                probe.once('listening', () => probe.close(() => resolve({ busy: false })));
                try { probe.listen(port); } catch (e) { resolve({ busy: true, err: e }); }
            });
        }

        // Periodic WebSocket broadcaster — pushes live state to subscribed channels
        function startPeriodicBroadcaster() {
            const WORKER_INTERVAL = 30_000;  // 30s
            const DASHBOARD_INTERVAL = 60_000;  // 60s

            // Worker status broadcast (every 30s)
            setInterval(async () => {
                try {
                    const workerSubs = getChannelSubscriberCount('workers');
                    if (workerSubs === 0) return;
                    const rows = await dbAll(
                        'SELECT worker_name, status, last_run, last_success, consecutive_failures, error_message FROM worker_status ORDER BY worker_name'
                    );
                    broadcastToChannel('workers', {
                        action: 'status-sync',
                        workers: rows.map(r => ({
                            name: r.worker_name,
                            status: r.status,
                            lastRun: r.last_run,
                            lastSuccess: r.last_success,
                            failures: r.consecutive_failures,
                            error: r.error_message,
                        })),
                    });
                } catch (e) { /* silent */ }
            }, WORKER_INTERVAL);

            // Dashboard metrics broadcast (every 60s)
            setInterval(async () => {
                try {
                    const dashSubs = getChannelSubscriberCount('dashboard');
                    if (dashSubs === 0) return;
                    const [queueCount, alertCount, clientCount] = await Promise.all([
                        dbGet('SELECT COUNT(*) as c FROM strategy_action_queue WHERE approval_status = ? AND status = ?', ['pending', 'proposed']),
                        dbGet('SELECT COUNT(*) as c FROM system_events WHERE status = ?', ['open']),
                        dbGet('SELECT COUNT(*) as c FROM clients WHERE status = ?', ['active']),
                    ]);
                    broadcastToChannel('dashboard', {
                        action: 'metrics-sync',
                        pendingQueue: queueCount?.c ?? 0,
                        openAlerts: alertCount?.c ?? 0,
                        activeClients: clientCount?.c ?? 0,
                        workerOnline: getConnectionCount(),
                    });
                } catch (e) { /* silent */ }
            }, DASHBOARD_INTERVAL);

            // Notification broadcast (every 15s — lightweight check)
            setInterval(async () => {
                try {
                    const notifSubs = getChannelSubscriberCount('notifications');
                    if (notifSubs === 0) return;
                    const recent = await dbGet(
                        'SELECT COUNT(*) as c FROM notification_queue WHERE status = ? AND created_at > datetime("now", "-1 minute")',
                        ['pending']
                    );
                    if (recent?.c > 0) {
                        broadcastToChannel('notifications', {
                            action: 'new-notifications',
                            pendingCount: recent.c,
                        });
                    }
                } catch (e) { /* silent */ }
            }, 15_000);

            // Learning events broadcast (every 60s — check for new learning jobs)
            let lastLearningCheck = new Date().toISOString();
            setInterval(async () => {
                try {
                    const learnSubs = getChannelSubscriberCount('learning');
                    if (learnSubs === 0) return;
                    const newJobs = await dbAll(
                        'SELECT id, client_id, status, created_at FROM ai_learning_jobs WHERE created_at > ? ORDER BY created_at DESC LIMIT 10',
                        [lastLearningCheck]
                    );
                    if (newJobs?.length) {
                        lastLearningCheck = new Date().toISOString();
                        broadcastToChannel('learning', {
                            action: 'learning-update',
                            jobs: newJobs.map(j => ({ id: j.id, clientId: j.client_id, status: j.status, createdAt: j.created_at })),
                        });
                    }
                } catch (e) { /* silent */ }
            }, 60_000);

            // System events broadcast (every 30s — for activity page)
            setInterval(async () => {
                try {
                    const eventsSubs = getChannelSubscriberCount('events');
                    if (eventsSubs === 0) return;
                    const recent = await dbAll(
                        'SELECT id, event_type, severity, summary, created_at FROM system_events WHERE status = ? ORDER BY created_at DESC LIMIT 20',
                        ['open']
                    );
                    broadcastToChannel('events', {
                        action: 'events-sync',
                        events: recent,
                    });
                } catch (e) { /* silent */ }
            }, 30_000);

            console.log('[WS] Periodic broadcaster started (workers:30s, dashboard:60s, notifications:15s, events:30s)');
        }

        function startHttpServer() {
            const server = http.createServer(app);
            attachWebSocket(server);
            server.on('error', (err) => {
                if (err && err.code === 'EADDRINUSE') {
                    console.error(`[startup] FATAL: port ${PORT} still busy (EADDRINUSE). Exiting for PM2 to manage.`);
                    process.exit(1);
                } else {
                    console.error('[startup] server error:', err && err.message ? err.message : err);
                }
            });
            server.listen(PORT, () => {
                console.log(`Chat server running on port ${PORT} (HTTP+WS)`);
                startPeriodicBroadcaster();
            });
            return server;
        }

        probePort(PORT).then((probe) => {
            if (probe.busy) {
                console.warn(`[startup] Port ${PORT} busy on preflight; killing stale listener...`);
                try {
                    execSync(`fuser -k ${PORT}/tcp 2>/dev/null || lsof -ti:${PORT} 2>/dev/null | xargs -r kill -9 2>/dev/null || true`, { stdio: 'ignore', timeout: 5000 });
                } catch (_) { /* best-effort */ }
                setTimeout(() => startHttpServer(), 1000);
            } else {
                startHttpServer();
            }
        }).catch((probeErr) => {
            console.warn('[startup] preflight probe failed, starting anyway:', probeErr && probeErr.message ? probeErr.message : probeErr);
            startHttpServer();
        });

        const enableAutoExec = String(process.env.ENABLE_CHAT_SERVER_AUTO_EXEC || '').trim() === '1';
        if (enableAutoExec) {
            console.warn('[auto-exec] ENABLE_CHAT_SERVER_AUTO_EXEC=1 (locked runner: queue-processor).');
            setInterval(async () => {
                try {
                    const { processQueues } = require('./queue-system');
                    const result = await processQueues();
                    const touched = Number(result?.dispatch?.dispatched || 0) + Number(result?.executorResult?.run || 0);
                    if (touched > 0) {
                        broadcast('queue-change', { action: 'queue-processor-run', count: touched, ts: new Date().toISOString() });
                        console.log(`[auto-exec] queue-processor touched ${touched} item(s)`);
                    }
                } catch (e) {
                    console.warn('[auto-exec] error:', e.message);
                }
            }, 5 * 60 * 1000);
        } else {
            console.log('[auto-exec] Disabled in chat-server. Approved actions locked to queue-processor cron/task only.');
        }
    });

// ==========================================
// CLIENT DASHBOARD ROUTES (MIRRORING ADMIN PORTALS BUT AUTHENTICATED VIA REQUIRECLIENTAUTH)
// ==========================================
app.get('/api/c/dashboard/:id', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const row = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(req.params.id);
        if (!row) return res.status(404).json({error: 'Client not found'});
        res.json({ client: row, dbPath: '/agency.db' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/recent', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const ads = db.prepare('SELECT * FROM client_ads_daily WHERE client_id = ? ORDER BY date DESC LIMIT 14').all(req.params.id);
        res.json({ success: true, ads });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/reports/strategy', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const strategy = db.prepare('SELECT * FROM ai_strategy_reports WHERE client_id = ? ORDER BY created_at DESC LIMIT 5').all(req.params.id);
        res.json({ reports: strategy });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/credentials', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const creds = db.prepare('SELECT platform, account_id, google_email, is_valid, checked_at, updated_at, notes FROM client_credentials WHERE client_id = ?').all(req.params.id);
        res.json({ credentials: creds });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/insights', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const insights = db.prepare('SELECT insight_type, title, text, date FROM ai_client_insights WHERE client_id = ? ORDER BY date DESC LIMIT 10').all(req.params.id);
        res.json({ insights });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/learning-audits', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const audits = db.prepare('SELECT id, source, event_type, status, severity, detail, next_step, created_at FROM agent_learning_audit WHERE client_id = ? ORDER BY created_at DESC LIMIT 10').all(req.params.id);
        res.json({ audits });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/alerts', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const alerts = db.prepare('SELECT id, severity, summary, source, client_id, status, last_seen_at FROM platform_alerts WHERE client_id = ? ORDER BY last_seen_at DESC LIMIT 10').all(req.params.id);
        res.json({ alerts });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/data-status', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const googleAds = db.prepare('SELECT COUNT(*) as count, MAX(date) as lastDate FROM client_ads_daily WHERE client_id = ?').get(req.params.id);
        const metaAds = db.prepare('SELECT COUNT(*) as count, MAX(date) as lastDate FROM client_meta_ads_daily WHERE client_id = ?').get(req.params.id);
        const analytics = db.prepare('SELECT COUNT(*) as count, MAX(date) as lastDate FROM client_analytics_property WHERE client_id = ?').get(req.params.id);
        const gsc = db.prepare('SELECT COUNT(*) as count, MAX(date) as lastDate FROM client_gsc_pages WHERE client_id = ?').get(req.params.id);
        res.json({ status: {
            'google-ads': googleAds.count > 0 ? googleAds : null,
            'meta-ads': metaAds.count > 0 ? metaAds : null,
            'analytics': analytics.count > 0 ? analytics : null,
            'gsc': gsc.count > 0 ? gsc : null
        }});
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/c/dashboard/:id/worker-history', requireClientAuth, (req, res) => {
    try {
        if (req.params.id !== req.clientAuth.client_id) return res.status(403).json({error:"Domain Mapping Mismatch"});
        const h = db.prepare('SELECT * FROM action_queue WHERE client_id = ? ORDER BY updated_at DESC LIMIT 20').all(req.params.id);
        res.json({ history: h });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});


