// scripts/enhanced-alerts.js
// Health Check Harian (TASK 6) + Watchdog
const { sendAlert } = require('./middleware/alert');
const { getDailySummary, getActiveClientsCount, getKPIStatus } = require('./middleware/activity-tracker');
const { execSync } = require('child_process');

const DAILY_TOKEN_LIMIT = Number(process.env.DAILY_TOKEN_LIMIT || 20000);

// ---------------------------------------------------------------------------
// Worker status via openclaw cron list (fallback: pm2)
// ---------------------------------------------------------------------------
function getCronWorkerStatus() {
    try {
        const raw = execSync('openclaw cron list --json', { timeout: 8000 }).toString();
        const data = JSON.parse(raw);
        const jobs = data.jobs || [];
        const downJobs = [];

        const lines = jobs.map(job => {
            const st = job.state || {};
            const lastStatus = st.lastStatus || 'idle';
            const consecutiveErrors = st.consecutiveErrors || 0;
            const isDown = consecutiveErrors >= 3 || lastStatus === 'error';
            const emoji = isDown ? '🔴' : (lastStatus === 'ok' ? '✅' : '⚪');
            const lastRunMs = st.lastRunAtMs;
            const lastRunStr = lastRunMs
                ? `${Math.round((Date.now() - lastRunMs) / 60000)}m lalu`
                : 'belum pernah';
            const line = `  ${emoji} ${job.name.padEnd(22)} ${lastStatus.padEnd(6)} (last: ${lastRunStr}, err: ${consecutiveErrors}x)`;
            if (isDown) {
                downJobs.push({
                    name: job.name,
                    lastRun: lastRunStr,
                    consecutiveErrors,
                    cron: job.schedule?.expr || '-',
                });
            }
            return line;
        });

        return { lines: lines.join('\n') || '  (tidak ada job terdaftar)', downJobs };
    } catch (e) {
        // Fallback: pm2
        try {
            const pm2Data = JSON.parse(execSync('pm2 jlist', { timeout: 5000 }).toString());
            const downJobs = [];
            const lines = pm2Data.map(app => {
                const status = app.pm2_env.status;
                const isDown = status !== 'online';
                const emoji = isDown ? '🔴' : '✅';
                const lastRunStr = app.pm2_env.pm_uptime
                    ? `${Math.round((Date.now() - app.pm2_env.pm_uptime) / 60000)}m lalu`
                    : 'N/A';
                if (isDown) downJobs.push({ name: app.name, lastRun: lastRunStr, consecutiveErrors: app.pm2_env.restart_time, cron: '-' });
                return `  ${emoji} ${app.name.padEnd(22)} ${status.padEnd(6)} (last: ${lastRunStr})`;
            }).join('\n');
            return { lines: lines || '  (tidak ada proses pm2)', downJobs };
        } catch (_) {
            return { lines: '  ⚠️ Tidak dapat membaca status worker (openclaw/pm2 tidak tersedia)', downJobs: [] };
        }
    }
}

// ---------------------------------------------------------------------------
// TASK 6: runDailyDigest — tanpa LLM, kirim digest harian ke Telegram
// ---------------------------------------------------------------------------
async function runDailyDigest() {
    const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const today = new Date().toISOString().split('T')[0];

    const summary = await getDailySummary();
    const kpi = await getKPIStatus();
    const activeClients = await getActiveClientsCount();

    const hasToken = process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT || process.env.TELEGRAM_TOKEN ? '✅' : '❌';
    const hasGemini = process.env.GEMINI_API_KEY ? '✅' : '❌';
    const hasOpenRouter = process.env.OPENROUTER_API_KEY ? '✅' : '❌';

    const { lines: workerLines, downJobs } = getCronWorkerStatus();

    const burnPct = ((kpi.token_estimate / Math.max(1, DAILY_TOKEN_LIMIT)) * 100).toFixed(1);

        const text = `🏥 Sistem Health ${today}

👷 Status Worker
${workerLines}

🔐 Credentials
Telegram Bot: ${hasToken}
Gemini API: ${hasGemini}
OpenRouter: ${hasOpenRouter}

📈 Aktivitas Hari Ini
Artikel publish: ${summary.articles_published}
URL diindex: ${summary.urls_indexed}
Campaign dipantau: ${summary.campaigns_monitored}
Backlink submit: ${summary.backlinks_submitted}

🧠 Token Usage
OpenRouter Free: ${summary.openrouter_calls} calls
Gemini: ${summary.gemini_calls} calls
LLM total: ${kpi.llm_calls_total} calls
No-LLM runs: ${kpi.no_llm_runs}
Token estimate: ${kpi.token_estimate}
Est. cost: $${(summary.est_cost || 0).toFixed(4)}
Burn rate: ${burnPct}% dari limit harian ${DAILY_TOKEN_LIMIT}

🎯 KPI Ringkas
Quality score: ${kpi.quality_score_pct}%
Active clients: ${activeClients}

🕐 ${time} WIB`;

    await sendAlert(text);

    // WORKER DOWN alerts — satu pesan per worker bermasalah
    for (const w of downJobs) {
        await sendAlert(
            'URGENT',
            'WORKER_DOWN',
            w.name,
            'Worker terdeteksi bermasalah dan butuh tindakan.',
            `Last run: ${w.lastRun}\nConsecutive errors: ${w.consecutiveErrors}\nCron schedule: ${w.cron}`,
            'Cek log executor, validasi env, lalu rerun task worker terkait.'
        );
    }

    // Token burn-rate alert
    if (kpi.token_estimate >= DAILY_TOKEN_LIMIT) {
                await sendAlert(
                        'WARNING',
                        'TOKEN_BURN_RATE',
                        'System',
                        'Burn rate token harian sudah tinggi.',
                        `Token estimate: ${kpi.token_estimate} / ${DAILY_TOKEN_LIMIT} (${burnPct}%)\nLLM calls: ${kpi.llm_calls_total}`,
                        'Evaluasi model routing atau aktifkan mode hemat token.'
                );
    }

    console.log(`[HealthDigest] Digest sent. Workers: ${downJobs.length} down, burn: ${burnPct}%`);
}

module.exports = { runDailyDigest };

// Jika dijalankan langsung (debug)
if (require.main === module) {
    runDailyDigest().catch(e => {
        console.error('[HealthDigest] Error:', e.message);
        process.exit(1);
    });
}
