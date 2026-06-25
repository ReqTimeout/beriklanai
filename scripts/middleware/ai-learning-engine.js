/**
 * AI Learning Engine
 * Reads client data from all sources → builds RAG context → runs marketing analysis
 * → stores insights/strategy in DB → powers future recommendations
 *
 * Uses: OpenRouter (free models) → NVAPI Kimi K2 fallback → deterministic fallback
 * Principles: Summarize + compact tokens, read RAG history, find winning strategies
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
// execFile removed — notifyGatewayBrain uses direct HTTPS to avoid OpenClaw AI token usage
const { optimizeRequest } = require('./token-optimizer');
const { callGeminiStrategy } = require('./gemini-strategist');
const { resolveClientMemoryArtifacts } = require('../utils/client-awareness');
const {
    ensureCanonicalMemoryRoots,
    getColdDir,
    getHotDir,
    getSelfEvolvingRoot,
    getWarmDir,
} = require('../utils/memory-paths');

const WORKSPACE = '/root/.openclaw/workspace';

const DB_PATH = '/root/.openclaw/workspace/agency.db';

// ─── DB helpers ───────────────────────────────────────────────────────────────
function dbrun(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.run(sql, params, function (err) {
            db.close();
            if (err) reject(err); else resolve(this);
        });
    });
}

function dbget(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.get(sql, params, (err, row) => {
            db.close();
            if (err) reject(err); else resolve(row || null);
        });
    });
}

function dball(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
        db.all(sql, params, (err, rows) => {
            db.close();
            if (err) reject(err); else resolve(rows || []);
        });
    });
}

function readFileIfExists(filePath, maxChars = 4000) {
    try {
        if (!filePath || !fs.existsSync(filePath)) return '';
        return String(fs.readFileSync(filePath, 'utf8') || '').slice(0, maxChars);
    } catch (_) {
        return '';
    }
}

function loadClientMemoryContext(client) {
    const artifacts = resolveClientMemoryArtifacts(client || {});

    return {
        profile: readFileIfExists(artifacts.profilePath, 6000),
        goals: readFileIfExists(artifacts.goalsPath, 4000),
    };
}

// ─── Ensure tables ────────────────────────────────────────────────────────────
async function ensureAILearningTables() {
    await dbrun(`CREATE TABLE IF NOT EXISTS ai_learning_jobs (
        id INTEGER PRIMARY KEY,
        client_id TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        progress INTEGER DEFAULT 0,
        current_step TEXT,
        result_summary TEXT,
        error TEXT,
        triggered_by TEXT DEFAULT 'manual',
        started_at DATETIME,
        completed_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await dbrun(`CREATE TABLE IF NOT EXISTS client_data_status (
        client_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        row_count INTEGER DEFAULT 0,
        last_date TEXT,
        last_import_at DATETIME,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (client_id, platform)
    )`);
}

// ─── Data status per client per platform ─────────────────────────────────────
async function getClientDataStatus(clientId) {
    await ensureAILearningTables();

    const platforms = {
        'google-ads': null,
        'meta-ads': null,
        'analytics': null,
        'gsc': null,
    };

    // Check ads_daily_learning
    const adsRows = await dball(
        `SELECT COUNT(*) as cnt, MAX(date_ymd) as last, MIN(date_ymd) as first
         FROM ads_daily_learning WHERE client_id=?`,
        [clientId]
    );
    if (adsRows[0]?.cnt > 0) {
        platforms['google-ads'] = { count: adsRows[0].cnt, lastDate: adsRows[0].last, firstDate: adsRows[0].first };
    }

    // Check ads_snapshots for meta-ads
    const metaRows = await dball(
        `SELECT COUNT(*) as cnt, MAX(timestamp) as last
         FROM ads_snapshots WHERE client_id=? AND platform='meta'`,
        [clientId]
    );
    if (metaRows[0]?.cnt > 0) {
        platforms['meta-ads'] = { count: metaRows[0].cnt, lastDate: metaRows[0].last };
    }

    // Check report_cache for analytics
    const analyticsRows = await dball(
        `SELECT COUNT(*) as cnt, MAX(created_at) as last
         FROM report_cache WHERE client_id=? AND report_type LIKE '%analytics%'`,
        [clientId]
    );
    if (analyticsRows[0]?.cnt > 0) {
        platforms['analytics'] = { count: analyticsRows[0].cnt, lastDate: analyticsRows[0].last };
    }

    // Check report_cache for GSC
    const gscRows = await dball(
        `SELECT COUNT(*) as cnt, MAX(created_at) as last
         FROM report_cache WHERE client_id=? AND (report_type LIKE '%gsc%' OR report_type LIKE '%search%')`,
        [clientId]
    );
    if (gscRows[0]?.cnt > 0) {
        platforms['gsc'] = { count: gscRows[0].cnt, lastDate: gscRows[0].last };
    }

    // Check client_data_status overrides (manual imports)
    const manualRows = await dball(
        `SELECT platform, row_count, last_date, last_import_at FROM client_data_status WHERE client_id=?`,
        [clientId]
    );
    for (const r of manualRows) {
        if (r.row_count > 0) {
            platforms[r.platform] = {
                count: r.row_count,
                lastDate: r.last_date,
                importedAt: r.last_import_at,
            };
        }
    }

    return platforms;
}

// Bulk data status for all clients
async function getAllClientsDataStatus() {
    await ensureAILearningTables();
    const clients = await dball(`SELECT client_id FROM clients WHERE status != 'deleted'`);
    const result = {};
    for (const c of clients) {
        result[c.client_id] = await getClientDataStatus(c.client_id);
    }
    return result;
}

// ─── Record manual import to data_status ─────────────────────────────────────
async function recordDataImport(clientId, platform, rowCount, lastDate) {
    await ensureAILearningTables();
    await dbrun(
        `INSERT INTO client_data_status (client_id, platform, row_count, last_date, last_import_at)
         VALUES (?,?,?,?,CURRENT_TIMESTAMP)
         ON CONFLICT(client_id, platform) DO UPDATE SET
           row_count = row_count + excluded.row_count,
           last_date = CASE WHEN excluded.last_date > last_date THEN excluded.last_date ELSE last_date END,
           last_import_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP`,
        [clientId, platform, rowCount, lastDate || null]
    );
}

// ─── Get active learning job for client ──────────────────────────────────────
async function getActiveLearningJob(clientId) {
    return dbget(
        `SELECT * FROM ai_learning_jobs WHERE client_id=? AND status IN ('pending','running')
         ORDER BY created_at DESC LIMIT 1`,
        [clientId]
    );
}

async function getLastCompletedLearningJob(clientId) {
    return dbget(
        `SELECT * FROM ai_learning_jobs WHERE client_id=? AND status IN ('completed','failed')
         ORDER BY completed_at DESC LIMIT 1`,
        [clientId]
    );
}

// ─── Client Completeness Validator ───────────────────────────────────────────
/**
 * checkClientCompleteness: cek semua field wajib berdasarkan layanan aktif klien.
 * Mengembalikan { complete: bool, warnings: string[], score: 0-100 }
 */
async function checkClientCompleteness(clientId) {
    const client = await dbget(`SELECT * FROM clients WHERE client_id=?`, [clientId]);
    if (!client) return { complete: false, warnings: ['Client tidak ditemukan'], score: 0 };

    const warnings = [];
    let layanan = [];
    try { layanan = JSON.parse(client.layanan || '[]'); } catch (_) { layanan = []; }
    const kpi = (() => { try { return JSON.parse(client.kpi_targets || '{}'); } catch (_) { return {}; } })();

    // ── Konfigurasi Wajib ─────────────────────────────────────────────────────
    if (!client.ga4_property_id) warnings.push('❌ GA4 Property ID belum dikonfigurasi');
    if (!client.gsc_site_url) warnings.push('❌ GSC Site URL belum dikonfigurasi');
    if ((layanan.includes('google-ads')) && !client.google_ads_customer_id)
        warnings.push('❌ Google Ads Customer ID kosong (layanan google-ads aktif)');
    // Check wp_url: also accept client_credentials platform='wordpress' with account_id as wp_url
    const wpCred = await dbget(
        `SELECT account_id, email FROM client_credentials WHERE client_id=? AND platform='wordpress' ORDER BY created_at DESC LIMIT 1`,
        [clientId]
    ).catch(() => null);
    const effectiveWpUrl = client.wp_url || wpCred?.account_id || null;
    const effectiveWpUser = client.wp_user || wpCred?.email || null;
    if (layanan.includes('seo') && !effectiveWpUrl)
        warnings.push('❌ WordPress URL kosong (layanan seo aktif — tambah credential platform=wordpress)');
    else if (layanan.includes('backlink') && !effectiveWpUrl)
        warnings.push('⚠️ WordPress URL belum diset (layanan backlink — disarankan untuk tracking)');
    if ((layanan.includes('seo')) && !effectiveWpUser)
        warnings.push('⚠️ WordPress credentials belum diset — tambah via "Add Credential" (platform=wordpress, email=username, account_id=wp_url)');
    if (layanan.includes('meta') && !client.meta_ad_account_id)
        warnings.push('❌ Meta Ad Account ID kosong (layanan meta aktif)');
    if (!client.telegram_chat_id || String(client.telegram_chat_id).includes('XXX'))
        warnings.push('⚠️ Telegram Chat ID placeholder — laporan tidak akan terkirim ke klien');
    if (!client.report_enabled) warnings.push('⚠️ Laporan otomatis DISABLED (report_enabled=0)');
    if (!kpi.cpa_target || kpi.cpa_target === 0)
        warnings.push('⚠️ KPI target CPA belum diset (gunakan kpi_targets)');

    // ── Ketersediaan Data ─────────────────────────────────────────────────────
    const adsCount = await dbget('SELECT COUNT(*) as n FROM ads_snapshots WHERE client_id=?', [clientId]);
    if (!adsCount || adsCount.n === 0) warnings.push('⚠️ Belum ada data ads — jalankan ads-monitor dulu');

    const funnelCount = await dbget('SELECT COUNT(*) as n FROM daily_funnel_audit WHERE client_id=?', [clientId]);
    if (!funnelCount || funnelCount.n === 0) warnings.push('⚠️ Belum ada data funnel/analytics — jalankan analytics-daily dulu');

    const kwCount = await dbget('SELECT COUNT(*) as n FROM keywords WHERE client_id=?', [clientId]);
    if (layanan.includes('seo') || layanan.includes('gsc')) {
        if (!kwCount || kwCount.n === 0) warnings.push('⚠️ Belum ada data keywords/GSC — jalankan seo-monitor dulu');
    }

    const memCount = await dbget('SELECT COUNT(*) as n FROM client_memory_index WHERE client_id=?', [clientId]);
    if (!memCount || memCount.n === 0) warnings.push('⚠️ Memory index kosong — AI Learning belum pernah dijalankan');

    // ── Score ─────────────────────────────────────────────────────────────────
    const criticals = warnings.filter(w => w.startsWith('❌')).length;
    const nonCriticals = warnings.filter(w => w.startsWith('⚠️')).length;
    const score = Math.max(0, 100 - (criticals * 20) - (nonCriticals * 5));

    return {
        clientId,
        clientName: client.nama,
        domain: client.domain,
        layanan,
        complete: warnings.length === 0,
        score,
        warnings,
        readyForLearning: criticals === 0, // bisa learning meski ada warning minor
    };
}

// ─── Main AI Learning Pipeline ────────────────────────────────────────────────
async function runClientAILearning(clientId, triggeredBy = 'manual', options = {}) {
    await ensureAILearningTables();
    const blocking = Boolean(options && options.blocking);

    // ─ Pre-flight completeness check ──────────────────────────────────────────
    const completeness = await checkClientCompleteness(clientId).catch(() => null);
    if (completeness && !completeness.readyForLearning) {
        console.warn(`[AI-Learning] Client ${clientId} belum siap (score ${completeness.score}/100):`);
        completeness.warnings.filter(w => w.startsWith('❌')).forEach(w => console.warn(' ', w));
        return {
            status: 'blocked',
            reason: 'Konfigurasi wajib belum lengkap',
            completeness,
        };
    }
    if (completeness && completeness.warnings.length > 0) {
        console.warn(`[AI-Learning] Client ${clientId} — warnings (non-blocking):`,
            completeness.warnings.filter(w => w.startsWith('⚠️')).join('; '));
    }

    // Check if already running
    const active = await getActiveLearningJob(clientId);
    if (active) return { jobId: active.id, status: 'already_running', progress: active.progress, startedAt: active.started_at };

    // Create job
    const jobRes = await dbrun(
        `INSERT INTO ai_learning_jobs (client_id, status, progress, current_step, triggered_by, started_at)
         VALUES (?, 'running', 0, 'Mengumpulkan data...', ?, CURRENT_TIMESTAMP)`,
        [clientId, triggeredBy]
    );
    const jobId = jobRes.lastID;

    if (blocking) {
        await _runLearningAsync(clientId, jobId);
        return { jobId, status: 'completed', progress: 100, startedAt: new Date().toISOString() };
    }

    // Run async (don't await — return job ID immediately)
    _runLearningAsync(clientId, jobId).catch(async (err) => {
        console.error(`[AI-Learning] Fatal error job ${jobId}:`, err.message);
        await dbrun(
            `UPDATE ai_learning_jobs SET status='failed', error=?, completed_at=CURRENT_TIMESTAMP WHERE id=?`,
            [err.message, jobId]
        );
    });

    return { jobId, status: 'started', progress: 0, startedAt: new Date().toISOString() };
}

async function updateJobProgress(jobId, progress, step) {
    await dbrun(
        `UPDATE ai_learning_jobs SET progress=?, current_step=? WHERE id=?`,
        [progress, step, jobId]
    );
}

async function _runLearningAsync(clientId, jobId) {
    try {
        // Step 1: Load client profile
        await updateJobProgress(jobId, 5, 'Memuat profil klien...');
        const client = await dbget(`SELECT * FROM clients WHERE client_id=?`, [clientId]);
        if (!client) throw new Error('Client not found: ' + clientId);

        const domain = client.domain || '';
        const nama = client.nama || domain;
        const services = String(client.layanan || '').split(',').map(s => s.trim()).filter(Boolean);
        const memoryContext = loadClientMemoryContext(client);

        // Step 2: Load data from all platforms
        await updateJobProgress(jobId, 15, 'Memuat data Google Ads...');
        const adsData = await dball(
            `SELECT date_ymd, payload_json FROM ads_daily_learning
             WHERE client_id=? ORDER BY date_ymd DESC LIMIT 90`,
            [clientId]
        );

        await updateJobProgress(jobId, 25, 'Memuat data Meta Ads...');
        const metaData = await dball(
            `SELECT timestamp, clicks, impressions, spend, conversions
             FROM ads_snapshots WHERE client_id=? AND platform='meta'
             ORDER BY timestamp DESC LIMIT 30`,
            [clientId]
        );

        await updateJobProgress(jobId, 35, 'Memuat report analytics...');
        const analyticsData = await dball(
            `SELECT period_key, payload_json FROM report_cache
             WHERE client_id=? AND report_type LIKE '%analytics%'
             ORDER BY created_at DESC LIMIT 30`,
            [clientId]
        );

        await updateJobProgress(jobId, 38, 'Memuat data konversi funnel...');
        const funnelData = await dball(
            `SELECT audit_date, sessions, conversions, bounce_rate, source_medium FROM conversion_funnel_snapshots
             WHERE client_id=? ORDER BY audit_date DESC LIMIT 30`,
            [clientId]
        ).catch(() => []);

        await updateJobProgress(jobId, 40, 'Memuat data GSC...');
        const gscData = await dball(
            `SELECT period_key, payload_json FROM report_cache
             WHERE client_id=? AND (report_type LIKE '%gsc%' OR report_type LIKE '%search%')
             ORDER BY created_at DESC LIMIT 20`,
            [clientId]
        );

        // Also pull GSC from client_pages (actual indexed data)
        const gscPages = await dball(
            `SELECT page_url, page_label, gsc_position, gsc_clicks_30d, gsc_impressions_30d
             FROM client_pages WHERE client_id=? AND gsc_clicks_30d IS NOT NULL
             ORDER BY gsc_clicks_30d DESC LIMIT 20`,
            [clientId]
        ).catch(() => []);
        // Merge page count into coverage
        const effectiveGscCount = gscData.length + gscPages.length;

        // Step 3: Load historical strategies for RAG context
        await updateJobProgress(jobId, 45, 'Memuat strategi historis...');
        const pastStrategies = await dball(
            `SELECT report_type, executive_summary, recommendations_json, confidence_score, created_at
             FROM client_strategy_snapshots WHERE client_id=? ORDER BY created_at DESC LIMIT 5`,
            [clientId]
        );

        const pastInsights = await dbget(
            `SELECT insight_data FROM client_deep_insights WHERE client_id=?`,
            [clientId]
        );

        const objectives = await dball(
            `SELECT objective_type, objective_value, kpi_name, kpi_target FROM client_objectives
             WHERE client_id=? AND status='active'`,
            [clientId]
        );

        // Step 4: Build compact context (token-efficient)
        await updateJobProgress(jobId, 55, 'Membangun konteks analisis...');
        const context = buildCompactContext({
            client: { nama, domain, services },
            memoryContext,
            adsData,
            metaData,
            analyticsData,
            funnelData,
            gscData,
            pastStrategies,
            objectives,
        });

        // Step 5: Run AI analysis via strategy router (default follows OpenClaw config)
        await updateJobProgress(jobId, 65, 'AI sedang menganalisis data dengan strategy router...');
        const prompt = buildMarketingAnalysisPrompt({ nama, domain, services, objectives, memoryContext });

        let aiResult;
        try {
            const systemPrompt = `Kamu adalah Digital Marketing Analyst & Performance Strategist AI untuk agensi OpenClaw.
WAJIB ikuti SOP-OPENCLAW.md. Semua analisis dan rekomendasi HARUS proof-by-data dan sesuai lifecycle phase client.
Gunakan hanya data yang ada di konteks. Jangan halusinasi. Bahasa Indonesia profesional.
Catat insight baru untuk learning — AI harus semakin pintar setiap iterasi.`;
            const llmResult = await callGeminiStrategy(systemPrompt, context + '\n\nPERMINTAAN:\n' + prompt, {
                preferBrain: true,
                thinking: 'low',
                maxOutputTokens: 1600,
                temperature: 0.32,
                timeout: 110,
                groundingChars: 1000,
                maxInputChars: 11000,
                allowWorkerFallback: true,
            });
            if (llmResult.success && llmResult.content) {
                aiResult = llmResult.content;
                console.log(`[AI-Learning] Strategy router ${llmResult.model} responded (${aiResult.length} chars)`);
            } else {
                throw new Error(llmResult.error || 'Strategy router returned empty');
            }
        } catch (aiErr) {
            console.warn(`[AI-Learning] Strategy router failed, using deterministic fallback:`, aiErr.message);
            aiResult = buildDeterministicAnalysis({ nama, domain, adsData, metaData });
        }

        // Step 6: Parse and store insights
        await updateJobProgress(jobId, 80, 'Menyimpan insights ke database...');
        const parsed = parseAIResult(aiResult);

        // Store in client_deep_insights
        await dbrun(
            `INSERT INTO client_deep_insights (client_id, insight_data, updated_at)
             VALUES (?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(client_id) DO UPDATE SET
               insight_data = excluded.insight_data,
               updated_at = CURRENT_TIMESTAMP`,
            [clientId, JSON.stringify({
                summary: parsed.summary,
                strengths: parsed.strengths,
                weaknesses: parsed.weaknesses,
                opportunities: parsed.opportunities,
                winningStrategies: parsed.winningStrategies,
                updatedAt: new Date().toISOString(),
            })]
        );

        // Store strategy snapshot
        const snapRes = await dbrun(
            `INSERT INTO client_strategy_snapshots
             (client_id, report_type, metrics_json, recommendations_json, executive_summary, confidence_score, status)
             VALUES (?, 'ai-learning', ?, ?, ?, ?, 'ready')`,
            [
                clientId,
                JSON.stringify({
                    dataPoints: adsData.length + metaData.length + analyticsData.length,
                    platforms: ['google-ads', 'meta-ads', 'analytics', 'gsc'].filter(p =>
                        (p === 'google-ads' && adsData.length > 0) ||
                        (p === 'meta-ads' && metaData.length > 0) ||
                        (p === 'analytics' && analyticsData.length > 0) ||
                        (p === 'gsc' && gscData.length > 0)
                    ),
                }),
                JSON.stringify(parsed.recommendations),
                parsed.summary,
                parsed.confidence || 0.75,
            ]
        );
        const snapshotId = snapRes.lastID;

        // Build memory index for RAG
        await updateJobProgress(jobId, 90, 'Building memory index (RAG)...');
        await buildRAGMemoryIndex(clientId, parsed, { adsData, metaData, analyticsData, gscData, funnelData, effectiveGscCount });

        // Step 7: Push recommendations into strategy_action_queue
        await updateJobProgress(jobId, 90, 'Membuat action items...');
        await pushRecommendationsToActionQueue(clientId, snapshotId, parsed);

        // Step 7.5: Write to self-evolving loop files
        await updateJobProgress(jobId, 92, 'Updating self-evolving loop...');
        await writeSelfEvolvingData(clientId, nama, parsed).catch(err => {
            console.warn(`[AI-Learning] Self-evolving write failed (non-fatal):`, err.message);
        });

        // Step 8: Notify OpenClaw Gateway brain
        await updateJobProgress(jobId, 96, 'Mengirim summary ke OpenClaw brain...');
        await notifyGatewayBrain(clientId, nama, domain, parsed).catch(err => {
            console.warn(`[AI-Learning] Gateway notify failed (non-fatal):`, err.message);
        });

        // Step 9: Complete
        await updateJobProgress(jobId, 100, 'AI learning selesai');
        await dbrun(
            `UPDATE ai_learning_jobs SET status='completed', progress=100,
             current_step='Selesai', result_summary=?, completed_at=CURRENT_TIMESTAMP WHERE id=?`,
            [parsed.summary?.slice(0, 500) || 'Analysis complete', jobId]
        );

        console.log(`[AI-Learning] Job ${jobId} completed for ${clientId}`);
        return { jobId, status: 'completed' };

    } catch (err) {
        await dbrun(
            `UPDATE ai_learning_jobs SET status='failed', error=?, completed_at=CURRENT_TIMESTAMP WHERE id=?`,
            [err.message, jobId]
        );
        throw err;
    }
}

// ─── Context builder (compact & summarized for token efficiency) ───────────────
function buildCompactContext({ client, memoryContext, adsData, metaData, analyticsData, gscData, pastStrategies, objectives }) {
    const lines = [];

    lines.push(`=== CLIENT: ${client.nama} (${client.domain}) ===`);
    lines.push(`Services: ${client.services.join(', ') || 'unknown'}`);

    if (memoryContext?.profile) {
        lines.push(`\nBUSINESS PROFILE (memory):`);
        lines.push(memoryContext.profile.slice(0, 2500));
    }

    if (memoryContext?.goals) {
        lines.push(`\nCLIENT GOALS (memory):`);
        lines.push(memoryContext.goals.slice(0, 1500));
    }

    if (objectives.length) {
        lines.push(`\nOBJECTIVES:`);
        objectives.slice(0, 3).forEach(o =>
            lines.push(`- ${o.objective_type}: ${o.objective_value} | KPI: ${o.kpi_name}=${o.kpi_target}`)
        );
    }

    // Ads summary (last 30 days, max 20 rows)
    if (adsData.length > 0) {
        lines.push(`\nGOOGLE ADS (${adsData.length} days):`);
        let totalSpend = 0, totalConv = 0, totalClicks = 0, totalImpressions = 0;
        adsData.slice(0, 30).forEach(row => {
            try {
                const p = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
                const m = p?.metrics?.daily || p;
                totalSpend += parseFloat(m?.spend || 0);
                totalConv += parseFloat(m?.conversions || 0);
                totalClicks += parseInt(m?.clicks || 0);
                totalImpressions += parseInt(m?.impressions || 0);
            } catch (_) {}
        });
        const avgCtr = totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(2) : 0;
        const cpa = totalConv > 0 ? (totalSpend / totalConv).toFixed(2) : 0;
        lines.push(`  Total spend: ${totalSpend.toFixed(2)} | Conversions: ${totalConv} | CTR: ${avgCtr}% | CPA: ${cpa}`);
        lines.push(`  Clicks: ${totalClicks} | Impressions: ${totalImpressions}`);

        // Best/worst days
        const withConv = adsData.filter(r => {
            try { const p = JSON.parse(r.payload_json); return (p?.metrics?.daily?.conversions || p?.conversions || 0) > 0; } catch (_) { return false; }
        });
        if (withConv.length > 0) lines.push(`  Converting days: ${withConv.length}/${adsData.length} (${((withConv.length / adsData.length) * 100).toFixed(0)}%)`);
    }

    // Meta summary
    if (metaData.length > 0) {
        lines.push(`\nMETA ADS (${metaData.length} records):`);
        const totalSpend = metaData.reduce((s, r) => s + parseFloat(r.spend || 0), 0);
        const totalConv = metaData.reduce((s, r) => s + parseFloat(r.conversions || 0), 0);
        lines.push(`  Spend: ${totalSpend.toFixed(2)} | Conversions: ${totalConv} | CPA: ${totalConv > 0 ? (totalSpend / totalConv).toFixed(2) : 'N/A'}`);
    }

    // Analytics summary (just keep key lines)
    if (analyticsData.length > 0) {
        lines.push(`\nANALYTICS: ${analyticsData.length} reports cached`);
        const latest = analyticsData[0];
        if (latest) {
            try {
                const p = JSON.parse(latest.payload_json || '{}');
                if (p.sessions) lines.push(`  Sessions: ${p.sessions} | Bounce: ${p.bounceRate}% | Avg Duration: ${p.avgSessionDuration}s`);
            } catch (_) {}
        }
    }

    // GSC summary
    if (gscData.length > 0) {
        lines.push(`\nGSC: ${gscData.length} reports cached`);
    }

    // Past strategies (RAG — key insights only)
    if (pastStrategies.length > 0) {
        lines.push(`\nHISTORICAL STRATEGIES (RAG):`);
        pastStrategies.slice(0, 3).forEach(s => {
            lines.push(`- [${s.report_type}] ${(s.executive_summary || '').slice(0, 150)}`);
            try {
                const recs = JSON.parse(s.recommendations_json || '[]');
                if (Array.isArray(recs) && recs.length > 0) {
                    lines.push(`  Top rec: ${String(recs[0]).slice(0, 100)}`);
                }
            } catch (_) {}
        });
    }

    return lines.join('\n');
}

// ─── Prompt builder ────────────────────────────────────────────────────────────
function buildMarketingAnalysisPrompt({ nama, domain, services, objectives, memoryContext }) {
    const hasBusinessContext = Boolean(memoryContext?.profile || memoryContext?.goals);
    return `Kamu adalah Digital Marketing Analyst & Performance Strategist untuk agensi digital.
WAJIB ikuti SOP-OPENCLAW.md: lifecycle phases, scoring, dan strategi sesuai fase client.

Analisis data klien "${nama}" (${domain}) dan berikan insight berdasarkan:
- data performa
- konteks bisnis klien
- tujuan/KPI client
- historical strategy

ATURAN PENTING:
- WAJIB pahami dulu model bisnis, target market, funnel, dan tujuan client dari context.
- JANGAN pakai label teknis mentah seperti sitemap/about/contact sebagai inti strategi jika bertentangan dengan konteks bisnis.
- Prioritaskan intent bisnis yang paling dekat ke conversion goal client.
- Jika business context tersedia di memory, gunakan itu sebagai sumber kebenaran utama untuk positioning & objective alignment.
${hasBusinessContext ? '- Business context memory tersedia di context dan HARUS dipakai.' : ''}

Berikan:
1. EXECUTIVE SUMMARY (2-3 kalimat, bahasa bisnis)
2. STRENGTHS: Apa yang sedang bekerja baik? (max 3 poin)
3. WEAKNESSES: Masalah utama? (max 3 poin)
4. WINNING STRATEGIES: Strategi terbukti dari data historis (apa yang sudah menghasilkan konversi)
5. RECOMMENDATIONS: 5 aksi konkret untuk meningkatkan performance bulan depan
6. PRIORITY: Mana 1 hal yang paling harus difix HARI INI?

Format output sebagai JSON:
{
  "summary": "...",
  "strengths": ["..."],
  "weaknesses": ["..."],
  "winningStrategies": ["..."],
  "recommendations": ["...", "...", "...", "...", "..."],
  "topPriority": "...",
  "confidence": 0.8
}

Data klien ada di context. Jawab dengan data-driven, spesifik, action-oriented.
Jika data kurang, berikan rekomendasi berdasarkan best practices digital marketing.
Bahasa: Indonesia. Token: hemat dan padat.`;
}

// ─── Parse AI result ───────────────────────────────────────────────────────────
function parseAIResult(aiResult) {
    const text = typeof aiResult === 'string' ? aiResult
        : (aiResult?.prompt || aiResult?.text || aiResult?.content || JSON.stringify(aiResult));

    console.log(`[AI-Learning] Raw AI response (${text.length} chars):`, text.slice(0, 300));

    // Try JSON parse — find the largest valid JSON object
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
        try {
            const parsed = JSON.parse(jsonMatch[0]);
            return {
                summary: parsed.summary || parsed.executive_summary || '',
                strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
                weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses : [],
                winningStrategies: Array.isArray(parsed.winningStrategies) ? parsed.winningStrategies : [],
                recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : [],
                topPriority: parsed.topPriority || '',
                confidence: parseFloat(parsed.confidence || 0.75),
            };
        } catch (_) {
            console.warn(`[AI-Learning] JSON parse failed, trying partial extraction`);
        }
    }

    // Partial JSON extraction: pull out individual fields with regex
    function extractStr(key) {
        const m = text.match(new RegExp('"' + key + '"\\s*:\\s*"([^"]*?)"'));
        return m ? m[1] : '';
    }
    function extractArr(key) {
        const m = text.match(new RegExp('"' + key + '"\\s*:\\s*\\[([^\\]]*?)\\]'));
        if (!m) return [];
        try { return JSON.parse('[' + m[1] + ']'); } catch (_) { return []; }
    }

    const summary = extractStr('summary') || extractStr('executive_summary');
    const strengths = extractArr('strengths');
    const weaknesses = extractArr('weaknesses');
    const recs = extractArr('recommendations');

    if (summary || strengths.length || recs.length) {
        return {
            summary,
            strengths,
            weaknesses,
            winningStrategies: extractArr('winningStrategies'),
            recommendations: recs,
            topPriority: extractStr('topPriority'),
            confidence: 0.65,
        };
    }

    // Last resort fallback
    return {
        summary: text.slice(0, 300),
        strengths: [],
        weaknesses: [],
        winningStrategies: [],
        recommendations: [text.slice(0, 200)],
        topPriority: '',
        confidence: 0.5,
    };
}

// ─── Deterministic fallback ────────────────────────────────────────────────────
function buildDeterministicAnalysis({ nama, domain, adsData, metaData }) {
    const hasAds = adsData.length > 0;
    const hasMeta = metaData.length > 0;
    const totalConv = adsData.reduce((s, r) => {
        try { return s + parseFloat(JSON.parse(r.payload_json)?.metrics?.daily?.conversions || 0); } catch (_) { return s; }
    }, 0);

    return JSON.stringify({
        summary: `${nama} (${domain}) memiliki ${adsData.length} hari data Google Ads. ${totalConv > 0 ? `Total konversi: ${totalConv.toFixed(0)}.` : 'Belum ada data konversi.'} ${hasMeta ? 'Data Meta Ads tersedia.' : 'Data Meta Ads belum ada.'}`,
        strengths: [
            hasAds ? `${adsData.length} hari data Google Ads tersedia untuk analisis` : 'Data perlu dilengkapi',
            hasMeta ? 'Meta Ads tracking aktif' : 'Google Ads sedang berjalan',
        ].filter(Boolean),
        weaknesses: [
            totalConv === 0 ? 'Belum ada data konversi terrekam — perlu cek tracking' : null,
            !hasMeta ? 'Belum ada data Meta Ads untuk cross-channel analysis' : null,
            adsData.length < 7 ? 'Data historis kurang dari 7 hari, analisis terbatas' : null,
        ].filter(Boolean),
        winningStrategies: totalConv > 0
            ? [`Fokus pada ${totalConv.toFixed(0)} hari converting — replikasi setting campaign pada hari tersebut`]
            : ['Upload lebih banyak data historis untuk menemukan winning strategy'],
        recommendations: [
            'Upload data CSV minimal 30 hari untuk analisis yang akurat',
            'Pastikan tracking konversi (Google Tag, Meta Pixel) sudah terpasang',
            'Review keyword negatives — tambahkan kata kunci yang buang budget',
            'Test landing page A/B untuk improve conversion rate',
            'Set up remarketing audience dari existing traffic',
        ],
        topPriority: totalConv === 0
            ? 'Fix konversi tracking — tanpa data ini semua analisis tidak valid'
            : `Replikasi strategi dari ${totalConv.toFixed(0)} konversi yang sudah ada`,
        confidence: 0.6,
    });
}

// ─── RAG Memory Index builder ─────────────────────────────────────────────────
async function buildRAGMemoryIndex(clientId, parsed, rawData) {
    // Pull winning strategies from strategy_action_queue (done actions = confirmed working)
    const doneActions = await dball(
        `SELECT action_area, recommendation FROM strategy_action_queue
         WHERE client_id=? AND status='done'
         ORDER BY last_run_at DESC LIMIT 20`,
        [clientId]
    );
    const dbWinningStrategies = doneActions.length > 0
        ? doneActions.map(r => `[${r.action_area}] ${String(r.recommendation || '').slice(0, 120)}`)
        : (parsed.winningStrategies || []);

    const memories = [
        {
            key: 'ai_learning_summary',
            value: parsed.summary,
        },
        {
            key: 'winning_strategies',
            value: JSON.stringify(dbWinningStrategies),
        },
        {
            key: 'top_priority',
            value: parsed.topPriority,
        },
        {
            key: 'data_coverage',
            value: JSON.stringify({
                ads: rawData.adsData.length,
                meta: rawData.metaData.length,
                analytics: rawData.analyticsData.length + (rawData.funnelData ? rawData.funnelData.length : 0),
                gsc: rawData.effectiveGscCount !== undefined ? rawData.effectiveGscCount : rawData.gscData.length,
                funnel: rawData.funnelData ? rawData.funnelData.length : 0,
                updatedAt: new Date().toISOString(),
            }),
        },
        {
            key: 'last_recommendations',
            value: JSON.stringify(parsed.recommendations),
        },
    ];

    for (const mem of memories) {
        await dbrun(
            `INSERT INTO client_memory_index (client_id, memory_key, memory_value, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(client_id, memory_key) DO UPDATE SET
               memory_value = excluded.memory_value,
               updated_at = CURRENT_TIMESTAMP`,
            [clientId, mem.key, mem.value]
        );
    }

    // ─── Gap E: Write winning strategies back to RAG files ───────────────────
    try {
        const clientRow = await dbget(`SELECT client_id, nama, domain, memory_path, rag_path FROM clients WHERE client_id=?`, [clientId]);
        if (clientRow && clientRow.domain && dbWinningStrategies.length > 0) {
            const artifacts = resolveClientMemoryArtifacts(clientRow);
            const ragDir = artifacts.ragDir;
            if (!fs.existsSync(ragDir)) fs.mkdirSync(ragDir, { recursive: true });
            const historyPath = path.join(ragDir, 'strategy_history.md');
            const today = new Date().toISOString().slice(0, 10);
            const existing = fs.existsSync(historyPath) ? fs.readFileSync(historyPath, 'utf8') : '';
            // Remove old block for today if exists, then prepend fresh block
            const headerMarker = `## Winning Strategies — ${today}`;
            let cleaned = existing.includes(headerMarker)
                ? existing.slice(existing.indexOf('\n## ', existing.indexOf(headerMarker) + 1)).trimStart()
                : existing;
            const newBlock = `${headerMarker}\n` +
                dbWinningStrategies.map(s => `- ${s}`).join('\n') + '\n\n';
            fs.writeFileSync(historyPath, newBlock + cleaned, 'utf8');
        }
    } catch (ragErr) {
        console.warn('[ai-learning-engine] RAG file write skipped:', ragErr.message);
    }
    // ─────────────────────────────────────────────────────────────────────────
}

// ─── Get AI learning status ───────────────────────────────────────────────────
async function getAILearningStatus(clientId) {
    await ensureAILearningTables();

    const active = await getActiveLearningJob(clientId);
    if (active) {
        return {
            status: active.status === 'running' ? 'running' : 'queued',
            progress: active.progress,
            currentStep: active.current_step,
            jobId: active.id,
            startedAt: active.started_at,
        };
    }

    const last = await getLastCompletedLearningJob(clientId);
    if (last) {
        return {
            status: last.status === 'failed' ? 'failed' : 'completed',
            completedAt: last.completed_at,
            startedAt: last.started_at,
            summary: last.result_summary,
            error: last.error,
            jobId: last.id,
        };
    }

    return { status: 'never_run' };
}

// ─── Get insights for client ──────────────────────────────────────────────────
async function getClientInsights(clientId) {
    const insights = await dbget(`SELECT insight_data FROM client_deep_insights WHERE client_id=?`, [clientId]);
    const strategies = await dball(
        `SELECT report_type, executive_summary, recommendations_json, confidence_score, created_at
         FROM client_strategy_snapshots WHERE client_id=? ORDER BY created_at DESC LIMIT 3`,
        [clientId]
    );
    const memories = await dball(
        `SELECT memory_key, memory_value FROM client_memory_index WHERE client_id=?`,
        [clientId]
    );

    const memMap = {};
    for (const m of memories) memMap[m.memory_key] = m.memory_value;

    // Convert raw insight object into a display-ready array (avoids raw JSON in UI)
    let insightItems = [];
    if (insights) {
        try {
            const raw = JSON.parse(insights.insight_data || '{}');
            if (raw.summary)     insightItems.push({ insight_type: 'Ringkasan',  title: '📋 Ringkasan AI', text: String(raw.summary).replace(/[{}"\[\]]/g,'').trim() });
            if (raw.topPriority) insightItems.push({ insight_type: 'Prioritas',  title: '🎯 Prioritas Utama', text: String(raw.topPriority).replace(/[{}"\[\]]/g,'').trim() });
            (raw.strengths || []).slice(0,2).forEach(s => insightItems.push({ insight_type: 'Kekuatan',   title: '✅ Kekuatan',     text: String(s).replace(/[{}"\[\]]/g,'').trim() }));
            (raw.weaknesses || []).slice(0,2).forEach(w => insightItems.push({ insight_type: 'Kelemahan',  title: '⚠️ Kelemahan',    text: String(w).replace(/[{}"\[\]]/g,'').trim() }));
            (raw.opportunities || []).slice(0,2).forEach(o => insightItems.push({ insight_type: 'Peluang', title: '💡 Peluang',      text: String(o).replace(/[{}"\[\]]/g,'').trim() }));
            (raw.recommendations || []).slice(0,3).forEach((r,i) => insightItems.push({ insight_type: 'Rekomendasi', title: `📌 Rekomendasi ${i+1}`, text: String(r).replace(/[{}"\[\]]/g,'').trim() }));
        } catch {}
    }
    return {
        insights: insightItems,
        strategies: strategies.map(s => ({
            ...s,
            recommendations: (() => { try { return JSON.parse(s.recommendations_json || '[]'); } catch { return []; } })(),
        })),
        memories: memMap,
    };
}

// ─── Push recommendations to strategy_action_queue ────────────────────────────
const ACTION_AREA_MAP = {
    'budget': 'budget-optimization',
    'keyword': 'keyword-optimization',
    'landing': 'landing-page',
    'tracking': 'tracking-setup',
    'conversion': 'conversion-optimization',
    'audience': 'audience-targeting',
    'creative': 'creative-testing',
    'bid': 'bidding-strategy',
};

const ACTION_AREA_WORKER_MAP = {
    'budget-optimization': 'Budget-Optimizer',
    'keyword-optimization': 'Keyword-Optimizer',
    'bidding-strategy': 'Ads-Optimizer',
    'conversion-optimization': 'Conversion-Optimizer',
    'creative-testing': 'Creative-Tester',
    'audience-targeting': 'Ads-Optimizer',
    'tracking-setup': 'Analytics-Execute',
    'landing-page': 'Landing-Page-Audit',
    'general-strategy': 'Daily-Accountability',
};

const AUTO_APPROVE_ACTION_AREAS = new Set([
    'landing-page',
    'tracking-setup',
    'general-strategy',
]);

function parseServiceList(raw) {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return parsed.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
        }
    } catch (_) {
        // fallback to CSV/plain
    }
    return String(raw)
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
}

function inferDelegatedWorker(area, services = []) {
    const normalized = new Set(services);
    if (area === 'tracking-setup' || area === 'landing-page') return ACTION_AREA_WORKER_MAP[area];
    if (area === 'keyword-optimization' || area === 'budget-optimization' || area === 'bidding-strategy' || area === 'audience-targeting') {
        if (normalized.has('google-ads') || normalized.has('google_ads') || normalized.has('ads')) return ACTION_AREA_WORKER_MAP[area];
        if (normalized.has('meta-ads') || normalized.has('meta') || normalized.has('meta_ads')) return 'Meta-Winning-Strategy';
    }
    if (area === 'creative-testing') {
        if (normalized.has('meta-ads') || normalized.has('meta') || normalized.has('meta_ads')) return 'Meta-Winning-Strategy';
        return ACTION_AREA_WORKER_MAP[area];
    }
    return ACTION_AREA_WORKER_MAP[area] || 'Daily-Accountability';
}

function metricByActionArea(area) {
    if (area === 'tracking-setup' || area === 'landing-page') return 'conversion rate / bounce rate';
    if (area === 'keyword-optimization' || area === 'budget-optimization' || area === 'bidding-strategy') return 'conversions / CPA';
    if (area === 'creative-testing' || area === 'audience-targeting') return 'CTR / conversions';
    return 'objective fit score';
}

function shouldAutoApprove(area, priority) {
    return AUTO_APPROVE_ACTION_AREAS.has(area) && ['low', 'medium'].includes(String(priority || '').toLowerCase());
}

function classifyActionArea(rec) {
    const lower = String(rec).toLowerCase();
    for (const [keyword, area] of Object.entries(ACTION_AREA_MAP)) {
        if (lower.includes(keyword)) return area;
    }
    return 'general-strategy';
}

async function pushRecommendationsToActionQueue(clientId, snapshotId, parsed) {
    const recs = parsed.recommendations || [];
    if (recs.length === 0) return;

    const { getDivision } = require('./skill-executor');
    const clientRow = await dbget(`SELECT layanan FROM clients WHERE client_id=?`, [clientId]);
    const services = parseServiceList(clientRow?.layanan || '');

    for (let i = 0; i < recs.length; i++) {
        const rec = String(recs[i]);
        const priority = i === 0 ? 'high' : (i < 3 ? 'medium' : 'low');
        const area = classifyActionArea(rec);
        const division = getDivision(area);
        const delegatedWorker = inferDelegatedWorker(area, services);
        const autoApprove = shouldAutoApprove(area, priority);
        const approvalStatus = autoApprove ? 'approved' : 'pending';
        const expectedOutcome = parsed.topPriority || parsed.summary || 'Mendorong objective utama client secara terukur';
        const primaryMetric = metricByActionArea(area);

        await dbrun(
            `INSERT INTO strategy_action_queue
             (snapshot_id, client_id, report_type, action_area, priority, recommendation, delegated_worker, expected_outcome, primary_metric, status, approval_status, approved_at, approval_note, updated_at, division)
             VALUES (?, ?, 'ai-learning', ?, ?, ?, ?, ?, ?, 'proposed', ?, CASE WHEN ? = 'approved' THEN CURRENT_TIMESTAMP ELSE NULL END, ?, CURRENT_TIMESTAMP, ?)`,
            [
                snapshotId,
                clientId,
                area,
                priority,
                rec,
                delegatedWorker,
                String(expectedOutcome).slice(0, 280),
                primaryMetric,
                approvalStatus,
                approvalStatus,
                autoApprove ? 'auto-approved low-risk by AI learning controller' : null,
                division,
            ]
        );
    }
    console.log(`[AI-Learning] Pushed ${recs.length} actions to strategy_action_queue for ${clientId}`);
}

// ─── Notify OpenClaw Gateway brain via CLI ────────────────────────────────────
// ─── Notify owner via Telegram + OpenClaw brain ──────────────────────────────
function notifyGatewayBrain(clientId, clientName, domain, parsed) {
    return new Promise(async (resolve) => {
        // 1. Notify brain (fire-and-forget)
        try {
            const { sendToBrain } = require('./brain-bridge');
            const summary = `AI Learning selesai untuk ${clientName} (${domain}). Summary: ${(parsed.summary || '').slice(0, 300)}. Top Priority: ${(parsed.topPriority || '').slice(0, 200)}. Actions: ${(parsed.recommendations || []).length} items pushed to queue.`;
            await sendToBrain(summary, 'ai-learning-engine');
        } catch (brainErr) {
            console.warn('[AI-Learning] Brain notification failed:', brainErr.message);
        }

        // 2. Telegram notification
        const chatId = process.env.TELEGRAM_CHAT_ID;
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        if (!chatId || !botToken) {
            console.warn('[AI-Learning] TELEGRAM_CHAT_ID/BOT_TOKEN tidak di-set, skip notif');
            return resolve();
        }
        const lines = [
            `📊 *AI Learning Selesai: ${clientName}* (${domain})`,
            '',
            parsed.summary ? String(parsed.summary).slice(0, 400).replace(/[_*[\]`]/g, '') : 'Analisis selesai.',
        ];
        if (parsed.topPriority) lines.push('', `🎯 *Prioritas #1:* ${String(parsed.topPriority).replace(/[_*[\]`]/g,'').slice(0,200)}`);
        if (parsed.recommendations?.length > 0) {
            lines.push('', '📋 *Actions:*');
            parsed.recommendations.slice(0, 4).forEach((r, i) => lines.push(`${i + 1}. ${String(r).replace(/[_*[\]`]/g,'').slice(0,120)}`));
        }
        lines.push('', `Client ID: \`${clientId}\``);
        const message = lines.join('\n');
        const payload = JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'Markdown' });
        const req = require('https').request({
            hostname: 'api.telegram.org',
            path: `/bot${botToken}/sendMessage`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        }, (res) => {
            res.resume();
            console.log(`[AI-Learning] Telegram notif sent (${res.statusCode}) for ${clientId}`);
            resolve();
        });
        req.on('error', (err) => { console.warn('[AI-Learning] Telegram notif failed:', err.message); resolve(); });
        req.setTimeout(8000, () => { req.destroy(); resolve(); });
        req.write(payload);
        req.end();
    });
}

// ─── Self-Evolving Loop Writer ────────────────────────────────────────────────
// Writes learning results to self-evolving files for pattern tracking
async function writeSelfEvolvingData(clientId, clientName, parsed) {
    const today = new Date().toISOString().slice(0, 10);
    const now = new Date().toISOString();
    ensureCanonicalMemoryRoots();

    // 1. Write to experiments.md — track each learning run as an experiment
    const experimentsPath = path.join(getSelfEvolvingRoot(), 'experiments.md');
    const expEntry = [
        `\n## Experiment: AI Learning — ${clientName} (${today})`,
        `- **Client**: ${clientName} (${clientId})`,
        `- **Timestamp**: ${now}`,
        `- **Confidence**: ${parsed.confidence || 'N/A'}`,
        `- **Summary**: ${(parsed.summary || '').slice(0, 200)}`,
        `- **Top Priority**: ${(parsed.topPriority || '').slice(0, 150)}`,
        `- **Recommendations**: ${(parsed.recommendations || []).length} items`,
        `- **Winning Strategies**: ${(parsed.winningStrategies || []).length} items`,
        `- **Status**: completed`,
        ''
    ].join('\n');

    try {
        const existing = fs.existsSync(experimentsPath) ? fs.readFileSync(experimentsPath, 'utf8') : '# Self-Evolving Experiments Log\n';
        fs.writeFileSync(experimentsPath, existing + expEntry, 'utf8');
    } catch (e) {
        console.warn('[self-evolving] experiments.md write failed:', e.message);
    }

    // 2. Write to memory.md — accumulate key insights
    const memoryPath = path.join(getSelfEvolvingRoot(), 'memory.md');
    const memEntry = [
        `\n### ${clientName} — ${today}`,
        parsed.summary ? `- Insight: ${(parsed.summary).slice(0, 200)}` : '',
        ...(parsed.winningStrategies || []).slice(0, 3).map(s => `- Winning: ${String(s).slice(0, 120)}`),
        ...(parsed.weaknesses || []).slice(0, 2).map(w => `- Weakness: ${String(w).slice(0, 120)}`),
        ''
    ].filter(Boolean).join('\n');

    try {
        const existing = fs.existsSync(memoryPath) ? fs.readFileSync(memoryPath, 'utf8') : '# Self-Evolving Memory\n';
        fs.writeFileSync(memoryPath, existing + memEntry, 'utf8');
    } catch (e) {
        console.warn('[self-evolving] memory.md write failed:', e.message);
    }

    // 3. Write to memory-tiering HOT — objectives tracking
    const hotPath = path.join(getHotDir(), 'objectives.md');
    try {
        const existing = fs.existsSync(hotPath) ? fs.readFileSync(hotPath, 'utf8') : '# HOT Objectives\n';
        // Only update if there's a meaningful top priority
        if (parsed.topPriority) {
            const marker = `## ${clientName}`;
            let content = existing;
            // Replace existing client section or append
            if (content.includes(marker)) {
                content = content.replace(
                    new RegExp(`${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?(?=\\n## |$)`),
                    `${marker}\n- Priority: ${parsed.topPriority.slice(0, 150)}\n- Updated: ${today}\n- Confidence: ${parsed.confidence || 'N/A'}\n\n`
                );
            } else {
                content += `\n${marker}\n- Priority: ${parsed.topPriority.slice(0, 150)}\n- Updated: ${today}\n- Confidence: ${parsed.confidence || 'N/A'}\n\n`;
            }
            fs.writeFileSync(hotPath, content, 'utf8');
        }
    } catch (e) {
        console.warn('[memory-tiering] HOT/objectives.md write failed:', e.message);
    }

    // 4. Promote patterns to WARM if winning strategies detected
    if ((parsed.winningStrategies || []).length >= 2) {
        const warmPath = path.join(getWarmDir(), 'strategy-patterns.md');
        try {
            const existing = fs.existsSync(warmPath) ? fs.readFileSync(warmPath, 'utf8') : '# WARM Strategy Patterns\n';
            const patternEntry = `\n### ${clientName} — ${today}\n` +
                parsed.winningStrategies.slice(0, 3).map(s => `- ${String(s).slice(0, 150)}`).join('\n') + '\n';
            // Avoid duplicates for same client+date
            if (!existing.includes(`### ${clientName} — ${today}`)) {
                fs.writeFileSync(warmPath, existing + patternEntry, 'utf8');
            }
        } catch (e) {
            console.warn('[memory-tiering] WARM/strategy-patterns.md write failed:', e.message);
        }
    }

    // 5. Write to COLD/lessons-learned.md — mature insights from weaknesses + failures
    if ((parsed.weaknesses || []).length >= 1 || (parsed.recommendations || []).length >= 2) {
        const coldPath = path.join(getColdDir(), 'lessons-learned.md');
        try {
            const existing = fs.existsSync(coldPath) ? fs.readFileSync(coldPath, 'utf8') : '# COLD Lessons Learned\n';
            if (!existing.includes(`### ${clientName} — ${today}`)) {
                const lessonEntry = `\n### ${clientName} — ${today}\n` +
                    (parsed.weaknesses || []).slice(0, 2).map(w => `- Weakness: ${String(w).slice(0, 150)}`).join('\n') +
                    '\n' +
                    (parsed.recommendations || []).slice(0, 2).map(r => `- Lesson: ${String(r).slice(0, 150)}`).join('\n') +
                    `\n- Confidence: ${parsed.confidence || 'N/A'}\n`;
                fs.writeFileSync(coldPath, existing + lessonEntry, 'utf8');
            }
        } catch (e) {
            console.warn('[memory-tiering] COLD/lessons-learned.md write failed:', e.message);
        }
    }

    console.log(`[AI-Learning] Self-evolving data written for ${clientName}`);
}

module.exports = {
    ensureAILearningTables,
    getClientDataStatus,
    getAllClientsDataStatus,
    recordDataImport,
    runClientAILearning,
    getAILearningStatus,
    getClientInsights,
    buildCompactContext,
    checkClientCompleteness,
};
