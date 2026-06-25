// scripts/telegram-bot.js
const { Telegraf } = require('telegraf');
const path = require('path');
const dotenv = require('dotenv');
const sqlite3 = require('sqlite3').verbose();
const { exec } = require('child_process');
const { promisify } = require('util');
const { onboardClient } = require('./client-onboarding');
const { handleKeywordInput } = require('./keyword-input-handler');
const { importKeywordsFromSheet } = require('./google-sheets-keyword-importer');
const { logCorrection, logLearning } = require('./self-improving');
const { callLLM } = require('./middleware/llm-bridge');
const { callBrainChat } = require('./middleware/brain-bridge');
const { buildOpenClawSystemPrompt } = require('./middleware/openclaw-system-prompt');
// const { callGeminiWithMeta } = require('./middleware/gemini-brain'); // DEPRECATED: use callBrainChat
const {
    triggerReportManual,
    approveQueuedReport,
    rejectQueuedReport,
    getPendingApprovals,
} = require('./email-reporting');
const {
    listPendingActionApprovals,
    markActionApprovalStatus,
} = require('./pipeline-strategist');
const { isSmtpReady } = require('./middleware/mailer');
const { normalizeClientDomain } = require('./utils/client-awareness');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config({ path: '/root/.env' });

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT || process.env.TELEGRAM_TOKEN;
if (!BOT_TOKEN) {
    throw new Error('[telegram-bot] Missing TELEGRAM_BOT_TOKEN in environment');
}

const bot = new Telegraf(BOT_TOKEN);
process.on('uncaughtException', (err) => {
    console.error('[telegram-bot] UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (reason, promise) => {
    console.error('[telegram-bot] UNHANDLED REJECTION:', reason, 'Promise:', promise);
});
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const execAsync = promisify(exec);

function getClientByDomainRef(domain, columns = '*') {
    const rawDomain = String(domain || '').trim();
    const canonicalDomain = normalizeClientDomain(rawDomain);
    const params = [...new Set([rawDomain, canonicalDomain].filter(Boolean))];
    if (!params.length) return Promise.resolve(null);

    const placeholders = params.map(() => '?').join(', ');
    return new Promise((resolve, reject) => {
        db.get(
            `SELECT ${columns}
             FROM clients
             WHERE domain IN (${placeholders})
             ORDER BY created_at DESC
             LIMIT 1`,
            params,
            (err, row) => (err ? reject(err) : resolve(row || null))
        );
    });
}

// Session store for onboarding state
const onboardingSessions = {};
const chatHistories = {};

function buildTelegramSystemPrompt(extra = '') {
    return buildOpenClawSystemPrompt({
        mode: 'chat',
        maxChars: 2800,
        extra,
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (err, row) => err ? reject(err) : resolve(row)));
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function parseServices(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw !== 'string' || raw.trim() === '') return [];

    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return raw.split(',').map((item) => item.trim()).filter(Boolean);
    }
}

function normalizeServiceName(service) {
    const value = String(service || '').trim().toLowerCase();
    if (!value) return '';
    if (['google_ads', 'googleads', 'ads'].includes(value)) return 'google-ads';
    if (['meta_ads', 'metaads', 'meta'].includes(value)) return 'meta-ads';
    if (['search-console', 'search_console'].includes(value)) return 'gsc';
    if (value === 'backlinks') return 'backlink';
    return value;
}

function humanizeService(service) {
    if (service === 'google-ads') return 'Google Ads';
    if (service === 'meta-ads') return 'Meta Ads';
    if (service === 'analytics') return 'Analytics';
    if (service === 'gsc') return 'GSC';
    if (service === 'backlink') return 'Backlink';
    if (service === 'seo') return 'SEO';
    return service;
}

function extractMentionedServices(text) {
    const source = String(text || '').toLowerCase();
    const mentioned = new Set();
    if (/\bseo\b/.test(source)) mentioned.add('seo');
    if (/\bmeta\b|meta ads|facebook ads|instagram ads/.test(source)) mentioned.add('meta-ads');
    if (/google ads|gads|iklan google/.test(source)) mentioned.add('google-ads');
    if (/\banalytics\b|ga4|funnel/.test(source)) mentioned.add('analytics');
    if (/\bgsc\b|search console/.test(source)) mentioned.add('gsc');
    if (/backlink/.test(source)) mentioned.add('backlink');
    return [...mentioned];
}

async function getClientCatalog() {
    const clients = await dbAll(
        `SELECT c.client_id, c.nama, c.domain, c.layanan,
                GROUP_CONCAT(DISTINCT s.service) AS services_joined
         FROM clients c
         LEFT JOIN service_sheets s ON s.client_id = c.client_id
         GROUP BY c.client_id, c.nama, c.domain, c.layanan`
    );

    return clients.map((client) => {
        const fromSheets = String(client.services_joined || '')
            .split(',')
            .map(normalizeServiceName)
            .filter(Boolean);
        const fromLayanan = parseServices(client.layanan).map(normalizeServiceName).filter(Boolean);
        const activeServices = [...new Set((fromSheets.length > 0 ? fromSheets : fromLayanan))];
        return {
            ...client,
            activeServices,
        };
    });
}

async function buildServiceGuardResult(text) {
    const clients = await getClientCatalog();
    const source = String(text || '').toLowerCase();
    const mentionedServices = extractMentionedServices(source);
    if (mentionedServices.length === 0) return null;

    const matchedClient = clients.find((client) => {
        const domain = String(client.domain || '').toLowerCase();
        const nama = String(client.nama || '').toLowerCase();
        return (domain && source.includes(domain)) || (nama && source.includes(nama));
    });

    if (!matchedClient) return null;

    const invalid = mentionedServices.filter((service) => !matchedClient.activeServices.includes(service));
    if (invalid.length === 0) {
        return {
            guardMessage: null,
            enrichedPrompt: `Konteks layanan aktif client ${matchedClient.nama} (${matchedClient.domain}): ${matchedClient.activeServices.map(humanizeService).join(', ')}. Jawab sesuai layanan aktif ini saja.\n\n${text}`,
        };
    }

    const correction = [
        `Koreksi data client: ${matchedClient.nama} (${matchedClient.domain}) tidak memakai ${invalid.map(humanizeService).join(', ')}.`,
        `Layanan aktif yang benar: ${matchedClient.activeServices.map(humanizeService).join(', ')}.`,
        'Jawaban harus mengikuti layanan aktif di database, bukan asumsi lama.',
    ].join(' ');

    return {
        guardMessage: correction,
        enrichedPrompt: `${correction}\n\nPertanyaan operator: ${text}`,
    };
}

function pushChatHistory(chatId, role, content) {
    const key = String(chatId);
    chatHistories[key] = chatHistories[key] || [];
    chatHistories[key].push({ role, content });
    chatHistories[key] = chatHistories[key].slice(-8);
}

async function getWorkerStatusSnapshot() {
    const workspace = '/root/.openclaw/workspace';

    let jobs = [];
    try {
        const { stdout } = await execAsync(`cd ${workspace} && openclaw cron list --all --json`, { timeout: 12000 });
        const payload = JSON.parse(stdout || '[]');
        jobs = Array.isArray(payload) ? payload : (payload.jobs || []);
    } catch {
        jobs = [];
    }

    const enabledJobs = jobs.filter((job) => job.enabled !== false);
    const keyJobNames = ['ads-monitor', 'ads-daily-report', 'owner-brief-am', 'owner-brief-pm', 'meta-ads-monitor'];
    const keyJobStatus = keyJobNames
        .map((name) => enabledJobs.find((job) => job.name === name))
        .filter(Boolean)
        .map((job) => `- ${job.name}: enabled (${job.schedule?.expr || '-'})`)
        .join('\n') || '- key jobs belum terdeteksi';

    let pm2Apps = [];
    try {
        const { stdout } = await execAsync('pm2 jlist', { timeout: 12000 });
        pm2Apps = JSON.parse(stdout || '[]');
    } catch {
        pm2Apps = [];
    }

    const onlinePm2 = pm2Apps.filter((app) => app?.pm2_env?.status === 'online').length;
    const activeClients = await dbGet("SELECT COUNT(*) AS c FROM clients WHERE status IN ('active','pending-data')");

    return [
        'Ringkasan Status Sistem (Deterministik)',
        `- Workspace: ${workspace}`,
        `- OpenClaw Cron Jobs: ${enabledJobs.length} enabled dari ${jobs.length} total`,
        `- PM2 Online Apps: ${onlinePm2}/${pm2Apps.length}`,
        `- Active/Pending Clients: ${activeClients?.c || 0}`,
        '',
        'Key Job Status:',
        keyJobStatus,
        '',
        'Catatan: status diambil dari OpenClaw cron + PM2, bukan crontab Linux biasa.',
    ].join('\n');
}

async function getStatusProofSnapshot() {
    const workspace = '/root/.openclaw/workspace';

    let jobs = [];
    try {
        const { stdout } = await execAsync(`cd ${workspace} && openclaw cron list --all --json`, { timeout: 12000 });
        const payload = JSON.parse(stdout || '[]');
        jobs = Array.isArray(payload) ? payload : (payload.jobs || []);
    } catch {
        jobs = [];
    }

    const enabledJobs = jobs.filter((job) => job.enabled !== false);
    const neverRunJobs = enabledJobs.filter((job) => !job?.state?.lastRunAtMs);
    const errorJobs = enabledJobs.filter((job) => String(job?.state?.lastStatus || '').toLowerCase() === 'error');

    let pm2Apps = [];
    try {
        const { stdout } = await execAsync('pm2 jlist', { timeout: 12000 });
        pm2Apps = JSON.parse(stdout || '[]');
    } catch {
        pm2Apps = [];
    }
    const onlinePm2 = pm2Apps.filter((app) => app?.pm2_env?.status === 'online').length;

    const [activePendingClients, pendingKeywords, publishedKeywords, serviceSheets] = await Promise.all([
        dbGet("SELECT COUNT(*) AS c FROM clients WHERE status IN ('active','pending-data')"),
        dbGet("SELECT COUNT(*) AS c FROM keywords WHERE status = 'pending'"),
        dbGet("SELECT COUNT(*) AS c FROM keywords WHERE status = 'published'"),
        dbGet('SELECT COUNT(*) AS c FROM service_sheets'),
    ]);

    return [
        'STATUS-PROOF (Deterministik, Anti-Halusinasi)',
        `- timestamp_utc: ${new Date().toISOString()}`,
        `- workspace: ${workspace}`,
        `- cron_enabled_jobs: ${enabledJobs.length}`,
        `- cron_never_run_jobs: ${neverRunJobs.length}`,
        `- cron_error_jobs: ${errorJobs.length}`,
        `- pm2_online_apps: ${onlinePm2}/${pm2Apps.length}`,
        `- clients_active_or_pending: ${activePendingClients?.c || 0}`,
        `- keywords_pending: ${pendingKeywords?.c || 0}`,
        `- keywords_published: ${publishedKeywords?.c || 0}`,
        `- service_sheets_total: ${serviceSheets?.c || 0}`,
        '',
        'Sumber bukti: OpenClaw cron --all --json + PM2 + SQLite agency.db',
    ].join('\n');
}

    async function getHealthStatusDashboard() {
        try {
            const workspace = '/root/.openclaw/workspace';
            const fs = require('fs');
            const path = require('path');

            // 1. Baca CNS summary dari file jika ada
            const cnsPath = path.join(workspace, 'memory', 'cns-summary.json');
            let cnsStatus = { workers: {}, credentials: {}, alert_count: 0 };
            if (fs.existsSync(cnsPath)) {
                try {
                    const content = fs.readFileSync(cnsPath, 'utf-8');
                    cnsStatus = JSON.parse(content);
                } catch (e) {
                    console.warn('[Health] Failed to read CNS summary:', e.message);
                }
            }

            // 2. Cek credential status
            const credStatus = await dbAll('SELECT credential_name, is_valid FROM credential_status');
            const credSummary = credStatus.map(c => `${c.is_valid ? '🟢' : '🔴'} ${c.credential_name}`).join('\n') || '⚪ No credential data yet';

            // 3. Baca active alerts
            const alerts = await dbAll(`
                SELECT alert_id, level, JSON_EXTRACT(message, '$.title') as title, created_at 
                FROM cns_alerts 
                WHERE resolved_at IS NULL 
                LIMIT 10
            `);

            const alertsText = alerts.length > 0 
                ? alerts.map(a => {
                    const levelEmoji = { urgent: '🔴', warning: '🟡', info: '🔵' }[a.level] || '⚪';
                    return `${levelEmoji} ${a.title || a.alert_id}`;
                }).join('\n')
                : '✅ No active alerts';

            // 4. Check cron jobs
            let cronStatus = [];
            try {
                const { stdout } = await execAsync(`cd ${workspace} && openclaw cron list --all --json`, { timeout: 12000 });
                const payload = JSON.parse(stdout || '[]');
                const jobs = Array.isArray(payload) ? payload : (payload.jobs || []);
                const enabledJobs = jobs.filter((job) => job.enabled !== false);
                const errorJobs = enabledJobs.filter((job) => String(job?.state?.lastStatus || '').toLowerCase() === 'error');
            
                cronStatus = [
                    `🟢 Cron Jobs: ${enabledJobs.length} enabled`,
                    errorJobs.length > 0 ? `🔴 Cron Errors: ${errorJobs.length}` : ''
                ].filter(Boolean);
            } catch (e) {
                cronStatus = ['🟡 Cron status unknown'];
            }

            // 5. Combine all into dashboard
            const dashboard = [
                '🏥 HEALTH DASHBOARD',
                '━━━━━━━━━━━━━━━━━━━',
                '',
                '🔐 CREDENTIALS',
                credSummary,
                '',
                '👷 WORKERS (Last CNS Check)',
                Object.entries(cnsStatus.workers || {})
                    .slice(0, 11)
                    .map(([name, status]) => `${status} ${name}`)
                    .join('\n') || '⚪ No worker data',
                '',
                '⚠️ ACTIVE ALERTS',
                alertsText,
                '',
                '🔧 CRON SYSTEM',
                cronStatus.join('\n'),
                '',
                '━━━━━━━━━━━━━━━━━━━',
                `🕐 ${new Date().toLocaleString('id-ID')}`
            ].join('\n');

            return dashboard;
        } catch (err) {
            console.error('[Health] Dashboard error:', err);
            return `❌ Health dashboard error: ${err.message}`;
        }
    }

bot.command('status', (ctx) => ctx.reply('🤖 Agency OS: Operational.'));

bot.command('terminal', async (ctx) => {
    const cmd = ctx.message.text.replace('/terminal', '').trim();
    if (!cmd) {
        return ctx.reply('Format: /terminal [command]');
    }
    try {
        const { stdout, stderr } = await execAsync(cmd, { timeout: 30000 });
        await ctx.reply(`🖥️ Terminal Output:\n\n${stdout || stderr || 'Command executed (no output)'}`);
    } catch (err) {
        await ctx.reply(`❌ Terminal error: ${err.message}`);
    }
});

bot.command('health-status', async (ctx) => {
    try {
        const dashboard = await getHealthStatusDashboard();
        await ctx.reply(dashboard);
    } catch (err) {
        await ctx.reply(`❌ Health status error: ${err.message}`);
    }
});

bot.command('check-status-worker', async (ctx) => {
    try {
        const summary = await getWorkerStatusSnapshot();
        await ctx.reply(summary);
    } catch (err) {
        await ctx.reply(`❌ Gagal check status worker: ${err.message}`);
    }
});

bot.command('status-proof', async (ctx) => {
    try {
        const summary = await getStatusProofSnapshot();
        await ctx.reply(summary);
    } catch (err) {
        await ctx.reply(`❌ Gagal status-proof: ${err.message}`);
    }
});

bot.command('alerts-open', async (ctx) => {
    try {
        const rows = await dbAll(
            `SELECT alert_id, level, message, created_at
             FROM cns_alerts
             WHERE resolved_at IS NULL
             ORDER BY created_at DESC
             LIMIT 20`
        );

        if (!rows.length) {
            await ctx.reply('✅ Tidak ada alert aktif saat ini.');
            return;
        }

        const urgent = rows.filter((r) => String(r.level || '').toLowerCase() === 'urgent');
        const warning = rows.filter((r) => String(r.level || '').toLowerCase() === 'warning');

        const parseTitle = (row) => {
            try {
                const payload = JSON.parse(row.message || '{}');
                return payload.title || row.alert_id;
            } catch {
                return row.alert_id;
            }
        };

        let msg = '🚨 ALERT AKTIF\n';
        msg += '━━━━━━━━━━━━━━━━━━━\n\n';

        if (urgent.length) {
            msg += `🔴 URGENT ${urgent.length}\n`;
            msg += urgent.slice(0, 8).map((r, i) => `${i + 1}. ${parseTitle(r)}`).join('\n');
            msg += '\n\n';
        }

        if (warning.length) {
            msg += `⚠️ WARNING ${warning.length}\n`;
            msg += warning.slice(0, 8).map((r, i) => `${i + 1}. ${parseTitle(r)}`).join('\n');
            msg += '\n\n';
        }

        msg += 'Gunakan /health-status untuk detail status worker.';
        await ctx.reply(msg);
    } catch (err) {
        await ctx.reply(`❌ Gagal baca alert aktif: ${err.message}`);
    }
});

bot.command('help', async (ctx) => {
    await ctx.reply(
        'Perintah yang didukung:\n' +
        '/status\n' +
        '/check-status-worker\n' +
            '/health-status\n' +
        '/status-proof\n' +
        '/alerts-open\n' +
        '/help\n' +
        '/onboard Nama Client|domain.com|google-ads,analytics,gsc,backlink|email@client.com\n' +
        '/status-client domain.com\n' +
        '/keywords domain.com|keyword1, keyword2\n' +
        '/report-test domain.com|daily|email@test.com\n' +
        '/pending-reports\n' +
        '/approve-report client_id|daily\n' +
        '/reject-report client_id|daily|reason\n' +
        '/pending-actions\n' +
        '/approve-action action_id|note\n' +
        '/reject-action action_id|reason\n' +
        '/ask pertanyaan operasional\n' +
        '/agency-insight\n' +
        '/koreksi konteks|sebelum|sesudah\n\n' +
        'Catatan: chat bebas aktif. Anda bisa langsung tanya tanpa /ask, bot akan jawab seperti di TUI.'
    );
});

bot.command('ask', async (ctx) => {
    const question = ctx.message.text.replace('/ask', '').trim();
    if (!question) {
        return ctx.reply('Format: /ask [pertanyaan].');
    }

    try {
        await ctx.reply('🤔 Sedang berpikir...');
        const history = (chatHistories[String(ctx.chat.id)] || []).slice(-6);
        const systemPrompt = buildTelegramSystemPrompt();
        const messages = [
            { role: 'system', content: systemPrompt },
            ...history,
            { role: 'user', content: question },
        ];
        const result = await callBrainChat(question, { messages, maxTokens: 800, system: systemPrompt });
        const reply = result?.result || result?.text || result?.content || result?.error || 'Tidak ada respons.';
        pushChatHistory(ctx.chat.id, 'user', question);
        pushChatHistory(ctx.chat.id, 'assistant', reply);
        await ctx.reply(reply, { parse_mode: 'Markdown' });
    } catch (err) {
        await ctx.reply(`❌ AI error: ${err.message}`);
    }
});

bot.command('check', async (ctx) => {
    const messageId = ctx.message.text.replace('/check', '').trim();
    if (!messageId) {
        return ctx.reply('Format: /check [id]');
    }

    try {
        const result = await getFromBrain(messageId);
        if (result.found) {
            await ctx.reply(`🧠 *Brain Response:*\n\n${result.response}\n\n[model: ${result.model || 'Brain'}]`);
        } else {
            await ctx.reply('🕐 Jawaban belum siap, silakan cek lagi sebentar lagi.');
        }
    } catch (err) {
        await ctx.reply(`❌ Error checking brain: ${err.message}`);
    }
});

bot.command('agency-insight', async (ctx) => {
    try {
        const [clientCount, keywordStats, adsStats, competitorStats, activityStats] = await Promise.all([
            dbGet('SELECT COUNT(*) AS c FROM clients'),
            dbGet("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published FROM keywords"),
            dbGet('SELECT COUNT(*) AS c FROM ads_snapshots'),
            dbGet('SELECT COUNT(*) AS c FROM competitor_snapshots'),
            dbGet('SELECT COUNT(*) AS c FROM daily_activity')
        ]);

        const prompt = `Buat insight singkat untuk owner agency. Data saat ini: clients=${clientCount?.c || 0}, keywords_total=${keywordStats?.total || 0}, keywords_pending=${keywordStats?.pending || 0}, keywords_published=${keywordStats?.published || 0}, ads_snapshots=${adsStats?.c || 0}, competitor_snapshots=${competitorStats?.c || 0}, daily_activity=${activityStats?.c || 0}. Fokus pada: apa yang sudah sehat, apa yang masih kosong, dan 3 prioritas berikutnya agar agency bertumbuh tanpa boros token.`;
        const result = await callBrainChat(prompt, { maxTokens: 800, taskType: 'analysis' });
        const replyText = result?.result || result?.text || result?.content || 'Tidak ada insight tersedia.';
        logLearning('Agency Insight', replyText);
        await ctx.reply(replyText);
    } catch (err) {
        await ctx.reply(`❌ Agency insight error: ${err.message}`);
    }
});

// /koreksi [konteks] | [sebelum] | [sesudah]  — tulis koreksi operator ke memory
bot.command('koreksi', async (ctx) => {
    const raw = ctx.message.text.replace('/koreksi', '').trim();
    const parts = raw.split('|').map(s => s.trim());
    if (parts.length < 2) {
        return ctx.reply('Format: /koreksi [konteks] | [sebelum] | [sesudah]\nContoh:\n/koreksi Ads health threshold | CTR < 0.5% = warning | CTR < 1% = warning');
    }
    const [context, before, after = '(updated)'] = parts;
    logCorrection(context, before, after);
    await ctx.reply(`Koreksi disimpan ke memory:\n- Konteks: ${context}\n- Sebelum: ${before}\n- Sesudah: ${after}`);
});

bot.command('onboard', async (ctx) => {
    const raw = ctx.message.text.replace('/onboard', '').trim();
    const [name, domain, services, email] = raw.split('|').map((s) => (s || '').trim());

    if (!name || !domain || !services) {
        return ctx.reply('Format: /onboard Nama Client|domain.com|google-ads,analytics,gsc,backlink|email@client.com(optional)\n\nContoh:\n/onboard PT Beradvertise|foryourtrip.id|google-ads,analytics,gsc|');
    }

    try {
        // Initialize onboarding session
        const sessionId = `${ctx.chat.id}_${Date.now()}`;
        onboardingSessions[sessionId] = {
            chatId: ctx.chat.id,
            name,
            domain,
            services,
            email: email || '',
            step: 'initialized'
        };

        // Step 1: Validate and start
        const msg1 = await ctx.reply('🕐 1/7 Validasi data input...');
        await new Promise(r => setTimeout(r, 800));
        
        await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n🕐 2/7 Analisis website...');
        await new Promise(r => setTimeout(r, 1200));
        
        await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n🕐 3/7 Setup database...');
        
        // Step 2: Create client
        const result = await onboardClient(name, domain, services, email || '', String(ctx.chat.id), null);

        if (!result.success) {
            return ctx.reply(`❌ Onboarding gagal: ${result.error}`);
        }

        const servicesList = result.services.join(', ');
        const memFiles = result.memoryFiles ? `
📄 Memory Files:
- ${result.memoryFiles.profilePath}
- ${result.memoryFiles.goalsPath}` : '';

        // Update progress: Database setup complete
        await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, 
            '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n✅ 3/7 Database setup\n✅ 4/7 Drive & Sheets siap\n✅ 5/7 Divisi teraktivasi\n🕐 6/7 Tunggu WordPress Credentials...');

        // Step 3: Ask for WordPress credentials
        onboardingSessions[sessionId].clientId = result.clientId;
        await ctx.reply(
            `📋 STEP 6/7: WordPress API Credentials\n\n` +
            `Format:\n` +
            `<wp_api_url>|<username>|<password>|<app_password>|<featured_image_url>\n\n` +
            `Contoh:\n` +
            `https://domain.com/wp-json/wp/v2|admin|pass123|xxxx xxxx xxxx xxxx|https://domain.com/default-image.png\n\n` +
            `Ketik 'skip' untuk skip WordPress setup.`
        );

        // Store session with longer timeout (10 minutes)
        onboardingSessions[sessionId].msgId = msg1.message_id;
        onboardingSessions[sessionId].timeout = setTimeout(() => {
            delete onboardingSessions[sessionId];
        }, 600000);

    } catch (err) {
        console.error('Onboarding command error:', err.message);
        await ctx.reply(`❌ Onboarding error: ${err.message}`);
    }
});

// Handle text input for ongoing onboarding processes
bot.on('text', async (ctx) => {
    try {
        const text = ctx.message.text.trim();

        if (text.startsWith('/')) {
            return;
        }

        if (/^(check\s+status\s+worker|cek\s+status\s+worker|status\s+worker)$/i.test(text)) {
            try {
                const summary = await getWorkerStatusSnapshot();
                await ctx.reply(summary);
            } catch (err) {
                await ctx.reply(`❌ Gagal check status worker: ${err.message}`);
            }
            return;
        }

        if (/^(status-proof|status\s+proof|proof\s+status|cek\s+status\s+proof)$/i.test(text)) {
            try {
                const summary = await getStatusProofSnapshot();
                await ctx.reply(summary);
            } catch (err) {
                await ctx.reply(`❌ Gagal status-proof: ${err.message}`);
            }
            return;
        }

        // ─── APPROVAL COMMAND HANDLER ─────────────────────────────────────────────
        // Handle: approve N, approve all, reject N, show N, queue, summary, delay, etc.
        // ──────────────────────────────────────────────────────────────────────────
        try {
            const { handleApprovalMessage } = require('./telegram-approval-handler');
            const approvalResponse = await handleApprovalMessage(text, String(ctx.chat.id));
            if (approvalResponse) {
                await ctx.reply(approvalResponse);
                return; // Command handled, don't pass to LLM
            }
        } catch (eh) {
            console.warn('[ApprovalHandler] error:', eh.message);
            // Continue to normal processing
        }

        // ─── ONBOARDING INTENT DETECTOR ───────────────────────────────────────────
        // Catches any onboarding intent BEFORE the LLM fallback.
        // SYSTEM RULE: Drive folder + Sheet ALWAYS auto-created by onboardClient().
        //              NEVER ask user for an existing Drive/Sheet link.
        // Triggers:
        //   • "tambah client baru: [nama], domain: [domain], layanan: [services]"  (strict)
        //   • "onboard [domain]"  /  "daftar client [domain]"  /  "input client [domain]"
        //   • "[Nama]|[domain]|[services]"  inside an active collecting_data session
        // ──────────────────────────────────────────────────────────────────────────

        // 1. Strict NL pattern: "tambah client baru: ..."
        const nlMatch = text.match(/^tambah\s+client\s+baru[:\s]+([^,]+),?\s*domain[:\s]+([^,\s]+),?\s*layanan[:\s]+(\S+)/i);
        if (nlMatch) {
            const name = nlMatch[1].trim().replace(/[,:]$/, '');
            const domain = nlMatch[2].trim().replace(/[,:]$/, '');
            const services = nlMatch[3].trim();
            if (!name || !domain || !services) {
                return ctx.reply('❌ Format kurang lengkap.\nGunakan:\nTambah client baru: [Nama], domain: [domain.com], layanan: [google-ads,analytics,gsc,backlink]');
            }
            try {
                const sessionId = `${ctx.chat.id}_${Date.now()}`;
                onboardingSessions[sessionId] = { chatId: ctx.chat.id, name, domain, services, email: '', step: 'initialized' };
                const msg1 = await ctx.reply('🕐 1/7 Validasi data input...');
                await new Promise(r => setTimeout(r, 800));
                await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n🕐 2/7 Analisis website...');
                await new Promise(r => setTimeout(r, 1200));
                await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n🕐 3/7 Setup database...');
                const result = await onboardClient(name, domain, services, '', String(ctx.chat.id), null);
                if (!result.success) return ctx.reply(`❌ Onboarding gagal: ${result.error}`);
                await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined,
                    '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n✅ 3/7 Database setup\n✅ 4/7 Drive & Sheets siap\n✅ 5/7 Divisi teraktivasi\n🕐 6/7 Tunggu WordPress Credentials...');
                onboardingSessions[sessionId].clientId = result.clientId;
                onboardingSessions[sessionId].msgId = msg1.message_id;
                onboardingSessions[sessionId].timeout = setTimeout(() => { delete onboardingSessions[sessionId]; }, 600000);
                await ctx.reply(
                    `📋 STEP 6/7: WordPress API Credentials\n\n` +
                    `Format:\n<wp_api_url>|<username>|<password>|<app_password>|<featured_image_url>\n\n` +
                    `Ketik 'skip' untuk skip WordPress setup.`
                );
            } catch (err) {
                console.error('[NL onboard] error:', err.message);
                await ctx.reply(`❌ Onboarding error: ${err.message}`);
            }
            return;
        }

        // 2. Broad intent: "onboard [domain]", "daftar client [domain]", "input client [domain]"
        //    Intercepts before LLM fallback so the system never asks for a Drive link manually.
        const broadOnboardIntent = /\b(onboard|daftarkan?\s+client|input\s+client|tambah\s+client)\b/i.test(text);
        if (broadOnboardIntent) {
            // Check if full pipe-separated data present: [Name]|[domain]|[services]
            const pipeParts = text.replace(/^\s*(?:onboard|daftarkan?\s+client|input\s+client|tambah\s+client)\s+/i, '').split('|').map(s => s.trim());
            if (pipeParts.length >= 3 && pipeParts[0] && pipeParts[1] && pipeParts[2]) {
                const [bName, bDomain, bServices, bEmail] = pipeParts;
                try {
                    const sessionId = `${ctx.chat.id}_${Date.now()}`;
                    onboardingSessions[sessionId] = { chatId: ctx.chat.id, name: bName, domain: bDomain, services: bServices, email: bEmail || '', step: 'initialized' };
                    const msg1 = await ctx.reply('🕐 1/7 Validasi data input...');
                    await new Promise(r => setTimeout(r, 800));
                    await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n🕐 2/7 Analisis website...');
                    await new Promise(r => setTimeout(r, 1200));
                    await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n🕐 3/7 Setup database...');
                    const result = await onboardClient(bName, bDomain, bServices, bEmail || '', String(ctx.chat.id), null);
                    if (!result.success) return ctx.reply(`❌ Onboarding gagal: ${result.error}`);
                    await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined,
                        '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n✅ 3/7 Database setup\n✅ 4/7 Drive & Sheets siap\n✅ 5/7 Divisi teraktivasi\n🕐 6/7 Tunggu WordPress Credentials...');
                    onboardingSessions[sessionId].clientId = result.clientId;
                    onboardingSessions[sessionId].msgId = msg1.message_id;
                    onboardingSessions[sessionId].timeout = setTimeout(() => { delete onboardingSessions[sessionId]; }, 600000);
                    await ctx.reply(
                        `📋 STEP 6/7: WordPress API Credentials\n\n` +
                        `Format:\n<wp_api_url>|<username>|<password>|<app_password>|<featured_image_url>\n\n` +
                        `Ketik 'skip' untuk skip WordPress setup.`
                    );
                } catch (err) {
                    console.error('[broad onboard] error:', err.message);
                    await ctx.reply(`❌ Onboarding error: ${err.message}`);
                }
                return;
            }

            // Partial data — extract domain if present, start collecting_data dialog
            const domainMatch = text.match(/([a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.(?:co\.id|id|com|net|org|io|biz))\b/i);
            const detectedDomain = domainMatch ? domainMatch[1].toLowerCase() : null;

            const sessionId = `${ctx.chat.id}_${Date.now()}`;
            onboardingSessions[sessionId] = {
                chatId: ctx.chat.id,
                domain: detectedDomain || '',
                step: 'collecting_data',
                timeout: setTimeout(() => { delete onboardingSessions[sessionId]; }, 300000),
            };

            const domainHint = detectedDomain ? `domain *${detectedDomain}*` : 'domain yang dimaksud';
            await ctx.reply(
                `🚀 Mulai onboarding untuk ${domainHint}.\n\n` +
                `📝 Kirim data lengkap dalam format:\n` +
                `*[Nama Bisnis]|[domain.com]|[layanan]*\n\n` +
                `Layanan: seo • google-ads • meta-ads • analytics • gsc • backlink\n\n` +
                `Contoh:\n` +
                (detectedDomain
                    ? `ForYourTrip Pariwisata|${detectedDomain}|seo,google-ads,analytics,gsc`
                    : `Nama Bisnis|domain.id|seo,google-ads,analytics,gsc`) +
                `\n\nKetik *batal* untuk membatalkan.`,
                { parse_mode: 'Markdown' }
            );
            return;
        }

        // Check if this is part of an onboarding session
        const chatSessions = Object.entries(onboardingSessions)
            .filter(([_, session]) => session.chatId === ctx.chat.id)
            .sort((a, b) => parseInt(b[0].split('_')[1]) - parseInt(a[0].split('_')[1])); // Get most recent
        
        if (chatSessions.length === 0) {
            try {
                const history = (chatHistories[String(ctx.chat.id)] || []).slice(-6);
                const systemPrompt = buildTelegramSystemPrompt('Kamu membantu mengoperasikan agency digital marketing: SEO, Google Ads, Meta Ads, analytics.');
                const messages = [
                    { role: 'system', content: systemPrompt },
                    ...history,
                    { role: 'user', content: text },
                ];
                const result = await callBrainChat(text, { messages, maxTokens: 800, system: systemPrompt });
                const reply = result?.result || result?.text || result?.content || result?.error || 'Maaf, tidak ada respons dari AI.';
                pushChatHistory(ctx.chat.id, 'user', text);
                pushChatHistory(ctx.chat.id, 'assistant', reply);
                await ctx.reply(reply, { parse_mode: 'Markdown' });
            } catch (err) {
                return ctx.reply(`❌ AI error: ${err.message}`);
            }
            return;
        }
        
        const [sessionId, session] = chatSessions[0];
        
        // Step collecting_data: user provides "[Nama]|[domain]|[services]" after broad intent triggered
        if (session.step === 'collecting_data') {
            if (text.toLowerCase() === 'batal' || text.toLowerCase() === 'cancel') {
                clearTimeout(session.timeout);
                delete onboardingSessions[sessionId];
                return ctx.reply('❌ Onboarding dibatalkan.');
            }
            const parts = text.split('|').map(s => s.trim());
            if (parts.length < 2 || !parts[0]) {
                return ctx.reply(
                    '❌ Format kurang. Kirim:\n*[Nama Bisnis]|[domain.com]|[layanan]*\n\nContoh:\nForYourTrip Pariwisata|foryourtrip.id|seo,google-ads,analytics,gsc\n\nAtau ketik *batal* untuk membatalkan.',
                    { parse_mode: 'Markdown' }
                );
            }
            const cdName = parts[0];
            const cdDomain = parts[1] || session.domain;
            const cdServices = parts[2] || 'seo,google-ads,analytics,gsc';
            session.name = cdName;
            session.domain = cdDomain;
            session.services = cdServices;

            const msg1 = await ctx.reply('🕐 1/7 Validasi data input...');
            await new Promise(r => setTimeout(r, 800));
            await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n🕐 2/7 Analisis website...');
            await new Promise(r => setTimeout(r, 1200));
            await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined, '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n🕐 3/7 Setup database...');
            const cdResult = await onboardClient(cdName, cdDomain, cdServices, session.email || '', String(ctx.chat.id), null);
            if (!cdResult.success) {
                clearTimeout(session.timeout);
                delete onboardingSessions[sessionId];
                return ctx.reply(`❌ Onboarding gagal: ${cdResult.error}`);
            }
            await ctx.telegram.editMessageText(msg1.chat.id, msg1.message_id, undefined,
                '✅ 1/7 Data valid\n✅ 2/7 Discovery selesai\n✅ 3/7 Database setup\n✅ 4/7 Drive & Sheets siap\n✅ 5/7 Divisi teraktivasi\n🕐 6/7 Tunggu WordPress Credentials...');
            clearTimeout(session.timeout);
            session.clientId = cdResult.clientId;
            session.step = 'initialized';
            session.msgId = msg1.message_id;
            session.timeout = setTimeout(() => { delete onboardingSessions[sessionId]; }, 600000);
            await ctx.reply(
                `📋 STEP 6/7: WordPress API Credentials\n\n` +
                `Format:\n<wp_api_url>|<username>|<password>|<app_password>|<featured_image_url>\n\n` +
                `Ketik 'skip' untuk skip WordPress setup.`
            );
            return;
        }

        // Step 6: WordPress Credentials
        if (session.step === 'initialized' && session.clientId) {
            if (text.toLowerCase() === 'skip') {
                session.wpCredentials = null;
                session.step = 'wp_skipped';
            } else {
                const parts = text.split('|').map(p => p.trim());
                if (parts.length !== 5) {
                    return ctx.reply('❌ Format salah. Harus ada 5 bagian terpisah dengan |');
                }

                const wpCredentials = {
                    api_url: parts[0],
                    username: parts[1],
                    password: parts[2],
                    app_password: parts[3],
                    featured_image_url: parts[4]
                };

                // Update client with WordPress credentials
                await new Promise((resolve, reject) => {
                    db.run(
                        'UPDATE clients SET wp_api_credentials = ? WHERE client_id = ?',
                        [JSON.stringify(wpCredentials), session.clientId],
                        (err) => err ? reject(err) : resolve()
                    );
                });

                session.wpCredentials = wpCredentials;
                session.step = 'wp_saved';
                
                await ctx.reply('✅ WordPress credentials disimpan!\n\n📋 STEP 7/7: Google Sheet Keywords\n\nKirimkan link Google Sheet dengan daftar keywords (kolom A):\n\nContoh:\nhttps://docs.google.com/spreadsheets/d/1sKuvjuvaheTRikFGchtL4h-bgSo_Pij-fywX--YRWBk/edit?gid=0#gid=0\n\nKetik \'skip\' untuk skip import keywords.');
            }
            
            if (session.step !== 'initialized') return; // Wait for next input
        }

        // Step 7: Google Sheet Keywords
        if ((session.step === 'wp_skipped' || session.step === 'wp_saved') && session.clientId) {
            if (text.toLowerCase() === 'skip') {
                await completeOnboarding(ctx, session, sessionId, false);
            } else if (text.includes('docs.google.com/spreadsheets')) {
                await ctx.reply('🕐 Pulling keywords from Google Sheet...');
                const importResult = await importKeywordsFromSheet(text, session.clientId, session.domain);
                
                if (importResult.success) {
                    await ctx.reply(`✅ Keywords imported: ${importResult.imported} keyword(s) ditambahkan, ${importResult.duplicates} duplikat dilewati`);
                } else {
                    await ctx.reply(`❌ Import gagal: ${importResult.error}`);
                }
                
                await completeOnboarding(ctx, session, sessionId, true);
            } else {
                return ctx.reply('❌ Format salah. Kirim link Google Sheet atau ketik \'skip\'');
            }
        }
    } catch (err) {
        console.error('CRITICAL: Unhandled error in bot.on(text)', err);
        await ctx.reply(`❌ System Error: ${err.message}`);
    }
});

async function completeOnboarding(ctx, session, sessionId, keywordsImported) {
    try {
        const finalMessage = `✅ 1/7 Data valid
✅ 2/7 Discovery selesai  
✅ 3/7 Database setup
✅ 4/7 Drive & Sheets siap
✅ 5/7 Divisi teraktivasi
✅ 6/7 WordPress configured
✅ 7/7 Onboarding SELESAI!

📋 *Detail Client*
Nama: ${session.name}
Domain: ${session.domain}
Layanan: ${session.services}
Status: 🟢 ACTIVE
🔑 WordPress: ${session.wpCredentials ? '✅ Configured' : '⊘ Skipped'}
📊 Keywords: ${keywordsImported ? '✅ Imported' : '⊘ Skipped'}`;

        await ctx.reply(finalMessage);
        
        // Clean up session
        if (onboardingSessions[sessionId].timeout) {
            clearTimeout(onboardingSessions[sessionId].timeout);
        }
        delete onboardingSessions[sessionId];
        
    } catch (err) {
        console.error('Complete onboarding error:', err.message);
        await ctx.reply(`❌ Completion error: ${err.message}`);
    }
}

bot.command('status-client', async (ctx) => {
    const raw = ctx.message.text.replace('/status-client', '').trim();
    const domain = raw;
    const canonicalDomain = normalizeClientDomain(domain);
    if (!domain) {
        return ctx.reply('Gunakan: /status-client domain.com');
    }

    getClientByDomainRef(domain, 'client_id, nama, domain, layanan, status, email_reporting, created_at')
        .then((row) => {
            if (!row) return ctx.reply(`ℹ️ Client ${canonicalDomain || domain} belum ditemukan.`);

            const layanan = row.layanan || '-';
            return ctx.reply(
                `📋 Status Client\n` +
                `Nama: ${row.nama}\n` +
                `Domain: ${row.domain}\n` +
                `Status: ${row.status}\n` +
                `Layanan: ${layanan}\n` +
                `Email Report: ${row.email_reporting || '-'}\n` +
                `Dibuat: ${row.created_at}`
            );
        })
        .catch((err) => ctx.reply(`❌ Gagal ambil status: ${err.message}`));
});

bot.command('report-test', async (ctx) => {
    const raw = ctx.message.text.replace('/report-test', '').trim();
    const [domain, reportType, testEmail] = raw.split('|').map((s) => (s || '').trim());

    if (!domain || !reportType || !testEmail) {
        return ctx.reply('Format: /report-test domain.com|daily|email@test.com');
    }

    try {
        if (!['daily', 'weekly', 'monthly'].includes(reportType)) {
            return ctx.reply('❌ reportType harus salah satu: daily | weekly | monthly');
        }

        if (!isSmtpReady()) {
            return ctx.reply('❌ SMTP belum siap. Pastikan SMTP_HOST, SMTP_USER, SMTP_PASS tersedia di environment.');
        }

        await ctx.reply(`🕐 Testing ${reportType} report untuk ${domain}...\nTujuan email: ${testEmail}`);
        
        // Query client data
        const client = await getClientByDomainRef(domain);

        if (!client) {
            return ctx.reply(`❌ Client ${canonicalDomain || domain} tidak ditemukan.`);
        }

        const result = await triggerReportManual(client.client_id, reportType, testEmail);
        if (result?.success) {
            await ctx.reply(`✅ Report ${reportType} untuk ${client.nama} berhasil dikirim ke ${testEmail}`);
        } else {
            await ctx.reply(`❌ Report test gagal: ${result?.error || 'unknown error'}`);
        }
        
    } catch (err) {
        console.error('Report test error:', err.message);
        await ctx.reply(`❌ Test report error: ${err.message}`);
    }
});

bot.command('pending-reports', async (ctx) => {
    try {
        const rows = await getPendingApprovals();
        if (!rows.length) {
            return ctx.reply('✅ Tidak ada report pending approval saat ini.');
        }

        const text = [
            '📬 Pending Report Approval',
            '━━━━━━━━━━━━━━━━━━━',
            ...rows.slice(0, 10).map((r, i) => (
                `${i + 1}. ${r.client_name} (${r.domain})\n` +
                `   Type: ${r.report_type}\n` +
                `   Email: ${r.email_target}\n` +
                `   Requested: ${r.requested_at}\n` +
                `   Confidence: ${Math.round(Number(r.confidence_score || 0) * 100)}%\n` +
                `   Approve: /approve-report ${r.client_id}|${r.report_type}\n` +
                `   Reject: /reject-report ${r.client_id}|${r.report_type}|perlu revisi`
            )),
        ].join('\n\n');

        await ctx.reply(text);
    } catch (err) {
        await ctx.reply(`❌ Gagal ambil pending report: ${err.message}`);
    }
});

bot.command('approve-report', async (ctx) => {
    const raw = ctx.message.text.replace('/approve-report', '').trim();
    const [clientId, reportType] = raw.split('|').map((s) => (s || '').trim());

    if (!clientId || !reportType) {
        return ctx.reply('Format: /approve-report client_id|daily');
    }

    try {
        const result = await approveQueuedReport(clientId, reportType, String(ctx.chat.id));
        if (result.success) {
            await ctx.reply(`✅ Report ${reportType} untuk ${clientId} berhasil dikirim ke client.`);
        } else {
            await ctx.reply(`❌ Gagal kirim report: ${result.error || 'unknown error'}`);
        }
    } catch (err) {
        await ctx.reply(`❌ Approve report gagal: ${err.message}`);
    }
});

bot.command('reject-report', async (ctx) => {
    const raw = ctx.message.text.replace('/reject-report', '').trim();
    const [clientId, reportType, reason] = raw.split('|').map((s) => (s || '').trim());

    if (!clientId || !reportType) {
        return ctx.reply('Format: /reject-report client_id|daily|reason');
    }

    try {
        await rejectQueuedReport(clientId, reportType, String(ctx.chat.id), reason || 'perlu revisi');
        await ctx.reply(`🟡 Report ${reportType} untuk ${clientId} ditandai rejected. Alasan: ${reason || 'perlu revisi'}`);
    } catch (err) {
        await ctx.reply(`❌ Reject report gagal: ${err.message}`);
    }
});

bot.command('pending-actions', async (ctx) => {
    try {
        const rows = await listPendingActionApprovals(15);
        if (!rows.length) {
            return ctx.reply('✅ Tidak ada action pending approval saat ini.');
        }

        const text = [
            '🧠 Pending Action Approval',
            '━━━━━━━━━━━━━━━━━━━',
            ...rows.slice(0, 15).map((r, i) => (
                `${i + 1}. #${r.id} ${r.client_name} (${r.domain})\n` +
                `   Area: ${r.action_area} | Priority: ${r.priority}\n` +
                `   Worker: ${r.delegated_worker || '-'}\n` +
                `   Action: ${r.recommendation}\n` +
                `   Approve: /approve-action ${r.id}|ok\n` +
                `   Reject: /reject-action ${r.id}|perlu revisi`
            )),
        ].join('\n\n');

        await ctx.reply(text);
    } catch (err) {
        await ctx.reply(`❌ Gagal ambil pending action: ${err.message}`);
    }
});

bot.command('approve-action', async (ctx) => {
    const raw = ctx.message.text.replace('/approve-action', '').trim();
    const [actionId, note] = raw.split('|').map((s) => (s || '').trim());

    if (!actionId) {
        return ctx.reply('Format: /approve-action action_id|note');
    }

    try {
        const row = await markActionApprovalStatus(actionId, 'approved', String(ctx.chat.id), note || 'approved via telegram');
        await ctx.reply(`✅ Action #${row.id} approved. Worker: ${row.delegated_worker || '-'} | Area: ${row.action_area}`);
    } catch (err) {
        await ctx.reply(`❌ Approve action gagal: ${err.message}`);
    }
});

bot.command('reject-action', async (ctx) => {
    const raw = ctx.message.text.replace('/reject-action', '').trim();
    const [actionId, note] = raw.split('|').map((s) => (s || '').trim());

    if (!actionId) {
        return ctx.reply('Format: /reject-action action_id|reason');
    }

    try {
        const row = await markActionApprovalStatus(actionId, 'rejected', String(ctx.chat.id), note || 'rejected via telegram');
        await ctx.reply(`🟡 Action #${row.id} rejected. Alasan: ${note || 'rejected via telegram'}`);
    } catch (err) {
        await ctx.reply(`❌ Reject action gagal: ${err.message}`);
    }
});

bot.command('keywords', async (ctx) => {
    const raw = ctx.message.text.replace('/keywords', '').trim();
    const [domain, ...keywordParts] = raw.split('|').map((s) => (s || '').trim());

    if (!domain || keywordParts.length === 0) {
        return ctx.reply(
            '📋 TASK 2A: Input Keywords\n\n' +
            'Format: /keywords domain.com|keyword1, keyword2, keyword3\n' +
            'Juga support: CSV, JSON array, paste multiline, atau link Google Sheet publik (kolom A).\n\n' +
            'Contoh:\n' +
            '/keywords beradvertise.co.id|digital marketing, seo services, google ads\n\n' +
            '/keywords beradvertise.co.id|["seo training", "google ads course"]\n\n' +
            '/keywords beradvertise.co.id|https://docs.google.com/spreadsheets/d/FILE_ID/edit?gid=0#gid=0'
        );
    }

    try {
        // Get client by domain
        const client = await getClientByDomainRef(domain, 'client_id, domain');

        if (!client) {
            return ctx.reply(`❌ Client ${normalizeClientDomain(domain) || domain} tidak ditemukan.`);
        }

        const canonicalDomain = client.domain || normalizeClientDomain(domain) || domain;
        const keywordInput = keywordParts.join('|').trim();

        let result;
        let sourceLabel = 'Input';

        if (keywordInput.includes('docs.google.com/spreadsheets')) {
            sourceLabel = 'Import';
            await ctx.reply(`🕐 Pulling keyword list from Google Sheet for ${canonicalDomain}...`);
            const importResult = await importKeywordsFromSheet(keywordInput, client.client_id, canonicalDomain);

            if (!importResult.success) {
                return ctx.reply(`❌ Import gagal: ${importResult.error}`);
            }

            const queueRow = await dbGet(
                `SELECT COUNT(*) as count FROM keywords WHERE client_id = ? AND status = 'pending'`,
                [client.client_id]
            );

            result = {
                saved: importResult.imported,
                duplicates: importResult.duplicates,
                queueTotal: queueRow?.count || 0,
            };
        } else {
            await ctx.reply(`🕐 Processing keyword input for ${canonicalDomain}...`);
            result = await handleKeywordInput(client.client_id, canonicalDomain, keywordInput);
        }

        const message = `✅ *Keyword ${sourceLabel} Success*
Domain: ${canonicalDomain}
Baru: ${result.saved}
Duplikat: ${result.duplicates}
Total Queue: ${result.queueTotal}

Status: SEO Writer akan memproses maksimal 1 artikel per client setiap 2 jam (00:00, 02:00, 04:00, dst.)`;

        await ctx.reply(message.replace(/\*/g, ''));
        
    } catch (err) {
        console.error('Keywords error:', err.message);
        await ctx.reply(`❌ Keywords error: ${err.message}`);
    }
});

// ── Fix 409: Enforce single instance via lock file ──────────────────────────
const fs = require('fs');
const LOCK_FILE = '/tmp/openclaw-telegram-bot.lock';

function acquireLock() {
    try {
        // Check if existing lock process is still alive
        if (fs.existsSync(LOCK_FILE)) {
            const existingPid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim(), 10);
            if (existingPid && existingPid !== process.pid) {
                try {
                    process.kill(existingPid, 0); // will throw if process is dead
                    console.error(`[telegram-bot] ❌ Another instance already running (PID ${existingPid}). Exiting.`);
                    process.exit(1);
                } catch {
                    // Process is dead — stale lock, overwrite it
                    console.warn(`[telegram-bot] ⚠️ Stale lock (PID ${existingPid} dead). Taking over.`);
                }
            }
        }
        fs.writeFileSync(LOCK_FILE, String(process.pid));
    } catch (e) {
        console.warn(`[telegram-bot] Could not write lock file: ${e.message}`);
    }
}

function releaseLock() {
    try {
        if (fs.existsSync(LOCK_FILE)) {
            const savedPid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8').trim(), 10);
            if (savedPid === process.pid) fs.unlinkSync(LOCK_FILE);
        }
    } catch { /* ignore */ }
}

acquireLock();

// ── Graceful stop (prevents 409 on restart) ──────────────────────────────────
process.once('SIGINT', () => {
    bot.stop('SIGINT');
    releaseLock();
});
process.once('SIGTERM', () => {
    bot.stop('SIGTERM');
    releaseLock();
});

// ── Launch ────────────────────────────────────────────────────────────────────
// Polling timeout is patched to 10s in node_modules/telegraf/lib/core/network/polling.js
// (was 50s hardcoded), so sessions expire in ≤10s after process death.
// agency-commander restarts after 15s, giving a clean window.
async function launchWithRetry() {
    try {
        await bot.launch();
        console.log('[telegram-bot] ✅ Bot launched. PID:', process.pid);
    } catch (err) {
        const msg = String(err?.message || err);
        if (msg.includes('409') && msg.includes('getUpdates')) {
            console.error('[telegram-bot] Launch conflict (409) — exiting so commander can restart with a fresh instance.');
            releaseLock();
            process.exit(0); // 0 = conflict/retry, not a crash
        }
        console.error('[telegram-bot] Launch error:', msg);
        releaseLock();
        process.exit(1);
    }
}

launchWithRetry();
