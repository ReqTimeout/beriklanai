'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const sqlite3 = require('sqlite3').verbose();
const dotenv = require('dotenv');

dotenv.config({ path: path.join('/root/.openclaw/workspace', '.env'), quiet: true });
dotenv.config({ path: path.join('/root/.openclaw/workspace', '.env.smtp'), quiet: true });
dotenv.config({ path: '/root/.env', quiet: true });

const ROOT = '/root/.openclaw/workspace';
const REPORT_DIR = path.join(ROOT, 'reports');
const DB_PATH = path.join(ROOT, 'agency.db');

function safeExec(command) {
    try {
        return { ok: true, stdout: execSync(command, { cwd: ROOT, timeout: 15000 }).toString() };
    } catch (e) {
        return { ok: false, stdout: e.stdout ? e.stdout.toString() : '', error: e.message };
    }
}

function envStatus(name) {
    return process.env[name] ? 'SET' : 'MISSING';
}

function dbGet(db, sql) {
    return new Promise((resolve) => db.get(sql, (err, row) => resolve(err ? { error: err.message } : row)));
}

async function main() {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    const today = new Date().toISOString().slice(0, 10);
    const reportPath = path.join(REPORT_DIR, `system-audit-${today}.md`);
    if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

    const cronRes = safeExec('openclaw cron list --json');
    const cronJson = cronRes.ok ? JSON.parse(cronRes.stdout) : { jobs: [] };
    const jobs = cronJson.jobs || [];
    const downJobs = jobs.filter((job) => (job.state?.consecutiveErrors || 0) >= 3 || job.state?.lastStatus === 'error');
    const okJobs = jobs.filter((job) => job.state?.lastStatus === 'ok');
    const neverRunJobs = jobs.filter((job) => !job.state?.lastRunAtMs);

    const syntaxScripts = [
        'scripts/telegram-bot.js',
        'scripts/middleware/gemini-brain.js',
        'scripts/middleware/token-optimizer.js',
        'scripts/openrouter-client.js',
        'scripts/seo_writer.js',
        'scripts/gsc-submission.js',
        'scripts/backlink-processor.js',
        'scripts/analytics-worker.js',
        'scripts/ads-monitor.js',
        'scripts/meta-ads-monitor.js',
        'scripts/enhanced-alerts.js'
    ];
    const syntaxResults = syntaxScripts.map((script) => ({
        script,
        ok: safeExec(`node -c ${script}`).ok
    }));

    const counts = {
        clients: await dbGet(db, 'SELECT COUNT(*) AS c FROM clients'),
        keywords: await dbGet(db, 'SELECT COUNT(*) AS c FROM keywords'),
        pendingKeywords: await dbGet(db, "SELECT COUNT(*) AS c FROM keywords WHERE status = 'pending'"),
        publishedKeywords: await dbGet(db, "SELECT COUNT(*) AS c FROM keywords WHERE status = 'published'"),
        competitorSnapshots: await dbGet(db, 'SELECT COUNT(*) AS c FROM competitor_snapshots'),
        funnelSnapshots: await dbGet(db, 'SELECT COUNT(*) AS c FROM conversion_funnel_snapshots'),
        adsSnapshots: await dbGet(db, 'SELECT COUNT(*) AS c FROM ads_snapshots'),
        dailyActivity: await dbGet(db, 'SELECT COUNT(*) AS c FROM daily_activity'),
        clientObjectives: await dbGet(db, 'SELECT COUNT(*) AS c FROM client_objectives')
    };

    db.close();

    const report = [
        '# System Audit',
        '',
        `Tanggal: ${today}`,
        '',
        '## Credential Status',
        '',
        `- TELEGRAM_BOT_TOKEN: ${envStatus('TELEGRAM_BOT_TOKEN')}`,
        `- TELEGRAM_CHAT_ID: ${envStatus('TELEGRAM_CHAT_ID')}`,
        `- GEMINI_API_KEY: ${envStatus('GEMINI_API_KEY')}`,
        `- OPENROUTER_API_KEY: ${envStatus('OPENROUTER_API_KEY')}`,
        `- SMTP_HOST: ${envStatus('SMTP_HOST')}`,
        `- SMTP_USER: ${envStatus('SMTP_USER')}`,
        '',
        '## Cron Runtime',
        '',
        `- Total jobs: ${jobs.length}`,
        `- OK jobs: ${okJobs.length}`,
        `- Down jobs: ${downJobs.length}`,
        `- Never-run jobs: ${neverRunJobs.length}`,
        '',
        ...jobs.map((job) => `- ${job.name}: ${(job.state?.lastStatus || 'never-run')} | err=${job.state?.consecutiveErrors || 0} | schedule=${job.schedule?.expr || '-'}`),
        '',
        '## Division Readiness',
        '',
        `- SEO queue total: ${counts.keywords.c || 0}`,
        `- SEO queue pending: ${counts.pendingKeywords.c || 0}`,
        `- SEO published: ${counts.publishedKeywords.c || 0}`,
        `- Competitor snapshots: ${counts.competitorSnapshots.c || 0}`,
        `- Conversion funnel snapshots: ${counts.funnelSnapshots.c || 0}`,
        `- Ads snapshots: ${counts.adsSnapshots.c || 0}`,
        `- Daily activity rows: ${counts.dailyActivity.c || 0}`,
        `- Client objectives: ${counts.clientObjectives.c || 0}`,
        '',
        '## Syntax Checks',
        '',
        ...syntaxResults.map((item) => `- ${item.script}: ${item.ok ? 'PASS' : 'FAIL'}`),
        '',
        '## Findings',
        '',
        ...(downJobs.length ? downJobs.map((job) => `- CRITICAL: ${job.name} down/error at runtime`) : ['- No cron job currently marked down.']),
        ...(neverRunJobs.length ? neverRunJobs.map((job) => `- WARNING: ${job.name} belum punya last run; perlu observasi sampai jadwal pertamanya lewat`) : []),
        ...((counts.funnelSnapshots.c || 0) === 0 ? ['- WARNING: conversion_funnel_snapshots masih 0; funnel audit belum terbukti menulis data.'] : []),
        ...((counts.keywords.c || 0) === 0 ? ['- WARNING: keyword queue masih 0; SEO writer tidak punya bahan publish.'] : []),
        ...(!process.env.SMTP_HOST || !process.env.SMTP_USER ? ['- WARNING: SMTP belum lengkap; email reporting belum siap penuh.'] : []),
        '',
        '## Conclusion',
        '',
        downJobs.length === 0
            ? '- Runtime inti terlihat stabil dari sisi cron, tetapi masih ada gap kesiapan data/credential pada beberapa divisi.'
            : '- Ada job runtime yang perlu ditangani sebelum sistem dianggap aman penuh.'
    ].join('\n');

    fs.writeFileSync(reportPath, report, 'utf8');
    console.log(reportPath);
    console.log(`jobs=${jobs.length} ok=${okJobs.length} down=${downJobs.length} neverRun=${neverRunJobs.length}`);
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err.message);
        process.exit(1);
    });
}

module.exports = { main };