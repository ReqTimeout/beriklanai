// scripts/generate-html-report.js — Generate HTML client reports with real DB data
// Usage: node scripts/generate-html-report.js <client_id> <type> <period_start> <period_end>
// type: daily | weekly | monthly
// Output: /root/.openclaw/workspace/docs/reports/{client_id}_{type}_{date}.html

'use strict';

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const DB_PATH = '/root/.openclaw/workspace/agency.db';
const REPORTS_DIR = '/root/.openclaw/workspace/docs/reports';

if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

// ─── Helpers ────────────────────────────────────────────────────────────────

function safeNum(v) {
    const n = Number(v || 0);
    return Number.isFinite(n) ? n : 0;
}

function fmtRp(n, decimals = 0) {
    const val = Math.round(safeNum(n));
    if (val >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1)} jt`;
    if (val >= 1_000) return `Rp ${(val / 1_000).toFixed(0)} k`;
    return `Rp ${val.toLocaleString('id-ID')}`;
}

function fmtRpFull(n) {
    return `Rp ${Math.round(safeNum(n)).toLocaleString('id-ID')}`;
}

function fmtPct(n) {
    return safeNum(n).toFixed(1) + '%';
}

function fmtDate(d) {
    if (!d) return '-';
    const date = new Date(d);
    return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
}

function fmtDateFull(d) {
    if (!d) return '-';
    const date = new Date(d);
    return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
}

function fmtDateKey(d) {
    if (!d) return '';
    return String(d).slice(0, 10);
}

function daysDiff(start, end) {
    const s = new Date(start);
    const e = new Date(end);
    return Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
}

function matchBadge(match) {
    const map = { BROAD: 'blue', PHRASE: 'purple', EXACT: 'green' };
    const cls = map[String(match || '').toUpperCase()] || 'gray';
    return `<span class="px-2 py-0.5 text-[10px] bg-${cls}-100 text-${cls}-700 rounded">${match || 'Broad'}</span>`;
}

function cpaColor(cpa) {
    if (cpa > 25000) return 'text-red-600';
    if (cpa > 15000) return 'text-amber-600';
    return 'text-emerald-600';
}

function statusBadge(status) {
    if (!status || status === 'ENABLED') return '<span class="status-pill bg-emerald-100 text-emerald-700">Eligible</span>';
    if (status === 'PAUSED') return '<span class="status-pill bg-slate-100 text-slate-600">Paused</span>';
    return `<span class="status-pill bg-orange-100 text-orange-700">${status}</span>`;
}

// ─── Data Fetching ──────────────────────────────────────────────────────────

async function fetchReportData(db, clientId, periodStart, periodEnd) {
    const get = (sql, params) => new Promise((resolve, reject) => {
        db.get(sql, params || [], (err, row) => err ? reject(err) : resolve(row || null));
    });
    const all = (sql, params) => new Promise((resolve, reject) => {
        db.all(sql, params || [], (err, rows) => err ? reject(err) : resolve(rows || []));
    });

    const client = await get('SELECT * FROM clients WHERE client_id = ?', [clientId]);
    if (!client) throw new Error(`Client not found: ${clientId}`);

    // ── ads_daily_health aggregates ──────────────────────────────────────────
    const dailyRows = await all(
        `SELECT date_key, total_spend, total_clicks, total_impressions,
                total_conversions, avg_cpa, avg_ctr, campaigns_json, health_score
         FROM ads_daily_health
         WHERE client_id = ? AND date_key BETWEEN ? AND ?
         ORDER BY date_key DESC`,
        [clientId, fmtDateKey(periodStart), fmtDateKey(periodEnd)]
    );

    const totalSpend = dailyRows.reduce((s, r) => s + safeNum(r.total_spend), 0);
    const totalClicks = dailyRows.reduce((s, r) => s + safeNum(r.total_clicks), 0);
    const totalImpressions = dailyRows.reduce((s, r) => s + safeNum(r.total_impressions), 0);
    const totalConversions = dailyRows.reduce((s, r) => s + safeNum(r.total_conversions), 0);
    const avgCPA = totalConversions > 0 ? totalSpend / totalConversions : 0;
    const avgCTR = totalImpressions > 0 ? (totalClicks / totalImpressions * 100) : 0;
    const avgHealth = dailyRows.length > 0
        ? dailyRows.reduce((s, r) => s + safeNum(r.health_score), 0) / dailyRows.length
        : 100;

    // ── Aggregate campaigns from campaigns_json ───────────────────────────────
    const campaignMap = {};
    for (const row of dailyRows) {
        if (!row.campaigns_json) continue;
        try {
            const campaigns = JSON.parse(row.campaigns_json);
            for (const c of campaigns) {
                if (!campaignMap[c.campaign_id]) {
                    campaignMap[c.campaign_id] = {
                        campaign_id: c.campaign_id,
                        campaign_name: c.campaign_name || c.campaign_id,
                        status: c.status || 'Unknown',
                    };
                }
                const cm = campaignMap[c.campaign_id];
                cm.spend = (cm.spend || 0) + safeNum(c.spend || 0);
                cm.clicks = (cm.clicks || 0) + safeNum(c.clicks || 0);
                cm.impressions = (cm.impressions || 0) + safeNum(c.impressions || 0);
                cm.conversions = (cm.conversions || 0) + safeNum(c.conversions || 0);
            }
        } catch { /* ignore */ }
    }

    const campaigns = Object.values(campaignMap)
        .map(c => ({
            name: c.campaign_name,
            status: c.status,
            clicks: c.clicks,
            conversions: c.conversions,
            cpa: c.conversions > 0 ? c.spend / c.conversions : 0,
            cpc: c.clicks > 0 ? c.spend / c.clicks : 0,
            spend: c.spend,
        }))
        .sort((a, b) => b.spend - a.spend);

    // ── Keyword performance ───────────────────────────────────────────────────
    const keywords = await all(
        `SELECT keyword, match_type,
                SUM(clicks) as total_clicks,
                SUM(impressions) as total_impressions,
                SUM(cost) as total_cost,
                SUM(conversions) as total_conversions
         FROM ads_keyword_performance
         WHERE client_id = ?
         GROUP BY keyword, match_type
         ORDER BY total_conversions DESC
         LIMIT 60`,
        [clientId]
    );

    const topKeywords = keywords.filter(k => safeNum(k.total_conversions) > 0).slice(0, 15);
    const highCPAKeywords = keywords
        .filter(k => safeNum(k.total_conversions) > 0 && safeNum(k.total_cost) / safeNum(k.total_conversions) > 25000)
        .sort((a, b) => (safeNum(b.total_cost) / safeNum(b.total_conversions)) - (safeNum(a.total_cost) / safeNum(a.total_conversions)))
        .slice(0, 8);
    const zeroConvKeywords = keywords
        .filter(k => safeNum(k.total_conversions) === 0 && safeNum(k.total_cost) > 10000)
        .sort((a, b) => safeNum(b.total_cost) - safeNum(a.total_cost))
        .slice(0, 8);

    // ── Geo breakdown ─────────────────────────────────────────────────────────
    const geoRows = await all(
        `SELECT COALESCE(city, region, 'Indonesia') as location,
                SUM(clicks) as total_clicks,
                SUM(conversions) as total_conversions
         FROM ads_geo_breakdown
         WHERE client_id = ? AND date_ymd BETWEEN ? AND ?
         GROUP BY COALESCE(city, region, 'Indonesia')
         ORDER BY total_conversions DESC
         LIMIT 10`,
        [clientId, fmtDateKey(periodStart), fmtDateKey(periodEnd)]
    );

    // ── Device breakdown ─────────────────────────────────────────────────────
    const deviceRows = await all(
        `SELECT device,
                SUM(clicks) as total_clicks,
                SUM(spend) as total_spend,
                SUM(conversions) as total_conversions
         FROM ads_device_breakdown
         WHERE client_id = ? AND date_ymd BETWEEN ? AND ?
         GROUP BY device
         ORDER BY total_clicks DESC`,
        [clientId, fmtDateKey(periodStart), fmtDateKey(periodEnd)]
    );

    // ── Division scores ────────────────────────────────────────────────────────
    const latestScore = await get(
        `SELECT * FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`,
        [clientId]
    );

    // ── Strategy actions (for recommendations) ─────────────────────────────────
    const strategies = await all(
        `SELECT action_area, recommendation, created_at
         FROM strategy_action_queue
         WHERE client_id = ? AND approval_status = 'approved'
         ORDER BY created_at DESC LIMIT 5`,
        [clientId]
    );

    // ── SEO data ──────────────────────────────────────────────────────────────
    const seoKeywords = await all(
        `SELECT keyword, status, gsc_position, gsc_clicks_30d
         FROM keywords WHERE client_id = ? ORDER BY gsc_clicks_30d DESC LIMIT 20`,
        [clientId]
    );

    return {
        client,
        periodStart,
        periodEnd,
        ads: { totalSpend, totalClicks, totalImpressions, totalConversions, avgCPA, avgCTR, avgHealth, dailyRows, campaigns },
        keywords: { all: keywords, top: topKeywords, highCPA: highCPAKeywords, zeroConv: zeroConvKeywords },
        geo: geoRows,
        device: deviceRows,
        score: latestScore,
        strategies,
        seo: seoKeywords,
        generatedAt: new Date().toISOString(),
    };
}

// ─── HTML Generation ─────────────────────────────────────────────────────────

function buildHTML(data, reportType) {
    const { client, periodStart, periodEnd, ads, keywords, geo, device, score, strategies, seo } = data;
    const days = daysDiff(periodStart, periodEnd);
    const periodLabel = reportType === 'daily'
        ? fmtDateFull(periodStart)
        : `${fmtDate(periodStart)} – ${fmtDate(periodEnd)}`;

    const logoUrl = client.logo_url || `https://${client.domain}/logo.png`;
    const activeCampaigns = ads.campaigns.filter(c => c.status === 'ENABLED' && c.spend > 0).length;
    const clientName = client.nama || 'Client';

    // Trend vs previous period (simple heuristic: compare avg daily)
    const prevSpend = ads.dailyRows.length > 1
        ? ads.dailyRows.slice(1).reduce((s, r) => s + safeNum(r.total_spend), 0) : 0;
    const spendChangePct = prevSpend > 0 ? ((ads.totalSpend - prevSpend) / prevSpend * 100) : 0;

    return `<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Laporan Kinerja Iklan • ${clientName}</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Poppins:wght@600&display=swap');
        :root { --primary: #FF6B00; }
        body { font-family: 'Inter', system_ui, sans-serif; }
        .title-font { font-family: 'Poppins', sans-serif; font-weight: 600; }
        .metric-card { transition: transform 0.2s ease, box-shadow 0.2s ease; }
        .metric-card:hover { transform: translateY(-4px); box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1); }
        .keyword-row:hover { background-color: #f8fafc; }
        .section-header { position: relative; display: inline-block; }
        .section-header:after { content: ''; position: absolute; bottom: -6px; left: 0; width: 60%; height: 3px; background: linear-gradient(to right, #FF6B00, #FF9500); border-radius: 3px; }
        .status-pill { font-size: 0.75rem; padding: 0.125rem 0.5rem; border-radius: 9999px; font-weight: 500; }
        @media print {
            @page { margin: 15mm 12mm; size: A4; }
            * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
            #save-pdf-btn, nav .save-btn { display: none !important; }
            #keyword-table-wrap { max-height: none !important; overflow: visible !important; }
            body { font-size: 11px; }
            .metric-card:hover { transform: none; box-shadow: none; }
            .rounded-3xl, .rounded-2xl { border-radius: 12px !important; }
            .shadow-sm, .shadow { box-shadow: none !important; border: 1px solid #e2e8f0 !important; }
            .bg-gradient-to-br { background: #0f172a !important; }
            .grid.md\\:grid-cols-4 { grid-template-columns: repeat(4, 1fr) !important; }
            .grid.md\\:grid-cols-3 { grid-template-columns: repeat(3, 1fr) !important; }
            .grid.md\\:grid-cols-2 { grid-template-columns: repeat(2, 1fr) !important; }
        }
    </style>
</head>
<body class="bg-slate-50">

<!-- Navbar -->
<nav class="bg-white border-b border-slate-200 sticky top-0 z-50">
    <div class="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
        <div class="flex items-center">
            ${client.logo_url
                ? `<img src="${client.logo_url}" alt="${clientName}" class="h-14 w-auto object-contain">`
                : `<div class="h-14 w-48 bg-slate-200 rounded flex items-center justify-center text-slate-500 font-semibold">${clientName}</div>`
            }
        </div>
        <div class="flex items-center gap-x-4 text-sm">
            <div class="px-4 py-1.5 bg-slate-100 rounded-full text-slate-600 flex items-center gap-x-2">
                <i class="fa-solid fa-calendar text-[#1A73E8]"></i>
                <span class="font-medium">${periodLabel}</span>
            </div>
            ${activeCampaigns > 0 ? `
            <div class="px-3 py-1 bg-emerald-100 text-emerald-700 rounded-full text-xs font-semibold flex items-center gap-x-1">
                <i class="fa-solid fa-check-circle"></i>
                <span>${activeCampaigns} Kampanye Aktif</span>
            </div>` : ''}
            <button id="save-pdf-btn" onclick="savePDF()" class="flex items-center gap-2 px-4 py-2 bg-[#FF6B00] text-white rounded-full text-sm font-semibold hover:bg-[#e05e00] transition-colors">
                <i class="fa-solid fa-file-pdf"></i>
                <span>Simpan PDF</span>
            </button>
        </div>
    </div>
</nav>

<!-- Hero / Summary -->
<div class="max-w-7xl mx-auto px-6 pt-8">
    <div class="flex flex-col md:flex-row md:items-end md:justify-between mb-8">
        <div>
            <div class="inline-flex items-center gap-x-2 px-3 py-1 bg-[#FF6B00]/10 text-[#FF6B00] rounded-full text-sm font-semibold mb-3">
                <i class="fa-solid fa-globe"></i>
                <span>GOOGLE ADS PERFORMANCE REPORT</span>
            </div>
            <h1 class="text-5xl font-bold tracking-tight text-slate-900">Laporan Kinerja Iklan</h1>
            <p class="mt-2 text-xl text-slate-600">${clientName} • ${days === 1 ? fmtDateFull(periodStart) : `${days} Hari`}</p>
        </div>
        <div class="mt-4 md:mt-0">
            <div class="flex items-center gap-x-3">
                <div class="text-right">
                    <div class="text-sm text-slate-500">Total Spend</div>
                    <div class="text-4xl font-bold text-slate-900">${fmtRp(ads.totalSpend)}</div>
                </div>
                ${spendChangePct !== 0 ? `
                <div class="h-12 w-px bg-slate-200"></div>
                <div>
                    <div class="px-4 py-2 ${spendChangePct >= 0 ? 'bg-emerald-600' : 'bg-red-600'} text-white rounded-2xl text-sm font-semibold flex items-center gap-x-2 shadow-sm">
                        <i class="fa-solid fa-arrow-trend-${spendChangePct >= 0 ? 'up' : 'down'}"></i>
                        <span>${spendChangePct >= 0 ? '+' : ''}${spendChangePct.toFixed(0)}% vs sebelumnya</span>
                    </div>
                </div>` : ''}
            </div>
        </div>
    </div>

    <!-- KPI Cards -->
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
        <div class="metric-card bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
            <div class="flex justify-between items-start">
                <div>
                    <div class="text-sm font-medium text-slate-500">Total Klik</div>
                    <div class="text-4xl font-bold text-slate-900 mt-1">${ads.totalClicks.toLocaleString('id-ID')}</div>
                </div>
                <div class="w-10 h-10 bg-blue-100 rounded-2xl flex items-center justify-center">
                    <i class="fa-solid fa-mouse-pointer text-[#1A73E8] text-xl"></i>
                </div>
            </div>
            <div class="mt-3 flex items-center text-xs text-slate-500">
                <span>${days} hari periode</span>
            </div>
        </div>

        <div class="metric-card bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
            <div class="flex justify-between items-start">
                <div>
                    <div class="text-sm font-medium text-slate-500">Total Konversi</div>
                    <div class="text-4xl font-bold text-slate-900 mt-1">${ads.totalConversions.toLocaleString('id-ID')}</div>
                </div>
                <div class="w-10 h-10 bg-emerald-100 rounded-2xl flex items-center justify-center">
                    <i class="fa-solid fa-tachometer-alt text-emerald-600 text-xl"></i>
                </div>
            </div>
            <div class="mt-3 flex items-center text-xs text-emerald-600 font-medium">
                <span>${ads.avgCPA > 0 ? fmtRpFull(ads.avgCPA) + ' / konversi' : 'Tidak ada konversi'}</span>
            </div>
        </div>

        <div class="metric-card bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
            <div class="flex justify-between items-start">
                <div>
                    <div class="text-sm font-medium text-slate-500">Rata-rata CPA</div>
                    <div class="text-4xl font-bold text-slate-900 mt-1">${ads.avgCPA > 0 ? fmtRpFull(ads.avgCPA) : '-'}</div>
                </div>
                <div class="w-10 h-10 bg-amber-100 rounded-2xl flex items-center justify-center">
                    <i class="fa-solid fa-wallet text-amber-600 text-xl"></i>
                </div>
            </div>
            <div class="mt-3 text-xs text-slate-500">CTR: ${fmtPct(ads.avgCTR)}</div>
        </div>

        <div class="metric-card bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
            <div class="flex justify-between items-start">
                <div>
                    <div class="text-sm font-medium text-slate-500">Optimisasi Score</div>
                    <div class="text-4xl font-bold text-slate-900 mt-1">${ads.avgHealth.toFixed(0)}%</div>
                </div>
                <div class="w-10 h-10 bg-violet-100 rounded-2xl flex items-center justify-center">
                    <i class="fa-solid fa-chart-line text-violet-600 text-xl"></i>
                </div>
            </div>
            <div class="mt-3 flex items-center text-xs text-violet-600 font-medium">
                <span>Health score rata-rata</span>
            </div>
        </div>
    </div>
</div>

<!-- Campaign Overview -->
${ads.campaigns.length > 0 ? `
<div class="max-w-7xl mx-auto px-6 mb-12">
    <div class="flex items-center justify-between mb-6">
        <h2 class="section-header text-2xl font-bold text-slate-900">Ringkasan Kampanye</h2>
    </div>
    <div class="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
        <table class="w-full text-sm">
            <thead>
                <tr class="bg-slate-900 text-white">
                    <th class="px-6 py-4 text-left font-semibold">Kampanye</th>
                    <th class="px-4 py-4 text-center font-semibold">Klik</th>
                    <th class="px-4 py-4 text-center font-semibold">Konversi</th>
                    <th class="px-4 py-4 text-center font-semibold">CPA</th>
                    <th class="px-4 py-4 text-center font-semibold">Biaya</th>
                    <th class="px-4 py-4 text-center font-semibold">Status</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 text-sm">
                ${ads.campaigns.map(c => `
                <tr class="hover:bg-slate-50">
                    <td class="px-6 py-4 font-semibold">${c.name}</td>
                    <td class="px-4 py-4 text-center">${c.clicks > 0 ? c.clicks.toLocaleString('id-ID') : '-'}</td>
                    <td class="px-4 py-4 text-center ${c.conversions > 0 ? 'font-medium text-emerald-600' : 'text-slate-400'}">${c.conversions > 0 ? c.conversions.toLocaleString('id-ID') : '—'}</td>
                    <td class="px-4 py-4 text-center"><span class="font-semibold ${cpaColor(c.cpa)}">${c.cpa > 0 ? fmtRpFull(c.cpa) : '-'}</span></td>
                    <td class="px-4 py-4 text-center">${c.spend > 0 ? fmtRpFull(c.spend) : '-'}</td>
                    <td class="px-4 py-4 text-center">${statusBadge(c.status)}</td>
                </tr>`).join('')}
            </tbody>
        </table>
    </div>
</div>` : ''}

<!-- Keyword Deep Dive -->
${keywords.top.length > 0 ? `
<div class="max-w-7xl mx-auto px-6 pb-12">
    <div class="flex items-center justify-between mb-6">
        <div>
            <h2 class="section-header text-2xl font-bold text-slate-900">Analisis Keyword Report</h2>
            <p class="text-slate-600 mt-1">${keywords.top.length} Keyword Teratas • Total ${fmtRp(ads.totalSpend)} spend</p>
        </div>
    </div>

    <!-- Top Keywords -->
    ${keywords.top.length > 0 ? `
    <div class="mb-8">
        <div class="flex items-center gap-x-3 mb-4">
            <div class="px-3 py-1 bg-emerald-600 text-white text-xs font-bold rounded-full flex items-center gap-x-1">
                <i class="fa-solid fa-trophy"></i>
                <span>TOP PERFORMER</span>
            </div>
            <h3 class="font-semibold text-lg text-slate-900">${keywords.top.length} Keyword Terbaik (by Konversi)</h3>
        </div>
        <div class="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
            <table class="w-full text-sm">
                <thead>
                    <tr class="bg-emerald-700 text-white">
                        <th class="px-6 py-3.5 text-left">Keyword</th>
                        <th class="px-3 py-3.5 text-center">Match</th>
                        <th class="px-3 py-3.5 text-center">Conv</th>
                        <th class="px-3 py-3.5 text-center">CPA</th>
                        <th class="px-3 py-3.5 text-center">Cost</th>
                        <th class="px-3 py-3.5 text-center">CTR</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                    ${keywords.top.map(k => {
                        const kwClicks = safeNum(k.total_clicks);
                        const kwCost = safeNum(k.total_cost);
                        const kwConv = safeNum(k.total_conversions);
                        const kwCPA = kwConv > 0 ? kwCost / kwConv : 0;
                        const kwCTR = safeNum(k.total_impressions) > 0 ? (kwClicks / safeNum(k.total_impressions) * 100) : 0;
                        return `
                    <tr class="keyword-row">
                        <td class="px-6 py-3 font-medium">${k.keyword}</td>
                        <td class="px-3 py-3 text-center">${matchBadge(k.match_type)}</td>
                        <td class="px-3 py-3 text-center font-bold text-emerald-600">${kwConv > 0 ? kwConv.toLocaleString('id-ID') : '0'}</td>
                        <td class="px-3 py-3 text-center"><span class="${cpaColor(kwCPA)}">${kwCPA > 0 ? fmtRpFull(kwCPA) : '-'}</span></td>
                        <td class="px-3 py-3 text-center">${kwCost > 0 ? fmtRpFull(kwCost) : '-'}</td>
                        <td class="px-3 py-3 text-center">${kwCTR > 0 ? fmtPct(kwCTR) : '-'}</td>
                    </tr>`;}).join('')}
                </tbody>
            </table>
        </div>
    </div>` : ''}

    <!-- Keywords needing action -->
    ${(keywords.highCPA.length > 0 || keywords.zeroConv.length > 0) ? `
    <div class="mb-8">
        <div class="flex items-center gap-x-3 mb-4">
            <div class="px-3 py-1 bg-red-600 text-white text-xs font-bold rounded-full flex items-center gap-x-1">
                <i class="fa-solid fa-exclamation-triangle"></i>
                <span>PERLU TINDAKAN</span>
            </div>
            <h3 class="font-semibold text-lg text-slate-900">Keyword Boros — Rekomendasi Pause</h3>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${keywords.highCPA.length > 0 ? `
            <div class="bg-white border border-red-200 rounded-3xl p-5">
                <div class="flex items-center gap-x-2 mb-4">
                    <i class="fa-solid fa-ban text-red-500"></i>
                    <span class="font-semibold text-red-600">High CPA (&gt; Rp25k) dengan Conv rendah</span>
                </div>
                <ul class="space-y-2 text-sm">
                    ${keywords.highCPA.map(k => {
                        const kwCPA = safeNum(k.total_cost) / safeNum(k.total_conversions);
                        return `<li class="flex justify-between items-center py-1 border-b border-slate-100">
                            <span class="font-medium">${k.keyword}</span>
                            <span class="text-red-600 font-semibold">${fmtRpFull(kwCPA)} (${safeNum(k.total_conversions).toLocaleString('id-ID')} conv)</span>
                        </li>`;}).join('')}
                </ul>
            </div>` : ''}
            ${keywords.zeroConv.length > 0 ? `
            <div class="bg-white border border-amber-200 rounded-3xl p-5">
                <div class="flex items-center gap-x-2 mb-4">
                    <i class="fa-solid fa-pause text-amber-500"></i>
                    <span class="font-semibold text-amber-600">0 Konversi + Spend &gt; Rp10k</span>
                </div>
                <ul class="space-y-2 text-sm">
                    ${keywords.zeroConv.map(k => `<li class="flex justify-between items-center py-1 border-b border-slate-100">
                        <span class="font-medium">${k.keyword}</span>
                        <span class="font-mono text-xs">${fmtRpFull(safeNum(k.total_cost))} spend • 0 conv</span>
                    </li>`).join('')}
                </ul>
            </div>` : ''}
        </div>
    </div>` : ''}

    <!-- Device & Geo Performance -->
    ${(device.length > 0 || geo.length > 0) ? `
    <div class="mb-10">
        <h2 class="section-header text-2xl font-bold text-slate-900 mb-6">Performa per Perangkat & Lokasi</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            ${device.length > 0 ? `
            <div class="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
                <div class="flex items-center gap-x-3 mb-4">
                    <i class="fa-solid fa-mobile-alt text-[#FF6B00] text-xl"></i>
                    <h4 class="font-bold text-lg">Performa per Perangkat</h4>
                </div>
                <div class="space-y-4 text-sm">
                    ${device.map(d => {
                        const totalClicks = device.reduce((s, x) => s + safeNum(x.total_clicks), 0);
                        const pct = totalClicks > 0 ? (safeNum(d.total_clicks) / totalClicks * 100) : 0;
                        return `<div>
                            <div class="flex justify-between mb-1">
                                <span class="font-medium">${d.device || 'Unknown'}</span>
                                <span class="font-bold text-[#FF6B00]">${pct.toFixed(1)}% Clicks</span>
                            </div>
                            <div class="w-full bg-slate-200 rounded-full h-2.5">
                                <div class="bg-[#FF6B00] h-2.5 rounded-full" style="width:${pct}%"></div>
                            </div>
                        </div>`;}).join('')}
                </div>
            </div>` : ''}
            ${geo.length > 0 ? `
            <div class="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
                <div class="flex items-center gap-x-3 mb-4">
                    <i class="fa-solid fa-map-marker-alt text-[#FF6B00] text-xl"></i>
                    <h4 class="font-bold text-lg">Top Lokasi (by Konversi)</h4>
                </div>
                <div class="space-y-3">
                    ${geo.slice(0, 6).map(g => `
                    <div class="flex justify-between items-center py-1 border-b border-slate-100">
                        <span class="font-medium text-sm">${g.location}</span>
                        <div class="text-right">
                            <span class="font-bold text-emerald-600">${safeNum(g.total_conversions).toLocaleString('id-ID')}</span>
                            <span class="text-xs text-slate-400 ml-1">conv</span>
                        </div>
                    </div>`).join('')}
                </div>
            </div>` : ''}
        </div>
    </div>` : ''}

    <!-- Recommendations -->
    ${strategies.length > 0 || keywords.top.length > 0 ? `
    <div class="bg-gradient-to-br from-slate-900 to-slate-800 rounded-3xl p-8 text-white mb-8">
        <h3 class="text-2xl font-bold mb-6 flex items-center gap-x-3">
            <i class="fa-solid fa-lightbulb text-yellow-400"></i>
            Rekomendasi Strategi
        </h3>
        <div class="grid md:grid-cols-3 gap-6">
            <div class="bg-white/10 backdrop-blur-sm rounded-2xl p-5">
                <div class="font-semibold mb-3 flex items-center gap-x-2">
                    <span class="text-emerald-400">1.</span> Scale Winning Keywords
                </div>
                <ul class="text-sm space-y-2 text-white/90">
                    ${keywords.top.slice(0, 3).map(k => `<li>• Naikkan bid untuk <strong>${k.keyword}</strong></li>`).join('')}
                    <li>• Tambah exact match untuk 5 keyword teratas</li>
                </ul>
            </div>
            <div class="bg-white/10 backdrop-blur-sm rounded-2xl p-5">
                <div class="font-semibold mb-3 flex items-center gap-x-2">
                    <span class="text-red-400">2.</span> Bersihkan Keyword Boros
                </div>
                <ul class="text-sm space-y-2 text-white/90">
                    ${keywords.highCPA.slice(0, 2).map(k => `<li>• Pause <strong>${k.keyword}</strong> (CPA > Rp25k)</li>`).join('')}
                    ${keywords.zeroConv.slice(0, 2).map(k => `<li>• Pause <strong>${k.keyword}</strong> (0 konversi)</li>`).join('')}
                </ul>
            </div>
            <div class="bg-white/10 backdrop-blur-sm rounded-2xl p-5">
                <div class="font-semibold mb-3 flex items-center gap-x-2">
                    <span class="text-blue-400">3.</span> Struktur & Budget
                </div>
                <ul class="text-sm space-y-2 text-white/90">
                    <li>• Review budget kampanye dengan spend tinggi</li>
                    <li>• Periksa keyword dengan CTR rendah untuk bid adjustment</li>
                </ul>
            </div>
        </div>
    </div>` : ''}

    <!-- Full Keyword Table (Searchable) -->
    ${keywords.all.length > 0 ? `
    <div>
        <div class="flex items-center justify-between mb-4">
            <h3 class="font-semibold text-lg">Semua Keyword (${keywords.all.length})</h3>
            <input type="text" id="searchInput" placeholder="Cari keyword..."
                   class="px-4 py-2 border border-slate-300 rounded-2xl text-sm w-72 focus:outline-none focus:ring-2 focus:ring-[#1A73E8]">
        </div>
        <div id="keyword-table-wrap" class="bg-white rounded-3xl shadow-sm border border-slate-200 max-h-[520px] overflow-auto">
            <table class="w-full text-sm">
                <thead class="sticky top-0 bg-white">
                    <tr class="border-b border-slate-200 bg-slate-100">
                        <th class="px-5 py-3 text-left cursor-pointer" onclick="sortTable(0)">Keyword <i class="fa-solid fa-sort text-xs ml-1"></i></th>
                        <th class="px-3 py-3 text-center">Match</th>
                        <th class="px-3 py-3 text-center cursor-pointer" onclick="sortTable(2)">Conv <i class="fa-solid fa-sort text-xs ml-1"></i></th>
                        <th class="px-3 py-3 text-center cursor-pointer" onclick="sortTable(3)">CPA <i class="fa-solid fa-sort text-xs ml-1"></i></th>
                        <th class="px-3 py-3 text-center">Cost</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 text-sm" id="tableBody">
                    ${keywords.all.map(k => {
                        const kwCPA = safeNum(k.total_conversions) > 0 ? safeNum(k.total_cost) / safeNum(k.total_conversions) : 0;
                        return `<tr class="keyword-row">
                            <td class="px-5 py-3 font-medium">${k.keyword}</td>
                            <td class="px-3 py-3 text-center">${matchBadge(k.match_type)}</td>
                            <td class="px-3 py-3 text-center"><span class="font-bold ${safeNum(k.total_conversions) > 10 ? 'text-emerald-600' : ''}">${safeNum(k.total_conversions).toLocaleString('id-ID')}</span></td>
                            <td class="px-3 py-3 text-center"><span class="${cpaColor(kwCPA)}">${kwCPA > 0 ? fmtRpFull(kwCPA) : '-'}</span></td>
                            <td class="px-3 py-3 text-center font-mono text-xs">${fmtRpFull(safeNum(k.total_cost))}</td>
                        </tr>`;}).join('')}
                </tbody>
            </table>
        </div>
    </div>` : ''}
</div>` : ''}

<!-- Footer -->
<footer class="bg-white border-t border-slate-200 py-6">
    <div class="max-w-7xl mx-auto px-6 text-center text-xs text-slate-500">
        Laporan ini dibuat otomatis berdasarkan data Google Ads • ${clientName}<br>
        Dihasilkan: ${fmtDateFull(new Date())} WIB
    </div>
</footer>

</body>
<script>
function savePDF() {
    const btn = document.getElementById('save-pdf-btn');
    if (btn) btn.style.display = 'none';
    const tableWrap = document.getElementById('keyword-table-wrap');
    if (tableWrap) tableWrap.style.maxHeight = 'none';
    window.print();
    if (btn) btn.style.display = '';
    if (tableWrap) tableWrap.style.maxHeight = '520px';
}

// Search functionality
document.addEventListener('DOMContentLoaded', function() {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', function() {
            const term = this.value.toLowerCase();
            const rows = document.querySelectorAll('#tableBody tr');
            rows.forEach(function(row) {
                const kw = row.cells[0].textContent.toLowerCase();
                row.style.display = kw.includes(term) ? '' : 'none';
            });
        });
    }
});

// Sort table
var sortDir = {};
function sortTable(col) {
    var key = ['keyword','match','conv','cpa','cost'][col] || 'conv';
    sortDir[key] = !sortDir[key];
    var dir = sortDir[key] ? 1 : -1;
    var tbody = document.getElementById('tableBody');
    var rows = Array.from(tbody.querySelectorAll('tr'));
    rows.sort(function(a, b) {
        var va, vb;
        if (col === 0) { va = a.cells[0].textContent; vb = b.cells[0].textContent; return va.localeCompare(vb) * dir; }
        else if (col === 1) { va = a.cells[1].textContent; vb = b.cells[1].textContent; return va.localeCompare(vb) * dir; }
        else if (col === 2) { va = parseFloat(a.cells[2].textContent) || 0; vb = parseFloat(b.cells[2].textContent) || 0; return (va - vb) * dir; }
        else if (col === 3) { va = parseFloat(a.cells[3].textContent.replace(/[^0-9]/g,'')) || 0; vb = parseFloat(b.cells[3].textContent.replace(/[^0-9]/g,'')) || 0; return (va - vb) * dir; }
        else { va = parseFloat(a.cells[4].textContent.replace(/[^0-9]/g,'')) || 0; vb = parseFloat(b.cells[4].textContent.replace(/[^0-9]/g,'')) || 0; return (va - vb) * dir; }
    });
    rows.forEach(function(r) { tbody.appendChild(r); });
}
</script>
</html>`;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
    const args = process.argv.slice(2);
    const [clientId, reportType, periodStart, periodEnd] = args;

    if (!clientId || !reportType || !periodStart || !periodEnd) {
        console.error('Usage: node generate-html-report.js <client_id> <type> <period_start> <period_end>');
        console.error('Example: node generate-html-report.js client_1776762113649 monthly 2026-04-01 2026-04-30');
        process.exit(1);
    }

    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    try {
        console.log(`[HTML Report] Generating ${reportType} report for client ${clientId} (${periodStart} to ${periodEnd})`);
        const data = await fetchReportData(db, clientId, periodStart, periodEnd);
        const html = buildHTML(data, reportType);

        const fileName = `${clientId}_${reportType}_${periodStart}_${periodEnd}.html`.replace(/:/g, '-');
        const filePath = path.join(REPORTS_DIR, fileName);
        fs.writeFileSync(filePath, html, 'utf8');

        console.log(`[HTML Report] ✅ Saved: ${filePath}`);
        console.log(`[HTML Report] Keywords found: ${data.keywords.all.length}`);
        console.log(`[HTML Report] Campaigns found: ${data.ads.campaigns.length}`);

        // If preview requested, print path
        process.stdout.write(filePath);
    } catch (err) {
        console.error('[HTML Report] Error:', err.message);
        process.exit(1);
    } finally {
        db.close();
    }
}

main();