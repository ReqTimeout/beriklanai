// scripts/skill-health-check.js
// Proactive Skill & Dependency Health Monitor
// Cek apakah semua skill yang dibutuhkan worker sudah tersedia,
// credential valid, sheet terkonfigurasi, dan worker berjalan normal.
// Kirim alert ke admin jika ada yang perlu diinstall / diperbaiki.
//
// Jadwal: setiap hari jam 07:00 dan setelah server restart.
// node scripts/skill-health-check.js

const fs = require('fs');
const path = require('path');
const { sendAlert } = require('./middleware/alert');

const WORKSPACE = '/root/.openclaw/workspace';
const SKILLS_DIR = path.join(WORKSPACE, 'skills');
const CONFIG_DIR = path.join(WORKSPACE, 'config');
const CATALOG_PATH = path.join(CONFIG_DIR, 'sheet-column-catalog.json');

// -------------------------------------------------------------------
// Worker → Skills yang WAJIB ada
// -------------------------------------------------------------------
const WORKER_SKILL_MAP = {
    'worker-ads.js': {
        skills: ['google-ads-api', 'meta-ads-manager'],
        description: 'Google Ads + Meta Ads patrol',
        envKeys: ['GOOGLE_SERVICE_ACCOUNT_JSON'],
        dbSources: ['ads_snapshots'],
    },
    'analytics-worker.js': {
        skills: ['ga4', 'marketing-analytics'],
        description: 'Google Analytics 4 daily log',
        envKeys: ['GOOGLE_SERVICE_ACCOUNT_JSON'],
        dbSources: ['daily_funnel_audit'],
    },
    'worker-seo.js': {
        skills: ['ai-seo-writer', 'seo-optimizer', 'seo-agent-skill'],
        description: 'SEO Writer + Backlink + GSC',
        envKeys: [],
        dbSources: ['article_publications', 'backlink_submissions'],
    },
    'master-analysis-worker.js': {
        skills: ['data-analysis', 'marketing-strategy-pmm'],
        description: 'Master analysis harian/mingguan/bulanan',
        envKeys: [],
        dbSources: ['client_strategy_snapshots', 'client_analysis_documents'],
    },
    'metric-logger.js': {
        skills: ['porteden-sheets', 'google-sheets-api'],
        description: 'Sync metrik ke Google Sheet',
        envKeys: ['GOOGLE_SERVICE_ACCOUNT_JSON'],
        dbSources: ['sheet_column_config', 'sheet_write_audit'],
    },
    'conversion-funnel-worker.js': {
        skills: ['conversion-funnel', 'check-analytics'],
        description: 'Funnel audit & konversi',
        envKeys: ['GOOGLE_SERVICE_ACCOUNT_JSON'],
        dbSources: ['conversion_funnel_snapshots', 'daily_funnel_audit'],
    },
    'landing-page-optimizer.js': {
        skills: ['landing-page-optimizer'],
        description: 'Landing page audit & optimasi',
        envKeys: [],
        dbSources: ['lp_audit_snapshots'],
    },
};

// Skill → instalasi yang dibutuhkan
const SKILL_INSTALL_GUIDE = {
    'google-ads-api':        '📦 Install: Sudah ada di skills/google-ads-api. Pastikan GOOGLE_SERVICE_ACCOUNT_JSON di .env',
    'meta-ads-manager':      '📦 Install: Sudah ada di skills/meta-ads-manager. Pastikan META_ACCESS_TOKEN di .env',
    'ga4':                   '📦 Install: Sudah ada di skills/ga4. Pastikan GA4_PROPERTY_ID di setiap client DB',
    'marketing-analytics':   '📦 Install: Sudah ada di skills/marketing-analytics.',
    'ai-seo-writer':         '📦 Install: Sudah ada di skills/ai-seo-writer. Pastikan WP credentials per client.',
    'seo-optimizer':         '📦 Install: Sudah ada di skills/seo-optimizer.',
    'seo-agent-skill':       '📦 Install: Sudah ada di skills/seo-agent-skill.',
    'backlink-submitter-pro':'📦 Install: Sudah ada di skills/backlink-submitter-pro.',
    'data-analysis':         '📦 Install: Sudah ada di skills/data-analysis.',
    'marketing-strategy-pmm':'📦 Install: Sudah ada di skills/marketing-strategy-pmm.',
    'porteden-sheets':       '📦 Install: Sudah ada di skills/porteden-sheets. Butuh GOOGLE_SERVICE_ACCOUNT_JSON.',
    'google-sheets-api':     '📦 Install: Sudah ada di skills/google-sheets-api.',
    'conversion-funnel':     '📦 Install: Sudah ada di skills/conversion-funnel.',
    'check-analytics':       '📦 Install: Sudah ada di skills/check-analytics.',
    'landing-page-optimizer':'📦 Install: Sudah ada di skills/landing-page-optimizer.',
};

// -------------------------------------------------------------------
// Checks
// -------------------------------------------------------------------

function checkSkillExists(skillSlug) {
    return fs.existsSync(path.join(SKILLS_DIR, skillSlug));
}

function checkEnvKey(key) {
    return !!(process.env[key] && process.env[key].trim().length > 5);
}

async function checkDbTable(tableName) {
    try {
        const Database = require('better-sqlite3');
        const db = new Database(path.join(WORKSPACE, 'agency.db'), { readonly: true });
        const row = db.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
        ).get(tableName);
        db.close();
        return !!row;
    } catch {
        return false;
    }
}

async function checkSheetConfigured(clientId) {
    try {
        const Database = require('better-sqlite3');
        const db = new Database(path.join(WORKSPACE, 'agency.db'), { readonly: true });
        const rows = db.prepare('SELECT COUNT(*) as c FROM service_sheets WHERE client_id = ?').get(clientId);
        db.close();
        return rows && rows.c > 0;
    } catch {
        return false;
    }
}

// -------------------------------------------------------------------
// Main health check
// -------------------------------------------------------------------

async function runSkillHealthCheck() {
    require('dotenv').config({ path: path.join(WORKSPACE, '.env') });

    const issues = [];
    const oks = [];

    // 1) Cek setiap worker → skill-nya
    for (const [worker, conf] of Object.entries(WORKER_SKILL_MAP)) {
        const workerPath = path.join(WORKSPACE, 'scripts', worker);
        const workerExists = fs.existsSync(workerPath);
        if (!workerExists) {
            issues.push(`❌ Worker tidak ditemukan: \`${worker}\` — buat file ini terlebih dahulu.`);
            continue;
        }

        for (const skill of conf.skills) {
            if (!checkSkillExists(skill)) {
                const guide = SKILL_INSTALL_GUIDE[skill] || `📦 Skill '${skill}' belum terinstall di folder skills/`;
                issues.push(`⚠️ Worker \`${worker}\` butuh skill \`${skill}\` — ${guide}`);
            } else {
                oks.push(`✅ Skill \`${skill}\` → \`${worker}\``);
            }
        }

        for (const envKey of conf.envKeys) {
            if (!checkEnvKey(envKey)) {
                issues.push(`🔑 ENV \`${envKey}\` kosong /tidak valid — dibutuhkan oleh \`${worker}\``);
            }
        }

        for (const tbl of conf.dbSources) {
            const exists = await checkDbTable(tbl);
            if (!exists) {
                issues.push(`🗃️ Tabel DB \`${tbl}\` belum ada — \`${worker}\` butuh tabel ini. Jalankan migration.`);
            }
        }
    }

    // 2) Cek client sheet configuration
    try {
        const Database = require('better-sqlite3');
        const db = new Database(path.join(WORKSPACE, 'agency.db'), { readonly: true });
        const clients = db.prepare('SELECT client_id, nama FROM clients').all();
        db.close();
        for (const c of clients) {
            const ok = await checkSheetConfigured(c.client_id);
            if (!ok) {
                issues.push(`📊 Client *${c.nama}* belum punya service_sheets — sheet belum dihubungkan ke Google Sheets!`);
            } else {
                oks.push(`✅ Sheet client *${c.nama}* terkonfigurasi`);
            }
        }
    } catch (e) {
        issues.push(`🗃️ Gagal baca clients: ${e.message}`);
    }

    // 3) Cek sheet_column_catalog
    if (!fs.existsSync(CATALOG_PATH)) {
        issues.push('📋 File `config/sheet-column-catalog.json` tidak ditemukan — jalankan setup kolom.');
    } else {
        oks.push('✅ Sheet column catalog tersedia');
    }

    // 4) Cek skill data-analysis khusus (dipakai untuk analisis harian AI)
    const dataAnalysisOk = checkSkillExists('data-analysis');
    if (!dataAnalysisOk) {
        issues.push('🧠 Skill `data-analysis` tidak ada — AI OpenClaw tidak bisa melakukan analisis harian/mingguan/bulanan!');
    }

    // 5) Rangkum dan kirim alert
    const totalOk = oks.length;
    const totalIssue = issues.length;

    if (totalIssue === 0) {
        await sendAlert(
            'INFO', 'HEALTH_CHECK_OK', 'System',
            `✅ Semua ${totalOk} skill & dependency sehat. Tidak ada tindakan diperlukan.`,
            null, null, null
        );
        console.log(`[skill-health] ✅ Semua sehat (${totalOk} ok)`);
        return { ok: true, issues: [], oks };
    }

    const body = [
        `📋 *Health Check OpenClaw — ${new Date().toLocaleString('id-ID')}*`,
        ``,
        `❌ Ditemukan *${totalIssue} masalah* yang perlu diperbaiki:`,
        ...issues.map(i => `• ${i}`),
        ``,
        `✅ *${totalOk} item sehat*`,
        ``,
        `💡 *Cara memperbaiki:*`,
        `1. Skill yang hilang → cek folder \`skills/\` dan pastikan file \`_meta.json\` ada`,
        `2. ENV kosong → edit file \`.env\` di workspace`,
        `3. Tabel DB hilang → restart server (auto-migration di chat-server.js startup)`,
        `4. Sheet belum dihubungkan → Admin panel → Client → Sheet Integration`,
    ].join('\n');

    await sendAlert('WARNING', 'HEALTH_CHECK_ISSUES', 'System', body, null,
        `Perbaiki ${totalIssue} masalah di atas agar OpenClaw berjalan optimal.`, null
    );

    console.log(`[skill-health] ⚠️ ${totalIssue} masalah ditemukan`);
    issues.forEach(i => console.log(' -', i));

    return { ok: false, issues, oks };
}

module.exports = { runSkillHealthCheck };

// Jalankan langsung: node scripts/skill-health-check.js
if (require.main === module) {
    runSkillHealthCheck()
        .then(r => {
            if (!r.ok) process.exit(1);
        })
        .catch(e => { console.error(e); process.exit(1); });
}
