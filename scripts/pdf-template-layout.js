/**
 * pdf-template-layout.js
 * Shared layout helpers for PDF generation
 * Beriklan Agency OS
 */

'use strict';

// Brand colors
const COLORS = {
  primary: '#059669',      // emerald
  secondary: '#0891B2',    // teal
  accent: '#F59E0B',       // amber
  danger: '#EF4444',       // red
  success: '#10B981',      // emerald light
  warning: '#F59E0B',      // amber
  neutral: '#64748B',       // slate
  light: '#F1F5F9',        // slate-100
  lighter: '#F8FAFC',      // background
  dark: '#1E293B',          // slate-800
  white: '#FFFFFF',
  muted: '#94A3B8',         // slate-400
  border: '#E2E8F0',        // slate-200
};

// Common measurements
const A4 = {
  width: 595.28,
  height: 841.89,
};

const MARGINS = {
  top: 50,
  bottom: 50,
  left: 50,
  right: 50,
  contentWidth: 495.28, // A4 width - left - right margins
};

const FONTS = {
  heading: 'Helvetica-Bold',
  body: 'Helvetica',
  size: {
    h1: 18,
    h2: 14,
    h3: 11,
    body: 10,
    small: 9,
    caption: 8,
  },
};

// Helper: Draw section header
function drawSectionHeader(doc, title, y) {
  doc.fontSize(FONTS.size.h1).font(FONTS.heading).text(title, MARGINS.left, y);
  doc.moveTo(MARGINS.left, doc.y + 2).lineTo(MARGINS.left + MARGINS.contentWidth, doc.y + 2).stroke();
  return doc.y + 10;
}

// Helper: Draw subsection header
function drawSubsectionHeader(doc, title, y) {
  doc.fontSize(FONTS.size.h3).font(FONTS.heading).fillColor(COLORS.primary).text(title, MARGINS.left, y);
  doc.fillColor(COLORS.dark);
  return doc.y + 5;
}

// Helper: Draw KPI table with styling
function drawKPITable(doc, headers, rows, startY, options = {}) {
  const colWidths = options.colWidths || [150, 100, 100, 100];
  const rowHeight = options.rowHeight || 18;
  let y = startY;
  
  // Header row
  doc.fontSize(FONTS.size.small).font(FONTS.heading).fillColor(COLORS.white);
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, rowHeight).fill(COLORS.primary);
  
  let x = MARGINS.left + 5;
  headers.forEach((header, i) => {
    doc.text(header, x, y + 5, { width: colWidths[i] - 10 });
    x += colWidths[i];
  });
  
  y += rowHeight;
  doc.fillColor(COLORS.dark);
  
  // Data rows with alternating colors
  rows.forEach((row, rowIndex) => {
    const isAlt = rowIndex % 2 === 1;
    
    if (isAlt) {
      doc.fillColor(COLORS.light);
      doc.rect(MARGINS.left, y, MARGINS.contentWidth, rowHeight).fill();
    }
    doc.fillColor(COLORS.dark);
    
    x = MARGINS.left + 5;
    row.forEach((cell, i) => {
      const align = i > 0 ? 'right' : 'left';
      const value = cell.value !== undefined ? cell.value : cell;
      const color = cell.color || COLORS.dark;
      
      doc.fontSize(FONTS.size.small).font(i === 0 ? FONTS.heading : FONTS.body)
         .fillColor(color)
         .text(String(value), x, y + 5, { width: colWidths[i] - 10, align });
      doc.fillColor(COLORS.dark);
      x += colWidths[i];
    });
    
    y += rowHeight;
  });
  
  // Border around table
  doc.rect(MARGINS.left, startY, MARGINS.contentWidth, rowHeight + (rows.length * rowHeight)).stroke();
  
  return y + 10;
}

// Helper: Draw metric card
function drawMetricCard(doc, label, value, change, y, x, width = 110) {
  const height = 45;
  
  // Background
  doc.fillColor(COLORS.lighter);
  doc.rect(x, y, width, height).fill();
  doc.strokeColor(COLORS.border);
  doc.rect(x, y, width, height).stroke();
  
  // Label
  doc.fontSize(FONTS.size.caption).font(FONTS.body).fillColor(COLORS.neutral)
     .text(label, x + 8, y + 8, { width: width - 16 });
  
  // Value
  doc.fontSize(FONTS.size.h3).font(FONTS.heading).fillColor(COLORS.dark)
     .text(value, x + 8, y + 22, { width: width - 16 });
  
  // Change indicator
  if (change !== undefined) {
    const changeColor = change >= 0 ? COLORS.success : COLORS.danger;
    const changeText = (change >= 0 ? '+' : '') + change.toFixed(0) + '%';
    doc.fontSize(FONTS.size.caption).font(FONTS.body).fillColor(changeColor)
       .text(changeText, x + 8, y + 35, { width: width - 16 });
  }
  
  return y + height + 10;
}

// Helper: Draw horizontal score bar
function drawScoreBar(doc, label, value, y, options = {}) {
  const barWidth = options.barWidth || 200;
  const barHeight = options.barHeight || 12;
  const maxValue = options.maxValue || 100;
  const labelWidth = options.labelWidth || 180;
  
  // Label
  doc.fontSize(FONTS.size.body).font(FONTS.body).fillColor(COLORS.dark)
     .text(label, MARGINS.left, y + 2, { width: labelWidth });
  
  // Bar background
  const barX = MARGINS.left + labelWidth + 10;
  doc.fillColor(COLORS.light);
  doc.rect(barX, y, barWidth, barHeight).fill();
  
  // Bar fill
  const fillWidth = (value / maxValue) * barWidth;
  const fillColor = value >= 80 ? COLORS.success : value >= 60 ? COLORS.warning : COLORS.danger;
  doc.fillColor(fillColor);
  doc.rect(barX, y, fillWidth, barHeight).fill();
  
  // Value
  doc.fillColor(COLORS.dark).font(FONTS.body).fontSize(FONTS.size.small)
     .text(Math.round(value) + '%', barX + barWidth + 10, y + 2);
  
  return y + barHeight + 8;
}

// Helper: Draw info box
function drawInfoBox(doc, text, y, options = {}) {
  const padding = options.padding || 15;
  const icon = options.icon || '💡';
  const estimatedLines = Math.ceil(text.length / 80) + 2;
  const boxHeight = estimatedLines * 14 + padding * 2;
  
  // Background
  doc.fillColor(COLORS.light);
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, boxHeight).fill();
  doc.strokeColor(COLORS.border);
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, boxHeight).stroke();
  
  // Icon
  doc.fontSize(FONTS.size.body).font(FONTS.body).fillColor(COLORS.primary)
     .text(icon, MARGINS.left + 8, y + 8);
  
  // Text
  doc.fillColor(COLORS.dark).font(FONTS.body)
     .text(text, MARGINS.left + padding + 20, y + 8, {
       width: MARGINS.contentWidth - (padding * 2) - 25,
       lineGap: 2,
     });
  
  return y + boxHeight + 10;
}

// Helper: Draw attention box
function drawAttentionBox(doc, text, y, options = {}) {
  const padding = 15;
  
  doc.fillColor('#FEF3C7'); // light amber
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, 60).fill();
  doc.strokeColor(COLORS.warning);
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, 60).stroke();
  
  doc.fontSize(FONTS.size.body).font(FONTS.heading).fillColor(COLORS.warning)
     .text('⚠️ PERLU PERHATIAN', MARGINS.left + 15, y + 10);
  
  doc.fontSize(FONTS.size.body).font(FONTS.body).fillColor(COLORS.dark)
     .text(text, MARGINS.left + 15, y + 28, { width: MARGINS.contentWidth - 30 });
  
  return y + 70;
}

// Helper: Draw winning box
function drawWinBox(doc, title, description, y) {
  const padding = 15;
  
  doc.fillColor('#D1FAE5'); // light green
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, 65).fill();
  doc.strokeColor(COLORS.success);
  doc.rect(MARGINS.left, y, MARGINS.contentWidth, 65).stroke();
  
  doc.fontSize(FONTS.size.body).font(FONTS.heading).fillColor(COLORS.success)
     .text('✅ ' + title, MARGINS.left + 15, y + 10);
  
  doc.fontSize(FONTS.size.body).font(FONTS.body).fillColor(COLORS.dark)
     .text(description, MARGINS.left + 15, y + 28, { width: MARGINS.contentWidth - 30 });
  
  return y + 75;
}

// Helper: Draw funnel visualization
function drawFunnel(doc, stages, values, y) {
  const maxWidth = MARGINS.contentWidth - 100;
  const stageWidth = maxWidth / stages.length;
  const maxValue = Math.max(...values);
  const maxHeight = 120;
  
  stages.forEach((stage, i) => {
    const barWidth = (values[i] / maxValue) * stageWidth;
    const barHeight = maxHeight - (i * 15);
    const x = MARGINS.left + 50 + (i * stageWidth);
    const barY = y + (i * 20);
    
    // Bar
    const fillColor = i === 0 ? COLORS.secondary : 
                      i === stages.length - 1 ? COLORS.success : COLORS.primary;
    doc.fillColor(fillColor).rect(x, barY, barWidth, 15).fill();
    
    // Value
    doc.fillColor(COLORS.dark).fontSize(FONTS.size.caption).font(FONTS.body)
       .text(values[i].toLocaleString(), x + barWidth + 5, barY + 3);
    
    // Label
    doc.fontSize(FONTS.size.caption).font(FONTS.body).fillColor(COLORS.neutral)
       .text(stage, x, barY + 18, { width: stageWidth });
    
    // Percentage
    const pct = ((values[i] / values[0]) * 100).toFixed(1) + '%';
    doc.fillColor(COLORS.muted).fontSize(FONTS.size.caption)
       .text(pct, x + barWidth / 2 - 15, barY - 12);
  });
  
  return y + maxHeight + 60;
}

// Helper: Draw chart placeholder (will be replaced with actual chart image)
function drawChartPlaceholder(doc, chartType, y, width = 450, height = 200) {
  const x = MARGINS.left + (MARGINS.contentWidth - width) / 2;
  
  doc.fillColor(COLORS.light);
  doc.rect(x, y, width, height).fill();
  doc.strokeColor(COLORS.border);
  doc.rect(x, y, width, height).stroke();
  
  doc.fillColor(COLORS.neutral).fontSize(FONTS.size.body).font(FONTS.body)
     .text(`[Chart: ${chartType}]`, x + width / 2 - 30, y + height / 2 - 5);
  
  return y + height + 10;
}

// Helper: Draw legend
function drawLegend(doc, items, y) {
  let x = MARGINS.left;
  
  items.forEach(item => {
    const textWidth = item.label.length * 6 + 20;
    
    // Color box
    doc.fillColor(item.color).rect(x, y, 10, 10).fill();
    
    // Label
    doc.fillColor(COLORS.dark).fontSize(FONTS.size.small).font(FONTS.body)
       .text(item.label, x + 15, y + 1, { width: textWidth });
    
    x += textWidth + 15;
  });
  
  return y + 20;
}

// Helper: Draw pagination
function drawPagination(doc, pageNum, totalPages) {
  const y = A4.height - MARGINS.bottom + 20;
  
  doc.fontSize(FONTS.size.caption).font(FONTS.body).fillColor(COLORS.muted)
     .text(`Halaman ${pageNum} dari ${totalPages}`, MARGINS.left, y);
  
  doc.text('Beriklan Agency | info@beriklan.co.id', MARGINS.left + MARGINS.contentWidth - 150, y);
}

// Helper: Check if need new page
function checkNewPage(doc, neededSpace = 100) {
  if (doc.y + neededSpace > A4.height - MARGINS.bottom) {
    doc.addPage();
    return true;
  }
  return false;
}

// Helper: Add page if needed
function ensureSpace(doc, space) {
  while (doc.y + space > A4.height - MARGINS.bottom) {
    doc.addPage();
  }
}

// Bahasa Bisnis translations
const BAHASA_BISNIS = {
  ctr: (value) => `Dari 100 orang yang lihat iklan, ${Math.round(value)} orang tertarik dan klik`,
  cvr: (value) => `Dari 100 orang yang klik, ${Math.round(value)} orang mengambil tindakan`,
  cpa: (value) => `Biaya untuk dapat 1 customer: Rp${Math.round(value).toLocaleString('id-ID')}`,
  roas: (value) => `Setiap Rp100,000 yang dihabiskan, bisnis Anda dapat Rp${Math.round(value * 100).toLocaleString('id-ID')} penjualan`,
  bounce: (value) => `${Math.round(value)} dari 100 pengunjung langsung keluar tanpa lihat halaman lain`,
  qs: (value) => `Kualitas iklan Anda ${value} dari 10 — ${value >= 7 ? 'sudah bagus, bisa lebih baik' : 'perlu ditingkatkan'}`,
  cpc: (value) => `Biaya setiap kali orang klik iklan: Rp${Math.round(value).toLocaleString('id-ID')}`,
  impressions: (value) => `Iklan Anda dilihat ${value.toLocaleString('id-ID')} kali oleh orang`,
  spend: (value) => `Budget yang dihabiskan minggu ini: Rp${value.toLocaleString('id-ID')}`,
  conversions: (value) => `${value} orang mengambil tindakan (hubungi, pesan, dll)`,
  clicks: (value) => `${value} orang mengklik iklan Anda`,
  users: (value) => `${value} orang mengunjungi website`,
  sessions: (value) => `${value} kali sesi浏览 halaman website`,
};

function formatRp(num) {
  if (!num || isNaN(num)) return 'Rp 0';
  if (num >= 1000000) return 'Rp ' + (num / 1000000).toFixed(1) + ' jt';
  if (num >= 1000) return 'Rp ' + (num / 1000).toFixed(0) + ' rb';
  return 'Rp ' + Math.round(num).toLocaleString('id-ID');
}

function formatNumber(num) {
  if (!num || isNaN(num)) return '0';
  return Math.round(num).toLocaleString('id-ID');
}

function formatPercent(num) {
  if (!num || isNaN(num)) return '0%';
  return num.toFixed(1) + '%';
}

function getChangeColor(change) {
  if (change > 0) return COLORS.success;
  if (change < 0) return COLORS.danger;
  return COLORS.neutral;
}

function getStatusEmoji(value, target, isLowerBetter = false) {
  if (isLowerBetter) {
    if (value <= target * 0.8) return '✅';
    if (value <= target * 1.2) return '⚠️';
    return '🔴';
  } else {
    if (value >= target * 1.2) return '✅';
    if (value >= target * 0.8) return '⚠️';
    return '🔴';
  }
}

module.exports = {
  COLORS,
  A4,
  MARGINS,
  FONTS,
  drawSectionHeader,
  drawSubsectionHeader,
  drawKPITable,
  drawMetricCard,
  drawScoreBar,
  drawInfoBox,
  drawAttentionBox,
  drawWinBox,
  drawFunnel,
  drawChartPlaceholder,
  drawLegend,
  drawPagination,
  checkNewPage,
  ensureSpace,
  BAHASA_BISNIS,
  formatRp,
  formatNumber,
  formatPercent,
  getChangeColor,
  getStatusEmoji,
};
