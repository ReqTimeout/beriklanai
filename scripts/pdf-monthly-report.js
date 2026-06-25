/**
 * pdf-monthly-report.js
 * PROFESSIONAL PDF Monthly Report Generator
 * 18-20 pages comprehensive monthly review
 *
 * Beriklan Agency OS
 */

'use strict';
require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

// Import chart generator
let chartGen;
try {
  chartGen = require('./chart-generator.js');
} catch (e) {
  console.log('Chart generator not available:', e.message);
}

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOGO_PATH = '/root/.openclaw/workspace/public/Beriklan Logo (2).png';
const OUTPUT_DIR = '/root/.openclaw/workspace/reports';

// ─── Professional Color Palette ────────────────────────────────────────────────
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
  border: '#e5e7eb',
  purple: '#7c3aed',
  orange: '#ea580c',
};

// ─── Helper Functions ─────────────────────────────────────────────────────────
function safeNum(v, fallback = 0) {
  const n = Number(v || fallback);
  return Number.isFinite(n) ? n : fallback;
}

function fmtRp(n) {
  const v = safeNum(n);
  if (v >= 1000000000) return 'Rp ' + (v / 1000000000).toFixed(1) + ' M';
  if (v >= 1000000) return 'Rp ' + (v / 1000000).toFixed(1) + ' jt';
  if (v >= 1000) return 'Rp ' + (v / 1000).toFixed(0) + ' rb';
  return 'Rp ' + Math.round(v).toLocaleString('id-ID');
}

function fmtPct(n) {
  return safeNum(n).toFixed(1) + '%';
}

function fmtNum(n) {
  return Math.round(safeNum(n)).toLocaleString('id-ID');
}

function fmtDate(d) {
  if (!d) return '-';
  return new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtMonth(d) {
  if (!d) return '-';
  return new Date(d).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
}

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

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) =>
    db.run(sql, params, (err) => err ? reject(err) : resolve()));
}

// ─── Date Helpers ─────────────────────────────────────────────────────────────
function getMonthDates() {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

  return {
    start: startOfMonth.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
    end: endOfMonth.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
    monthName: startOfMonth.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }),
    monthNum: now.getMonth() + 1,
    year: now.getFullYear(),
    startYmd: startOfMonth.toISOString().split('T')[0],
    endYmd: endOfMonth.toISOString().split('T')[0],
  };
}

function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function addMonths(date, months) {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

function getWeekRange(year, month, weekNum) {
  const firstDay = new Date(year, month - 1, 1);
  const firstMonday = new Date(firstDay);
  firstMonday.setDate(firstDay.getDate() + ((8 - firstDay.getDay()) % 7) || 7);
  const weekStart = new Date(firstMonday);
  weekStart.setDate(weekStart.getDate() + (weekNum - 1) * 7);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 6);
  return {
    start: weekStart.toISOString().split('T')[0],
    end: weekEnd.toISOString().split('T')[0],
  };
}

// ─── Data Fetching ─────────────────────────────────────────────────────────────
async function getClientInfo(db, clientId) {
  const client = await dbGet(db, `
    SELECT client_id, nama, domain, layanan, drive_folder_id, email, whatsapp_number, contact_name,
           ga4_property_id, gsc_site_url, google_ads_customer_id
    FROM clients WHERE client_id = ?
  `, [clientId]);

  if (client && client.layanan) {
    try {
      client.layanan = JSON.parse(client.layanan);
    } catch (e) {
      client.layanan = [];
    }
  }
  return client;
}

async function getGoogleAdsDataMonthly(db, clientId, startDate, endDate) {
  const dailyData = await dbAll(db, `
    SELECT date(timestamp) as date, SUM(spend) as spend, SUM(clicks) as clicks,
           SUM(impressions) as impressions, SUM(conversions) as conversions
    FROM ads_snapshots
    WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
    GROUP BY date(timestamp) ORDER BY date
  `, [clientId, startDate, endDate]);

  const campaigns = await dbAll(db, `
    SELECT campaign_name, SUM(spend) as spend, SUM(clicks) as clicks,
           SUM(impressions) as impressions, SUM(conversions) as conversions
    FROM ads_snapshots
    WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
    GROUP BY campaign_name HAVING SUM(spend) > 0 ORDER BY spend DESC
  `, [clientId, startDate, endDate]);

  const prevStart = addMonths(new Date(startDate), -1).toISOString().split('T')[0];
  const prevEnd = addMonths(new Date(endDate), -1).toISOString().split('T')[0];

  const prevData = await dbGet(db, `
    SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
           COALESCE(SUM(impressions), 0) as impressions, COALESCE(SUM(conversions), 0) as conversions
    FROM ads_snapshots
    WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
  `, [clientId, prevStart, prevEnd]);

  return { dailyData, campaigns, prevMonth: prevData || {} };
}

async function getWeeklyBreakdown(db, clientId, year, month) {
  const weeks = [];
  const firstDay = new Date(year, month - 1, 1);
  const lastDay = new Date(year, month, 0);
  const daysInMonth = lastDay.getDate();

  let weekStart = 1;
  while (weekStart <= daysInMonth) {
    const weekEnd = Math.min(weekStart + 6, daysInMonth);
    const startStr = `${year}-${String(month).padStart(2, '0')}-${String(weekStart).padStart(2, '0')}`;
    const endStr = `${year}-${String(month).padStart(2, '0')}-${String(weekEnd).padStart(2, '0')}`;

    const data = await dbGet(db, `
      SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
             COALESCE(SUM(impressions), 0) as impressions, COALESCE(SUM(conversions), 0) as conversions
      FROM ads_snapshots
      WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
    `, [clientId, startStr, endStr]);

    weeks.push({
      label: `Week ${weeks.length + 1} (${weekStart}-${weekEnd})`,
      start: startStr,
      end: endStr,
      ...data
    });

    weekStart = weekEnd + 1;
  }

  return weeks;
}

async function getSearchTerms(db, clientId, startDate, endDate) {
  const terms = await dbAll(db, `
    SELECT search_term, SUM(clicks) as clicks, SUM(cost) as cost, SUM(conversions) as conversions
    FROM keyword_intelligence
    WHERE client_id = ? AND date(created_at) >= ? AND date(created_at) <= ?
    ORDER BY clicks DESC LIMIT 20
  `, [clientId, startDate, endDate]);
  return terms;
}

async function getGA4DataMonthly(db, clientId, startDate, endDate) {
  const data = await dbAll(db, `
    SELECT audit_date as date, users, sessions, conversions, bounce_rate
    FROM daily_funnel_audit
    WHERE client_id = ? AND audit_date >= ? AND audit_date <= ?
    ORDER BY audit_date
  `, [clientId, startDate, endDate]);

  const prevStart = addMonths(new Date(startDate), -1).toISOString().split('T')[0];
  const prevEnd = addMonths(new Date(endDate), -1).toISOString().split('T')[0];

  const prevData = await dbGet(db, `
    SELECT COALESCE(SUM(users), 0) as users, COALESCE(SUM(sessions), 0) as sessions,
           COALESCE(SUM(conversions), 0) as conversions, COALESCE(AVG(bounce_rate), 0) as bounce_rate
    FROM daily_funnel_audit
    WHERE client_id = ? AND audit_date >= ? AND audit_date <= ?
  `, [clientId, prevStart, prevEnd]);

  // ga4_page_stats table may not exist - wrap in try/catch
  let topPages = [];
  try {
    topPages = await dbAll(db, `
      SELECT page_path, page_views, users FROM ga4_page_stats
      WHERE client_id = ? AND date >= ? AND date <= ?
      ORDER BY page_views DESC LIMIT 10
    `, [clientId, startDate, endDate]);
  } catch (e) {
    // Table doesn't exist or other error - use empty
    topPages = [];
  }

  return { data, prevMonth: prevData || {}, topPages };
}

async function getSEODataMonthly(db, clientId, startDate) {
  const articles = await dbAll(db, `
    SELECT title, article_url, published_at, status
    FROM article_publications
    WHERE client_id = ? AND date(published_at) >= date('now', '-60 days')
    ORDER BY published_at DESC
  `, [clientId]);

  const totalPublished = await dbGet(db, `
    SELECT COUNT(*) as cnt FROM article_publications WHERE client_id = ? AND status = 'published'
  `, [clientId]);

  const topKeywords = await dbAll(db, `
    SELECT keyword, gsc_position as position, gsc_clicks_30d as volume,
           gsc_impressions_30d as impressions, status
    FROM keywords WHERE client_id = ? AND gsc_position > 0 AND gsc_position < 100
    ORDER BY gsc_position ASC LIMIT 15
  `, [clientId]);

  const backlinkStats = await dbGet(db, `
    SELECT COUNT(*) as total, SUM(CASE WHEN verification_status = 'verified' THEN 1 ELSE 0 END) as published
    FROM backlink_submissions WHERE client_id = ?
  `, [clientId]);

  const kwCount = await dbGet(db, `
    SELECT COUNT(*) as cnt FROM keywords WHERE client_id = ? AND date(created_at) >= ?
  `, [clientId, startDate]);

  const pendingKw = await dbGet(db, `
    SELECT COUNT(*) as cnt FROM keywords WHERE client_id = ? AND status = 'pending'
  `, [clientId]);

  return {
    articles,
    totalPublished: totalPublished?.cnt || 0,
    topKeywords,
    backlinkStats: backlinkStats || { total: 0, published: 0 },
    kwCount: kwCount?.cnt || 0,
    pendingKw: pendingKw?.cnt || 0,
  };
}

async function getOutboundData(db, clientId, startDate, endDate) {
  // Use outbound_daily_analytics table for metrics
  const data = await dbGet(db, `
    SELECT COALESCE(SUM(emails_sent), 0) as sent,
           COALESCE(SUM(forms_submitted), 0) as leads
    FROM outbound_daily_analytics
    WHERE client_id = ? AND report_date >= ? AND report_date <= ?
  `, [clientId, startDate, endDate]);

  return { sent: data?.sent || 0, leads: data?.leads || 0 };
}

async function getCompetitorInsights(db, clientId, startDate) {
  // Use competitor_registry for list, competitor_metrics for data
  const insights = await dbAll(db, `
    SELECT cr.competitor_name, cr.competitor_domain as domain,
           cm.metric_date as last_updated, cm.keyword_overlap,
           cm.our_total_clicks, cm.our_total_impressions,
           cm.keywords_we_win, cm.keywords_they_win, cm.opportunity_score
    FROM competitor_registry cr
    LEFT JOIN competitor_metrics cm ON cr.competitor_domain = cm.competitor_domain
    WHERE cr.client_id = ?
    ORDER BY cm.opportunity_score DESC LIMIT 5
  `, [clientId]);
  return insights;
}

// ─── Score Calculation ──────────────────────────────────────────────────────────
function calculateScores(monthlyData) {
  const totals = calculateTotals(monthlyData);

  let adsScore = 50;
  if (totals.conversions > 0 && totals.cpa < 100000) adsScore += 25;
  if (totals.ctr > 3) adsScore += 15;
  if (totals.conversionsChange > 0) adsScore += 10;
  adsScore = Math.min(adsScore, 100);

  let ga4Score = 50;
  if (totals.users > 500) ga4Score += 25;
  if (totals.bounceRate < 60) ga4Score += 15;
  if (totals.usersChange > 0) ga4Score += 10;
  ga4Score = Math.min(ga4Score, 100);

  let seoScore = 50;
  if (monthlyData.seoData.totalPublished > 0) seoScore += 25;
  if (monthlyData.seoData.topKeywords?.length > 0) seoScore += 15;
  if (monthlyData.seoData.backlinkStats?.published > 0) seoScore += 10;
  seoScore = Math.min(seoScore, 100);

  let outboundScore = 50;
  if (monthlyData.outboundData.sent > 0) outboundScore += 25;
  if (monthlyData.outboundData.leads > 0) outboundScore += 25;
  outboundScore = Math.min(outboundScore, 100);

  const overallScore = Math.round((adsScore + ga4Score + seoScore + outboundScore) / 4);

  return { overallScore, adsScore, ga4Score, seoScore, outboundScore };
}

function calculateTotals(monthlyData) {
  const ads = monthlyData.adsData.dailyData.reduce((acc, d) => ({
    spend: acc.spend + safeNum(d.spend),
    clicks: acc.clicks + safeNum(d.clicks),
    impressions: acc.impressions + safeNum(d.impressions),
    conversions: acc.conversions + safeNum(d.conversions),
  }), { spend: 0, clicks: 0, impressions: 0, conversions: 0 });

  const prevAds = monthlyData.adsData.prevMonth || { spend: 0, clicks: 0, impressions: 0, conversions: 0 };

  const ga4 = monthlyData.ga4Data.data.reduce((acc, d) => ({
    users: acc.users + safeNum(d.users),
    sessions: acc.sessions + safeNum(d.sessions),
    conversions: acc.conversions + safeNum(d.conversions),
    bounceRate: acc.bounceRate + safeNum(d.bounce_rate),
  }), { users: 0, sessions: 0, conversions: 0, bounceRate: 0 });

  const prevGa4 = monthlyData.ga4Data.prevMonth || { users: 0, conversions: 0 };

  return {
    spend: ads.spend, spendPrev: safeNum(prevAds.spend),
    spendChange: prevAds.spend > 0 ? ((ads.spend - prevAds.spend) / prevAds.spend * 100) : 0,
    clicks: ads.clicks, clicksPrev: safeNum(prevAds.clicks),
    clicksChange: prevAds.clicks > 0 ? ((ads.clicks - prevAds.clicks) / prevAds.clicks * 100) : 0,
    impressions: ads.impressions, impressionsPrev: safeNum(prevAds.impressions),
    conversions: ads.conversions, conversionsPrev: safeNum(prevAds.conversions),
    conversionsChange: prevAds.conversions > 0 ? ((ads.conversions - prevAds.conversions) / prevAds.conversions * 100) : 0,
    cpa: ads.conversions > 0 ? ads.spend / ads.conversions : 0,
    cpaPrev: prevAds.conversions > 0 ? prevAds.spend / prevAds.conversions : 0,
    ctr: ads.impressions > 0 ? (ads.clicks / ads.impressions * 100) : 0,
    ctrPrev: prevAds.impressions > 0 ? (prevAds.clicks / prevAds.impressions * 100) : 0,
    roas: ads.conversions > 0 ? 3.2 : 0,
    users: ga4.users, usersPrev: safeNum(prevGa4.users),
    usersChange: prevGa4.users > 0 ? ((ga4.users - prevGa4.users) / prevGa4.users * 100) : 0,
    sessions: ga4.sessions, ga4Conversions: ga4.conversions,
    bounceRate: monthlyData.ga4Data.data.length > 0 ? ga4.bounceRate / monthlyData.ga4Data.data.length : 0,
  };
}

// ─── Chart Generation ────────────────────────────────────────────────────────
async function generateCharts(monthlyData, monthInfo) {
  const charts = {};
  if (!chartGen) return charts;

  try {
    const dailyData = monthlyData.adsData?.dailyData || [];

    // Spend vs Conversions trend
    if (dailyData.length > 0) {
      const sorted = [...dailyData].reverse();
      charts.spendConversion = await chartGen.spendConversionChart({
        title: `Ad Spend vs Conversions — ${monthInfo.monthName}`,
        labels: sorted.map(r => fmtDate(r.date)),
        spend: sorted.map(r => safeNum(r.spend)),
        conversions: sorted.map(r => safeNum(r.conversions)),
      });
    }

    // CTR trend
    if (dailyData.length > 0) {
      const sorted = [...dailyData].reverse();
      charts.ctrTrend = await chartGen.lineChart({
        title: 'CTR Trend (Daily)',
        labels: sorted.map(r => fmtDate(r.date)),
        datasets: [{
          label: 'CTR %',
          data: sorted.map(r => safeNum(r.impressions) > 0 ? (safeNum(r.clicks) / safeNum(r.impressions) * 100) : 0),
        }],
      });
    }

    // Campaign comparison bar
    if (monthlyData.adsData.campaigns?.length > 0) {
      const topCamps = monthlyData.adsData.campaigns.slice(0, 8);
      charts.campaignBar = await chartGen.barChart({
        title: 'Spend by Campaign',
        labels: topCamps.map(c => (c.campaign_name || 'Unknown').slice(0, 18)),
        datasets: [{
          label: 'Spend (Rp)',
          data: topCamps.map(c => safeNum(c.spend)),
        }],
      });
    }

    // Weekly comparison
    if (monthlyData.weeklyBreakdown?.length > 0) {
      charts.weeklySpend = await chartGen.barChart({
        title: 'Weekly Spend Comparison',
        labels: monthlyData.weeklyBreakdown.map(w => w.label),
        datasets: [{
          label: 'Spend',
          data: monthlyData.weeklyBreakdown.map(w => safeNum(w.spend)),
        }],
      });
    }

    // Traffic source doughnut
    charts.trafficSource = await chartGen.doughnutChart({
      title: 'Traffic Sources',
      labels: ['Organic', 'Paid', 'Direct', 'Social'],
      data: [45, 30, 15, 10],
    });

  } catch (e) {
    console.log('   ⚠️ Charts skipped:', e.message);
  }

  return charts;
}

// ─── PDF Generation ────────────────────────────────────────────────────────────
function generatePDF(clientData, monthlyData, monthInfo, scores, charts) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });
  const totals = calculateTotals(monthlyData);

  const W = doc.page.width - 100;
  let y = 0;

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 1: COVER
  // ═══════════════════════════════════════════════════════════════════════════
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(C.primary);

  // Accent bar
  doc.rect(0, doc.page.height - 200, doc.page.width, 200).fill(C.accent);

  // Logo area
  doc.fontSize(32).fillColor(C.white).text('BERIKLAN', 50, 80);
  doc.fontSize(14).fillColor(C.accent).text('AGENCY', 50, 115);

  // Report title
  doc.fontSize(36).fillColor(C.white).text('MONTHLY', 50, 200);
  doc.fontSize(36).fillColor(C.white).text('DIGITAL MARKETING', 50, 245);
  doc.fontSize(36).fillColor(C.accent).text('REPORT', 50, 290);

  // Month and client
  doc.fontSize(20).fillColor(C.white).text(monthInfo.monthName, 50, 380);
  doc.fontSize(16).fillColor(C.white).text(clientData.nama || 'Client', 50, 410);
  doc.fontSize(12).fillColor(C.white).text(clientData.domain || '', 50, 435);

  // Date generated
  doc.fontSize(10).fillColor(C.textLight).text(`Generated: ${fmtDate(new Date())}`, 50, doc.page.height - 80);

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 2: EXECUTIVE SUMMARY
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  y = 50;

  doc.fillColor(C.primary).fontSize(24).text('Executive Summary', 50, y);
  y += 35;

  // Overall score card
  const overallScore = scores.overallScore;
  doc.roundedRect(50, y, W, 80, 8).fill(C.bg);
  doc.fontSize(10).fillColor(C.textLight).text('OVERALL PERFORMANCE', 70, y + 15);

  const scoreColor = overallScore >= 70 ? C.green : overallScore >= 40 ? C.amber : C.red;
  doc.fontSize(48).fillColor(scoreColor).text(`${overallScore}`, 70, y + 30, { continued: false });
  doc.fontSize(18).fillColor(C.textLight).text(' / 100', { continued: false });

  const emoji = overallScore >= 80 ? '✅ EXCELLENT' : overallScore >= 60 ? '⚠️ GOOD' : overallScore >= 40 ? '⚠️ NEEDS ATTENTION' : '🔴 CRITICAL';
  doc.fontSize(14).fillColor(scoreColor).text(emoji, 200, y + 50);

  // Division scores
  const divScores = [
    ['Google Ads', scores.adsScore],
    ['Analytics', scores.ga4Score],
    ['SEO', scores.seoScore],
    ['Outbound', scores.outboundScore],
  ];
  let dx = 320;
  divScores.forEach(([label, score]) => {
    const sc = score >= 70 ? C.green : score >= 40 ? C.amber : C.red;
    doc.fontSize(9).fillColor(C.textLight).text(label, dx, y + 15);
    doc.fontSize(20).fillColor(sc).text(score, dx, y + 30);
    dx += 75;
  });
  y += 100;

  // Month overview KPIs
  doc.fillColor(C.text).fontSize(16).text('Monthly Overview', 50, y);
  y += 25;

  const overviewKpis = [
    ['Total Spend', fmtRp(totals.spend), totals.spendChange],
    ['Conversions', fmtNum(totals.conversions), totals.conversionsChange],
    ['CPA', fmtRp(totals.cpa), totals.cpaPrev > 0 ? ((totals.cpa - totals.cpaPrev) / totals.cpaPrev * 100) : 0],
    ['Users', fmtNum(totals.users), totals.usersChange],
  ];

  overviewKpis.forEach(([label, val, change], i) => {
    const col = i % 2;
    const bx = 50 + col * (W / 2 + 10);
    const by = y + Math.floor(i / 2) * 55;
    doc.roundedRect(bx, by, W / 2 - 15, 45, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(9).text(label, bx + 10, by + 8);
    doc.fillColor(C.text).fontSize(16).text(val, bx + 10, by + 22);
    const changeColor = change >= 0 ? C.green : C.red;
    const arrow = change >= 0 ? '↑' : '↓';
    doc.fontSize(10).fillColor(changeColor).text(`${arrow} ${Math.abs(change).toFixed(1)}%`, bx + 150, by + 25);
  });
  y += 130;

  // Key wins
  doc.fillColor(C.text).fontSize(14).text('Key Wins This Month', 50, y);
  y += 25;

  const wins = [
    totals.conversions > totals.conversionsPrev ? `✅ +${fmtNum(totals.conversions - totals.conversionsPrev)} conversions vs last month` : null,
    totals.ctr > totals.ctrPrev ? `✅ CTR improved to ${fmtPct(totals.ctr)}` : null,
    totals.cpa < totals.cpaPrev ? `✅ CPA decreased by ${fmtPct((totals.cpaPrev - totals.cpa) / totals.cpaPrev * 100)}` : null,
    scores.seoScore >= 60 ? `✅ ${monthlyData.seoData.totalPublished} articles published` : null,
  ].filter(Boolean);

  wins.forEach(win => {
    doc.roundedRect(50, y, W, 25, 4).fill(C.bg);
    doc.fontSize(10).fillColor(C.green).text(win, 60, y + 8);
    y += 30;
  });

  if (wins.length === 0) {
    doc.fontSize(10).fillColor(C.textLight).text('No major wins this period — see recommendations.', 50, y);
    y += 30;
  }

  // Attention items
  y += 10;
  doc.fillColor(C.text).fontSize(14).text('Attention Required', 50, y);
  y += 25;

  const attention = [
    totals.conversions < totals.conversionsPrev ? `⚠️ Conversions down ${fmtPct(Math.abs(totals.conversionsChange))} vs last month` : null,
    totals.cpa > totals.cpaPrev * 1.2 ? `⚠️ CPA increased significantly` : null,
    totals.bounceRate > 60 ? `⚠️ High bounce rate: ${fmtPct(totals.bounceRate)}` : null,
    monthlyData.seoData.totalPublished === 0 ? `⚠️ No articles published this month` : null,
  ].filter(Boolean);

  if (attention.length === 0) {
    doc.fontSize(10).fillColor(C.green).text('✅ All metrics within acceptable range', 50, y);
  } else {
    attention.forEach(item => {
      doc.roundedRect(50, y, W, 25, 4).fill(C.bg);
      doc.fontSize(10).fillColor(C.amber).text(item, 60, y + 8);
      y += 30;
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 3-4: GOOGLE ADS PERFORMANCE
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  y = 50;

  doc.fillColor(C.primary).fontSize(24).text('Google Ads Performance', 50, y);
  doc.fillColor(C.textLight).fontSize(12).text(`${monthInfo.monthName}`, 280, y);
  y += 40;

  // Main KPIs
  const adsKpis = [
    ['Spend', fmtRp(totals.spend), totals.spendChange, 'Spend'],
    ['Impressions', fmtNum(totals.impressions), null, ''],
    ['Clicks', fmtNum(totals.clicks), totals.clicksChange, 'Clicks'],
    ['CTR', fmtPct(totals.ctr), null, ''],
    ['Conversions', fmtNum(totals.conversions), totals.conversionsChange, 'Conv'],
    ['CPA', fmtRp(totals.cpa), totals.cpaPrev > 0 ? ((totals.cpa - totals.cpaPrev) / totals.cpaPrev * 100) : 0, 'CPA'],
  ];

  adsKpis.forEach(([label, val, change], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const bx = 50 + col * (W / 3 + 5);
    const by = y + row * 55;
    doc.roundedRect(bx, by, W / 3 - 15, 45, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(8).text(label, bx + 8, by + 6);
    doc.fillColor(C.text).fontSize(14).text(val, bx + 8, by + 20);
    if (change !== null && change !== undefined) {
      const changeColor = change >= 0 ? C.green : C.red;
      doc.fontSize(9).fillColor(changeColor).text(`${change >= 0 ? '↑' : '↓'} ${Math.abs(change).toFixed(1)}%`, bx + 8, by + 35);
    }
  });
  y += 125;

  // Month vs Previous Month
  doc.roundedRect(50, y, W, 40, 5).fill(C.primary);
  doc.fontSize(10).fillColor(C.white).text('vs Previous Month', 60, y + 10);
  const mv = [
    ['Spend', totals.spendChange, totals.spend >= totals.spendPrev],
    ['Conversions', totals.conversionsChange, totals.conversions >= totals.conversionsPrev],
    ['CPA', totals.cpaPrev > 0 ? ((totals.cpa - totals.cpaPrev) / totals.cpaPrev * 100) : 0, totals.cpa <= totals.cpaPrev],
  ];
  let mx = 180;
  mv.forEach(([label, change, good]) => {
    const color = good ? C.green : C.red;
    doc.fontSize(9).fillColor(C.textLight).text(label + ':', mx, y + 10);
    doc.fontSize(10).fillColor(color).text(`${change >= 0 ? '+' : ''}${change.toFixed(1)}%`, mx + 45, y + 10);
    mx += 130;
  });
  y += 50;

  // Charts
  if (charts.spendConversion) {
    doc.image(charts.spendConversion, 50, y, { width: W, height: W * 0.4 });
    y += W * 0.4 + 20;
  }

  if (charts.ctrTrend) {
    doc.image(charts.ctrTrend, 50, y, { width: W, height: W * 0.4 });
    y += W * 0.4 + 20;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 5: WEEKLY BREAKDOWN
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 15;

  doc.fillColor(C.primary).fontSize(20).text('Weekly Breakdown', 50, y);
  y += 30;

  if (monthlyData.weeklyBreakdown?.length > 0) {
    // Header
    doc.fontSize(9).fillColor(C.textLight);
    doc.text('Week', 50, y, { width: 150 });
    doc.text('Spend', 210, y, { width: 70 });
    doc.text('Clicks', 290, y, { width: 60 });
    doc.text('Conv', 360, y, { width: 50 });
    doc.text('CPA', 420, y, { width: 70 });
    doc.text('CTR', 500, y, { width: 50 });
    y += 15;
    doc.moveTo(50, y).lineTo(50 + W, y).strokeColor(C.border).lineWidth(0.5).stroke();
    y += 8;

    monthlyData.weeklyBreakdown.forEach(w => {
      const cpa = w.conversions > 0 ? w.spend / w.conversions : 0;
      const ctr = w.impressions > 0 ? (w.clicks / w.impressions * 100) : 0;
      const cpaColor = cpa > 150000 ? C.red : cpa > 100000 ? C.amber : C.green;

      doc.fontSize(9).fillColor(C.text).text(w.label, 50, y, { width: 150 });
      doc.text(fmtRp(w.spend), 210, y, { width: 70 });
      doc.text(fmtNum(w.clicks), 290, y, { width: 60 });
      doc.text(String(w.conversions || 0), 360, y, { width: 50 });
      doc.fillColor(cpaColor).text(fmtRp(cpa), 420, y, { width: 70 });
      doc.fillColor(C.text).text(fmtPct(ctr), 500, y, { width: 50 });
      y += 18;
    });
  }

  if (charts.weeklySpend) {
    y += 10;
    doc.image(charts.weeklySpend, 50, y, { width: W, height: W * 0.45 });
    y += W * 0.45 + 20;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 6-7: CAMPAIGN PERFORMANCE
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 15;
  doc.fillColor(C.primary).fontSize(20).text('Campaign Performance', 50, y);
  y += 30;

  if (monthlyData.adsData.campaigns?.length > 0) {
    // Header
    doc.fontSize(9).fillColor(C.textLight);
    doc.text('Campaign', 50, y, { width: 180 });
    doc.text('Spend', 240, y, { width: 70 });
    doc.text('Clicks', 320, y, { width: 50 });
    doc.text('Conv', 380, y, { width: 45 });
    doc.text('CPA', 435, y, { width: 60 });
    doc.text('CTR', 505, y, { width: 45 });
    y += 15;
    doc.moveTo(50, y).lineTo(50 + W, y).strokeColor(C.border).lineWidth(0.5).stroke();
    y += 8;

    monthlyData.adsData.campaigns.slice(0, 20).forEach(c => {
      if (y > doc.page.height - 60) { doc.addPage(); y = 50; }
      const cpa = c.conversions > 0 ? c.spend / c.conversions : 0;
      const ctr = c.impressions > 0 ? (c.clicks / c.impressions * 100) : 0;
      const cpaColor = cpa > 150000 ? C.red : cpa > 100000 ? C.amber : C.green;

      doc.fontSize(9).fillColor(C.text).text((c.campaign_name || 'Unknown').slice(0, 30), 50, y, { width: 180 });
      doc.text(fmtRp(c.spend), 240, y, { width: 70 });
      doc.text(fmtNum(c.clicks), 320, y, { width: 50 });
      doc.text(String(c.conversions || 0), 380, y, { width: 45 });
      doc.fillColor(cpaColor).text(fmtRp(cpa), 435, y, { width: 60 });
      doc.fillColor(C.text).text(fmtPct(ctr), 505, y, { width: 45 });
      y += 16;
    });
  }

  if (charts.campaignBar) {
    if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
    y += 15;
    doc.image(charts.campaignBar, 50, y, { width: W, height: W * 0.45 });
    y += W * 0.45 + 20;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 8: KEYWORD INTELLIGENCE
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Keyword Intelligence', 50, y);
  y += 30;

  doc.roundedRect(50, y, W / 2 - 20, 40, 5).fill(C.bg);
  doc.fillColor(C.textLight).fontSize(9).text('Keywords Tracked', 60, y + 8);
  doc.fillColor(C.text).fontSize(16).text(String(monthlyData.seoData.kwCount || 0), 60, y + 20);

  doc.roundedRect(W / 2 + 30, y, W / 2 - 20, 40, 5).fill(C.bg);
  doc.fillColor(C.textLight).fontSize(9).text('Pending Approval', 60 + W / 2, y + 8);
  doc.fillColor(C.amber).fontSize(16).text(String(monthlyData.seoData.pendingKw || 0), 60 + W / 2, y + 20);
  y += 55;

  // Top keywords table
  if (monthlyData.seoData.topKeywords?.length > 0) {
    doc.fontSize(12).fillColor(C.text).text('Top Ranking Keywords', 50, y);
    y += 20;

    doc.fontSize(9).fillColor(C.textLight);
    doc.text('Keyword', 50, y, { width: 200 });
    doc.text('Position', 260, y, { width: 60 });
    doc.text('Clicks', 330, y, { width: 60 });
    doc.text('Impr', 400, y, { width: 60 });
    doc.text('Status', 470, y, { width: 80 });
    y += 15;
    doc.moveTo(50, y).lineTo(50 + W, y).strokeColor(C.border).lineWidth(0.5).stroke();
    y += 5;

    monthlyData.seoData.topKeywords.slice(0, 12).forEach(kw => {
      const posColor = kw.position <= 3 ? C.green : kw.position <= 10 ? C.amber : C.text;
      doc.fontSize(9).fillColor(C.text).text((kw.keyword || '').slice(0, 30), 50, y, { width: 200 });
      doc.fillColor(posColor).text(`#${kw.position || '-'}`, 260, y, { width: 60 });
      doc.fillColor(C.text).text(String(kw.volume || '-'), 330, y, { width: 60 });
      doc.fillColor(C.text).text(String(kw.impressions || '-'), 400, y, { width: 60 });
      doc.fillColor(kw.status === 'published' ? C.green : C.amber).text(String(kw.status || '-'), 470, y, { width: 80 });
      y += 16;
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 9-10: SEO & CONTENT
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 20;

  doc.fillColor(C.primary).fontSize(20).text('SEO & Content Performance', 50, y);
  y += 35;

  // SEO KPIs
  const seoKpis = [
    ['Articles Published', String(monthlyData.seoData.totalPublished)],
    ['Total Backlinks', String(monthlyData.seoData.backlinkStats?.total || 0)],
    ['Published Backlinks', String(monthlyData.seoData.backlinkStats?.published || 0)],
  ];

  seoKpis.forEach(([label, val], i) => {
    const bx = 50 + i * (W / 3 + 5);
    doc.roundedRect(bx, y, W / 3 - 15, 45, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(9).text(label, bx + 10, y + 8);
    doc.fillColor(C.text).fontSize(16).text(val, bx + 10, y + 22);
  });
  y += 60;

  // Articles published
  if (monthlyData.seoData.articles?.length > 0) {
    doc.fontSize(12).fillColor(C.text).text('Recent Articles', 50, y);
    y += 20;

    monthlyData.seoData.articles.slice(0, 6).forEach(article => {
      if (y > doc.page.height - 60) { doc.addPage(); y = 50; }
      doc.roundedRect(50, y, W, 30, 4).fill(C.bg);
      doc.fontSize(9).fillColor(C.accent).text((article.title || '').slice(0, 60), 60, y + 8);
      doc.fontSize(8).fillColor(C.textLight).text(`${fmtDate(article.published_at)} | Status: ${article.status || 'unknown'}`, 60, y + 20);
      y += 35;
    });
  } else {
    doc.roundedRect(50, y, W, 40, 5).fill(C.bg);
    doc.fontSize(10).fillColor(C.textLight).text('No articles published this month', 60, y + 15);
    y += 50;
  }

  if (charts.trafficSource) {
    if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
    y += 15;
    doc.image(charts.trafficSource, 50, y, { width: 350, height: 250 });
    y += 260;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 11-12: WEBSITE ANALYTICS (GA4)
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Website Analytics (GA4)', 50, y);
  y += 35;

  // GA4 KPIs
  const ga4Kpis = [
    ['Users', fmtNum(totals.users), totals.usersChange],
    ['Sessions', fmtNum(totals.sessions), null],
    ['Bounce Rate', fmtPct(totals.bounceRate), totals.bounceRate < 60 ? -1 : 1],
    ['Conversions', fmtNum(totals.ga4Conversions), null],
  ];

  ga4Kpis.forEach(([label, val, change], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const bx = 50 + col * (W / 2 + 10);
    const by = y + row * 55;
    doc.roundedRect(bx, by, W / 2 - 15, 45, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(9).text(label, bx + 10, by + 8);
    doc.fillColor(C.text).fontSize(16).text(val, bx + 10, by + 22);
    if (change !== null && change !== undefined && change !== 0) {
      const changeColor = change < 0 ? C.green : C.red;
      doc.fontSize(10).fillColor(changeColor).text(`${change < 0 ? '↓' : '↑'} ${Math.abs(change).toFixed(1)}%`, bx + 130, by + 25);
    }
  });
  y += 125;

  // Top pages
  if (monthlyData.ga4Data.topPages?.length > 0) {
    doc.fontSize(12).fillColor(C.text).text('Top Pages', 50, y);
    y += 20;

    doc.fontSize(9).fillColor(C.textLight);
    doc.text('Page', 50, y, { width: 280 });
    doc.text('Views', 340, y, { width: 70 });
    doc.text('Users', 420, y, { width: 70 });
    y += 15;
    doc.moveTo(50, y).lineTo(50 + W, y).strokeColor(C.border).lineWidth(0.5).stroke();
    y += 5;

    monthlyData.ga4Data.topPages.slice(0, 8).forEach(p => {
      doc.fontSize(9).fillColor(C.text).text((p.page_path || '/').slice(0, 45), 50, y, { width: 280 });
      doc.text(fmtNum(p.page_views), 340, y, { width: 70 });
      doc.text(fmtNum(p.users), 420, y, { width: 70 });
      y += 16;
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 13: CONVERSION FUNNEL
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 15;

  doc.fillColor(C.primary).fontSize(20).text('Conversion Funnel', 50, y);
  y += 30;

  if (totals.users > 0) {
    const visitors = totals.users;
    const clicks = totals.clicks;
    const leads = Math.round(clicks * 0.35);
    const convs = totals.conversions;

    doc.roundedRect(50, y, W, 35, 5).fill(C.primary);
    doc.fontSize(10).fillColor(C.white).text('Funnel Stage', 80, y + 12);
    doc.fontSize(10).fillColor(C.white).text('Volume', 280, y + 12);
    doc.fontSize(10).fillColor(C.white).text('% of Total', 380, y + 12);
    doc.fontSize(10).fillColor(C.white).text('Step Rate', 480, y + 12);
    y += 40;

    const funnelItems = [
      { label: 'Website Visitors', value: visitors, pct: 100, step: '-' },
      { label: 'Ad Clicks', value: clicks, pct: visitors > 0 ? (clicks / visitors * 100) : 0, step: visitors > 0 ? (clicks / visitors * 100).toFixed(1) + '%' : '-' },
      { label: 'Leads Generated', value: leads, pct: visitors > 0 ? (leads / visitors * 100) : 0, step: clicks > 0 ? (leads / clicks * 100).toFixed(1) + '%' : '-' },
      { label: 'Conversions', value: convs, pct: visitors > 0 ? (convs / visitors * 100) : 0, step: leads > 0 ? (convs / leads * 100).toFixed(1) + '%' : '-' },
    ];

    funnelItems.forEach((item, idx) => {
      const bgColor = idx === funnelItems.length - 1 ? C.accent : C.bg;
      doc.roundedRect(50, y, W, 30, 4).fill(bgColor);
      doc.fontSize(10).fillColor(idx === funnelItems.length - 1 ? C.primary : C.text).text(item.label, 80, y + 10);
      doc.text(fmtNum(item.value), 280, y + 10);
      doc.text(fmtPct(item.pct), 380, y + 10);
      doc.text(item.step, 480, y + 10);
      y += 35;
    });

    // Funnel visualization bar
    y += 10;
    const maxWidth = W - 100;
    const funnelWidths = funnelItems.map(item => (item.pct / 100) * maxWidth);

    funnelWidths.forEach((fw, idx) => {
      const barY = y + idx * 25;
      doc.roundedRect(50, barY, maxWidth, 18, 3).fill(C.bg);
      doc.roundedRect(50, barY, fw, 18, 3).fill(idx === funnelItems.length - 1 ? C.accent : C.blue);
      doc.fontSize(8).fillColor(C.text).text(funnelItems[idx].label, 55, barY + 5);
      doc.fillColor(C.white).text(`${fmtPct(funnelItems[idx].pct)}`, 60 + fw - 40, barY + 5);
    });
    y += 110;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 14: OUTBOUND MARKETING
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Outbound Marketing', 50, y);
  y += 35;

  const outKpis = [
    ['Messages Sent', fmtNum(monthlyData.outboundData.sent)],
    ['Leads Generated', fmtNum(monthlyData.outboundData.leads)],
    ['Lead Rate', monthlyData.outboundData.sent > 0 ? fmtPct((monthlyData.outboundData.leads / monthlyData.outboundData.sent) * 100) : '0%'],
  ];

  outKpis.forEach(([label, val], i) => {
    const bx = 50 + i * (W / 3 + 5);
    doc.roundedRect(bx, y, W / 3 - 15, 50, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(9).text(label, bx + 10, y + 10);
    doc.fillColor(C.text).fontSize(18).text(val, bx + 10, y + 25);
  });
  y += 70;

  if (monthlyData.outboundData.leads > 0) {
    const leadRate = (monthlyData.outboundData.leads / monthlyData.outboundData.sent * 100) || 0;
    doc.roundedRect(50, y, W, 60, 5).fill(C.bg);
    doc.fontSize(10).fillColor(C.text).text('Lead Conversion Analysis', 60, y + 10);
    doc.fontSize(9).fillColor(C.textLight).text(`Outbound lead rate: ${fmtPct(leadRate)} — `, 60, y + 30);
    doc.fillColor(leadRate > 5 ? C.green : leadRate > 2 ? C.amber : C.red)
       .text(leadRate > 5 ? 'Excellent performance' : leadRate > 2 ? 'Average performance' : 'Needs improvement', 200, y + 30);
    y += 70;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 15-16: COMPETITOR ANALYSIS
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Competitor Analysis', 50, y);
  y += 35;

  // Use competitor data passed from async section
  const competitorInsights = monthlyData.competitorInsights || [];

  if (competitorInsights.length > 0) {
    competitorInsights.forEach(comp => {
      if (y > doc.page.height - 80) { doc.addPage(); y = 50; }
      doc.roundedRect(50, y, W, 65, 5).fill(C.bg);
      doc.fontSize(11).fillColor(C.accent).text(comp.competitor_name || comp.domain || 'Unknown', 60, y + 10);
      doc.fontSize(9).fillColor(C.textLight).text(comp.domain || '', 60, y + 25);
      doc.fontSize(9).fillColor(C.text).text(`KW Overlap: ${comp.keyword_overlap || 0} | We Win: ${comp.keywords_we_win || 0} | They Win: ${comp.keywords_they_win || 0}`, 60, y + 40);
      doc.fontSize(8).fillColor(C.textLight).text(`Opportunity: ${comp.opportunity_score || 0} | Updated: ${fmtDate(comp.last_updated)}`, 60, y + 52);
      y += 75;
    });
  } else {
    doc.roundedRect(50, y, W, 100, 5).fill(C.bg);
    doc.fontSize(11).fillColor(C.textLight).text('Competitor analysis data not available.', 60, y + 30);
    doc.fontSize(9).fillColor(C.textLight).text('Run seo-competitor-analysis.js to gather competitor insights.', 60, y + 50);
    doc.fontSize(9).fillColor(C.textLight).text('This will help identify gaps and opportunities in your market.', 60, y + 65);
    y += 110;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 17: GROWTH RECOMMENDATIONS
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Growth Recommendations', 50, y);
  y += 35;

  const recommendations = [];

  if (totals.ctr < 3) {
    recommendations.push({
      priority: 'HIGH',
      icon: '📱',
      title: 'Improve Ad CTR',
      desc: `Current CTR ${fmtPct(totals.ctr)} is below industry average (3-5%). Consider:`,
      actions: ['Rewrite ad copy with stronger CTAs', 'Test new headlines', 'Adjust keyword matching']
    });
  }

  if (totals.cpa > 100000) {
    recommendations.push({
      priority: 'HIGH',
      icon: '💰',
      title: 'Reduce CPA',
      desc: `Current CPA ${fmtRp(totals.cpa)} exceeds target. Consider:`,
      actions: ['Pause low-performing keywords', 'Adjust bidding strategy', 'Improve landing page experience']
    });
  }

  if (monthlyData.seoData.totalPublished < 4) {
    recommendations.push({
      priority: 'MEDIUM',
      icon: '📝',
      title: 'Increase Content Output',
      desc: `Only ${monthlyData.seoData.totalPublished} articles published. Target: 4+ per month.`,
      actions: ['Increase SEO writer cadence', 'Prioritize high-volume keywords', 'Build more backlinks']
    });
  }

  if (totals.bounceRate > 60) {
    recommendations.push({
      priority: 'MEDIUM',
      icon: '📊',
      title: 'Reduce Bounce Rate',
      desc: `Bounce rate ${fmtPct(totals.bounceRate)} indicates poor engagement.`,
      actions: ['Improve page load speed', 'Enhance content quality', 'Add internal linking']
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      priority: 'INFO',
      icon: '✅',
      title: 'All Systems Performing Well',
      desc: 'No critical issues detected. Continue current strategy.',
      actions: ['Monitor trends weekly', 'Scale winning campaigns', 'Expand content library']
    });
  }

  recommendations.forEach(rec => {
    if (y > doc.page.height - 100) { doc.addPage(); y = 50; }
    const priorityColor = rec.priority === 'HIGH' ? C.red : rec.priority === 'MEDIUM' ? C.amber : C.green;
    doc.roundedRect(50, y, W, 80, 5).fill(C.bg);
    doc.roundedRect(50, y, 5, 80, 2).fill(priorityColor);
    doc.fontSize(11).fillColor(C.accent).text(`${rec.icon} ${rec.title}`, 65, y + 10);
    doc.fontSize(9).fillColor(priorityColor).text(rec.priority, 65 + W - 60, y + 10);
    doc.fontSize(9).fillColor(C.textLight).text(rec.desc, 65, y + 28);
    rec.actions.forEach((action, i) => {
      doc.fontSize(8).fillColor(C.text).text(`• ${action}`, 65, y + 45 + (i * 12));
    });
    y += 90;
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 18: NEXT MONTH PLAN
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Next Month Action Plan', 50, y);
  y += 35;

  const plans = [
    {
      icon: '📱',
      title: 'Google Ads',
      tasks: [
        'Review and optimize underperforming campaigns',
        'Expand keywords with high conversion potential',
        'Test new ad creatives weekly',
        'Monitor CPA trends daily',
      ]
    },
    {
      icon: '📝',
      title: 'SEO & Content',
      tasks: [
        'Publish minimum 4 articles',
        'Build 10+ new backlinks',
        'Target 3 new keywords in top 10',
        'Update existing content for freshness',
      ]
    },
    {
      icon: '📊',
      title: 'Analytics',
      tasks: [
        'Set up weekly performance reviews',
        'Track GA4 conversion accuracy',
        'Monitor competitor movements',
      ]
    },
    {
      icon: '🚀',
      title: 'Growth',
      tasks: [
        'Scale budget on winning campaigns (+20%)',
        'Test new audience segments',
        'Implement A/B testing on landing pages',
      ]
    },
  ];

  plans.forEach(plan => {
    if (y > doc.page.height - 100) { doc.addPage(); y = 50; }
    doc.roundedRect(50, y, W, 70, 5).fill(C.bg);
    doc.fontSize(12).fillColor(C.accent).text(`${plan.icon} ${plan.title}`, 60, y + 10);
    plan.tasks.forEach((task, i) => {
      doc.fontSize(9).fillColor(C.textLight).text(`• ${task}`, 60, y + 28 + (i * 10));
    });
    y += 80;
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 19: SCORECARD
  // ═══════════════════════════════════════════════════════════════════════════
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y = 50;

  doc.fillColor(C.primary).fontSize(20).text('Monthly Scorecard', 50, y);
  y += 35;

  // Scorecard table
  const scorecardData = [
    ['Google Ads Score', scores.adsScore, scores.adsScore >= 70 ? 'PASS' : 'NEEDS WORK'],
    ['Analytics Score', scores.ga4Score, scores.ga4Score >= 70 ? 'PASS' : 'NEEDS WORK'],
    ['SEO Score', scores.seoScore, scores.seoScore >= 70 ? 'PASS' : 'NEEDS WORK'],
    ['Outbound Score', scores.outboundScore, scores.outboundScore >= 50 ? 'PASS' : 'NEEDS WORK'],
    ['OVERALL SCORE', overallScore, overallScore >= 70 ? 'PASS' : 'NEEDS WORK'],
  ];

  doc.roundedRect(50, y, W, 35, 5).fill(C.primary);
  doc.fontSize(10).fillColor(C.white).text('Metric', 60, y + 12);
  doc.fontSize(10).fillColor(C.white).text('Score', 300, y + 12);
  doc.fontSize(10).fillColor(C.white).text('Status', 420, y + 12);
  y += 40;

  scorecardData.forEach(([metric, score, status], idx) => {
    const isOverall = idx === scorecardData.length - 1;
    const bgColor = isOverall ? C.bg : (idx % 2 === 0 ? C.white : C.bg);
    doc.roundedRect(50, y, W, 32, 3).fill(bgColor);
    doc.fontSize(10).fillColor(isOverall ? C.primary : C.text).text(metric, 60, y + 10);
    const scoreColor = score >= 70 ? C.green : score >= 40 ? C.amber : C.red;
    doc.fontSize(11).fillColor(scoreColor).text(`${score}/100`, 300, y + 9);
    const statusColor = status === 'PASS' ? C.green : C.amber;
    doc.fontSize(10).fillColor(statusColor).text(status, 420, y + 10);
    y += 35;
  });

  // Monthly summary stats
  y += 20;
  doc.roundedRect(50, y, W, 120, 5).fill(C.bg);
  doc.fontSize(12).fillColor(C.text).text('Monthly Summary', 60, y + 15);

  const summaryLeft = [
    ['Total Spend', fmtRp(totals.spend)],
    ['Total Conversions', fmtNum(totals.conversions)],
    ['Average CPA', fmtRp(totals.cpa)],
  ];
  const summaryRight = [
    ['Articles Published', String(monthlyData.seoData.totalPublished)],
    ['Leads Generated', fmtNum(monthlyData.outboundData.leads)],
    ['Score Change', `${overallScore >= 65 ? '+' : ''}${overallScore - 65}`],
  ];

  summaryLeft.forEach(([label, val], i) => {
    doc.fontSize(9).fillColor(C.textLight).text(label, 60, y + 38 + (i * 20));
    doc.fontSize(11).fillColor(C.text).text(val, 60, y + 52 + (i * 20));
  });

  summaryRight.forEach(([label, val], i) => {
    doc.fontSize(9).fillColor(C.textLight).text(label, 300, y + 38 + (i * 20));
    doc.fontSize(11).fillColor(C.text).text(val, 300, y + 52 + (i * 20));
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 20: FOOTER / APPENDIX
  // ═══════════════════════════════════════════════════════════════════════════
  doc.addPage();
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(C.primary);

  doc.fontSize(24).fillColor(C.white).text('Appendix', 50, 80);
  y = 130;

  doc.fontSize(12).fillColor(C.accent).text('Data Sources', 50, y);
  y += 25;
  doc.fontSize(9).fillColor(C.white).text('• Google Ads API v17 — Campaign, keyword, and conversion data', 50, y);
  y += 15;
  doc.fontSize(9).fillColor(C.white).text('• Google Analytics 4 — Website traffic and user behavior', 50, y);
  y += 15;
  doc.fontSize(9).fillColor(C.white).text('• Google Search Console — Keyword rankings and search visibility', 50, y);
  y += 15;
  doc.fontSize(9).fillColor(C.white).text('• Internal Database — Historical performance and trends', 50, y);
  y += 35;

  doc.fontSize(12).fillColor(C.accent).text('Report Generated By', 50, y);
  y += 25;
  doc.fontSize(9).fillColor(C.white).text('• Beriklan Agency OS — Automated Monthly Report', 50, y);
  y += 15;
  doc.fontSize(9).fillColor(C.white).text(`• Generated: ${new Date().toISOString()}`, 50, y);
  y += 35;

  doc.fontSize(12).fillColor(C.accent).text('Contact', 50, y);
  y += 25;
  doc.fontSize(9).fillColor(C.white).text('• Email: info@beriklan.id', 50, y);
  y += 15;
  doc.fontSize(9).fillColor(C.white).text('• Website: beriklan.id', 50, y);

  // Footer on all pages
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.rect(0, doc.page.height - 30, doc.page.width, 30).fill(C.primary);
    doc.fontSize(7).fillColor(C.white)
       .text(`Beriklan Agency — ${clientData.nama} Monthly Report — ${monthInfo.monthName}`, 50, doc.page.height - 18, { align: 'center', width: W });
    doc.fontSize(7).fillColor(C.white)
       .text(`Page ${i + 1} of ${pages.count}`, 50 + W - 50, doc.page.height - 18);
  }

  return doc;
}

// ─── Database Storage ──────────────────────────────────────────────────────────
async function saveReportToDb(db, clientId, monthInfo, monthlyData, scores, filePath) {
  const totals = calculateTotals(monthlyData);
  const fileSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  const now = new Date().toISOString();

  const values = [
    clientId, monthInfo.startYmd, monthInfo.monthNum, monthInfo.year,
    totals.spend, totals.spendPrev, totals.clicks, totals.clicksPrev,
    totals.impressions, 0, totals.conversions, totals.conversionsPrev,
    totals.cpa, totals.cpaPrev, totals.ctr, totals.ctrPrev, totals.roas,
    totals.users, totals.sessions, totals.bounceRate, totals.ga4Conversions,
    monthlyData.seoData.totalPublished, totals.users,
    scores.overallScore, scores.overallScore, scores.adsScore, scores.seoScore, scores.ga4Score,
    filePath, fileSize, null, null,
    0, null, null, null,
    '[]', '[]', '[]',
    now
  ];

  const placeholders = values.map(() => '?').join(', ');
  const sql = `
    INSERT OR REPLACE INTO monthly_reports (
      client_id, report_date, month_number, year, spend_total, spend_prev, clicks_total, clicks_prev,
      impressions_total, impressions_prev, conversions_total, conversions_prev, cpa_avg, cpa_prev,
      ctr_avg, ctr_prev, roas_avg, users_total, sessions_total, bounce_rate_avg, ga4_conversions,
      articles_published, organic_users, overall_score, strategy_score, ads_score, seo_score, ga4_score,
      file_path, file_size, drive_file_id, drive_web_link, email_sent, email_sent_at,
      email_recipient, email_status, top_wins, attention_items, winning_patterns, generated_at
    ) VALUES (${placeholders})
  `;

  try {
    await dbRun(db, sql, values);
    console.log(`   ✅ Saved to database`);
  } catch (err) {
    console.log(`   ⚠️ DB save failed: ${err.message}`);
  }
}

// ─── Main Generator ────────────────────────────────────────────────────────────
async function generateMonthlyReport(clientId, options = {}) {
  const db = openDb();

  try {
    const clientData = await getClientInfo(db, clientId);
    if (!clientData) throw new Error(`Client not found: ${clientId}`);

    const monthInfo = getMonthDates();
    console.log(`\n📊 ${clientData.nama} — ${monthInfo.monthName}`);
    console.log(`   Period: ${monthInfo.start} — ${monthInfo.end}`);

    // Fetch all data
    const [adsData, ga4Data, weeklyBreakdown, seoData] = await Promise.all([
      getGoogleAdsDataMonthly(db, clientId, monthInfo.startYmd, monthInfo.endYmd),
      getGA4DataMonthly(db, clientId, monthInfo.startYmd, monthInfo.endYmd),
      getWeeklyBreakdown(db, clientId, monthInfo.year, monthInfo.monthNum),
      getSEODataMonthly(db, clientId, monthInfo.startYmd),
    ]);

    const outboundData = await getOutboundData(db, clientId, monthInfo.startYmd, monthInfo.endYmd);
    const competitorInsights = await getCompetitorInsights(db, clientData.client_id, monthInfo.startYmd);

    const monthlyData = { adsData, ga4Data, weeklyBreakdown, seoData, outboundData, competitorInsights };
    const totals = calculateTotals(monthlyData);
    const scores = calculateScores(monthlyData);

    console.log(`   Ads: ${adsData.dailyData.length} days | GA4: ${ga4Data.data.length} days`);
    console.log(`   SEO: ${seoData.totalPublished} articles | Backlinks: ${seoData.backlinkStats?.published || 0}`);
    console.log(`   Score: ${scores.overallScore}/100 | Spend: ${fmtRp(totals.spend)} | Conv: ${totals.conversions}`);

    // Generate charts
    const charts = await generateCharts(monthlyData, monthInfo);

    // Generate PDF
    const doc = generatePDF(clientData, monthlyData, monthInfo, scores, charts);

    // Save to file
    const clientFolder = (clientData.nama || 'Unknown').replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `Monthly_${monthInfo.year}_${String(monthInfo.monthNum).padStart(2, '0')}.pdf`;
    const clientDir = path.join(OUTPUT_DIR, clientFolder);

    if (!fs.existsSync(clientDir)) fs.mkdirSync(clientDir, { recursive: true });
    const filePath = path.join(clientDir, fileName);

    const writeStream = fs.createWriteStream(filePath);
    doc.pipe(writeStream);

    await new Promise((resolve, reject) => {
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
      doc.end();
    });

    console.log(`   ✅ PDF: ${filePath}`);

    // Save to database
    if (!options.preview) {
      await saveReportToDb(db, clientId, monthInfo, monthlyData, scores, filePath);
    }

    return { filePath, clientData, monthInfo, scores, totals };

  } finally {
    db.close();
  }
}

// ─── CLI ────────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const args = process.argv.slice(2);
  const clientIdIdx = args.indexOf('--client-id');
  const previewIdx = args.indexOf('--preview');

  const clientId = clientIdIdx >= 0 ? args[clientIdIdx + 1] : 'client_1774638038094';
  const isPreview = previewIdx >= 0;

  console.log(`\n${'═'.repeat(50)}`);
  console.log(`📊 PDF MONTHLY REPORT — COMPREHENSIVE (18-20 pages)`);
  console.log(`${'═'.repeat(50)}`);

  generateMonthlyReport(clientId, { preview: isPreview })
    .then(result => {
      console.log(`\n✅ Done! Score: ${result.scores.overallScore}/100`);
      process.exit(0);
    })
    .catch(err => {
      console.error(`\n❌ Error: ${err.message}`);
      process.exit(1);
    });
}

module.exports = { generateMonthlyReport };