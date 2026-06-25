'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = '/root/.openclaw/workspace';
const REPORT_DIR = path.join(ROOT, 'reports');
const ts = new Date().toISOString().replace(/[:.]/g, '-');

const TASKS = [
    { division: 'SEO', task: 'seo' },
    { division: 'Google Ads', task: 'ads' },
    { division: 'Google Ads', task: 'ads-daily-report' },
    { division: 'Google Ads', task: 'ads-weekly-insight' },
    { division: 'Meta Ads', task: 'meta-ads' },
    { division: 'Meta Ads', task: 'meta-daily-report' },
    { division: 'Meta Ads', task: 'meta-weekly-insight' },
    { division: 'Analytics', task: 'analytics' },
    { division: 'Analytics', task: 'conversion-funnel' },
    { division: 'Analytics', task: 'landing-page-audit' },
    { division: 'SEO Infra', task: 'gsc' },
    { division: 'SEO Infra', task: 'backlink' },
    { division: 'SEO Infra', task: 'seo-competitor' },
    { division: 'System Ops', task: 'watchdog' },
    { division: 'System Ops', task: 'health-digest' },
    { division: 'System Ops', task: 'budget-pacing' },
    { division: 'Reporting', task: 'report-daily' },
    { division: 'Reporting', task: 'report-weekly' },
    { division: 'Reporting', task: 'report-monthly' }
];

function runTask(task) {
    const started = Date.now();
    const res = spawnSync(
        'node',
        ['scripts/executor.js', task],
        {
            cwd: ROOT,
            env: { ...process.env, OPENCLAW_SAFE_TEST: '1' },
            timeout: 120000,
            encoding: 'utf8',
            maxBuffer: 1024 * 1024 * 5,
        }
    );
    const durationMs = Date.now() - started;

    const out = `${res.stdout || ''}${res.stderr || ''}`.trim();
    const preview = out.split('\n').slice(-10).join(' | ').slice(0, 600);
    const pass = res.status === 0;

    return {
        task,
        pass,
        exitCode: res.status,
        timedOut: Boolean(res.error && String(res.error.message || '').includes('ETIMEDOUT')),
        durationMs,
        preview,
    };
}

function main() {
    if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

    const results = TASKS.map((item) => ({
        ...item,
        result: runTask(item.task),
    }));

    const passCount = results.filter((r) => r.result.pass).length;
    const failCount = results.length - passCount;

    const lines = [];
    lines.push('# Force Test Executor (Safe Mode)');
    lines.push('');
    lines.push(`Timestamp: ${new Date().toISOString()}`);
    lines.push('Mode: OPENCLAW_SAFE_TEST=1 (alert/email side effects muted)');
    lines.push('');
    lines.push(`Summary: PASS ${passCount} / FAIL ${failCount} / TOTAL ${results.length}`);
    lines.push('');
    lines.push('| Division | Task | Status | Exit | Duration(ms) | Notes |');
    lines.push('|---|---|---|---:|---:|---|');
    for (const row of results) {
        lines.push(`| ${row.division} | ${row.task} | ${row.result.pass ? 'PASS' : 'FAIL'} | ${row.result.exitCode ?? -1} | ${row.result.durationMs} | ${row.result.preview.replace(/\|/g, '/')} |`);
    }

    const failRows = results.filter((r) => !r.result.pass);
    if (failRows.length) {
        lines.push('');
        lines.push('## Failed Tasks Detail');
        lines.push('');
        for (const row of failRows) {
            lines.push(`### ${row.task}`);
            lines.push('```text');
            lines.push(row.result.preview || '(no output)');
            lines.push('```');
            lines.push('');
        }
    }

    const filePath = path.join(REPORT_DIR, `force-test-executor-${ts}.md`);
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');

    console.log(filePath);
    console.log(`PASS=${passCount} FAIL=${failCount} TOTAL=${results.length}`);
    process.exit(failCount > 0 ? 1 : 0);
}

main();