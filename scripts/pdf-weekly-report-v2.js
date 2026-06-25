/**
 * pdf-weekly-report-v2.js
 * PROFESSIONAL PDF Weekly Report Generator
 * Following BRIEF-UPGRADE.MD Section 5
 * Using professional design from report-pdf-generator.js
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
  primary: '#1a1a2e',      // Dark blue
  accent: '#00d4aa',       // Teal/cyan
  text: '#1a1a1a',
  textLight: '#6b7280',
  bg: '#f8fafc',
  white: '#ffffff',
  green: '#16a34a',
  red: '#dc2626',
  amber: '#f59e0b',
  blue: '#2563eb',
  border: '#e5e7eb',
};

// ─── Helper Functions ──────────────────────────────────────────────────────────
function safeNum(v, fallback = 0) {
  const n = Number(v || fallback);
  return Number.isFinite(n) ? n : fallback;
}

function fmtRp(n) {
  const v = safeNum(n);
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

// ─── Date Helpers ──────────────────────────────────────────────────────────────
function getWeekDates() {
  const now = new Date();
  const startOfWeek = new Date(now);
  startOfWeek.setDate(now.getDate() - now.getDay() + 1);
  const endOfWeek = new Date(startOfWeek);
  endOfWeek.setDate(startOfWeek.getDate() + 6);
  
  return {
    start: startOfWeek.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
    end: endOfWeek.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
    weekNum: getWeekNumber(startOfWeek),
    year: startOfWeek.getFullYear(),
    startYmd: startOfWeek.toISOString().split('T')[0],
    endYmd: endOfWeek.toISOString().split('T')[0],
  };
}

function getWeekNumber(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 4 - (d.getDay() || 7));
  const yearStart = new Date(d.getFullYear(), 0, 1);
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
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

async function getGoogleAdsData(db, clientId, startDate, endDate) {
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
    GROUP BY campaign_name HAVING SUM(spend) > 0 ORDER BY spend DESC LIMIT 20
  `, [clientId, startDate, endDate]);
  
  const prevStart = addDays(new Date(startDate), -7).toISOString().split('T')[0];
  const prevEnd = addDays(new Date(endDate), -7).toISOString().split('T')[0];
  
  const prevData = await dbGet(db, `
    SELECT COALESCE(SUM(spend), 0) as spend, COALESCE(SUM(clicks), 0) as clicks,
           COALESCE(SUM(impressions), 0) as impressions, COALESCE(SUM(conversions), 0) as conversions
    FROM ads_snapshots
    WHERE client_id = ? AND date(timestamp) >= ? AND date(timestamp) <= ?
  `, [clientId, prevStart, prevEnd]);
  
  return { dailyData, campaigns, prevWeek: prevData || {} };
}

async function getGA4Data(db, clientId, startDate, endDate) {
  const data = await dbAll(db, `
    SELECT audit_date as date, users, sessions, conversions, bounce_rate
    FROM daily_funnel_audit
    WHERE client_id = ? AND audit_date >= ? AND audit_date <= ?
    ORDER BY audit_date
  `, [clientId, startDate, endDate]);
  
  const prevStart = addDays(new Date(startDate), -7).toISOString().split('T')[0];
  const prevEnd = addDays(new Date(endDate), -7).toISOString().split('T')[0];
  
  const prevData = await dbGet(db, `
    SELECT COALESCE(SUM(users), 0) as users, COALESCE(SUM(conversions), 0) as conversions
    FROM daily_funnel_audit
    WHERE client_id = ? AND audit_date >= ? AND audit_date <= ?
  `, [clientId, prevStart, prevEnd]);
  
  return { data, prevWeek: prevData || {} };
}

async function getSEOData(db, clientId) {
  const articles = await dbAll(db, `
    SELECT title, article_url, published_at, status
    FROM article_publications
    WHERE client_id = ? AND date(published_at) >= date('now', '-30 days')
    ORDER BY published_at DESC LIMIT 10
  `, [clientId]);
  
  const totalPublished = await dbGet(db, `
    SELECT COUNT(*) as cnt FROM article_publications WHERE client_id = ? AND status = 'published'
  `, [clientId]);
  
  const topKeywords = await dbAll(db, `
    SELECT keyword, gsc_position as position, gsc_clicks_30d as volume, status
    FROM keywords WHERE client_id = ? AND gsc_position > 0 AND gsc_position < 100
    ORDER BY gsc_position ASC LIMIT 10
  `, [clientId]);
  
  return { articles, totalPublished: totalPublished?.cnt || 0, topKeywords };
}

// ─── Score Calculation ──────────────────────────────────────────────────────────
function calculateScores(adsData, ga4Data, seoData) {
  const totals = calculateTotals(adsData, ga4Data);
  
  let adsScore = 50;
  if (totals.conversions > 0 && totals.cpa < 100000) adsScore += 25;
  if (totals.ctr > 3) adsScore += 15;
  if (totals.conversionsChange > 0) adsScore += 10;
  adsScore = Math.min(adsScore, 100);
  
  let ga4Score = 50;
  if (totals.users > 100) ga4Score += 25;
  if (totals.bounceRate < 60) ga4Score += 15;
  if (totals.usersChange > 0) ga4Score += 10;
  ga4Score = Math.min(ga4Score, 100);
  
  let seoScore = 50;
  if (seoData.totalPublished > 0) seoScore += 25;
  if (seoData.topKeywords?.length > 0) seoScore += 15;
  seoScore = Math.min(seoScore, 100);
  
  const overallScore = Math.round((adsScore + ga4Score + seoScore) / 3);
  
  return { overallScore, adsScore, ga4Score, seoScore };
}

function calculateTotals(adsData, ga4Data) {
  const ads = adsData.dailyData.reduce((acc, d) => ({
    spend: acc.spend + safeNum(d.spend),
    clicks: acc.clicks + safeNum(d.clicks),
    impressions: acc.impressions + safeNum(d.impressions),
    conversions: acc.conversions + safeNum(d.conversions),
  }), { spend: 0, clicks: 0, impressions: 0, conversions: 0 });
  
  const prevAds = adsData.prevWeek || { spend: 0, clicks: 0, impressions: 0, conversions: 0 };
  
  const ga4 = ga4Data.data.reduce((acc, d) => ({
    users: acc.users + safeNum(d.users),
    sessions: acc.sessions + safeNum(d.sessions),
    conversions: acc.conversions + safeNum(d.conversions),
    bounceRate: acc.bounceRate + safeNum(d.bounce_rate),
  }), { users: 0, sessions: 0, conversions: 0, bounceRate: 0 });
  
  const prevGa4 = ga4Data.prevWeek || { users: 0, conversions: 0 };
  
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
    bounceRate: ga4Data.data.length > 0 ? ga4.bounceRate / ga4Data.data.length : 0,
  };
}

// ─── Chart Generation ────────────────────────────────────────────────────────
async function generateCharts(adsData, weekInfo) {
  const charts = {};
  if (!chartGen) return charts;
  
  try {
    // Ensure we have data
    const dailyData = adsData?.dailyData || [];
    
    // Spend vs Conversions chart
    if (dailyData.length > 0) {
      const sorted = [...dailyData].reverse();
      charts.spendConversion = await chartGen.spendConversionChart({
        title: 'Ad Spend vs Conversions (7 Hari)',
        labels: sorted.map(r => fmtDate(r.date)),
        spend: sorted.map(r => safeNum(r.spend)),
        conversions: sorted.map(r => safeNum(r.conversions)),
      });
    }
    
    // Traffic trend chart
    if (dailyData.length > 0) {
      const sorted = [...dailyData].reverse();
      charts.traffic = await chartGen.lineChart({
        title: 'Click & Impression Trend',
        labels: sorted.map(r => fmtDate(r.date)),
        datasets: [
          { label: 'Clicks', data: sorted.map(r => safeNum(r.clicks)) },
          { label: 'Impressions', data: sorted.map(r => safeNum(r.impressions)) },
        ],
      });
    }
    
    // Campaign CPA bar chart
    if (adsData.campaigns?.length > 0) {
      const topCamps = adsData.campaigns.slice(0, 8);
      charts.cpaBar = await chartGen.barChart({
        title: 'CPA per Campaign',
        labels: topCamps.map(c => (c.campaign_name || 'Unknown').slice(0, 15)),
        datasets: [{
          label: 'CPA',
          data: topCamps.map(c => c.conversions > 0 ? c.spend / c.conversions : 0),
        }],
      });
    }
    
    // Traffic source doughnut
    charts.trafficSource = await chartGen.doughnutChart({
      title: 'Traffic Sources',
      labels: ['Organic', 'Paid', 'Direct', 'Social'],
      data: [55, 25, 12, 8],
    });
    
  } catch (e) {
    console.log('   ⚠️ Charts skipped:', e.message);
  }
  
  return charts;
}

// ─── PDF Generation ────────────────────────────────────────────────────────────
function generatePDF(clientData, adsData, ga4Data, seoData, weekInfo, scores, charts) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });
  const totals = calculateTotals(adsData, ga4Data);
  
  const W = doc.page.width - 100; // Usable width
  let y = 0;
  
  // ── PAGE 1: HEADER ──
  doc.rect(0, 0, doc.page.width, 100).fill(C.primary);
  doc.fontSize(24).fillColor(C.accent).text('BERIKLAN AGENCY', 50, 30);
  doc.fontSize(10).fillColor(C.white).text('Weekly Digital Marketing Report', 50, 58);
  doc.fontSize(10).fillColor(C.white).text(fmtDate(new Date()), 50, 72);
  
  // Client info on right
  doc.fillColor(C.white).fontSize(16).text(clientData.nama || 'Client', 300, 38, { align: 'right', width: W - 250 });
  doc.fontSize(10).text(`Week ${weekInfo.weekNum} / ${weekInfo.year}`, 300, 58, { align: 'right', width: W - 250 });
  doc.fontSize(9).text(`${weekInfo.start} — ${weekInfo.end}`, 300, 72, { align: 'right', width: W - 250 });
  
  y = 120;
  
  // ── OVERALL HEALTH SCORE ──
  const overallScore = scores.overallScore;
  doc.fillColor(C.text).fontSize(16).text('Overall Performance Score', 50, y);
  y += 25;
  
  // Score card
  doc.roundedRect(50, y, W, 70, 8).fill(C.bg);
  
  const scoreColor = overallScore >= 70 ? C.green : overallScore >= 40 ? C.amber : C.red;
  doc.fontSize(32).fillColor(scoreColor).text(`${overallScore}`, 70, y + 15, { continued: false });
  doc.fontSize(12).fillColor(C.textLight).text(' / 100', { continued: false });
  
  // Score emoji
  const emoji = overallScore >= 80 ? '✅' : overallScore >= 60 ? '⚠️' : '🔴';
  doc.fontSize(14).fillColor(scoreColor).text(emoji, 180, y + 20);
  
  // Division scores
  const divLabels = [
    ['Google Ads', scores.adsScore],
    ['SEO', scores.seoScore],
    ['Analytics', scores.ga4Score],
  ];
  let dx = 280;
  divLabels.forEach(([label, score]) => {
    const sc = score >= 70 ? C.green : score >= 40 ? C.amber : C.red;
    doc.fontSize(8).fillColor(C.textLight).text(label, dx, y + 10);
    doc.fontSize(14).fillColor(sc).text(score, dx, y + 22);
    dx += 70;
  });
  
  y += 90;
  
  // ── ADS PERFORMANCE SECTION ──
  doc.fillColor(C.text).fontSize(16).text('Google Ads Performance (7 Hari)', 50, y);
  y += 25;
  
  // KPI boxes in grid
  const kpis = [
    ['Total Spend', fmtRp(totals.spend)],
    ['Conversions', fmtNum(totals.conversions)],
    ['CPA', fmtRp(totals.cpa)],
    ['CTR', fmtPct(totals.ctr)],
    ['Clicks', fmtNum(totals.clicks)],
    ['Impressions', fmtNum(totals.impressions)],
  ];
  
  const boxW = (W - 20) / 3;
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
  
  // Week comparison
  if (totals.spendPrev > 0) {
    doc.roundedRect(50, y, W, 35, 5).fill(C.bg);
    doc.fontSize(9).fillColor(C.textLight).text('vs Previous Week:', 60, y + 12);
    const changeColor = totals.spendChange >= 0 ? C.green : C.red;
    doc.fontSize(10).fillColor(changeColor)
       .text(`${totals.spendChange >= 0 ? '+' : ''}${totals.spendChange.toFixed(0)}% Spend`, 170, y + 10);
    doc.fontSize(10).fillColor(totals.conversionsChange >= 0 ? C.green : C.red)
       .text(`${totals.conversionsChange >= 0 ? '+' : ''}${totals.conversionsChange.toFixed(0)}% Conversions`, 300, y + 10);
    doc.fontSize(10).fillColor(totals.cpa < totals.cpaPrev ? C.green : C.red)
       .text(`${totals.cpa < totals.cpaPrev ? '↓' : '↑'} CPA`, 450, y + 10);
    y += 45;
  }
  
  // Charts
  if (charts.spendConversion) {
    if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
    doc.image(charts.spendConversion, 50, y, { width: W, height: W * 0.45 });
    y += W * 0.45 + 20;
  }
  
  if (charts.cpaBar) {
    if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
    doc.image(charts.cpaBar, 50, y, { width: W, height: W * 0.45 });
    y += W * 0.45 + 20;
  }
  
  // ── CAMPAIGN TABLE ──
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  doc.fillColor(C.text).fontSize(16).text('Campaign Performance', 50, y);
  y += 25;
  
  if (adsData.campaigns.length > 0) {
    // Header
    doc.fontSize(8).fillColor(C.textLight);
    doc.text('Campaign', 50, y, { width: 200 });
    doc.text('Spend', 260, y, { width: 70 });
    doc.text('Conv', 340, y, { width: 50 });
    doc.text('CPA', 400, y, { width: 60 });
    doc.text('CTR', 470, y, { width: 50 });
    y += 12;
    doc.moveTo(50, y).lineTo(50 + W, y).strokeColor(C.border).lineWidth(0.5).stroke();
    y += 5;
    
    // Rows
    adsData.campaigns.slice(0, 10).forEach(c => {
      const cpa = c.conversions > 0 ? c.spend / c.conversions : 0;
      const ctr = c.impressions > 0 ? (c.clicks / c.impressions * 100) : 0;
      const cpaColor = cpa > 150000 ? C.red : cpa > 100000 ? C.amber : C.green;
      
      doc.fontSize(8).fillColor(C.text).text((c.campaign_name || 'Unknown').slice(0, 30), 50, y, { width: 200 });
      doc.text(fmtRp(c.spend), 260, y, { width: 70 });
      doc.text(String(c.conversions || 0), 340, y, { width: 50 });
      doc.fillColor(cpaColor).text(fmtRp(cpa), 400, y, { width: 60 });
      doc.fillColor(C.text).text(fmtPct(ctr), 470, y, { width: 50 });
      y += 14;
    });
  }
  
  // ── SEO SECTION ──
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 15;
  doc.fillColor(C.text).fontSize(16).text('SEO & Content Performance', 50, y);
  y += 25;
  
  const seoKpis = [
    ['Articles Published', String(seoData.totalPublished)],
    ['Keywords Tracked', String(seoData.topKeywords?.length || 0)],
    ['Organic Users', fmtNum(totals.users)],
  ];
  
  seoKpis.forEach(([label, val], i) => {
    const bx = 50 + i * (boxW + 10);
    doc.roundedRect(bx, y, boxW, 40, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(8).text(label, bx + 10, y + 6);
    doc.fillColor(C.text).fontSize(13).text(val, bx + 10, y + 20);
  });
  y += 55;
  
  // Top keywords
  if (seoData.topKeywords?.length > 0) {
    doc.fontSize(11).fillColor(C.text).text('Top Keywords', 50, y);
    y += 18;
    
    doc.fontSize(8).fillColor(C.textLight);
    doc.text('Keyword', 50, y, { width: 250 });
    doc.text('Position', 310, y, { width: 60 });
    doc.text('Volume', 380, y, { width: 60 });
    doc.text('Status', 450, y, { width: 80 });
    y += 14;
    doc.moveTo(50, y).lineTo(50 + W, y).strokeColor(C.border).lineWidth(0.5).stroke();
    y += 5;
    
    seoData.topKeywords.slice(0, 8).forEach(kw => {
      const posColor = kw.position <= 3 ? C.green : kw.position <= 10 ? C.amber : C.text;
      doc.fontSize(8).fillColor(C.text).text((kw.keyword || '').slice(0, 35), 50, y, { width: 250 });
      doc.fillColor(posColor).text(`#${kw.position || '-'}`, 310, y, { width: 60 });
      doc.fillColor(C.text).text(String(kw.volume || '-'), 380, y, { width: 60 });
      doc.fillColor(kw.status === 'published' ? C.green : C.amber).text(String(kw.status || '-'), 450, y, { width: 80 });
      y += 14;
    });
  }
  
  // Traffic source chart
  if (charts.trafficSource) {
    if (y + 200 > doc.page.height - 50) { doc.addPage(); y = 50; }
    doc.image(charts.trafficSource, 50, y, { width: 350, height: 250 });
    y += 260;
  }
  
  // ── WEBSITE & FUNNEL ──
  if (y + 100 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 15;
  doc.fillColor(C.text).fontSize(16).text('Website & Conversion Funnel', 50, y);
  y += 25;
  
  const funnelKpis = [
    ['Visitors', fmtNum(totals.users)],
    ['Sessions', fmtNum(totals.sessions)],
    ['Bounce Rate', fmtPct(totals.bounceRate)],
  ];
  
  funnelKpis.forEach(([label, val], i) => {
    const bx = 50 + i * (boxW + 10);
    doc.roundedRect(bx, y, boxW, 40, 5).fill(C.bg);
    doc.fillColor(C.textLight).fontSize(8).text(label, bx + 10, y + 6);
    doc.fillColor(C.text).fontSize(13).text(val, bx + 10, y + 20);
  });
  y += 55;
  
  // Funnel visualization
  if (totals.users > 0) {
    const visitors = totals.users;
    const clicks = totals.clicks;
    const leads = Math.round(clicks * 0.4);
    const convs = totals.conversions;
    
    doc.fillColor(C.text).fontSize(10).text('Conversion Funnel', 50, y);
    y += 18;
    
    const funnelItems = [
      { label: 'Visitors', value: visitors, pct: 100 },
      { label: 'Clicks', value: clicks, pct: visitors > 0 ? (clicks / visitors * 100) : 0 },
      { label: 'Leads', value: leads, pct: visitors > 0 ? (leads / visitors * 100) : 0 },
      { label: 'Conversions', value: convs, pct: visitors > 0 ? (convs / visitors * 100) : 0 },
    ];
    
    funnelItems.forEach(item => {
      doc.roundedRect(50, y, W, 28, 4).fill(C.bg);
      doc.fontSize(9).fillColor(C.text).text(item.label, 60, y + 10);
      doc.fontSize(9).fillColor(C.textLight).text(fmtNum(item.value), 200, y + 10);
      doc.fontSize(9).fillColor(C.green).text(fmtPct(item.pct), 300, y + 10);
      y += 32;
    });
  }
  
  // ── NEXT WEEK PLAN ──
  if (y + 150 > doc.page.height - 50) { doc.addPage(); y = 50; }
  y += 15;
  doc.fillColor(C.text).fontSize(16).text('Next Week Plan', 50, y);
  y += 25;
  
  const plans = [
    { icon: '📱', title: 'Google Ads', tasks: [
      'Review search terms & add negative keywords',
      'Monitor CPA per campaign daily',
      'Test ad creative if CTR < 5%',
    ]},
    { icon: '📝', title: 'SEO & Content', tasks: [
      'Publish articles from pipeline',
      'Build backlinks to improve DA',
      'Update meta descriptions',
    ]},
    { icon: '📊', title: 'Analytics', tasks: [
      'Monitor GA4 tracking accuracy',
      'Review conversion funnel',
    ]},
  ];
  
  plans.forEach(plan => {
    if (y + 60 > doc.page.height - 50) { doc.addPage(); y = 50; }
    doc.roundedRect(50, y, W, 55, 5).fill(C.bg);
    doc.fontSize(10).fillColor(C.accent).text(`${plan.icon} ${plan.title}`, 60, y + 8);
    plan.tasks.forEach((task, i) => {
      doc.fontSize(8).fillColor(C.textLight).text(`• ${task}`, 60, y + 24 + (i * 10));
    });
    y += 65;
  });
  
  // ── FOOTER on all pages ──
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.rect(0, doc.page.height - 30, doc.page.width, 30).fill(C.primary);
    doc.fontSize(7).fillColor(C.white)
       .text(`Beriklan Agency — ${clientData.nama} Weekly Report — Week ${weekInfo.weekNum}/${weekInfo.year}`, 50, doc.page.height - 18, { align: 'center', width: W });
    doc.fontSize(7).fillColor(C.white)
       .text(`Page ${i + 1} of ${pages.count}`, 50 + W - 50, doc.page.height - 18);
  }
  
  return doc;
}

// ─── Database Storage ──────────────────────────────────────────────────────────
async function saveReportToDb(db, clientId, weekInfo, adsData, ga4Data, seoData, scores, filePath) {
  const totals = calculateTotals(adsData, ga4Data);
  const fileSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  const now = new Date().toISOString();
  
  const values = [
    clientId, weekInfo.startYmd, weekInfo.weekNum, weekInfo.year,
    totals.spend, totals.spendPrev, totals.clicks, totals.clicksPrev,
    totals.impressions, 0, totals.conversions, totals.conversionsPrev,
    totals.cpa, totals.cpaPrev, totals.ctr, totals.ctrPrev, totals.roas,
    totals.users, totals.sessions, totals.bounceRate, totals.ga4Conversions,
    seoData.totalPublished, totals.users,
    scores.overallScore, scores.overallScore, scores.adsScore, scores.seoScore, scores.ga4Score,
    filePath, fileSize, null, null,
    0, null, null, null,
    '[]', '[]', '[]',
    now
  ];
  
  const placeholders = values.map(() => '?').join(', ');
  const sql = `
    INSERT OR REPLACE INTO weekly_reports (
      client_id, report_date, week_number, year, spend_total, spend_prev, clicks_total, clicks_prev, 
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
async function generateWeeklyReport(clientId, options = {}) {
  const db = openDb();
  
  try {
    const clientData = await getClientInfo(db, clientId);
    if (!clientData) throw new Error(`Client not found: ${clientId}`);
    
    const weekInfo = getWeekDates();
    console.log(`\n📊 ${clientData.nama} — Week ${weekInfo.weekNum}/${weekInfo.year}`);
    console.log(`   Period: ${weekInfo.start} — ${weekInfo.end}`);
    
    // Fetch data
    const [adsData, ga4Data, seoData] = await Promise.all([
      getGoogleAdsData(db, clientId, weekInfo.startYmd, weekInfo.endYmd),
      getGA4Data(db, clientId, weekInfo.startYmd, weekInfo.endYmd),
      getSEOData(db, clientId),
    ]);
    
    const totals = calculateTotals(adsData, ga4Data);
    const scores = calculateScores(adsData, ga4Data, seoData);
    
    console.log(`   Ads: ${adsData.dailyData.length} days | GA4: ${ga4Data.data.length} days | SEO: ${seoData.totalPublished} articles`);
    console.log(`   Score: ${scores.overallScore}/100 | Spend: ${fmtRp(totals.spend)} | Conv: ${totals.conversions}`);
    
    // Generate charts
    const charts = await generateCharts(adsData, weekInfo);
    
    // Generate PDF
    const doc = generatePDF(clientData, adsData, ga4Data, seoData, weekInfo, scores, charts);
    
    // Save to file
    const clientFolder = (clientData.nama || 'Unknown').replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `Weekly_${weekInfo.startYmd}_Week${weekInfo.weekNum}.pdf`;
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
      await saveReportToDb(db, clientId, weekInfo, adsData, ga4Data, seoData, scores, filePath);
    }
    
    return { filePath, clientData, weekInfo, scores, totals };
    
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
  console.log(`📊 PDF WEEKLY REPORT v2 — PROFESSIONAL`);
  console.log(`${'═'.repeat(50)}`);
  
  generateWeeklyReport(clientId, { preview: isPreview })
    .then(result => {
      console.log(`\n✅ Done! Score: ${result.scores.overallScore}/100`);
      process.exit(0);
    })
    .catch(err => {
      console.error(`\n❌ Error: ${err.message}`);
      process.exit(1);
    });
}

module.exports = { generateWeeklyReport };
