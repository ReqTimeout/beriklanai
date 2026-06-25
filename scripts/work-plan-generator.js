/**
 * work-plan-generator.js
 * 
 * Generates daily work plans per client per division based on:
 *   1. Work plan templates (from work_plan_templates table)
 *   2. Yesterday's performance data (Google Ads, SEO, Outbound, Analytics)
 *   3. Client service configuration (layanan field)
 * 
 * Output: Insert tasks into work_plan_queue table
 * 
 * Usage: node scripts/work-plan-generator.js [--client-id xxx] [--dry-run]
 * Cron: 0 6 * * 1-6 @ Asia/Jakarta (06:00 WIB every weekday)
 */

'use strict';
require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const {
    GOOGLE_ADS_DAY_KEY_SQL,
    buildLatestGoogleAdsCampaignDaySubquery,
} = require('./utils/google-ads-aggregates');
const { jobStarted, jobCompleted } = require('./middleware/notify');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const TZ = 'Asia/Jakarta';

function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
    return db;
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row || null)));
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.run(sql, params, function onRun(err) {
            if (err) reject(err);
            else resolve(this);
        }));
}

function todayYmd() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
}

function yesterdayYmd() {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return d.toLocaleDateString('sv-SE', { timeZone: TZ });
}

function parseServices(raw) {
    try { return JSON.parse(raw || '[]'); } catch { return []; }
}

function safeNum(v) { return Number(v || 0); }

// ─── KPI Targets ──────────────────────────────────────────────────────────────
async function getClientKpiTargets(db, clientId) {
    const row = await dbGet(db, `SELECT kpi_targets FROM clients WHERE client_id = ?`, [clientId]);
    if (!row?.kpi_targets) return null;
    try { return JSON.parse(row.kpi_targets); } catch { return null; }
}

async function getClientAdsProfile(db, clientId) {
    try {
        return await dbGet(db, `SELECT * FROM client_ads_profile WHERE client_id = ?`, [clientId]);
    } catch { return null; }
}

// ─── Performance Data ─────────────────────────────────────────────────────────
async function getGoogleAdsYesterday(db, clientId) {
    const yd = yesterdayYmd();
    const row = await dbGet(db,
        `SELECT total_spend AS spend, total_clicks AS clicks, total_impressions AS impr,
                total_conversions AS conv, avg_cpa
         FROM ads_daily_health
         WHERE client_id = ? AND date_key = ?`,
        [clientId, yd]
    );
    if (row && (row.spend > 0 || row.conv > 0)) {
        return {
            spend: safeNum(row.spend),
            clicks: safeNum(row.clicks),
            impr: safeNum(row.impr),
            conv: safeNum(row.conv),
            avg_cpa: safeNum(row.avg_cpa),
        };
    }
    // Fallback to ads_snapshots
    const snap = await dbGet(db,
        `SELECT SUM(spend) AS spend, SUM(clicks) AS clicks,
                SUM(impressions) AS impr, SUM(conversions) AS conv
         FROM ads_snapshots
         WHERE client_id = ? AND date(timestamp) = ?`,
        [clientId, yd]
    );
    return {
        spend: safeNum(snap?.spend),
        clicks: safeNum(snap?.clicks),
        impr: safeNum(snap?.impr),
        conv: safeNum(snap?.conv),
        avg_cpa: snap?.spend > 0 && snap?.conv > 0 ? safeNum(snap.spend) / safeNum(snap.conv) : null,
    };
}

async function getSeoYesterday(db, clientId) {
    const yd = yesterdayYmd();
    const pub = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM keywords
         WHERE client_id = ? AND date(COALESCE(published_at, created_at)) = ?
         AND status IN ('published','indexed')`,
        [clientId, yd]
    );
    return { published: safeNum(pub?.cnt) };
}

async function getOutboundYesterday(db, clientId) {
    const yd = yesterdayYmd();
    // Check outbound_daily_analytics
    const row = await dbGet(db,
        `SELECT emails_sent, emails_opened FROM outbound_daily_analytics
         WHERE client_id = ? AND report_date = ?`,
        [clientId, yd]
    );
    return {
        sent: safeNum(row?.emails_sent),
        replies: safeNum(row?.emails_opened),
    };
}

async function getAnalyticsYesterday(db, clientId) {
    const yd = yesterdayYmd();
    const row = await dbGet(db,
        `SELECT users, sessions, conversions, bounce_rate FROM daily_funnel_audit
         WHERE client_id = ? AND audit_date = ?`,
        [clientId, yd]
    );
    return {
        users: safeNum(row?.users),
        sessions: safeNum(row?.sessions),
        conversions: safeNum(row?.conversions),
        bounce_rate: safeNum(row?.bounce_rate),
    };
}

async function getPendingArticles(db, clientId) {
    const row = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM keywords
         WHERE client_id = ? AND status = 'pending'`,
        [clientId]
    );
    return safeNum(row?.cnt);
}

async function getUnrespondedLeads(db, clientId) {
    // Check sent_emails table for follow-up candidates (no reply, not bounced)
    const row = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM sent_emails
         WHERE client_id = ? AND replied = 0 AND bounced = 0
         AND date(sent_at) <= date('now', '-3 days')`,
        [clientId]
    );
    return safeNum(row?.cnt);
}

async function getNegativeKeywordsPending(db, clientId) {
    const row = await dbGet(db,
        `SELECT COUNT(*) AS cnt FROM negative_keyword_approval_queue
         WHERE client_id = ? AND status IN ('pending','requested')`,
        [clientId]
    );
    return safeNum(row?.cnt);
}

// ─── Template Loading & Application ──────────────────────────────────────────
async function loadTemplates(db, division, frequency = 'daily') {
    return dbAll(db,
        `SELECT * FROM work_plan_templates
         WHERE division = ? AND frequency = ? AND is_active = 1`,
        [division, frequency]
    );
}

function evaluateTrigger(template, perf) {
    if (!template.trigger_condition) return true;
    try {
        const cond = JSON.parse(template.trigger_condition);
        const value = perf[cond.field];
        if (value === undefined || value === null) return false;
        const numVal = Number(value);
        const threshold = Number(cond.value);
        switch (cond.operator) {
            case '>': return numVal > threshold;
            case '>=': return numVal >= threshold;
            case '<': return numVal < threshold;
            case '<=': return numVal <= threshold;
            case '=': return numVal === threshold;
            default: return true;
        }
    } catch {
        return true;
    }
}

function buildReason(template, perf, context = {}) {
    // Build contextual reason based on performance data
    const division = template.division;
    const taskType = template.task_type;
    
    if (taskType === 'optimize' && division === 'google-ads') {
        const cpa = perf.ads?.avg_cpa;
        const ctr = perf.ads?.clicks > 0 && perf.ads?.impr > 0
            ? (perf.ads.clicks / perf.ads.impr) * 100 : 0;
        if (cpa) return `CPA ${formatRp(cpa)} — ${cpa > context.targetCpa ? 'di atas target' : 'sesuai target'}.`;
        if (ctr < 3) return `CTR ${ctr.toFixed(1)}% di bawah ideal 5%. Headline perlu lebih menarik.`;
    }
    if (taskType === 'content' && division === 'seo') {
        const pending = context.pendingArticles || 0;
        return `${pending} artikel di antrean. Pipeline content harus terus jalan.`;
    }
    if (taskType === 'outbound' && division === 'outbound') {
        const unresponded = context.unrespondedLeads || 0;
        return `${unresponded} leads belum direspon. Peluang bisnis tidak boleh terlewat.`;
    }
    if (taskType === 'maintenance') {
        const pendingNK = context.negativeKeywordsPending || 0;
        return `${pendingNK} negative keywords menunggu approval.`;
    }
    
    return template.task_template; // Fallback to template text
}

function formatRp(n) {
    return 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID');
}

// ─── Division Task Generation ─────────────────────────────────────────────────
async function generateDivisionTasks(db, clientId, division, dateYmd, perf, context) {
    const tasks = [];
    
    // Get daily templates for this division
    const dailyTemplates = await loadTemplates(db, division, 'daily');
    const weeklyTemplates = await loadTemplates(db, division, 'weekly');
    
    // Only add weekly templates on Mondays
    const isMonday = new Date().getDay() === 1;
    const allTemplates = [...dailyTemplates, ...(isMonday ? weeklyTemplates : [])];
    
    // Limit to 4 tasks max per division
    const limitedTemplates = allTemplates.slice(0, 4);
    
    for (const t of limitedTemplates) {
        if (!evaluateTrigger(t, perf)) continue;
        
        tasks.push({
            client_id: clientId,
            date_ymd: dateYmd,
            division: division,
            task: t.task_template,
            reason: buildReason(t, perf, context),
            priority: t.priority || 'medium',
            task_type: t.task_type || 'check',
            status: 'pending',
        });
    }
    
    return tasks;
}

// ─── Per-Client Work Plan ────────────────────────────────────────────────────
async function generateClientWorkPlan(db, client, dateYmd) {
    const clientId = client.client_id;
    const services = parseServices(client.layanan || '[]');
    const allTasks = [];
    
    const [adsPerf, seoPerf, outboundPerf, analyticsPerf, kpiTargets, adsProfile] = await Promise.all([
        getGoogleAdsYesterday(db, clientId),
        getSeoYesterday(db, clientId),
        getOutboundYesterday(db, clientId),
        getAnalyticsYesterday(db, clientId),
        getClientKpiTargets(db, clientId),
        getClientAdsProfile(db, clientId),
    ]);
    
    const perf = { ads: adsPerf, seo: seoPerf, outbound: outboundPerf, analytics: analyticsPerf };
    const context = {
        targetCpa: adsProfile?.target_cpa || kpiTargets?.target_cpa || 150000,
        pendingArticles: await getPendingArticles(db, clientId),
        unrespondedLeads: await getUnrespondedLeads(db, clientId),
        negativeKeywordsPending: await getNegativeKeywordsPending(db, clientId),
    };
    
    // Google Ads tasks
    if (services.includes('google-ads')) {
        const tasks = await generateDivisionTasks(db, clientId, 'google-ads', dateYmd, perf, context);
        allTasks.push(...tasks);
    }
    
    // SEO tasks
    if (services.includes('seo')) {
        const tasks = await generateDivisionTasks(db, clientId, 'seo', dateYmd, perf, context);
        allTasks.push(...tasks);
    }
    
    // Outbound tasks
    if (services.includes('outbound')) {
        const tasks = await generateDivisionTasks(db, clientId, 'outbound', dateYmd, perf, context);
        allTasks.push(...tasks);
    }
    
    // Analytics tasks
    if (services.includes('analytics') || services.includes('ga4')) {
        const tasks = await generateDivisionTasks(db, clientId, 'analytics', dateYmd, perf, context);
        allTasks.push(...tasks);
    }
    
    // Always add daily health check if no tasks were generated
    if (allTasks.length === 0) {
        allTasks.push({
            client_id: clientId,
            date_ymd: dateYmd,
            division: 'google-ads',
            task: 'Cek performa campaign dari kemarin — spend, CTR, conversions',
            reason: 'Monitoring dasar. Pastikan tidak ada masalah sebelum mulai pekerjaan baru.',
            priority: 'high',
            task_type: 'check',
            status: 'pending',
        });
    }
    
    return allTasks;
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function runWorkPlanGenerator(options = {}) {
    const db = openDb();
    const dryRun = options.dryRun || false;
    const targetClientId = options.clientId || null;
    const dateYmd = options.dateYmd || todayYmd();
    const results = { clients: 0, tasks: 0, skipped: 0, errors: [] };
    
    await jobStarted('BRIEFING', 'System');
    
    try {
        const whereClause = targetClientId
            ? `WHERE client_id = ? AND status = 'active'`
            : `WHERE status = 'active'`;
        const params = targetClientId ? [targetClientId] : [];
        
        const clients = await dbAll(db,
            `SELECT client_id, nama, domain, layanan, briefing_enabled FROM clients ${whereClause}`,
            params
        );
        
        console.log(`[WorkPlanGenerator] Generating for ${dateYmd} — ${clients.length} clients`);
        if (dryRun) console.log('[WorkPlanGenerator] DRY RUN MODE');
        
        for (const client of clients) {
            // Skip if briefing disabled
            if (Number(client.briefing_enabled || 1) === 0) {
                console.log(`[WorkPlanGenerator] Skipping ${client.nama} — briefing disabled`);
                results.skipped++;
                continue;
            }
            
            try {
                const tasks = await generateClientWorkPlan(db, client, dateYmd);
                
                if (dryRun) {
                    console.log(`\n[DRY RUN] ${client.nama} — ${tasks.length} tasks:`);
                    tasks.forEach(t => console.log(`  [${t.priority}] ${t.division}: ${t.task}`));
                    results.tasks += tasks.length;
                } else {
                    let inserted = 0;
                    for (const task of tasks) {
                        try {
                            await dbRun(db,
                                `INSERT OR IGNORE INTO work_plan_queue
                                 (client_id, date_ymd, division, task, reason, priority, task_type, status)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                                [task.client_id, task.date_ymd, task.division, task.task,
                                 task.reason, task.priority, task.task_type, task.status]
                            );
                            inserted++;
                        } catch (err) {
                            // Duplicate — ignore
                        }
                    }
                    results.tasks += inserted;
                }
                results.clients++;
                console.log(`[WorkPlanGenerator] ${client.nama}: ${tasks.length} tasks queued`);
            } catch (err) {
                results.errors.push({ client: client.nama, error: err.message });
                console.error(`[WorkPlanGenerator] ${client.nama}: ${err.message}`);
            }
        }
        
        console.log(`\n[WorkPlanGenerator] Done — ${results.clients} clients, ${results.tasks} tasks`);
        if (results.errors.length > 0) {
            console.error(`[WorkPlanGenerator] Errors: ${results.errors.length}`);
            results.errors.forEach(e => console.error(`  ${e.client}: ${e.error}`));
        }
        
        await jobCompleted('BRIEFING', 'System', `Generated ${results.tasks} tasks for ${results.clients} clients`);
        return results;
    } catch (err) {
        await jobCompleted('BRIEFING', 'System', `Failed: ${err.message}`);
        throw err;
    } finally {
        db.close();
    }
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const clientIdIdx = args.indexOf('--client-id');
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : null;
    
    runWorkPlanGenerator({ dryRun, clientId })
        .then(r => { console.log(JSON.stringify(r, null, 2)); process.exit(0); })
        .catch(err => { console.error(err.message); process.exit(1); });
}

module.exports = { runWorkPlanGenerator };
