// scripts/report-pdf-generator.js — Generate PDF reports for clients
'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { lineChart, barChart, spendConversionChart, doughnutChart } = require('./chart-generator');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const REPORTS_DIR = '/tmp/agency-reports';

// Ensure reports directory exists
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

// Color palette
const C = {
    primary: '#1a1a2e',
    accent: '#00d4aa',
    text: '#1a1a1a',
    textLight: '#6b7280',
    bg: '#f8fafc',
    white: '#ffffff',
    green: '#16a34a',
    red: '#dc2626',
    amber: '#f59e0b',
    blue: '#2563eb',
};

function safeNum(v) {
    const n = Number(v || 0);
    return Number.isFinite(n) ? n : 0;
}

function fmtRp(n) {
    return 'Rp ' + Math.round(safeNum(n)).toLocaleString('id-ID');
}

function fmtPct(n) {
    return safeNum(n).toFixed(1) + '%';
}

function fmtDate(d) {
    if (!d) return '-';
    return new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
}

/**
 * Build comprehensive report data from database
 */
async function buildReportData(db, clientId) {
    const get = (sql, params) => new Promise((resolve, reject) => {
        db.get(sql, params || [], (err, row) => err ? reject(err) : resolve(row));
    });
    const all = (sql, params) => new Promise((resolve, reject) => {
        db.all(sql, params || [], (err, rows) => err ? reject(err) : resolve(rows || []));
    });

    const client = await get('SELECT * FROM clients WHERE client_id = ?', [clientId]);
    if (!client) throw new Error(`Client not found: ${clientId}`);

    // Parallel data fetching
    const [adsSnaps, keywords, backlinkCount, divScores, insights, strategies] = await Promise.all([
        all(`SELECT timestamp, spend, conversions, clicks, impressions, platform 
             FROM ads_snapshots WHERE client_id = ? ORDER BY timestamp DESC LIMIT 30`, [clientId]),
        all(`SELECT keyword, status, url_publikasi, gsc_position AS position, gsc_clicks_30d AS volume, 
             published_at AS article_published_date
             FROM keywords WHERE client_id = ? ORDER BY created_at DESC LIMIT 30`, [clientId]),
        get(`SELECT COUNT(*) AS total_urls,
             SUM(CASE WHEN verification_status = 'verified' THEN 1 ELSE 0 END) AS indexed_urls
             FROM backlink_submissions WHERE client_id = ?`, [clientId]),
        all(`SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score, created_at
             FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 7`, [clientId]),
        get(`SELECT insight_data AS insights_json, updated_at AS created_at FROM client_deep_insights WHERE client_id = ? LIMIT 1`, [clientId]),
        all(`SELECT report_type, confidence_score AS confidence, executive_summary AS summary, 
             recommendations_json AS recommendations, created_at 
             FROM client_strategy_snapshots WHERE client_id = ? ORDER BY created_at DESC LIMIT 5`, [clientId]),
    ]);

    // Compute ads aggregates (30d)
    const ads30d = {
        spend: adsSnaps.reduce((s, r) => s + safeNum(r.spend), 0),
        conversions: adsSnaps.reduce((s, r) => s + safeNum(r.conversions), 0),
        clicks: adsSnaps.reduce((s, r) => s + safeNum(r.clicks), 0),
        impressions: adsSnaps.reduce((s, r) => s + safeNum(r.impressions), 0),
    };
    ads30d.ctr = ads30d.impressions > 0 ? (ads30d.clicks / ads30d.impressions * 100) : 0;
    ads30d.cpa = ads30d.conversions > 0 ? (ads30d.spend / ads30d.conversions) : 0;

    // SEO aggregates
    const pubArticles = keywords.filter(k => k.article_published_date).length;
    const avgPosition = keywords.length > 0
        ? keywords.reduce((s, k) => s + safeNum(k.position), 0) / keywords.length : 0;

    // Backlink aggregates
    const bl = backlinkCount || { total_urls: 0, indexed_urls: 0 };
    const indexRate = safeNum(bl.total_urls) > 0 ? (safeNum(bl.indexed_urls) / safeNum(bl.total_urls) * 100) : 0;

    // Parse insights
    let insightData = {};
    if (insights && insights.insights_json) {
        try { insightData = JSON.parse(insights.insights_json); } catch { /* ignore */ }
    }

    // Latest division score
    const latestScore = divScores[0] || {};

    return {
        client,
        ads: { snapshots: adsSnaps, ...ads30d },
        seo: { keywords, publishedArticles: pubArticles, avgPosition },
        backlinks: { ...bl, indexRate },
        scores: { latest: latestScore, history: divScores },
        insights: insightData,
        strategies,
        generatedAt: new Date().toISOString(),
    };
}

/**
 * Generate chart buffers for embedding
 */
async function generateCharts(data) {
    const charts = {};

    // Ads spend vs conversions trend
    if (data.ads.snapshots.length > 0) {
        const sorted = [...data.ads.snapshots].reverse();
        const labels = sorted.map(r => fmtDate(r.timestamp));
        try {
            charts.spendConversion = await spendConversionChart({
                title: 'Ad Spend vs Conversions (30 Hari)',
                labels,
                spend: sorted.map(r => safeNum(r.spend)),
                conversions: sorted.map(r => safeNum(r.conversions)),
            });
        } catch (e) { console.error('[PDF] Spend chart error:', e.message); }
    }

    // Traffic trend (clicks + impressions)
    if (data.ads.snapshots.length > 0) {
        const sorted = [...data.ads.snapshots].reverse();
        try {
            charts.traffic = await lineChart({
                title: 'Click & Impression Trend',
                labels: sorted.map(r => fmtDate(r.timestamp)),
                datasets: [
                    { label: 'Clicks', data: sorted.map(r => safeNum(r.clicks)) },
                    { label: 'Impressions', data: sorted.map(r => safeNum(r.impressions)) },
                ],
            });
        } catch (e) { console.error('[PDF] Traffic chart error:', e.message); }
    }

    // Division scores bar chart
    const ls = data.scores.latest;
    if (ls && ls.overall_score != null) {
        try {
            charts.divisions = await barChart({
                title: 'Division Scores',
                labels: ['SEO', 'Google Ads', 'Meta Ads', 'Analytics', 'BI'],
                datasets: [{ label: 'Score', data: [
                    safeNum(ls.seo_score), safeNum(ls.google_ads_score),
                    safeNum(ls.meta_ads_score), safeNum(ls.analytics_score),
                    safeNum(ls.bi_score),
                ]}],
            });
        } catch (e) { console.error('[PDF] Division chart error:', e.message); }
    }

    return charts;
}

/**
 * Main PDF generation function
 */
async function generateClientPDF(db, clientId) {
    const data = await buildReportData(db, clientId);
    const charts = await generateCharts(data);
    const clientName = data.client.nama || clientId;

    return new Promise((resolve, reject) => {
        const fileName = `Report_${clientName.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}.pdf`;
        const filePath = path.join(REPORTS_DIR, fileName);
        const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });
        const stream = fs.createWriteStream(filePath);
        doc.pipe(stream);

        const W = doc.page.width - 100; // usable width
        let y;

        // ── HEADER ──
        doc.rect(0, 0, doc.page.width, 100).fill(C.primary);
        doc.fontSize(24).fillColor(C.accent).text('AGENCY OS', 50, 30, { continued: false });
        doc.fontSize(10).fillColor(C.white).text('Performance Report', 50, 58);
        doc.fontSize(10).fillColor(C.white).text(fmtDate(data.generatedAt), 50, 72);
        doc.fillColor(C.white).fontSize(14).text(clientName, 300, 38, { align: 'right', width: W - 250 });
        doc.fontSize(9).text(data.client.domain || '', 300, 58, { align: 'right', width: W - 250 });

        // ── CLIENT INFO SECTION ──
        y = 120;
        doc.fillColor(C.text).fontSize(16).text('Client Overview', 50, y);
        y += 25;
        doc.fontSize(10).fillColor(C.textLight);
        doc.text(`Client ID: ${clientId}`, 50, y);
        doc.text(`Domain: ${data.client.domain || '-'}`, 300, y);
        y += 15;
        doc.text(`Layanan: ${data.client.layanan || '-'}`, 50, y);
        doc.text(`Report Generated: ${fmtDate(data.generatedAt)}`, 300, y);
        y += 30;

        // ── OVERALL HEALTH SCORE ──
        const overallScore = safeNum(data.scores.latest.overall_score);
        doc.roundedRect(50, y, W, 60, 8).fill(C.bg);
        doc.fillColor(C.text).fontSize(12).text('Overall Health Score', 70, y + 10);
        const scoreColor = overallScore >= 70 ? C.green : overallScore >= 40 ? C.amber : C.red;
        doc.fontSize(28).fillColor(scoreColor).text(`${overallScore.toFixed(0)}`, 70, y + 26, { continued: false });
        doc.fontSize(10).fillColor(C.textLight).text(' / 100', { continued: false });

        // Division scores inline
        const divLabels = [
            ['SEO', safeNum(data.scores.latest.seo_score)],
            ['Google Ads', safeNum(data.scores.latest.google_ads_score)],
            ['Meta Ads', safeNum(data.scores.latest.meta_ads_score)],
            ['Analytics', safeNum(data.scores.latest.analytics_score)],
            ['BI', safeNum(data.scores.latest.bi_score)],
        ];
        let dx = 250;
        divLabels.forEach(([label, score]) => {
            doc.fontSize(8).fillColor(C.textLight).text(label, dx, y + 12);
            const sc = score >= 70 ? C.green : score >= 40 ? C.amber : C.red;
            doc.fontSize(14).fillColor(sc).text(score.toFixed(0), dx, y + 24);
            dx += 65;
        });
        y += 80;

        // ── ADS PERFORMANCE ──
        doc.fillColor(C.text).fontSize(16).text('Ads Performance (30 Hari)', 50, y);
        y += 25;

        // KPI boxes
        const kpis = [
            ['Spend', fmtRp(data.ads.spend)],
            ['Conversions', String(data.ads.conversions)],
            ['CPA', fmtRp(data.ads.cpa)],
            ['CTR', fmtPct(data.ads.ctr)],
            ['Clicks', String(data.ads.clicks)],
            ['Impressions', String(data.ads.impressions)],
        ];
        const boxW = (W - 25) / 3;
        kpis.forEach(([label, val], i) => {
            const col = i % 3;
            const row = Math.floor(i / 3);
            const bx = 50 + col * (boxW + 10);
            const by = y + row * 48;
            doc.roundedRect(bx, by, boxW, 40, 5).fill(C.bg);
            doc.fillColor(C.textLight).fontSize(8).text(label, bx + 10, by + 6);
            doc.fillColor(C.text).fontSize(13).text(val, bx + 10, by + 20);
        });
        y += 110;

        // Spend vs Conversion chart
        if (charts.spendConversion) {
            if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.image(charts.spendConversion, 50, y, { width: W, height: W * 0.5 });
            y += W * 0.5 + 20;
        }

        // Traffic chart
        if (charts.traffic) {
            if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.image(charts.traffic, 50, y, { width: W, height: W * 0.5 });
            y += W * 0.5 + 20;
        }

        // ── SEO SECTION ──
        if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
        doc.fillColor(C.text).fontSize(16).text('SEO Performance', 50, y);
        y += 25;

        const seoKpis = [
            ['Published Articles', String(data.seo.publishedArticles)],
            ['Tracked Keywords', String(data.seo.keywords.length)],
            ['Avg Position', data.seo.avgPosition > 0 ? data.seo.avgPosition.toFixed(1) : '-'],
        ];
        seoKpis.forEach(([label, val], i) => {
            const bx = 50 + i * (boxW + 10);
            doc.roundedRect(bx, y, boxW, 40, 5).fill(C.bg);
            doc.fillColor(C.textLight).fontSize(8).text(label, bx + 10, y + 6);
            doc.fillColor(C.text).fontSize(13).text(val, bx + 10, y + 20);
        });
        y += 55;

        // Top keywords table
        const topKw = data.seo.keywords.slice(0, 10);
        if (topKw.length > 0) {
            if (y + 20 + topKw.length * 16 > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.fillColor(C.text).fontSize(11).text('Top Keywords', 50, y);
            y += 18;
            // Header
            doc.fontSize(8).fillColor(C.textLight);
            doc.text('Keyword', 50, y, { width: 200 });
            doc.text('Position', 260, y, { width: 50 });
            doc.text('Volume', 320, y, { width: 60 });
            doc.text('Status', 390, y, { width: 80 });
            y += 14;
            doc.moveTo(50, y).lineTo(50 + W, y).strokeColor('#e5e7eb').lineWidth(0.5).stroke();
            y += 4;
            // Rows
            topKw.forEach(kw => {
                doc.fontSize(8).fillColor(C.text);
                doc.text(String(kw.keyword || '').substring(0, 35), 50, y, { width: 200 });
                doc.text(kw.position ? String(kw.position) : '-', 260, y, { width: 50 });
                doc.text(kw.volume ? String(kw.volume) : '-', 320, y, { width: 60 });
                doc.fillColor(kw.status === 'published' ? C.green : C.amber)
                    .text(String(kw.status || '-'), 390, y, { width: 80 });
                y += 14;
            });
            y += 10;
        }

        // ── BACKLINKS ──
        if (y + 60 > doc.page.height - 50) { doc.addPage(); y = 50; }
        doc.fillColor(C.text).fontSize(16).text('Backlinks', 50, y);
        y += 25;
        const blKpis = [
            ['Total URLs', String(safeNum(data.backlinks.total_urls))],
            ['Indexed', String(safeNum(data.backlinks.indexed_urls))],
            ['Index Rate', fmtPct(data.backlinks.indexRate)],
        ];
        blKpis.forEach(([label, val], i) => {
            const bx = 50 + i * (boxW + 10);
            doc.roundedRect(bx, y, boxW, 40, 5).fill(C.bg);
            doc.fillColor(C.textLight).fontSize(8).text(label, bx + 10, y + 6);
            doc.fillColor(C.text).fontSize(13).text(val, bx + 10, y + 20);
        });
        y += 55;

        // Division scores chart
        if (charts.divisions) {
            if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.fillColor(C.text).fontSize(16).text('Division Scores', 50, y);
            y += 20;
            doc.image(charts.divisions, 50, y, { width: W, height: W * 0.5 });
            y += W * 0.5 + 20;
        }

        // ── AI INSIGHTS ──
        if (data.insights && data.insights.summary) {
            if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.fillColor(C.text).fontSize(16).text('AI Insights', 50, y);
            y += 22;
            doc.fontSize(9).fillColor(C.text);
            const summaryText = String(data.insights.summary || '').substring(0, 1500);
            const textHeight = doc.heightOfString(summaryText, { width: W });
            if (y + textHeight > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.text(summaryText, 50, y, { width: W, lineGap: 3 });
            y += textHeight + 15;
        }

        // ── STRATEGIES ──
        if (data.strategies.length > 0) {
            if (y + 80 > doc.page.height - 50) { doc.addPage(); y = 50; }
            doc.fillColor(C.text).fontSize(16).text('Recent Strategies', 50, y);
            y += 22;

            data.strategies.slice(0, 3).forEach(strat => {
                if (y + 60 > doc.page.height - 50) { doc.addPage(); y = 50; }
                const conf = Math.round(safeNum(strat.confidence) * 100);
                doc.roundedRect(50, y, W, 50, 5).fill(C.bg);
                doc.fillColor(C.text).fontSize(10).text(strat.report_type || 'Strategy', 60, y + 8, { width: W - 100 });
                doc.fontSize(8).fillColor(C.textLight).text(fmtDate(strat.created_at), 60, y + 22);
                const confColor = conf >= 70 ? C.green : conf >= 40 ? C.amber : C.red;
                doc.fillColor(confColor).fontSize(12).text(`${conf}%`, W - 30, y + 14);
                const summary = String(strat.summary || '').substring(0, 120);
                if (summary) doc.fontSize(7).fillColor(C.textLight).text(summary, 60, y + 34, { width: W - 40 });
                y += 58;
            });
        }

        // ── FOOTER ──
        const pages = doc.bufferedPageRange();
        for (let i = 0; i < pages.count; i++) {
            doc.switchToPage(i);
            doc.fontSize(7).fillColor(C.textLight);
            doc.text(
                `Agency OS Report — ${clientName} — Page ${i + 1} of ${pages.count}`,
                50, doc.page.height - 30, { align: 'center', width: W }
            );
        }

        doc.end();
        stream.on('finish', () => resolve({ filePath, fileName, clientName, data }));
        stream.on('error', reject);
    });
}

module.exports = { generateClientPDF, buildReportData };
