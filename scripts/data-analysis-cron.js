// scripts/data-analysis-cron.js
// Data Analysis Cron — OpenClaw AI menganalisis data harian/mingguan/bulanan
// menggunakan skill data-analysis, menyimpan hasil ke DB + file RAG per client.
//
// Jadwal:
//   Harian  : setiap hari jam 06:30 (ringkasan kemarin)
//   Mingguan: Senin jam 07:00 (ringkasan 7 hari)
//   Bulanan : Tanggal 1 jam 07:30 (ringkasan bulan lalu)
//
// node scripts/data-analysis-cron.js

const cron = require('node-cron');
const path = require('path');
const fs = require('fs');
const { sendAlert } = require('./middleware/alert');
const { formatJsonWithPhi } = require('./openrouter-client');
const { runSkillHealthCheck } = require('./skill-health-check');

const WORKSPACE = '/root/.openclaw/workspace';

// ─── DB helpers ──────────────────────────────────────────────────────────────

let _db = null;
function getDb() {
    if (!_db) {
        const Database = require('better-sqlite3');
        _db = new Database(path.join(WORKSPACE, 'agency.db'));
    }
    return _db;
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        const sqlite3 = require('sqlite3').verbose();
        const rawDb = new sqlite3.Database(path.join(WORKSPACE, 'agency.db'));
        rawDb.all(sql, params, (err, rows) => {
            rawDb.close();
            err ? reject(err) : resolve(rows || []);
        });
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        const sqlite3 = require('sqlite3').verbose();
        const rawDb = new sqlite3.Database(path.join(WORKSPACE, 'agency.db'));
        rawDb.run(sql, params, function cb(err) {
            rawDb.close();
            err ? reject(err) : resolve(this);
        });
    });
}

// Auto-create analysis table if not present
async function ensureAnalysisTable() {
    await dbRun(`CREATE TABLE IF NOT EXISTS client_analysis_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        period_type TEXT NOT NULL,
        period_key TEXT NOT NULL,
        file_path TEXT,
        summary TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, period_type, period_key)
    )`);
}

// ─── Data Collector ──────────────────────────────────────────────────────────

async function collectClientData(clientId, daysBack = 1) {
    const since = `datetime('now', '-${daysBack} days')`;

    const [ads, meta, analytics, publications, backlinks, funnel] = await Promise.all([
        dbAll(`SELECT campaign_name, SUM(clicks) clicks, SUM(impressions) impr,
                      SUM(spend) spend, SUM(conversions) conv, AVG(cpa) cpa
               FROM ads_snapshots WHERE client_id=? AND platform='google-ads' AND timestamp >= ${since}
               GROUP BY campaign_name ORDER BY spend DESC LIMIT 10`, [clientId]),

        dbAll(`SELECT campaign_name, SUM(reach) reach, SUM(clicks) clicks,
                      SUM(spend) spend, SUM(conversions) conv, AVG(cpa) cpa
               FROM ads_snapshots WHERE client_id=? AND platform='meta' AND timestamp >= ${since}
               GROUP BY campaign_name ORDER BY spend DESC LIMIT 10`, [clientId]),

        dbAll(`SELECT audit_date, sessions, users, conversions, bounce_rate,
                      organic_users, paid_users, social_users, direct_users
               FROM daily_funnel_audit WHERE client_id=? AND audit_date >= date('now','-${daysBack} days')
               ORDER BY audit_date DESC`, [clientId]),

        dbAll(`SELECT COUNT(*) total, SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) published
               FROM article_publications WHERE client_id=? AND published_at >= ${since}`, [clientId]),

        dbAll(`SELECT COUNT(*) total, submission_status, COUNT(*) cnt
               FROM backlink_submissions WHERE client_id=? AND submitted_at >= ${since}
               GROUP BY submission_status`, [clientId]),

        dbAll(`SELECT source_medium, landing_page, sessions, conversions, bounce_rate, diagnosis
               FROM conversion_funnel_snapshots WHERE client_id=? AND audit_date >= ${since}
               ORDER BY sessions DESC LIMIT 5`, [clientId]),
    ]);

    return { ads, meta, analytics, publications: publications[0] || {}, backlinks, funnel };
}

// ─── Analysis Generator ──────────────────────────────────────────────────────

async function generateAnalysis(client, data, periodType, periodLabel) {
    const { nama, domain } = client;
    const { ads, meta, analytics, publications, backlinks, funnel } = data;

    // Hitung ringkasan
    const totalAdsSpend = ads.reduce((s, r) => s + (r.spend || 0), 0);
    const totalAdsConv = ads.reduce((s, r) => s + (r.conv || 0), 0);
    const totalMetaSpend = meta.reduce((s, r) => s + (r.spend || 0), 0);
    const totalMetaConv = meta.reduce((s, r) => s + (r.conv || 0), 0);
    const lastAnalytics = analytics[0] || {};
    const totalSessions = analytics.reduce((s, r) => s + (r.sessions || 0), 0);
    const totalConversions = analytics.reduce((s, r) => s + (r.conversions || 0), 0);

    const skillPath = path.join(WORKSPACE, 'skills', 'data-analysis', 'SKILL.md');
    const skillContext = fs.existsSync(skillPath)
        ? fs.readFileSync(skillPath, 'utf8').slice(0, 2000)
        : '';

    const prompt = `
Kamu adalah AI Analyst OpenClaw menggunakan skill data-analysis.
${skillContext ? `\n[SKILL CONTEXT]\n${skillContext}\n` : ''}

Analisis performa ${periodType} untuk client: *${nama}* (${domain})
Periode: ${periodLabel}

📊 DATA RIIL:
Google Ads: ${totalAdsSpend > 0 ? `Rp${Math.round(totalAdsSpend).toLocaleString('id-ID')} spend, ${totalAdsConv} konversi, CPA Rp${totalAdsConv > 0 ? Math.round(totalAdsSpend/totalAdsConv).toLocaleString('id-ID') : 'N/A'}` : 'Tidak ada data'}
${ads.length > 0 ? 'Top campaign: ' + ads.slice(0,3).map(r => `${r.campaign_name} (Rp${Math.round(r.spend||0).toLocaleString('id-ID')}, ${r.conv||0} konv)`).join(' | ') : ''}

Meta Ads: ${totalMetaSpend > 0 ? `Rp${Math.round(totalMetaSpend).toLocaleString('id-ID')} spend, ${totalMetaConv} konversi` : 'Tidak ada data'}

Analytics: ${totalSessions > 0 ? `${totalSessions} sessions, ${totalConversions} konversi, bounce rate ${((lastAnalytics.bounce_rate||0)*100).toFixed(1)}%` : 'Tidak ada data'}
${lastAnalytics.organic_users ? `Organic: ${lastAnalytics.organic_users}, Paid: ${lastAnalytics.paid_users||0}, Social: ${lastAnalytics.social_users||0}` : ''}

Publikasi SEO: ${publications.published || 0} artikel diterbitkan dari ${publications.total || 0} total
${backlinks.length > 0 ? 'Backlink: ' + backlinks.map(b => `${b.cnt} ${b.submission_status}`).join(', ') : 'Backlink: tidak ada data'}

${funnel.length > 0 ? 'Funnel: ' + funnel.slice(0,2).map(f => `${f.source_medium} → ${f.sessions} sesi, ${f.conversions} konv`).join(' | ') : ''}

🎯 TUGAS:
1. Ringkasan performa 3-5 poin PENTING (gunakan angka riil di atas)
2. Temuan audit: apa yang BAIK dan apa yang PERLU DIPERBAIKI
3. Rekomendasi proaktif: 3 tindakan konkret untuk ${periodType === 'daily' ? 'hari ini' : periodType === 'weekly' ? 'minggu ini' : 'bulan ini'}
4. Warning: apakah ada metrik di bawah benchmark? (CTR < 2%, CPA naik > 20%, Bouncing > 70%)
5. Kesimpulan 1 kalimat untuk client

FORMAT: Gunakan poin bernomor. Rupiah dalam Rp0.000. Bahasa Indonesia profesional.`;

    try {
        const result = await formatJsonWithPhi(prompt);
        return typeof result === 'string' ? result : JSON.stringify(result);
    } catch (e) {
        return `Analisis gagal generate: ${e.message}. Data mentah tersedia di DB.`;
    }
}

// ─── Save Analysis ────────────────────────────────────────────────────────────

async function saveAnalysis(clientId, clientName, periodType, periodKey, summary) {
    // Simpan ke DB
    await dbRun(
        `INSERT INTO client_analysis_documents (client_id, period_type, period_key, summary, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(client_id, period_type, period_key)
         DO UPDATE SET summary=excluded.summary, updated_at=CURRENT_TIMESTAMP`,
        [clientId, periodType, periodKey, summary]
    );

    // Simpan ke RAG file
    const client = (await dbAll('SELECT rag_path, nama FROM clients WHERE client_id = ?', [clientId]))[0];
    if (client?.rag_path) {
        const ragDir = path.join(WORKSPACE, client.rag_path);
        fs.mkdirSync(ragDir, { recursive: true });
        const ragFile = path.join(ragDir, `analysis-${periodType}.md`);
        const content = `# Analisis ${periodType.toUpperCase()} — ${clientName}\n_Diperbarui: ${new Date().toLocaleString('id-ID')}_\n_Periode: ${periodKey}_\n\n${summary}\n`;
        fs.writeFileSync(ragFile, content, 'utf8');
    }

    console.log(`[data-analysis] ✅ ${clientName} ${periodType} ${periodKey} → tersimpan`);
}

// ─── Main Runner ─────────────────────────────────────────────────────────────

async function runAnalysis(periodType) {
    await ensureAnalysisTable();

    const clients = await dbAll("SELECT client_id, nama, domain FROM clients");
    if (!clients.length) return;

    const daysMap = { daily: 1, weekly: 7, monthly: 30 };
    const daysBack = daysMap[periodType] || 1;

    const now = new Date();
    let periodKey;
    if (periodType === 'daily') {
        periodKey = new Date(now - 86400000).toISOString().split('T')[0]; // kemarin
    } else if (periodType === 'weekly') {
        const d = new Date(now); d.setDate(d.getDate() - 7);
        periodKey = `W${getWeekNumber(d)}-${d.getFullYear()}`;
    } else {
        const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        periodKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    const periodLabels = {
        daily: `Kemarin ${new Date(now - 86400000).toLocaleDateString('id-ID')}`,
        weekly: `7 hari terakhir`,
        monthly: `Bulan ${new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleString('id-ID', { month: 'long', year: 'numeric' })}`,
    };

    for (const client of clients) {
        try {
            const data = await collectClientData(client.client_id, daysBack);
            const summary = await generateAnalysis(client, data, periodType, periodLabels[periodType]);
            await saveAnalysis(client.client_id, client.nama, periodType, periodKey, summary);

            await sendAlert(
                'INFO', `ANALYSIS_${periodType.toUpperCase()}`, client.nama,
                `📊 Analisis ${periodType} selesai untuk *${client.nama}*`,
                summary.slice(0, 400) + (summary.length > 400 ? '...' : ''),
                'Cek dashboard untuk detail lengkap.',
                client.client_id
            );
        } catch (e) {
            console.error(`[data-analysis] Error ${client.client_id}:`, e.message);
        }
    }
}

function getWeekNumber(d) {
    const onejan = new Date(d.getFullYear(), 0, 1);
    return Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
}

// ─── Scheduler ───────────────────────────────────────────────────────────────

// Harian jam 06:30
cron.schedule('30 6 * * *', () => {
    console.log('[data-analysis] Running DAILY analysis...');
    runAnalysis('daily').catch(console.error);
});

// Mingguan Senin jam 07:00
cron.schedule('0 7 * * 1', () => {
    console.log('[data-analysis] Running WEEKLY analysis...');
    runAnalysis('weekly').catch(console.error);
});

// Bulanan tanggal 1 jam 07:30
cron.schedule('30 7 1 * *', () => {
    console.log('[data-analysis] Running MONTHLY analysis...');
    runAnalysis('monthly').catch(console.error);
});

// Health check skill setiap hari jam 07:00
cron.schedule('0 7 * * *', () => {
    console.log('[data-analysis] Running skill health check...');
    runSkillHealthCheck().catch(console.error);
});

// Metric sheet sync setiap 30 menit
cron.schedule('*/30 * * * *', async () => {
    try {
        const { syncAllMetricsToSheets } = require('./metric-logger');
        await syncAllMetricsToSheets();
    } catch (e) {
        console.error('[data-analysis] Metric sync error:', e.message);
    }
});

console.log('[data-analysis] Cron aktif: harian 06:30, mingguan Senin 07:00, bulanan tgl-1 07:30, health-check 07:00');

module.exports = { runAnalysis };

// Jalankan manual: node scripts/data-analysis-cron.js [daily|weekly|monthly]
if (require.main === module) {
    require('dotenv').config({ path: path.join(WORKSPACE, '.env') });
    const period = process.argv[2] || 'daily';
    runAnalysis(period)
        .then(() => process.exit(0))
        .catch(e => { console.error(e); process.exit(1); });
}
