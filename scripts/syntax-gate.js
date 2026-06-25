#!/usr/bin/env node
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');

const CRITICAL_FILES = [
    'scripts/executor.js',
    'scripts/client-onboarding.js',
    'scripts/onboard-website-scraper.js',
    'scripts/onboarding-web-context-worker.js',
    'scripts/queue-system.js',
    'scripts/strategy-executor.js',
    'scripts/analytics-worker.js',
    'scripts/ads-monitor.js',
    'scripts/meta-ads-monitor.js',
    'scripts/pipeline-strategist.js',
    'scripts/service-sheets-sync.js',
    'scripts/remediate-client-provisioning.js',
    'scripts/supervision-layer.js',
    'scripts/chat-server.js',
];

function resolveFilesFromArgs(args) {
    if (!args.length) return CRITICAL_FILES;

    const files = [];
    for (const arg of args) {
        if (!arg) continue;
        const normalized = arg.replace(/^\.\//, '');
        files.push(normalized);
    }
    return [...new Set(files)];
}

function isJavaScriptFile(filePath) {
    return /\.(js|cjs|mjs)$/.test(filePath);
}

function runNodeCheck(targetPath) {
    const res = spawnSync('node', ['--check', targetPath], {
        cwd: repoRoot,
        encoding: 'utf8',
    });

    return {
        ok: res.status === 0,
        stdout: res.stdout || '',
        stderr: res.stderr || '',
        status: res.status,
    };
}

function main() {
    const args = process.argv.slice(2);
    const targets = resolveFilesFromArgs(args)
        .filter(isJavaScriptFile)
        .filter((relPath) => fs.existsSync(path.join(repoRoot, relPath)));

    if (targets.length === 0) {
        console.log('[syntax-gate] No JavaScript files to check.');
        process.exit(0);
    }

    const failures = [];

    console.log(`[syntax-gate] Checking ${targets.length} file(s)...`);
    for (const relPath of targets) {
        const result = runNodeCheck(relPath);
        if (result.ok) {
            console.log(`[syntax-gate] OK   ${relPath}`);
            continue;
        }

        console.log(`[syntax-gate] FAIL ${relPath}`);
        if (result.stdout.trim()) process.stdout.write(result.stdout);
        if (result.stderr.trim()) process.stderr.write(result.stderr);
        failures.push(relPath);
    }

    if (failures.length > 0) {
        console.error(`[syntax-gate] Failed: ${failures.length} file(s).`);
        process.exit(1);
    }

    console.log('[syntax-gate] PASS');
}

main();
