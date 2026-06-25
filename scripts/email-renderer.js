// scripts/email-renderer.js
// Email Template Renderer - Merges multi-divisi data into HTML templates
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const chartGen = require('./chart-generator');

function buildTemplateVariables(variables) {
    const merged = { ...variables };
    for (const [key, value] of Object.entries(variables)) {
        merged[key.toUpperCase()] = value;
    }
    return merged;
}

function parseServices(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw !== 'string' || raw.trim() === '') return [];

    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return raw.split(',').map((item) => item.trim()).filter(Boolean);
    }
}

function normalizeServiceName(service) {
    const value = String(service || '').trim().toLowerCase();
    if (!value) return '';
    if (['google_ads', 'googleads', 'ads'].includes(value)) return 'google-ads';
    if (['meta_ads', 'metaads', 'meta'].includes(value)) return 'meta-ads';
    if (['search-console', 'search_console'].includes(value)) return 'gsc';
    if (value === 'backlinks') return 'backlink';
    return value;
}

async function getEffectiveServices(clientId, layananRaw) {
    const rows = await dbAll(
        `SELECT DISTINCT service
         FROM service_sheets
         WHERE client_id = ?`,
        [clientId]
    );

    if (rows.length > 0) {
        return [...new Set(rows.map((row) => normalizeServiceName(row.service)).filter(Boolean))];
    }

    return [...new Set(parseServices(layananRaw).map(normalizeServiceName).filter(Boolean))];
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row || null));
    });
}

async function safeDbAll(sql, params = []) {
    try {
        return await dbAll(sql, params);
    } catch {
        return [];
    }
}

async function safeDbGet(sql, params = []) {
    try {
        return await dbGet(sql, params);
    } catch {
        return null;
    }
}

async function getLatestStrategySnapshot(clientId, reportType) {
    const row = await dbGet(
        `SELECT id, executive_summary, recommendations_json, metrics_json, confidence_score, created_at
         FROM client_strategy_snapshots
         WHERE client_id = ? AND report_type = ?
         ORDER BY id DESC
         LIMIT 1`,
        [clientId, reportType]
    );

    if (!row) return null;

    let recommendations = {};
    let metrics = {};
    try {
        recommendations = JSON.parse(row.recommendations_json || '{}');
    } catch {
        recommendations = {};
    }
    try {
        metrics = JSON.parse(row.metrics_json || '{}');
    } catch {
        metrics = {};
    }

    return {
        ...row,
        recommendations,
        metrics,
    };
}

// Load template from file
function loadTemplate(reportType) {
    const templatePath = path.join(__dirname, '..', 'templates', 'email', `${reportType}.html`);
    if (!fs.existsSync(templatePath)) {
        throw new Error(`Template not found: ${templatePath}`);
    }
    return fs.readFileSync(templatePath, 'utf-8');
}

// Simple template renderer - replaces {{VARIABLE}} with values
function renderTemplate(template, variables) {
    let rendered = template;
    const normalized = buildTemplateVariables(variables);
    
    // Replace simple variables {{VAR}}
    Object.entries(normalized).forEach(([key, value]) => {
        const regex = new RegExp(`{{${key}}}`, 'g');
        rendered = rendered.replace(regex, value === undefined || value === null || value === '' ? '-' : value);
    });

    // Handle conditional blocks {{#IF_CONDITION}}...{{/IF_CONDITION}}
    rendered = rendered.replace(/{{#IF_(\w+)}}([\s\S]*?){{\/IF_\1}}/g, (match, condition, content) => {
        const condVar = condition.toLowerCase();
        if (normalized[`has_${condVar}`] || normalized[condVar] || normalized[`HAS_${condition}`]) {
            return content;
        }
        return '';
    });

    // Handle array loops {{#LOOP}}...{{/LOOP}}
    rendered = rendered.replace(/{{#(\w+)}}([\s\S]*?){{\/\1}}/g, (match, key, content) => {
        const list = normalized[key] || normalized[key.toUpperCase()];
        if (!Array.isArray(list)) return '';
        return list.map(item => {
            let iteration = content;
            if (typeof item === 'object') {
                Object.entries(item).forEach(([k, v]) => {
                    iteration = iteration.replace(new RegExp(`{{${k}}}`, 'g'), v || '');
                });
            } else {
                iteration = iteration.replace(/{{\.}}/g, item);
            }
            return iteration;
        }).join('');
    });

    return rendered;
}

// Get client data from DB
async function getClientData(clientId) {
    return new Promise((resolve, reject) => {
        db.get(
            `SELECT * FROM clients WHERE client_id = ?`,
            [clientId],
            (err, row) => err ? reject(err) : resolve(row)
        );
    });
}

async function getLatestAdsRows(clientId, sinceIso) {
    const rows = await dbAll(
        `SELECT * FROM ads_snapshots
         WHERE client_id = ? AND platform = 'google_ads' AND timestamp >= ?
         ORDER BY timestamp DESC`,
        [clientId, sinceIso]
    );

    const latest = new Map();
    for (const row of rows) {
        if (!latest.has(row.campaign_id)) latest.set(row.campaign_id, row);
    }
    return [...latest.values()];
}

function aggregateAdsRows(rows) {
    return rows.reduce((acc, row) => {
        acc.impressions += Number(row.impressions || 0);
        acc.clicks += Number(row.clicks || 0);
        acc.conversions += Number(row.conversions || 0);
        acc.spend += Number(row.spend || 0);
        return acc;
    }, { impressions: 0, clicks: 0, conversions: 0, spend: 0 });
}

async function getLatestMetaRows(clientId, sinceIso) {
    const rows = await dbAll(
        `SELECT * FROM ads_snapshots
         WHERE client_id = ? AND platform = 'meta_ads' AND timestamp >= ?
         ORDER BY timestamp DESC`,
        [clientId, sinceIso]
    );
    const latest = new Map();
    for (const row of rows) {
        if (!latest.has(row.campaign_id)) latest.set(row.campaign_id, row);
    }
    return [...latest.values()];
}

function aggregateMetaRows(rows) {
    return rows.reduce((acc, row) => {
        acc.impressions += Number(row.impressions || 0);
        acc.clicks += Number(row.clicks || 0);
        acc.conversions += Number(row.conversions || 0);
        acc.spend += Number(row.spend || 0);
        acc.reach += Number(row.reach || 0);
        acc.count += 1;
        acc.freqSum += Number(row.frequency || 0);
        acc.cpmSum += Number(row.cpm || 0);
        return acc;
    }, { impressions: 0, clicks: 0, conversions: 0, spend: 0, reach: 0, count: 0, freqSum: 0, cpmSum: 0 });
}

function formatNumber(value) {
    return Number(value || 0).toLocaleString('id-ID');
}

function formatPercent(value) {
    return `${(Number(value || 0) * 100).toFixed(2)}%`;
}

// Get daily summary data (stub - integrate with actual workers)
async function getDailyData(clientId) {
    const data = {};
    const today = new Date().toISOString().split('T')[0];
    const articles = await dbAll(
        `SELECT COUNT(*) AS count FROM keywords WHERE client_id = ? AND DATE(published_at) = ?`,
        [clientId, today]
    );
    const indexed = await dbAll(
        `SELECT COUNT(*) AS count FROM keywords WHERE client_id = ? AND gsc_submitted = 1`,
        [clientId]
    );
    const adsRows = await getLatestAdsRows(clientId, `${today}T00:00:00.000Z`);
    const ads = aggregateAdsRows(adsRows);
    const metaRows = await getLatestMetaRows(clientId, `${today}T00:00:00.000Z`);
    const meta = aggregateMetaRows(metaRows);

    data.articles_today = articles[0]?.count || 0;
    data.indexed_urls = indexed[0]?.count || 0;
    data.organic_traffic = 0;
    data.google_ads_impressions = ads.impressions;
    data.google_ads_clicks = ads.clicks;
    data.google_ads_conversions = ads.conversions;
    data.google_ads_spend = ads.spend;
    data.google_ads_alerts = ads.conversions === 0 && ads.spend > 50000
        ? 'Spend sudah signifikan tetapi konversi masih 0.'
        : '';
        data.meta_ads_impressions = meta.impressions;
        data.meta_ads_clicks = meta.clicks;
        data.meta_ads_conversions = meta.conversions;
        data.meta_ads_spend = meta.spend;
        data.meta_ads_reach = Math.round(meta.reach);
        data.meta_ads_cpm = meta.count > 0 ? Math.round(meta.cpmSum / meta.count) : 0;
        data.meta_ads_alerts = meta.conversions === 0 && meta.spend > 50000
            ? 'Spend Meta sudah signifikan tetapi konversi masih 0.'
            : '';
    data.analytics_users = 0;
    data.analytics_sessions = 0;
    data.analytics_bounce_rate = '-';
    data.analytics_conversions = 0;
    data.action_items = ads.conversions === 0 && ads.spend > 50000
        ? 'Audit landing page, search terms, dan keyword negatif hari ini.'
        : 'Lanjutkan monitoring rutin dan optimasi berdasarkan alert aktif.';

    return data;
}

// Get weekly summary
async function getWeeklyData(clientId) {
    const data = {};
    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());
    weekStart.setHours(0, 0, 0, 0);
    
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 7);

    const publishedRows = await dbAll(
        `SELECT COUNT(*) AS count FROM keywords
         WHERE client_id = ? AND published_at >= ? AND published_at < ?`,
        [clientId, weekStart.toISOString(), weekEnd.toISOString()]
    );
    const adsRows = await getLatestAdsRows(clientId, weekStart.toISOString());
        const metaRows = await getLatestMetaRows(clientId, weekStart.toISOString());
        const meta = aggregateMetaRows(metaRows);
        const metaCtr = meta.impressions > 0 ? meta.clicks / meta.impressions : 0;
        const metaCpa = meta.conversions > 0 ? meta.spend / meta.conversions : meta.spend;
        const metaRoas = meta.spend > 0 ? (meta.conversions / meta.spend).toFixed(2) : '0.00';
        const avgFreq = meta.count > 0 ? (meta.freqSum / meta.count).toFixed(1) : '0.0';
    const ads = aggregateAdsRows(adsRows);
    const ctr = ads.impressions > 0 ? ads.clicks / ads.impressions : 0;
    const cpa = ads.conversions > 0 ? ads.spend / ads.conversions : ads.spend;

    data.week_start = weekStart.toLocaleDateString('id-ID');
    data.week_end = weekEnd.toLocaleDateString('id-ID');
    data.week_number = Math.ceil((now.getDate() + 6 - now.getDay()) / 7);
    data.articles_count = publishedRows[0]?.count || 0;
    data.total_visits = 0;
    data.total_conversions = ads.conversions;
    data.conversion_rate = ads.clicks > 0 ? `${((ads.conversions / ads.clicks) * 100).toFixed(2)}%` : '0.00%';
    data.total_spend = ads.spend;
    data.google_ads_impressions = ads.impressions;
    data.google_ads_clicks = ads.clicks;
    data.google_ads_ctr = ctr;
    data.google_ads_conversions = ads.conversions;
    data.google_ads_cpa = cpa;
    data.google_ads_roas = ads.spend > 0 ? (ads.conversions / ads.spend).toFixed(2) : '0.00';
    data.google_ads_insight = ads.conversions === 0 && ads.spend > 50000
        ? 'Budget mingguan sudah keluar, tetapi konversi belum muncul. Prioritaskan audit funnel dan keyword intent.'
        : 'Pattern Ads relatif stabil. Scale hanya pada campaign dengan CTR dan konversi terbaik.';
    data.meta_ads_impressions = meta.impressions;
    data.meta_ads_clicks = meta.clicks;
    data.meta_ads_ctr = metaCtr;
    data.meta_ads_conversions = meta.conversions;
    data.meta_ads_cpa = metaCpa;
    data.meta_ads_roas = metaRoas;
    data.meta_ads_reach = Math.round(meta.reach);
    data.meta_ads_frequency = avgFreq;
    data.meta_ads_insight = meta.conversions === 0 && meta.spend > 50000
        ? `Budget Meta mingguan keluar (Rp${Number(meta.spend).toLocaleString('id-ID')}), konversi belum ada. Refresh creative dan audit audience.`
        : meta.spend > 0
            ? `Meta Ads relatif stabil. CTR ${(metaCtr * 100).toFixed(2)}%, frekuensi ${avgFreq}x.`
            : 'Meta Ads belum aktif minggu ini.';
    data.recommendations = [
        ads.conversions === 0 && ads.spend > 50000
            ? 'Audit search terms dan tambahkan negative keywords.'
            : 'Pertahankan campaign sehat dan pantau CPA.',
    ];
    
    return data;
}

// Get monthly summary
async function getMonthlyData(clientId) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    
    const data = {};
    data.month_start = monthStart.toLocaleDateString('id-ID');
    data.month_end = monthEnd.toLocaleDateString('id-ID');
    data.month_label = monthStart.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
    const adsRows = await getLatestAdsRows(clientId, monthStart.toISOString());
    const metaRows = await getLatestMetaRows(clientId, monthStart.toISOString());
    const ads = aggregateAdsRows(adsRows);
    const meta = aggregateMetaRows(metaRows);
    const [executedRows, learningRows, playbookRows, latestStrategyRow] = await Promise.all([
        safeDbAll(
            `SELECT recommendation, status, COALESCE(last_result, '') AS last_result,
                    COALESCE(last_run_at, updated_at, created_at) AS action_time
             FROM strategy_action_queue
             WHERE client_id = ?
               AND datetime(COALESCE(last_run_at, updated_at, created_at)) >= datetime('now', '-30 days')
             ORDER BY datetime(COALESCE(last_run_at, updated_at, created_at)) DESC
             LIMIT 12`,
            [clientId]
        ),
        safeDbAll(
            `SELECT detail, next_step, status, severity, source_ref, created_at
             FROM client_learning_audit_log
             WHERE client_id = ?
               AND datetime(created_at) >= datetime('now', '-30 days')
             ORDER BY id DESC
             LIMIT 8`,
            [clientId]
        ),
        safeDbAll(
            `SELECT pa.status, pa.applied_at, pb.name, pb.version, pb.success_rate
             FROM playbook_applications pa
             LEFT JOIN playbook_bank pb ON pb.id = pa.playbook_id
             WHERE pa.client_id = ?
               AND datetime(pa.applied_at) >= datetime('now', '-90 days')
             ORDER BY datetime(pa.applied_at) DESC
             LIMIT 5`,
            [clientId]
        ),
        safeDbGet(
            `SELECT recommendations_json, executive_summary
             FROM client_strategy_snapshots
             WHERE client_id = ? AND report_type = 'monthly'
             ORDER BY id DESC
             LIMIT 1`,
            [clientId]
        ),
    ]);

    const avgCpc = ads.clicks > 0 ? ads.spend / ads.clicks : 0;
    const avgCpa = ads.conversions > 0 ? ads.spend / ads.conversions : ads.spend;

    const doneRows = executedRows.filter((row) => String(row.status || '').toLowerCase() === 'done');
    const wins = [];
    if (ads.conversions > 0) {
        wins.push(`Ads menghasilkan ${Number(ads.conversions).toLocaleString('id-ID')} conversion dengan spend Rp${Math.round(Number(ads.spend || 0)).toLocaleString('id-ID')}.`);
    }
    if (ads.clicks > 0 && ads.impressions > 0) {
        wins.push(`CTR bulan ini berada di ${((ads.clicks / ads.impressions) * 100).toFixed(2)}% dengan ${Number(ads.clicks).toLocaleString('id-ID')} klik.`);
    }
    if (doneRows.length > 0) {
        wins.push(`Eksekusi strategi: ${doneRows.length} action selesai pada 30 hari terakhir.`);
        doneRows.slice(0, 2).forEach((row) => {
            wins.push(String(row.recommendation || '').trim().slice(0, 140));
        });
    }

    const learnings = learningRows
        .map((row) => String(row.detail || row.next_step || row.source_ref || '').trim())
        .filter(Boolean)
        .slice(0, 4);

    let strategyRecommendations = [];
    if (latestStrategyRow?.recommendations_json) {
        try {
            const parsed = JSON.parse(latestStrategyRow.recommendations_json);
            strategyRecommendations = [
                ...(parsed?.google_ads || []),
                ...(parsed?.meta_ads || []),
                ...(parsed?.ui_ux || []),
                ...(parsed?.content_promo || []),
                ...(parsed?.seo_gsc_backlink || []),
            ].filter(Boolean);
        } catch {
            strategyRecommendations = [];
        }
    }

    const nextMonthPlanItems = strategyRecommendations.slice(0, 5);
    const strategyExecutedItems = executedRows
        .slice(0, 5)
        .map((row) => {
            const recommendation = String(row.recommendation || '').trim().slice(0, 120) || 'Action tanpa deskripsi';
            const status = String(row.status || 'proposed').toLowerCase();
            const result = String(row.last_result || '').trim();
            return `${recommendation} [${status}]${result ? ` - ${result.slice(0, 80)}` : ''}`;
        });

    const playbookUpdates = playbookRows.map((row) => {
        const name = String(row.name || 'Playbook').trim();
        const version = row.version ? `v${row.version}` : 'v-';
        const successRate = Number(row.success_rate || 0) > 0
            ? `success ${Number(row.success_rate).toFixed(2)}`
            : 'success n/a';
        return `${name} ${version} (${String(row.status || 'pending')}, ${successRate})`;
    });

    data.total_traffic = 0;
    data.total_conversions = ads.conversions;
    data.conversion_rate_monthly = ads.clicks > 0 ? `${((ads.conversions / ads.clicks) * 100).toFixed(2)}%` : '0.00%';
    data.conv_rate_target = '2.00%';
    data.total_ads_spend = ads.spend;
    data.total_roas = ads.spend > 0 ? (ads.conversions / ads.spend).toFixed(2) : '0.00';
    data.google_ads_total_impr = ads.impressions;
    data.google_ads_total_clicks = ads.clicks;
    data.google_ads_total_conv = ads.conversions;
    data.google_ads_avg_cpc = avgCpc;
    data.google_ads_avg_cpa = avgCpa;
    data.google_ads_roas_month = data.total_roas;
    data.google_ads_monthly_insight = ads.conversions === 0 && ads.spend > 50000
        ? 'Pengeluaran Ads bulan ini belum menghasilkan konversi. Revisi penawaran, landing page, dan struktur targeting.'
        : 'Ads memberi sinyal performa stabil. Gunakan data keyword/campaign terbaik untuk scaling bulan depan.';
        const metaAvgCpa = meta.conversions > 0 ? meta.spend / meta.conversions : meta.spend;
        const metaAvgCpm = meta.count > 0 ? meta.cpmSum / meta.count : 0;
        data.meta_ads_total_impr = meta.impressions;
        data.meta_ads_total_clicks = meta.clicks;
        data.meta_ads_total_conv = meta.conversions;
        data.meta_ads_total_reach = Math.round(meta.reach);
        data.meta_ads_avg_cpm = Math.round(metaAvgCpm);
        data.meta_ads_avg_cpa = Math.round(metaAvgCpa);
        data.meta_ads_total_spend = meta.spend;
        data.meta_ads_roas_month = meta.spend > 0 ? (meta.conversions / meta.spend).toFixed(2) : '0.00';
        data.meta_ads_monthly_insight = meta.conversions === 0 && meta.spend > 50000
            ? 'Pengeluaran Meta bulan ini belum konversi. Audit audience, creative, dan LP.'
            : meta.spend > 0
                ? 'Meta Ads berjalan. Evaluasi frekuensi dan perluas lookalike audience bulan depan.'
                : 'Meta Ads belum aktif bulan ini.';
    data.completed_items = ['Patroli Ads diff-only aktif dan snapshot campaign tersimpan.'];
    data.recommendations_items = [
        ads.conversions === 0 && ads.spend > 50000
            ? 'Turunkan pemborosan dengan keyword negatif dan audit LP.'
            : 'Optimalkan budget ke campaign dengan konversi terbaik.',
    ];
    data.monthly_wins = wins.length > 0
        ? wins.slice(0, 5)
        : ['Bulan ini belum ada sinyal win dominan; fokus pada stabilisasi data dan funnel.'];
    data.monthly_learnings = learnings.length > 0
        ? learnings
        : ['Belum ada learning audit yang kuat; tingkatkan disiplin dokumentasi hasil action.'];
    data.next_month_plan_items = nextMonthPlanItems.length > 0
        ? nextMonthPlanItems
        : ['Prioritaskan eksperimen berisiko rendah dengan target conversion yang terukur.'];
    data.strategy_executed_items = strategyExecutedItems.length > 0
        ? strategyExecutedItems
        : ['Belum ada eksekusi strategi tercatat untuk 30 hari terakhir.'];
    data.playbook_updates = playbookUpdates.length > 0
        ? playbookUpdates
        : ['Belum ada playbook update untuk periode ini.'];
    data.executive_summary = String(latestStrategyRow?.executive_summary || '').trim()
        || `Bulan ini tercatat ${Number(ads.conversions || 0).toLocaleString('id-ID')} conversion dengan spend Rp${Math.round(Number(ads.spend || 0)).toLocaleString('id-ID')}. Fokus berikutnya: tingkatkan kualitas traffic dan efisiensi CPA.`;
    data.next_month_focus = data.next_month_plan_items[0] || 'Scale channel paling efisien dan rapikan area pemborosan.';
    
    return data;
}

// Generate chart images as base64 data URIs for inline embedding in HTML emails
async function generateEmailCharts(clientId, reportType) {
    const charts = {};
    try {
        // Get last 7 days of ads data for trend charts
        const rows = await dbAll(
            `SELECT DATE(timestamp) AS day,
                    SUM(spend) AS spend, SUM(conversions) AS conversions,
                    SUM(clicks) AS clicks, SUM(impressions) AS impressions
             FROM ads_snapshots
             WHERE client_id = ? AND timestamp >= datetime('now','-7 day')
             GROUP BY DATE(timestamp)
             ORDER BY day ASC`,
            [clientId]
        );

        if (rows.length >= 2) {
            const labels = rows.map(r => r.day?.slice(5) || '');
            const spend = rows.map(r => Number(r.spend || 0));
            const conversions = rows.map(r => Number(r.conversions || 0));
            const clicks = rows.map(r => Number(r.clicks || 0));

            const spendBuf = await chartGen.spendConversionChart({ title: 'Spend vs Conversions (7d)', labels, spend, conversions });
            charts.spendConversion = `data:image/png;base64,${spendBuf.toString('base64')}`;

            const clicksBuf = await chartGen.lineChart({ title: 'Click Trend (7d)', labels, datasets: [{ label: 'Clicks', data: clicks }] });
            charts.clickTrend = `data:image/png;base64,${clicksBuf.toString('base64')}`;
        }
    } catch (e) {
        console.error('[EmailRenderer] Chart generation error:', e.message);
    }
    return charts;
}

// Main render function for email
async function renderEmailReport(clientId, reportType = 'daily') {
    try {
        const client = await getClientData(clientId);
        if (!client) throw new Error(`Client not found: ${clientId}`);

        const template = loadTemplate(reportType);
        let data = {
            client_name: client.nama,
            domain: client.domain,
            generated_at: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
        };
        const services = await getEffectiveServices(client.client_id, client.layanan);

        // Get report-specific data
        let reportData;
        switch (reportType) {
            case 'daily':
                reportData = await getDailyData(clientId);
                data.has_seo = services.includes('seo');
                data.has_google_ads = services.includes('google-ads');
                data.has_meta_ads = services.includes('meta-ads');
                data.has_analytics = services.includes('analytics');
                
                data.seo_articles_today = reportData.articles_today || 0;
                data.seo_indexed_urls = reportData.indexed_urls || 0;
                data.google_ads_impressions = reportData.google_ads_impressions || 0;
                data.google_ads_clicks = reportData.google_ads_clicks || 0;
                data.google_ads_conversions = reportData.google_ads_conversions || 0;
                data.google_ads_spend = formatNumber(reportData.google_ads_spend || 0);
                data.google_ads_alerts = reportData.google_ads_alerts || '';
                data.seo_organic_traffic = reportData.organic_traffic || 0;
                data.analytics_users = reportData.analytics_users || 0;
                data.analytics_sessions = reportData.analytics_sessions || 0;
                data.analytics_bounce_rate = reportData.analytics_bounce_rate || '-';
                data.analytics_conversions = reportData.analytics_conversions || 0;
                data.action_items = reportData.action_items || '-';
                data.seo_traffic_trend = 'positive';
                data.seo_traffic_change = 'Monitoring';
                data.report_date = new Date().toLocaleDateString('id-ID');
                break;

            case 'weekly':
                reportData = await getWeeklyData(clientId);
                data.has_seo = services.includes('seo');
                data.has_google_ads = services.includes('google-ads');
                data.has_meta_ads = services.includes('meta-ads');
                data.has_analytics = services.includes('analytics');
                
                data.week_start = reportData.week_start;
                data.week_end = reportData.week_end;
                data.week_number = reportData.week_number;
                data.total_visits = formatNumber(reportData.total_visits || 0);
                data.total_conversions = formatNumber(reportData.total_conversions || 0);
                data.conversion_rate = reportData.conversion_rate || '0.00%';
                data.total_spend = formatNumber(reportData.total_spend || 0);
                data.seo_articles_count = reportData.articles_count || 0;
                data.google_ads_impressions = formatNumber(reportData.google_ads_impressions || 0);
                data.google_ads_clicks = formatNumber(reportData.google_ads_clicks || 0);
                data.google_ads_ctr = formatPercent(reportData.google_ads_ctr || 0);
                data.google_ads_conversions = formatNumber(reportData.google_ads_conversions || 0);
                data.google_ads_cpa = formatNumber(reportData.google_ads_cpa || 0);
                data.google_ads_roas = reportData.google_ads_roas || '0.00';
                data.google_ads_insight = reportData.google_ads_insight || '';
                data.recommendations = reportData.recommendations || ['Pantau trend mingguan.'];
                break;

            case 'monthly':
                reportData = await getMonthlyData(clientId);
                data.has_seo = services.includes('seo');
                data.has_google_ads = services.includes('google-ads');
                data.has_meta_ads = services.includes('meta-ads');
                data.has_analytics = services.includes('analytics');
                
                data.month_start = reportData.month_start;
                data.month_end = reportData.month_end;
                data.month_label = reportData.month_label;
                data.total_traffic = formatNumber(reportData.total_traffic || 0);
                data.total_conversions = formatNumber(reportData.total_conversions || 0);
                data.conversion_rate_monthly = reportData.conversion_rate_monthly || '0.00%';
                data.conv_rate_target = reportData.conv_rate_target || '2.00%';
                data.total_ads_spend = formatNumber(reportData.total_ads_spend || 0);
                data.total_roas = reportData.total_roas || '0.00';
                data.google_ads_total_impr = formatNumber(reportData.google_ads_total_impr || 0);
                data.google_ads_total_clicks = formatNumber(reportData.google_ads_total_clicks || 0);
                data.google_ads_total_conv = formatNumber(reportData.google_ads_total_conv || 0);
                data.google_ads_avg_cpc = formatNumber(reportData.google_ads_avg_cpc || 0);
                data.google_ads_avg_cpa = formatNumber(reportData.google_ads_avg_cpa || 0);
                data.google_ads_roas_month = reportData.google_ads_roas_month || '0.00';
                data.google_ads_monthly_insight = reportData.google_ads_monthly_insight || '';
                data.completed_items = reportData.completed_items || [];
                data.recommendations_items = reportData.recommendations_items || [];
                data.monthly_wins = reportData.monthly_wins || [];
                data.monthly_learnings = reportData.monthly_learnings || [];
                data.next_month_plan_items = reportData.next_month_plan_items || [];
                data.strategy_executed_items = reportData.strategy_executed_items || [];
                data.playbook_updates = reportData.playbook_updates || [];
                data.executive_summary = reportData.executive_summary || `Ringkasan performa ${client.nama} untuk bulan ini, termasuk Ads snapshot terbaru yang tersedia.`;
                data.next_month_focus = reportData.next_month_focus || 'Fokus pada campaign dengan konversi terbaik dan rapikan area pemborosan budget.';
                data.traffic_status = 'warning';
                data.traffic_trend = 'Monitoring';
                data.conversions_status = 'warning';
                data.conversions_trend = 'Monitoring';
                data.conv_rate_status = 'warning';
                break;
        }

        const strategy = await getLatestStrategySnapshot(clientId, reportType);
        if (strategy) {
            data.strategy_executive_summary = strategy.executive_summary || '-';
            data.strategy_confidence = `${Math.round(Number(strategy.confidence_score || 0) * 100)}%`;
            data.strategy_generated_at = strategy.created_at || '-';

            const rec = strategy.recommendations || {};
            data.strategy_google_ads = (rec.google_ads || []).join(' | ');
            data.strategy_meta_ads = (rec.meta_ads || []).join(' | ');
            data.strategy_ui_ux = (rec.ui_ux || []).join(' | ');
            data.strategy_content_promo = (rec.content_promo || []).join(' | ');
            data.strategy_seo_gsc_backlink = (rec.seo_gsc_backlink || []).join(' | ');

            const kpi = strategy.metrics?.kpi || {};
            data.strategy_total_conversions = kpi.totalConversions || 0;
            data.strategy_conversion_source = kpi.conversionSource || '-';
            data.strategy_cpa = kpi.cpa ? formatNumber(kpi.cpa) : '-';
            data.strategy_roas = Number(kpi.roas || 0).toFixed(2);
            data.strategy_best_rank = kpi.googleRankBest || '-';

            if (reportType === 'monthly') {
                const strategyPlanItems = [
                    ...(rec.google_ads || []),
                    ...(rec.meta_ads || []),
                    ...(rec.ui_ux || []),
                    ...(rec.content_promo || []),
                    ...(rec.seo_gsc_backlink || []),
                ].filter(Boolean).slice(0, 5);

                if (strategy.executive_summary) {
                    data.executive_summary = strategy.executive_summary;
                }
                if (strategyPlanItems.length > 0) {
                    data.next_month_plan_items = strategyPlanItems;
                    data.next_month_focus = strategyPlanItems[0];
                }
            }
        } else {
            data.strategy_executive_summary = 'Snapshot strategi belum tersedia untuk periode ini.';
            data.strategy_confidence = '0%';
            data.strategy_generated_at = '-';
            data.strategy_google_ads = '-';
            data.strategy_meta_ads = '-';
            data.strategy_ui_ux = '-';
            data.strategy_content_promo = '-';
            data.strategy_seo_gsc_backlink = '-';
            data.strategy_total_conversions = 0;
            data.strategy_conversion_source = '-';
            data.strategy_cpa = '-';
            data.strategy_roas = '0.00';
            data.strategy_best_rank = '-';

            if (reportType === 'monthly') {
                if (!Array.isArray(data.monthly_wins) || data.monthly_wins.length === 0) {
                    data.monthly_wins = ['Belum ada win dominan bulan ini; perlukan lebih banyak data stabil.'];
                }
                if (!Array.isArray(data.monthly_learnings) || data.monthly_learnings.length === 0) {
                    data.monthly_learnings = ['Belum ada learning summary dari eksekusi strategy bulan ini.'];
                }
                if (!Array.isArray(data.next_month_plan_items) || data.next_month_plan_items.length === 0) {
                    data.next_month_plan_items = ['Susun eksperimen prioritas untuk meningkatkan conversion rate.'];
                }
            }
        }

        // Generate and inject chart images (weekly/monthly only)
        if (reportType === 'weekly' || reportType === 'monthly') {
            const charts = await generateEmailCharts(clientId, reportType);
            if (charts.spendConversion) {
                data.chart_spend_conversion = `<img src="${charts.spendConversion}" alt="Spend vs Conversions" style="max-width:100%;height:auto;border-radius:6px;" />`;
                data.has_chart_spend = true;
            }
            if (charts.clickTrend) {
                data.chart_click_trend = `<img src="${charts.clickTrend}" alt="Click Trend" style="max-width:100%;height:auto;border-radius:6px;" />`;
                data.has_chart_clicks = true;
            }
        }

        const html = renderTemplate(template, data);
        return html;

    } catch (err) {
        console.error('[EmailRenderer] Error:', err.message);
        throw err;
    }
}

// Export functions for standalone use or module-based use
if (require.main === module) {
    const [clientId, reportType] = process.argv.slice(2);
    if (!clientId || !reportType) {
        console.error('Usage: node scripts/email-renderer.js <clientId> <reportType>');
        console.error('Report types: daily, weekly, monthly');
        process.exit(1);
    }

    renderEmailReport(clientId, reportType)
        .then(html => {
            console.log('HTML Rendered Successfully');
            console.log('---');
            console.log(html.substring(0, 500));
            console.log('...\n[HTML output truncated]');
        })
        .catch(err => console.error('Error:', err.message));
} else {
    module.exports = { renderEmailReport, loadTemplate, renderTemplate, generateEmailCharts };
}
