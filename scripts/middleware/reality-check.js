// scripts/middleware/reality-check.js
// Anti-Hallucination Grounding for OpenClaw AI
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });
dotenv.config({ path: '/root/.env' });

const WORKSPACE = '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');

function runCommand(cmd) {
    try {
        return execSync(cmd, {
            timeout: 8000,
            cwd: WORKSPACE,
            stdio: ['ignore', 'pipe', 'pipe'],
        }).toString().trim();
    } catch (_) {
        return '';
    }
}

function runSql(sql) {
    const escaped = String(sql || '').replace(/"/g, '""');
    return runCommand(`sqlite3 "${DB_PATH}" "${escaped}"`);
}

function hasEnv(name) {
    return Boolean(process.env[name] && String(process.env[name]).trim());
}

function summarizePm2() {
    const raw = runCommand('pm2 jlist');
    if (!raw) return ['- PM2: belum terverifikasi'];

    try {
        const apps = JSON.parse(raw);
        if (!Array.isArray(apps) || apps.length === 0) return ['- PM2: tidak ada proses'];
        return apps.slice(0, 8).map((app) => {
            const name = app.name || 'unknown';
            const status = app.pm2_env?.status || 'unknown';
            const restarts = Number(app.pm2_env?.restart_time || 0);
            return `- ${name}: ${status} (restart=${restarts})`;
        });
    } catch {
        return ['- PM2: parse error'];
    }
}

function summarizeOpenClawCron() {
    const raw = runCommand('openclaw cron list --all --json');
    if (!raw) return ['- OpenClaw cron: belum terverifikasi'];

    try {
        const parsed = JSON.parse(raw);
        const jobs = Array.isArray(parsed) ? parsed : (parsed.jobs || []);
        const enabled = jobs.filter((job) => job.enabled !== false);
        return [`- OpenClaw cron: ${enabled.length}/${jobs.length} aktif`];
    } catch {
        return ['- OpenClaw cron: parse error'];
    }
}

function summarizeDbState() {
    const lines = [];

    const activeClients = runSql("SELECT COUNT(*) FROM clients WHERE status='active';");
    lines.push(`- Active clients: ${activeClients || 'unknown'}`);

    const pendingApproval = runSql("SELECT COUNT(*) FROM strategy_action_queue WHERE approval_status='pending';");
    const proposedQueue = runSql("SELECT COUNT(*) FROM strategy_action_queue WHERE status='proposed';");
    lines.push(`- Queue pending approval: ${pendingApproval || 'unknown'} | proposed: ${proposedQueue || 'unknown'}`);

    let unresolvedAlerts = runSql('SELECT COUNT(*) FROM cns_alerts WHERE resolved_at IS NULL;');
    if (!unresolvedAlerts) {
        unresolvedAlerts = runSql("SELECT COUNT(*) FROM cns_alerts WHERE status!='resolved';");
    }
    lines.push(`- Unresolved alerts: ${unresolvedAlerts || 'unknown'}`);

    const credentialHealth = runSql(
        "SELECT platform || ':' || SUM(CASE WHEN COALESCE(is_valid,0)=1 THEN 1 ELSE 0 END) || '/' || COUNT(*) " +
        "FROM client_credentials WHERE is_active=1 GROUP BY platform ORDER BY platform;"
    );
    if (credentialHealth) {
        lines.push(`- Credential health: ${credentialHealth.split('\n').join(' | ')}`);
    } else {
        lines.push('- Credential health: belum ada data');
    }

    const freshnessRaw = runSql(
        'SELECT client_id || "|" || COALESCE(MAX(timestamp), "") FROM ads_snapshots GROUP BY client_id ORDER BY MAX(timestamp) DESC LIMIT 5;'
    );
    if (freshnessRaw) {
        const freshness = freshnessRaw
            .split('\n')
            .filter(Boolean)
            .map((line) => {
                const [clientId, timestamp] = line.split('|');
                const ts = new Date(timestamp || '');
                if (Number.isNaN(ts.getTime())) return `${clientId}: ${timestamp || 'unknown'}`;
                const ageHours = Math.round((Date.now() - ts.getTime()) / 3600000);
                return `${clientId}: ${timestamp} (${ageHours}h ago)`;
            });
        lines.push(`- Ads freshness: ${freshness.join(' | ')}`);
    } else {
        lines.push('- Ads freshness: belum ada snapshot');
    }

    return lines;
}

function getSystemTruth() {
    let truth = '=== REAL-TIME SYSTEM TRUTH (INTERNAL ONLY) ===\n';
    truth += `Generated At: ${new Date().toISOString()}\n`;

    truth += '\nRUNTIME STATUS:\n';
    [...summarizeOpenClawCron(), ...summarizePm2()].forEach((line) => {
        truth += `${line}\n`;
    });

    truth += '\nDB SNAPSHOT:\n';
    summarizeDbState().forEach((line) => {
        truth += `${line}\n`;
    });

    truth += '\nAUTH STATUS:\n';
    truth += `- OPENCLAW_TOKEN: ${hasEnv('OPENCLAW_TOKEN') || hasEnv('OPENCLAW_ACCESS_TOKEN') ? 'Present' : 'Missing'}\n`;
    truth += `- GEMINI_API_KEY: ${hasEnv('GEMINI_API_KEY') ? 'Present' : 'Missing'}\n`;
    truth += `- OPENROUTER_API_KEY: ${hasEnv('OPENROUTER_API_KEY') ? 'Present' : 'Missing'}\n`;
    truth += `- GROQ_API_KEY: ${hasEnv('GROQ_API_KEY') ? 'Present' : 'Missing'}\n`;
    truth += `- TELEGRAM_BOT_TOKEN: ${hasEnv('TELEGRAM_BOT_TOKEN') || hasEnv('TELEGRAM_BOT') || hasEnv('TELEGRAM_TOKEN') ? 'Present' : 'Missing'}\n`;

    truth += '\nRECENT ACTIVITIES:\n';
    try {
        const logPath = path.join(WORKSPACE, 'ACTIVITY.log');
        if (fs.existsSync(logPath)) {
            const logs = fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).slice(-5);
            if (logs.length > 0) {
                logs.forEach((line) => {
                    truth += `- ${line}\n`;
                });
            } else {
                truth += '- ACTIVITY.log kosong\n';
            }
        } else {
            truth += '- ACTIVITY.log tidak ditemukan\n';
        }
    } catch (_) {
        truth += '- Gagal membaca ACTIVITY.log\n';
    }

    truth += '\nGUARDRAILS:\n';
    truth += "- Jika fakta runtime tidak tersedia, jawab 'belum terverifikasi'.\n";
    truth += '- Jangan klaim API/bridge sehat tanpa bukti dari check runtime.\n';
    truth += '- Gunakan snapshot DB terbaru sebelum memberi rekomendasi strategi.\n';

    truth += '\n=== END OF TRUTH ===\n';
    return truth;
}

module.exports = { getSystemTruth };
