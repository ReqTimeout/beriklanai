// scripts/outbound/phase6-pilot-ops.js
// Operational helper for Phase 6 pilot: start, status, pause, resume, promo context setup.

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execSync } = require('child_process');
const { getDB, dbGet, dbAll, dbRun } = require('./_base');

const WORKSPACE = '/root/.openclaw/workspace';
const TOGGLES_PATH = path.join(WORKSPACE, 'config/skill-toggles.json');

const OUTBOUND_TASKS = [
    'outbound-prospect-research',
    'outbound-email-sender',
    'outbound-form-submitter',
    'outbound-social-search',
    'outbound-dm-sender',
    'outbound-engagement',
    'outbound-content-learner',
    'outbound-weekly-report',
];

const ALLOWED_CHANNELS = new Set(['email', 'whatsapp', 'instagram', 'tiktok', 'contact_form', 'other']);

function usage() {
    console.log(`\nUsage:
  node scripts/outbound/phase6-pilot-ops.js start <clientId> [--no-cron] [--no-smoke] [--dry-run-all]
  node scripts/outbound/phase6-pilot-ops.js status <clientId>
  node scripts/outbound/phase6-pilot-ops.js pause <clientId>
  node scripts/outbound/phase6-pilot-ops.js resume <clientId> [--no-cron] [--no-smoke]
  node scripts/outbound/phase6-pilot-ops.js promo <clientId> --name "Campaign" --offer "Offer" --segment "Target" --angle "Message angle" [--channels email,instagram,contact_form] [--worker-mode auto|manual] [--start-date YYYY-MM-DD] [--end-date YYYY-MM-DD] [--approve] [--activate] [--created-by owner]

Notes:
  - start: enable global flag + per-client outbound + optional cron install/smoke.
  - promo: stores campaign promo context into outbound_campaigns and suggests worker map.
  - resume: same as start, without dry-run option.
`);
}

function parseArgs(argv) {
    const raw = argv.slice(2);
    const positional = [];
    const opts = {};

    for (let i = 0; i < raw.length; i += 1) {
        const token = raw[i];
        if (!token.startsWith('--')) {
            positional.push(token);
            continue;
        }

        const key = token.slice(2);
        const next = raw[i + 1];
        if (!next || next.startsWith('--')) {
            opts[key] = true;
            continue;
        }

        opts[key] = next;
        i += 1;
    }

    return { positional, opts };
}

function parseChannels(raw) {
    const fallback = ['email', 'instagram', 'contact_form'];
    if (!raw) return fallback;

    const channels = [...new Set(String(raw)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean))];

    if (!channels.length) return fallback;

    const invalid = channels.filter((c) => !ALLOWED_CHANNELS.has(c));
    if (invalid.length > 0) {
        throw new Error(`Invalid channel(s): ${invalid.join(', ')}. Allowed: ${[...ALLOWED_CHANNELS].join(', ')}`);
    }
    return channels;
}

function suggestWorkers(channels) {
    const workers = new Set([
        'outbound-prospect-research',
        'outbound-content-learner',
        'outbound-weekly-report',
    ]);

    for (const channel of channels) {
        if (channel === 'email') workers.add('outbound-email-sender');
        if (channel === 'contact_form') workers.add('outbound-form-submitter');
        if (channel === 'instagram' || channel === 'tiktok' || channel === 'whatsapp') {
            workers.add('outbound-social-search');
            workers.add('outbound-engagement');
            workers.add('outbound-dm-sender');
        }
    }

    return [...workers];
}

function readToggles() {
    return JSON.parse(fs.readFileSync(TOGGLES_PATH, 'utf8'));
}

function writeToggles(toggles) {
    fs.writeFileSync(TOGGLES_PATH, `${JSON.stringify(toggles, null, 2)}\n`, 'utf8');
}

function setGlobalOutboundFlag(enabled) {
    const toggles = readToggles();
    toggles['outbound-division'] = !!enabled;
    writeToggles(toggles);
    return toggles['outbound-division'];
}

function runCommand(cmd, args, envPatch = null) {
    const result = spawnSync(cmd, args, {
        cwd: WORKSPACE,
        env: envPatch ? { ...process.env, ...envPatch } : process.env,
        stdio: 'inherit',
    });

    if (result.status !== 0) {
        throw new Error(`Command failed (${cmd} ${args.join(' ')}) with exit=${result.status}`);
    }
}

async function ensureClient(db, clientId) {
    const row = await dbGet(db, `SELECT client_id, nama, domain, status FROM clients WHERE client_id = ?`, [clientId]);
    if (!row) throw new Error(`Client '${clientId}' not found in clients table.`);
    return row;
}

async function upsertOutboundEnabled(db, clientId, enabled) {
    await dbRun(
        db,
        `INSERT INTO outbound_settings (client_id, outbound_enabled, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(client_id) DO UPDATE
         SET outbound_enabled = excluded.outbound_enabled,
             updated_at = CURRENT_TIMESTAMP`,
        [clientId, enabled ? 1 : 0]
    );
}

function installOutboundCron(clientId) {
    runCommand('bash', ['scripts/install-clawcron-jobs.sh'], {
        OUTBOUND_ENABLE: '1',
        OUTBOUND_ONLY: '1',
        OUTBOUND_CLIENT_ID: clientId,
    });
}

function runCronSmoke(clientId) {
    runCommand('node', ['scripts/test-outbound-cron-payloads.js', '--client-id', clientId]);
}

function runAllDryRuns(clientId) {
    for (const task of OUTBOUND_TASKS) {
        runCommand('node', ['scripts/executor.js', task, clientId, '--dry-run']);
    }
}

function extractPayloadClientId(payloadText, taskName) {
    const rx = new RegExp(`node\\s+scripts/executor\\.js\\s+${taskName}\\s+([^\\s]+)`);
    const match = String(payloadText || '').match(rx);
    return match ? match[1] : null;
}

function readOutboundCronStatus() {
    try {
        const raw = execSync('openclaw cron list --all --json', { cwd: WORKSPACE, encoding: 'utf8' });
        const parsed = raw.trim() ? JSON.parse(raw) : [];
        const jobs = Array.isArray(parsed) ? parsed : (parsed.jobs || []);

        const byName = {};
        for (const name of OUTBOUND_TASKS) {
            const cronName = name;
            const job = jobs.find((j) => j.name === cronName);
            byName[cronName] = job ? {
                enabled: !!job.enabled,
                schedule: job?.schedule?.expr || job?.cron || null,
                timezone: job?.schedule?.tz || job?.tz || null,
                payloadClientId: extractPayloadClientId(job?.payload?.text || '', cronName),
            } : null;
        }

        return { ok: true, jobs: byName };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

async function cmdStartOrResume(clientId, opts, mode) {
    const db = getDB();
    try {
        const client = await ensureClient(db, clientId);
        if (client.status !== 'active') {
            throw new Error(`Client '${clientId}' status='${client.status}'. Outbound pilot only allowed for status='active'.`);
        }

        const flagState = setGlobalOutboundFlag(true);
        await upsertOutboundEnabled(db, clientId, true);

        if (!opts['no-cron']) {
            installOutboundCron(clientId);
        }
        if (!opts['no-smoke']) {
            runCronSmoke(clientId);
        }
        if (mode === 'start' && opts['dry-run-all']) {
            runAllDryRuns(clientId);
        }

        const settings = await dbGet(db, `SELECT * FROM outbound_settings WHERE client_id = ?`, [clientId]);
        const recentReports = await dbAll(
            db,
            `SELECT report_date, prospects_found, emails_sent, dm_sent, forms_submitted, replies_count, conversions_count, blockers_count
             FROM outbound_daily_reports
             WHERE client_id = ?
             ORDER BY report_date DESC
             LIMIT 7`,
            [clientId]
        );

        const result = {
            status: 'ok',
            mode,
            client,
            globalOutboundDivision: flagState,
            outboundEnabled: !!(settings && settings.outbound_enabled),
            recentReports,
            cronStatus: readOutboundCronStatus(),
        };
        console.log(JSON.stringify(result, null, 2));
    } finally {
        db.close();
    }
}

async function cmdPause(clientId) {
    const db = getDB();
    try {
        const client = await ensureClient(db, clientId);
        await upsertOutboundEnabled(db, clientId, false);
        const settings = await dbGet(db, `SELECT outbound_enabled, updated_at FROM outbound_settings WHERE client_id = ?`, [clientId]);
        console.log(JSON.stringify({ status: 'ok', mode: 'pause', client, outbound_settings: settings }, null, 2));
    } finally {
        db.close();
    }
}

async function cmdStatus(clientId) {
    const db = getDB();
    try {
        const client = await ensureClient(db, clientId);
        const settings = await dbGet(
            db,
            `SELECT outbound_enabled, worker_mode, daily_email_limit, daily_form_limit, daily_dm_limit, daily_like_limit, daily_follow_limit, updated_at
             FROM outbound_settings
             WHERE client_id = ?`,
            [clientId]
        );
        const latestReports = await dbAll(
            db,
            `SELECT report_date, prospects_found, emails_sent, dm_sent, forms_submitted, replies_count, conversions_count, blockers_count
             FROM outbound_daily_reports
             WHERE client_id = ?
             ORDER BY report_date DESC
             LIMIT 7`,
            [clientId]
        );
        const latestCampaigns = await dbAll(
            db,
            `SELECT id, campaign_name, worker_mode, approval_status, status, start_date, end_date, updated_at
             FROM outbound_campaigns
             WHERE client_id = ?
             ORDER BY datetime(updated_at) DESC
             LIMIT 5`,
            [clientId]
        );

        const toggles = readToggles();
        console.log(JSON.stringify({
            status: 'ok',
            mode: 'status',
            client,
            globalOutboundDivision: !!toggles['outbound-division'],
            outboundSettings: settings || null,
            latestReports,
            latestCampaigns,
            cronStatus: readOutboundCronStatus(),
        }, null, 2));
    } finally {
        db.close();
    }
}

async function cmdPromo(clientId, opts) {
    const name = String(opts.name || '').trim();
    const offer = String(opts.offer || '').trim();
    const segment = String(opts.segment || '').trim();
    const angle = String(opts.angle || '').trim();
    const workerMode = String(opts['worker-mode'] || 'auto').trim().toLowerCase();

    if (!name) throw new Error('promo requires --name');
    if (!offer) throw new Error('promo requires --offer');
    if (!segment) throw new Error('promo requires --segment');
    if (!angle) throw new Error('promo requires --angle');
    if (!['manual', 'auto'].includes(workerMode)) {
        throw new Error(`Invalid --worker-mode '${workerMode}'. Allowed: auto|manual`);
    }

    const channels = parseChannels(opts.channels);
    const workers = suggestWorkers(channels);
    const createdBy = String(opts['created-by'] || 'phase6-pilot-ops');
    const activate = !!opts.activate;
    const approve = !!opts.approve || activate;
    const today = new Date().toISOString().slice(0, 10);

    const campaignId = `outbound_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const approvalStatus = approve ? 'approved' : 'pending';
    const campaignStatus = activate ? 'active' : 'draft';
    const approvedBy = approve ? createdBy : null;
    const approvedAt = approve ? new Date().toISOString() : null;
    const startDate = String(opts['start-date'] || today);
    const endDate = opts['end-date'] ? String(opts['end-date']) : null;

    const db = getDB();
    try {
        const client = await ensureClient(db, clientId);

        await dbRun(
            db,
            `INSERT INTO outbound_campaigns (
                id, client_id, campaign_name, offer, target_segment, message_angle,
                channels_json, worker_mode, approval_status, status,
                start_date, end_date, created_by, approved_by, approved_at, notes,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [
                campaignId,
                clientId,
                name,
                offer,
                segment,
                angle,
                JSON.stringify(channels),
                workerMode,
                approvalStatus,
                campaignStatus,
                startDate,
                endDate,
                createdBy,
                approvedBy,
                approvedAt,
                opts.note ? String(opts.note) : null,
            ]
        );

        for (const workerName of workers) {
            await dbRun(
                db,
                `INSERT INTO outbound_campaign_workers (campaign_id, worker_name, enabled, status, updated_at)
                 VALUES (?, ?, 1, 'ready', CURRENT_TIMESTAMP)
                 ON CONFLICT(campaign_id, worker_name) DO UPDATE
                 SET enabled = 1,
                     status = 'ready',
                     updated_at = CURRENT_TIMESTAMP`,
                [campaignId, workerName]
            );
        }

        await dbRun(
            db,
            `INSERT INTO outbound_campaign_events (campaign_id, event_type, worker_name, status, payload_json)
             VALUES (?, 'campaign_context_saved', NULL, 'success', ?)`,
            [campaignId, JSON.stringify({ channels, workers, createdBy, activate, approve, ts: new Date().toISOString() })]
        );

        console.log(JSON.stringify({
            status: 'ok',
            mode: 'promo',
            client,
            campaign: {
                id: campaignId,
                campaign_name: name,
                offer,
                target_segment: segment,
                message_angle: angle,
                channels,
                worker_mode: workerMode,
                approval_status: approvalStatus,
                status: campaignStatus,
                start_date: startDate,
                end_date: endDate,
                created_by: createdBy,
            },
            workers,
            next_steps: [
                `node scripts/outbound/phase6-pilot-ops.js status ${clientId}`,
                `node scripts/outbound/phase6-pilot-ops.js start ${clientId} --dry-run-all`,
            ],
        }, null, 2));
    } finally {
        db.close();
    }
}

async function main() {
    const { positional, opts } = parseArgs(process.argv);
    const command = positional[0];
    const clientId = positional[1];

    if (!command || command === '--help' || command === 'help') {
        usage();
        return;
    }

    if (['start', 'status', 'pause', 'resume', 'promo'].includes(command) && !clientId) {
        usage();
        throw new Error(`Command '${command}' requires <clientId>.`);
    }

    if (command === 'start') {
        await cmdStartOrResume(clientId, opts, 'start');
        return;
    }
    if (command === 'resume') {
        await cmdStartOrResume(clientId, opts, 'resume');
        return;
    }
    if (command === 'pause') {
        await cmdPause(clientId);
        return;
    }
    if (command === 'status') {
        await cmdStatus(clientId);
        return;
    }
    if (command === 'promo') {
        await cmdPromo(clientId, opts);
        return;
    }

    usage();
    throw new Error(`Unknown command '${command}'.`);
}

main().catch((err) => {
    console.error(`[phase6-pilot-ops] ERROR: ${err.message}`);
    process.exit(1);
});
