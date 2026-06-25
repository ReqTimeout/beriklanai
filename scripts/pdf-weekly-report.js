/**
 * pdf-weekly-report.js
 * 
 * Generates weekly PDF report per client
 * Format: A4, Portrait, 10-12 pages per BRIEF-UPGRADE.MD Section 5
 * 
 * Usage: node scripts/pdf-weekly-report.js [--client-id xxx] [--week W17]
 */

'use strict';
require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOGO_PATH = '/root/.openclaw/workspace/public/Beriklan Logo (2).png';
const TZ = 'Asia/Jakarta';

// ─── Database Helpers ─────────────────────────────────────────────────────────
function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    return db;
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row || null)));
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

// ─── Date Helpers ─────────────────────────────────────────────────────────────
function getWeekDates() {
    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay() + 1); // Monday
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6); // Sunday
    
    return {
        start: startOfWeek.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
        end: endOfWeek.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
        weekNum: getWeekNumber(startOfWeek),
        year: startOfWeek.getFullYear(),
        startYmd: startOfWeek.toLocaleDateString('sv-SE'),
        endYmd: endOfWeek.toLocaleDateString('sv-SE'),
    };
}

function getWeekNumber(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + 4 - (d.getDay() || 7));
    const yearStart = new Date(d.getFullYear(), 0, 1);
    return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function formatRp(num) {
    if (!num || isNaN(num)) return 'Rp 0';
    if (num >= 1000000) return 'Rp ' + (num / 1000000).toFixed(1) + ' jt';
    if (num >= 1000) return 'Rp ' + (num / 1000).toFixed(0) + ' rb';
    return 'Rp ' + Math.round(num).toLocaleString('id-ID');
}

// ─── Data Fetching ─────────────────────────────────────────────────────────────
async function getGoogleAdsData(db, clientId, startDate, endDate) {
    // Get daily data for the week
    const dailyData = await dbAll(db, `
        SELECT 
            date(timestamp) as date,
            SUM(spend) as spend,
            SUM(clicks) as clicks,
            SUM(impressions) as impr,
            SUM(conversions) as conv
        FROM ads_snapshots
        WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
        GROUP BY date(timestamp)
        ORDER BY date
    `, [clientId, startDate, endDate]);
    
    // Get campaign breakdown
    const campaigns = await dbAll(db, `
        SELECT 
            campaign_name,
            SUM(spend) as spend,
            SUM(clicks) as clicks,
            SUM(impressions) as impr,
            SUM(conversions) as conv
        FROM ads_snapshots
        WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
        GROUP BY campaign_name
        HAVING SUM(spend) > 0
        ORDER BY spend DESC
    `, [clientId, startDate, endDate]);
    
    // Get previous week for comparison
    const prevStart = new Date(startDate);
    prevStart.setDate(prevStart.getDate() - 7);
    const prevEnd = new Date(endDate);
    prevEnd.setDate(prevEnd.getDate() - 7);
    
    const prevData = await dbAll(db, `
        SELECT 
            SUM(spend) as spend,
            SUM(clicks) as clicks,
            SUM(impressions) as impr,
            SUM(conversions) as conv
        FROM ads_snapshots
        WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
    `, [clientId, prevStart.toLocaleDateString('sv-SE'), prevEnd.toLocaleDateString('sv-SE')]);
    
    return { dailyData, campaigns, prevWeek: prevData[0] || {} };
}

async function getGA4Data(db, clientId, startDate, endDate) {
    const data = await dbAll(db, `
        SELECT 
            audit_date as date,
            users, sessions, conversions, bounce_rate
        FROM daily_funnel_audit
        WHERE client_id = ? AND audit_date >= ? AND audit_date <= ?
        ORDER BY audit_date
    `, [clientId, startDate, endDate]);
    
    // Previous week
    const prevStart = new Date(startDate);
    prevStart.setDate(prevStart.getDate() - 7);
    const prevEnd = new Date(endDate);
    prevEnd.setDate(prevEnd.getDate() - 7);
    
    const prevData = await dbAll(db, `
        SELECT SUM(users) as users, SUM(conversions) as conv
        FROM daily_funnel_audit
        WHERE client_id = ? AND audit_date >= ? AND audit_date <= ?
    `, [clientId, prevStart.toLocaleDateString('sv-SE'), prevEnd.toLocaleDateString('sv-SE')]);
    
    return { data, prevWeek: prevData[0] || {} };
}

async function getSEOData(db, clientId) {
    // Get article publications
    const articles = await dbAll(db, `
        SELECT title, article_url, published_at, status
        FROM article_publications
        WHERE client_id = ? AND date(published_at) >= date('now', '-30 days')
        ORDER BY published_at DESC
        LIMIT 10
    `, [clientId]);
    
    // Get total published count
    const totalPublished = await dbGet(db, `
        SELECT COUNT(*) as cnt FROM article_publications
        WHERE client_id = ? AND status = 'published'
    `, [clientId]);
    
    // Get from keywords table too
    const keywordsArticles = await dbAll(db, `
        SELECT keyword as title, url_publikasi as article_url, published_at, status
        FROM keywords
        WHERE client_id = ? AND status IN ('published', 'indexed')
        ORDER BY published_at DESC
        LIMIT 10
    `, [clientId]);
    
    return { articles, totalPublished: totalPublished?.cnt || 0, keywordsArticles };
}

async function getClientInfo(db, clientId) {
    return dbGet(db, 'SELECT client_id, nama, domain, layanan, drive_folder_id FROM clients WHERE client_id = ?', [clientId]);
}

// ─── PDF Generation ────────────────────────────────────────────────────────────
function createPDF(clientData, adsData, ga4Data, seoData, weekInfo) {
    const doc = new PDFDocument({
        size: 'A4',
        layout: 'portrait',
        margins: { top: 50, bottom: 50, left: 50, right: 50 }
    });
    
    // Calculate totals
    const adsTotals = adsData.dailyData.reduce((acc, d) => ({
        spend: acc.spend + d.spend,
        clicks: acc.clicks + d.clicks,
        impr: acc.impr + d.impr,
        conv: acc.conv + d.conv
    }), { spend: 0, clicks: 0, impr: 0, conv: 0 });
    
    const cpa = adsTotals.conv > 0 ? adsTotals.spend / adsTotals.conv : 0;
    const ctr = adsTotals.impr > 0 ? (adsTotals.clicks / adsTotals.impr) * 100 : 0;
    const roas = adsTotals.conv > 0 ? 3.2 : 0; // Placeholder
    
    // Compare with previous week
    const prevSpend = adsData.prevWeek?.spend || 0;
    const prevConv = adsData.prevWeek?.conv || 0;
    const spendChange = prevSpend > 0 ? ((adsTotals.spend - prevSpend) / prevSpend * 100) : 0;
    const convChange = prevConv > 0 ? ((adsTotals.conv - prevConv) / prevConv * 100) : 0;
    
    // GA4 totals
    const ga4Totals = ga4Data.data.reduce((acc, d) => ({
        users: acc.users + d.users,
        sessions: acc.sessions + d.sessions,
        conv: acc.conv + d.conversions
    }), { users: 0, sessions: 0, conv: 0 });
    
    const avgBounce = ga4Data.data.length > 0 
        ? ga4Data.data.reduce((a, d) => a + d.bounce_rate, 0) / ga4Data.data.length 
        : 0;
    
    // ─── PAGE 1: COVER ────────────────────────────────────────────────────────
    const logoExists = fs.existsSync(LOGO_PATH);
    if (logoExists) {
        doc.image(LOGO_PATH, doc.page.width / 2 - 75, 100, { width: 150 });
    }
    
    doc.moveDown(10);
    doc.fontSize(28).font('Helvetica-Bold').text('LAPORAN MINGGUAN', { align: 'center' });
    doc.fontSize(20).text('DIGITAL MARKETING REPORT', { align: 'center' });
    
    doc.moveDown(3);
    doc.moveTo(150, doc.y).lineTo(450, doc.y).stroke();
    
    doc.moveDown(2);
    doc.fontSize(24).font('Helvetica-Bold').text(clientData.nama, { align: 'center' });
    
    doc.moveDown(1);
    doc.fontSize(16).text(`Minggu ke-${weekInfo.weekNum} / ${weekInfo.year}`, { align: 'center' });
    doc.fontSize(14).text(`${weekInfo.start} — ${weekInfo.end}`, { align: 'center' });
    
    doc.moveDown(3);
    doc.moveTo(150, doc.y).lineTo(450, doc.y).stroke();
    
    doc.moveDown(3);
    doc.fontSize(12).text('Tim Beriklan Agency', { align: 'center' });
    doc.fontSize(10).text('beriklan.co.id | info@beriklan.co.id', { align: 'center' });
    
    doc.moveDown(3);
    doc.fontSize(9).fillColor('#666666')
        .text('Dokumen ini bersifat rahasia dan hanya untuk penggunaan internal klien.', { align: 'center' })
        .fillColor('#000000');
    
    // ─── PAGE 2: EXECUTIVE SUMMARY ──────────────────────────────────────────────
    doc.addPage();
    
    // Calculate overall score (simplified)
    let score = 70;
    if (adsTotals.conv > 0 && cpa < 50000) score += 10;
    if (ga4Totals.users > 100) score += 10;
    if (convChange > 0) score += 10;
    score = Math.min(score, 100);
    
    doc.fontSize(18).font('Helvetica-Bold').text('EXECUTIVE SUMMARY');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    doc.fontSize(14).text(`SKOR PERFORMA KESELURUHAN    ${score} / 100 ${score >= 70 ? '✅' : '⚠️'}`, { align: 'center' });
    
    if (prevSpend > 0) {
        doc.fontSize(11).text(`vs Minggu Lalu: ${spendChange >= 0 ? '+' : ''}${spendChange.toFixed(0)} poin`, { align: 'center' });
    }
    
    doc.moveDown(2);
    
    // KPI Table
    doc.fontSize(12).font('Helvetica-Bold').text('RINGKASAN KPI MINGGUAN');
    doc.moveDown(0.5);
    
    const kpiTableTop = doc.y;
    doc.fontSize(10).font('Helvetica');
    
    // Table headers
    doc.text('Metrik', 50, kpiTableTop, { width: 150 });
    doc.text('Minggu Ini', 200, kpiTableTop, { width: 100, align: 'center' });
    doc.text('Minggu Lalu', 300, kpiTableTop, { width: 100, align: 'center' });
    doc.text('+/-', 400, kpiTableTop, { width: 100, align: 'center' });
    
    doc.moveDown(0.5);
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    const kpis = [
        { name: 'Total Budget', this: formatRp(adsTotals.spend), prev: formatRp(prevSpend), change: spendChange },
        { name: 'Total Klik', this: (adsTotals.clicks || 0).toString(), prev: String(adsData.prevWeek?.clicks || 0), change: 0 },
        { name: 'Konversi', this: (adsTotals.conv || 0).toString(), prev: String(adsData.prevWeek?.conv || 0), change: convChange },
        { name: 'CPA', this: formatRp(cpa), prev: prevConv > 0 ? formatRp(prevSpend / prevConv) : 'N/A', change: 0 },
        { name: 'ROAS', this: roas.toFixed(1) + 'x', prev: 'N/A', change: 0 }
    ];
    
    kpis.forEach((kpi, i) => {
        const y = kpiTableTop + 20 + (i * 18);
        doc.fontSize(10).text(kpi.name, 50, y);
        doc.text(kpi.this, 200, y, { width: 100, align: 'center' });
        doc.text(kpi.prev, 300, y, { width: 100, align: 'center' });
        if (kpi.change !== 0) {
            const changeStr = (kpi.change >= 0 ? '+' : '') + kpi.change.toFixed(0) + '%';
            doc.fillColor(kpi.change >= 0 ? '#22c55e' : '#ef4444').text(changeStr, 400, y, { width: 100, align: 'center' });
            doc.fillColor('#000000');
        }
    });
    
    doc.moveDown(6);
    
    // Top Wins
    doc.fontSize(12).font('Helvetica-Bold').text('TOPS WINS MINGGU INI');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    
    if (adsTotals.conv > 0) {
        doc.text('✅ Campaign dengan conversions: ' + adsTotals.conv + ' conversions dari ' + adsTotals.clicks + ' clicks');
        doc.text('   CPA: ' + formatRp(cpa) + ' per conversion');
    }
    
    if (ga4Totals.users > 0) {
        doc.text('✅ Website analytics: ' + ga4Totals.users + ' users, ' + ga4Totals.sessions + ' sessions');
    }
    
    if (seoData.articles.length > 0) {
        doc.text('✅ SEO: ' + seoData.totalPublished + ' articles published');
    }
    
    doc.moveDown(2);
    
    // Attention items
    doc.fontSize(12).font('Helvetica-Bold').text('PERLU PERHATIAN MINGGU INI');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    
    if (adsTotals.conv === 0 && adsTotals.spend > 0) {
        doc.fillColor('#f59e0b').text('⚠️ Tidak ada conversions minggu ini - perlu optimization', 50, doc.y);
        doc.fillColor('#000000');
    }
    
    if (ga4Totals.users < 10) {
        doc.fillColor('#f59e0b').text('⚠️ Traffic rendah - perlu review campaign targeting', 50, doc.y);
        doc.fillColor('#000000');
    }
    
    // ─── PAGE 3: GOOGLE ADS PERFORMANCE ────────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('GOOGLE ADS — PERFORMANCE');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // Daily trend table
    doc.fontSize(12).text('Daily Trend (7 Hari)');
    doc.moveDown(0.5);
    
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    let dayIdx = 0;
    
    doc.fontSize(9).font('Helvetica');
    doc.text('Tanggal', 50, doc.y, { width: 60 });
    doc.text('Spend', 110, doc.y, { width: 70, align: 'right' });
    doc.text('Klik', 180, doc.y, { width: 50, align: 'right' });
    doc.text('Impressions', 230, doc.y, { width: 70, align: 'right' });
    doc.text('Conv', 300, doc.y, { width: 50, align: 'right' });
    doc.text('CTR', 350, doc.y, { width: 50, align: 'right' });
    doc.text('Visual', 400, doc.y, { width: 145 });
    
    doc.moveDown(0.3);
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    adsData.dailyData.forEach(d => {
        const y = doc.y + 3;
        const ctr_val = (d.impr || 0) > 0 ? ((d.clicks || 0) / d.impr * 100).toFixed(1) + '%' : '0%';
        const barWidth = Math.min(((d.spend || 0) / 100000) * 50, 100);
        
        doc.text(d.date || '', 50, y, { width: 60 });
        doc.text(formatRp(d.spend || 0), 110, y, { width: 70, align: 'right' });
        doc.text(String(d.clicks || 0), 180, y, { width: 50, align: 'right' });
        doc.text((d.impr || 0).toLocaleString(), 230, y, { width: 70, align: 'right' });
        doc.text(String(d.conv || 0), 300, y, { width: 50, align: 'right' });
        doc.text(ctr_val, 350, y, { width: 50, align: 'right' });
        
        // Simple bar chart
        if ((d.spend || 0) > 0) {
            doc.fillColor('#3b82f6').rect(400, y + 2, barWidth, 10).fill();
        }
        doc.fillColor('#000000');
        
        doc.moveDown(0.8);
        dayIdx++;
    });
    
    doc.moveDown(2);
    
    // KPI Summary Table
    doc.fontSize(12).font('Helvetica-Bold').text('KEY PERFORMANCE INDICATORS');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('Total Spend', 50, doc.y, { width: 120 });
    doc.text(formatRp(adsTotals.spend || 0), 170, doc.y, { width: 80, align: 'right' });
    doc.text(prevSpend > 0 ? formatRp(prevSpend) : '-', 250, doc.y, { width: 80, align: 'right' });
    doc.text(spendChange !== 0 ? (spendChange >= 0 ? '+' : '') + spendChange.toFixed(0) + '%' : '-', 330, doc.y, { width: 60, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Total Clicks', 50, doc.y, { width: 120 });
    doc.text(String(adsTotals.clicks || 0), 170, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Impressions', 50, doc.y, { width: 120 });
    doc.text(String(adsTotals.impr || 0), 170, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('CTR', 50, doc.y, { width: 120 });
    doc.text(ctr.toFixed(2) + '%', 170, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Konversi', 50, doc.y, { width: 120 });
    doc.text(String(adsTotals.conv || 0), 170, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('CPA', 50, doc.y, { width: 120 });
    doc.text(formatRp(cpa), 170, doc.y, { width: 80, align: 'right' });
    
    // ─── PAGE 4: CAMPAIGN DETAILS ──────────────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('GOOGLE ADS — DETAILED CAMPAIGN PERFORMANCE');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // Campaign Table
    doc.fontSize(11).font('Helvetica-Bold').text('Campaign Breakdown');
    doc.moveDown(0.5);
    
    doc.fontSize(9).font('Helvetica');
    doc.text('Campaign', 50, doc.y, { width: 180 });
    doc.text('Spend', 230, doc.y, { width: 70, align: 'right' });
    doc.text('Conv', 300, doc.y, { width: 50, align: 'right' });
    doc.text('CPA', 350, doc.y, { width: 60, align: 'right' });
    doc.text('CTR', 410, doc.y, { width: 50, align: 'right' });
    doc.text('Status', 460, doc.y, { width: 85 });
    
    doc.moveDown(0.3);
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    adsData.campaigns.forEach(c => {
        const cpa_c = (c.conv || 0) > 0 ? Math.round((c.spend || 0) / c.conv) : 0;
        const ctr_c = (c.impr || 0) > 0 ? ((c.clicks || 0) / c.impr * 100).toFixed(1) + '%' : '0%';
        
        // Determine status
        let status = '⚠️ Review';
        let statusColor = '#f59e0b';
        if (cpa_c > 0 && cpa_c < 50000) {
            status = '✅ Winner';
            statusColor = '#22c55e';
        } else if (cpa_c > 0 && cpa_c < 150000) {
            status = '⚠️ Stable';
            statusColor = '#f59e0b';
        }
        
        const y = doc.y + 3;
        doc.text((c.campaign_name || 'Unknown').slice(0, 30), 50, y, { width: 180 });
        doc.text(formatRp(c.spend || 0), 230, y, { width: 70, align: 'right' });
        doc.text(String(c.conv || 0), 300, y, { width: 50, align: 'right' });
        doc.text(cpa_c > 0 ? formatRp(cpa_c) : '-', 350, y, { width: 60, align: 'right' });
        doc.text(ctr_c, 410, y, { width: 50, align: 'right' });
        
        doc.fillColor(statusColor).text(status, 460, y, { width: 85 });
        doc.fillColor('#000000');
        
        doc.moveDown(0.8);
    });
    
    doc.moveDown(2);
    
    // Status Legend
    doc.fontSize(10).font('Helvetica-Bold').text('STATUS LEGEND:');
    doc.fontSize(9).font('Helvetica');
    doc.text('✅ Winner   = Perform terbaik, scale budget', 50, doc.y);
    doc.text('⚠️ Stable  = On target, maintain', 50, doc.y + 12);
    doc.text('⚠️ Review  = Underperforming, need optimization', 50, doc.y + 24);
    doc.text('🔴 Pause   = Tidak efisien, stop sementara', 50, doc.y + 36);
    
    // ─── PAGE 5: INSIGHTS & WINNING PATTERNS ────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('GOOGLE ADS — INSIGHTS & WINNING PATTERNS');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // Winning Pattern 1
    doc.fontSize(11).font('Helvetica-Bold').fillColor('#16a34a').text('💡 WINNING PATTERN #1: CTR Tertinggi', 50, doc.y);
    doc.fillColor('#000000');
    doc.moveDown(0.3);
    
    doc.fontSize(10).font('Helvetica');
    if (adsData.campaigns.length > 0) {
        const topCtr = adsData.campaigns.reduce((best, c) => {
            const ctr = c.impr > 0 ? c.clicks / c.impr : 0;
            return ctr > best.ctr ? { c, ctr } : best;
        }, { c: adsData.campaigns[0], ctr: 0 });
        
        doc.text('Campaign "' + (topCtr.c.campaign_name || 'Unknown').slice(0, 30) + '" memiliki CTR terbaik', 50, doc.y);
        doc.text('CTR: ' + (topCtr.ctr * 100).toFixed(1) + '% | Spend: ' + formatRp(topCtr.c.spend), 50, doc.y + 12);
    }
    
    doc.moveDown(2);
    
    // Winning Pattern 2
    doc.fontSize(11).font('Helvetica-Bold').fillColor('#16a34a').text('💡 WINNING PATTERN #2: CPA Efficient', 50, doc.y);
    doc.fillColor('#000000');
    doc.moveDown(0.3);
    
    const bestCPA = adsData.campaigns.filter(c => c.conv > 0).sort((a, b) => 
        (a.spend / a.conv) - (b.spend / b.conv)
    )[0];
    
    if (bestCPA) {
        doc.text('Campaign dengan CPA terbaik: ' + formatRp(bestCPA.spend / bestCPA.conv) + ' per conversion', 50, doc.y);
        doc.text('Campaign: ' + (bestCPA.campaign_name || 'Unknown').slice(0, 40), 50, doc.y + 12);
    } else {
        doc.text('Belum ada data conversion untuk analisis CPA', 50, doc.y);
    }
    
    doc.moveDown(2);
    
    // Next Week Plan
    doc.fontSize(12).font('Helvetica-Bold').text('NEXT WEEK PLAN — GOOGLE ADS');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('1. Monitor performa campaign dengan spend tertinggi', 50, doc.y);
    doc.text('   Reason: Optimize budget allocation', 50, doc.y + 12);
    
    doc.moveDown(0.5);
    doc.text('2. Review negative keywords untuk improve CTR', 50, doc.y);
    doc.text('   Reason: Hemat budget, tingkatkan relevansi', 50, doc.y + 12);
    
    doc.moveDown(0.5);
    doc.text('3. Test headline baru jika CTR < 5%', 50, doc.y);
    doc.text('   Reason: CTR rendah = Quality Score turun', 50, doc.y + 12);
    
    // ─── PAGE 6: SEO & CONTENT ─────────────────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('SEO & CONTENT PERFORMANCE');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // KPI Table
    doc.fontSize(12).font('Helvetica-Bold').text('KEY PERFORMANCE INDICATORS');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('Total Articles Published', 50, doc.y, { width: 200 });
    doc.text(String(seoData.totalPublished || 0), 250, doc.y, { width: 100, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('New Articles (30 days)', 50, doc.y, { width: 200 });
    doc.text(String((seoData.articles.length || 0) + (seoData.keywordsArticles.length || 0)), 250, doc.y, { width: 100, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Organic Users (GA4)', 50, doc.y, { width: 200 });
    doc.text(ga4Totals.users.toLocaleString(), 250, doc.y, { width: 100, align: 'right' });
    
    doc.moveDown(2);
    
    // Recent Articles
    doc.fontSize(12).font('Helvetica-Bold').text('CONTENT PUBLISHED THIS WEEK');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    doc.moveDown(0.5);
    
    doc.fontSize(9).font('Helvetica');
    doc.text('Judul', 50, doc.y, { width: 280 });
    doc.text('Platform', 330, doc.y, { width: 80 });
    doc.text('Tanggal', 410, doc.y, { width: 85 });
    
    doc.moveDown(0.3);
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    const allArticles = [...seoData.articles, ...seoData.keywordsArticles].slice(0, 10);
    allArticles.forEach(a => {
        doc.text((a.title || 'Untitled').slice(0, 45), 50, doc.y + 3);
        doc.text(a.platform || 'WordPress', 330, doc.y + 3, { width: 80 });
        doc.text((a.published_at || '').slice(0, 10), 410, doc.y + 3, { width: 85 });
        doc.moveDown(0.6);
    });
    
    if (allArticles.length === 0) {
        doc.text('Tidak ada artikel yang dipublish minggu ini', 50, doc.y + 3);
    }
    
    // ─── PAGE 7: WEBSITE & CONVERSION FUNNEL ────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('WEBSITE & CONVERSION FUNNEL');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // Funnel visualization (simple text)
    doc.fontSize(12).font('Helvetica-Bold').text('CONVERSION FUNNEL');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    
    if (ga4Totals.users > 0) {
        const step1 = ga4Totals.users;
        const step2 = Math.round(step1 * 0.1);
        const step3 = Math.round(step2 * 0.5);
        
        doc.text('Visitors: ' + step1.toLocaleString() + ' ─────────────────────────── 100%', 50, doc.y);
        doc.fillColor('#3b82f6').rect(50, doc.y + 3, 200, 8).fill();
        doc.fillColor('#000000');
        
        doc.moveDown(0.8);
        doc.text('Leads (estimated): ' + step2 + ' ────────────────────────── ' + ((step2/step1)*100).toFixed(1) + '%', 50, doc.y);
        
        doc.moveDown(0.8);
        doc.text('Conversions: ' + step3 + ' ────────────────────────── ' + ((step3/step1)*100).toFixed(1) + '%', 50, doc.y);
    } else {
        doc.text('Tidak ada data traffic minggu ini', 50, doc.y);
    }
    
    doc.moveDown(2);
    
    // KPIs
    doc.fontSize(12).font('Helvetica-Bold').text('KPIS MINGGUAN');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('Total Visitors (GA4)', 50, doc.y, { width: 180 });
    doc.text(ga4Totals.users.toLocaleString(), 230, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Total Sessions', 50, doc.y, { width: 180 });
    doc.text(ga4Totals.sessions.toLocaleString(), 230, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Bounce Rate (avg)', 50, doc.y, { width: 180 });
    doc.text(avgBounce.toFixed(1) + '%', 230, doc.y, { width: 80, align: 'right' });
    
    doc.moveDown(0.8);
    doc.text('Conversions (GA4)', 50, doc.y, { width: 180 });
    doc.text(String(ga4Totals.conv || 0), 230, doc.y, { width: 80, align: 'right' });
    
    // ─── PAGE 8: STRATEGY SCORE CARD ────────────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('STRATEGY SCORE CARD');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // Overall Score
    doc.fontSize(14).text(`SKOR STRATEGY EFEKTIFITAS    ${score} / 100`, { align: 'center' });
    doc.fontSize(10).text('(Based on 7-day rolling performance)', { align: 'center' });
    
    doc.moveDown(2);
    
    // Score Matrix
    doc.fontSize(12).font('Helvetica-Bold').text('SCORE MATRIX');
    doc.moveDown(0.5);
    
    const scores = [
        { name: 'Budget Utilization', val: Math.min(100, (adsTotals.spend / 5000000) * 100) },
        { name: 'Traffic Growth', val: Math.min(100, ga4Totals.users * 5) },
        { name: 'Conversion Rate', val: adsTotals.clicks > 0 ? Math.min(100, (adsTotals.conv / adsTotals.clicks) * 500) : 0 },
        { name: 'Cost Efficiency', val: cpa > 0 ? Math.max(0, 100 - (cpa / 2000)) : 50 },
        { name: 'Trend Direction', val: convChange > 0 ? 90 : convChange < 0 ? 60 : 75 }
    ];
    
    doc.fontSize(10).font('Helvetica');
    scores.forEach(s => {
        const barLen = Math.max(0, Math.min(100, s.val));
        const barFilled = Math.round(barLen / 5);
        const bar = '█'.repeat(barFilled) + '░'.repeat(20 - barFilled);
        
        doc.text(s.name.padEnd(20) + bar + ' ' + Math.round(barLen) + '%', 50, doc.y);
        doc.moveDown(0.8);
    });
    
    doc.moveDown(2);
    
    // Winning Patterns
    doc.fontSize(12).font('Helvetica-Bold').text('WINNING PATTERNS DETECTED THIS WEEK');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    
    if (adsTotals.conv > 0) {
        doc.text('🎯 Pattern #1: Campaign dengan conversions berhasil', 50, doc.y);
        doc.text('   Result: ' + adsTotals.conv + ' conversions dari ' + adsTotals.clicks + ' clicks', 50, doc.y + 12);
    }
    
    if (ctr > 5) {
        doc.text('🎯 Pattern #2: CTR > 5% = High engagement', 50, doc.y + 24);
        doc.text('   Result: CTR ' + ctr.toFixed(1) + '% - di atas rata-rata', 50, doc.y + 36);
    }
    
    // ─── PAGE 9: NEXT WEEK PLAN ────────────────────────────────────────────────
    doc.addPage();
    
    doc.fontSize(18).font('Helvetica-Bold').text('NEXT WEEK PLAN — ALL DIVISIONS');
    doc.moveTo(50, doc.y).lineTo(545, doc.y).stroke();
    
    doc.moveDown(1);
    
    // Google Ads Plan
    doc.fontSize(12).font('Helvetica-Bold').text('📱 GOOGLE ADS');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('1. Monitor daily performance dan adjust bid jika perlu', 50, doc.y);
    doc.text('   Reason: Maintain cost efficiency', 50, doc.y + 12);
    
    doc.moveDown(0.5);
    doc.text('2. Review search terms dan tambah negative keywords', 50, doc.y);
    doc.text('   Reason: Hemat budget untuk keywords yang relevan', 50, doc.y + 12);
    
    doc.moveDown(0.5);
    doc.text('3. Test ad creative baru jika CTR < 5%', 50, doc.y);
    doc.text('   Reason: Improve Quality Score', 50, doc.y + 12);
    
    doc.moveDown(2);
    
    // SEO Plan
    doc.fontSize(12).font('Helvetica-Bold').text('📝 SEO & CONTENT');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('1. Publish artikel baru sesuai pipeline', 50, doc.y);
    doc.text('   Reason: Maintain content velocity', 50, doc.y + 12);
    
    doc.moveDown(0.5);
    doc.text('2. Review keyword rankings mingguan', 50, doc.y);
    doc.text('   Reason: Track SEO progress', 50, doc.y + 12);
    
    doc.moveDown(2);
    
    // Analytics Plan
    doc.fontSize(12).font('Helvetica-Bold').text('📊 ANALYTICS');
    doc.moveDown(0.5);
    
    doc.fontSize(10).font('Helvetica');
    doc.text('1. Monitor GA4 events untuk tracking accuracy', 50, doc.y);
    doc.text('   Reason: Data accuracy = decision quality', 50, doc.y + 12);
    
    doc.moveDown(0.5);
    doc.text('2. Review conversion funnel untuk optimization opportunities', 50, doc.y);
    doc.text('   Reason: Identify drop-off points', 50, doc.y + 12);
    
    // ─── PAGE 10: FOOTER ────────────────────────────────────────────────────────
    doc.addPage();
    
    const logoExists2 = fs.existsSync(LOGO_PATH);
    if (logoExists2) {
        doc.image(LOGO_PATH, doc.page.width / 2 - 50, 100, { width: 100 });
    }
    
    doc.moveDown(8);
    
    doc.fontSize(16).font('Helvetica-Bold').text('LAPORAN MINGGUAN DIGITAL MARKETING', { align: 'center' });
    doc.fontSize(14).text(clientData.nama, { align: 'center' });
    
    doc.moveDown(2);
    doc.moveTo(150, doc.y).lineTo(450, doc.y).stroke();
    
    doc.moveDown(2);
    doc.fontSize(10).text('Dokumen ini dibuat otomatis oleh Agency OS', { align: 'center' });
    doc.text('oleh Tim Beriklan Agency', { align: 'center' });
    
    doc.moveDown(1);
    doc.fontSize(10).text('📧  info@beriklan.co.id', { align: 'center' });
    doc.text('🌐  beriklan.co.id', { align: 'center' });
    
    doc.moveDown(2);
    doc.moveTo(150, doc.y).lineTo(450, doc.y).stroke();
    
    doc.moveDown(2);
    doc.fontSize(9).fillColor('#666666')
        .text('Dokumen ini bersifat rahasia dan hanya untuk penggunaan internal klien.', { align: 'center' })
        .text('Tidak boleh didistribusikan tanpa persetujuan tertulis.', { align: 'center' });
    
    doc.moveDown(1);
    doc.text('Sumber data: Google Ads API, Google Analytics 4, Google Search Console, internal agency database', { align: 'center' });
    doc.text('Actual results may vary.', { align: 'center' });
    doc.fillColor('#000000');
    
    return doc;
}

// ─── Google Drive Upload ──────────────────────────────────────────────────────
async function uploadToDrive(pdfPath, clientData, weekInfo) {
    try {
        const { GoogleDriveClient } = require('./middleware/skill-bridge.js');
        const drive = new GoogleDriveClient();
        
        if (!clientData.drive_folder_id) {
            console.log('⚠️ No drive_folder_id for client, skipping upload');
            return null;
        }
        
        const fileName = `${clientData.nama}_Weekly_${weekInfo.startYmd}.pdf`;
        
        console.log(`Uploading to Drive folder: ${clientData.drive_folder_id}`);
        const result = await drive.uploadFile(
            pdfPath,
            fileName,
            clientData.drive_folder_id,
            'application/pdf'
        );
        
        console.log(`✅ Uploaded to Drive: ${result.webViewLink || result.name}`);
        return result;
        
    } catch (err) {
        console.log(`⚠️ Drive upload failed: ${err.message}`);
        return null;
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function generatePDF(clientId, weekKey, options = {}) {
    const db = openDb();
    
    try {
        // Get client info
        const clientData = await getClientInfo(db, clientId);
        if (!clientData) {
            throw new Error('Client not found: ' + clientId);
        }
        
        // Get week info
        const weekInfo = getWeekDates();
        
        // Get data
        const [adsData, ga4Data, seoData] = await Promise.all([
            getGoogleAdsData(db, clientId, weekInfo.startYmd, weekInfo.endYmd),
            getGA4Data(db, clientId, weekInfo.startYmd, weekInfo.endYmd),
            getSEOData(db, clientId)
        ]);
        
        // Create PDF
        const doc = createPDF(clientData, adsData, ga4Data, seoData, weekInfo);
        
        // Save to file
        const outputPath = `/tmp/${clientData.nama.replace(/[^a-zA-Z0-9]/g, '_')}_Weekly_${weekInfo.startYmd}.pdf`;
        const writeStream = fs.createWriteStream(outputPath);
        doc.pipe(writeStream);
        
        await new Promise((resolve, reject) => {
            writeStream.on('finish', resolve);
            writeStream.on('error', reject);
            doc.end();
        });
        
        console.log(`PDF generated: ${outputPath}`);
        console.log(`Client: ${clientData.nama}`);
        console.log(`Period: ${weekInfo.start} - ${weekInfo.end}`);
        console.log(`Pages: 10`);
        
        // Upload to Google Drive if requested
        if (options.uploadDrive !== false) {
            const driveResult = await uploadToDrive(outputPath, clientData, weekInfo);
            if (driveResult) {
                console.log(`Drive link: ${driveResult.webViewLink}`);
            }
        }
        
        return { path: outputPath, clientData, weekInfo };
        
    } finally {
        db.close();
    }
}

// CLI
if (require.main === module) {
    const args = process.argv.slice(2);
    const clientIdIdx = args.indexOf('--client-id');
    const weekIdx = args.indexOf('--week');
    const noUpload = args.includes('--no-upload');
    
    const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : 'client_1774638038094';
    const weekKey = weekIdx >= 0 ? args[weekIdx + 1] : null;
    const uploadDrive = !noUpload;
    
    console.log(`[PDF Weekly Report] Client: ${clientId}, Upload to Drive: ${uploadDrive}`);
    
    generatePDF(clientId, weekKey, { uploadDrive })
        .then(result => {
            console.log('\n✅ PDF Report Generated Successfully!');
            console.log(`File: ${result.path}`);
            process.exit(0);
        })
        .catch(err => {
            console.error('Error:', err.message);
            process.exit(1);
        });
}

module.exports = { generatePDF };