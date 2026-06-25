/**
 * pdf-weekly-orchestrator.js
 * Orchestrates PDF Weekly Report generation for ALL active clients
 * 
 * Features:
 * - Auto-detect active clients
 * - Generate PDF for each client
 * - Upload to Google Drive
 * - Send email to client
 * - Store in database for RAG learning
 * 
 * Usage: node scripts/pdf-weekly-orchestrator.js [--dry-run]
 */

'use strict';
require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const { jobStarted, jobCompleted } = require('./middleware/notify');

// Import generators
const { generateWeeklyReport } = require('./pdf-weekly-report-v2.js');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const LOGO_PATH = '/root/.openclaw/workspace/public/Beriklan Logo (2).png';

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

// ─── Get Active Clients ───────────────────────────────────────────────────────
async function getActiveClients(db) {
  const clients = await dbAll(db, `
    SELECT 
      c.client_id, c.nama, c.domain, c.layanan, c.drive_folder_id,
      c.email, c.whatsapp_number, c.contact_name,
      c.pdf_weekly_enabled, c.report_enabled, c.report_channel
    FROM clients c
    WHERE c.status = 'active'
    ORDER BY c.nama
  `);
  
  // Filter clients with pdf_weekly_enabled
  return clients.filter(c => {
    // Check if pdf_weekly is explicitly enabled
    if (c.pdf_weekly_enabled === 1) return true;
    
    // Or if report is enabled and channel is 'wa' or 'email'
    if (c.report_enabled === 1 && ['wa', 'email', 'both'].includes(c.report_channel)) return true;
    
    // Default: include if they have services
    return c.layanan && c.layanan.length > 0;
  }).map(c => {
    if (c.layanan) {
      try {
        c.layanan = JSON.parse(c.layanan);
      } catch (e) {
        c.layanan = [];
      }
    }
    return c;
  });
}

// ─── Google Drive Upload ──────────────────────────────────────────────────────
async function uploadToDrive(filePath, clientData, weekInfo) {
  try {
    const { GoogleDriveClient } = require('./middleware/skill-bridge.js');
    const drive = new GoogleDriveClient();
    
    if (!clientData.drive_folder_id) {
      console.log(`   ⚠️ No drive_folder_id for ${clientData.nama}`);
      return null;
    }
    
    const fileName = `${clientData.nama.replace(/[^a-zA-Z0-9]/g, '_')}_Weekly_${weekInfo.startYmd}.pdf`;
    
    console.log(`   📁 Uploading to Google Drive...`);
    const result = await drive.uploadFile(
      filePath,
      fileName,
      clientData.drive_folder_id,
      'application/pdf'
    );
    
    console.log(`   ✅ Uploaded: ${result.webViewLink || result.name}`);
    return result;
    
  } catch (err) {
    console.log(`   ⚠️ Drive upload failed: ${err.message}`);
    return null;
  }
}

// ─── Email Sending ───────────────────────────────────────────────────────────
async function sendReportEmail(db, clientData, reportData, driveLink) {
  try {
    const { sendEmail } = require('./middleware/mailer.js');
    
    const recipient = clientData.email || clientData.contact_name;
    if (!recipient) {
      console.log(`   ⚠️ No email for ${clientData.nama}`);
      return { status: 'no_email' };
    }
    
    const weekInfo = reportData.weekInfo;
    const scores = reportData.scores;
    const totals = reportData.totals;
    
    // Build email content
    const subject = `${clientData.nama} — Laporan Mingguan Digital Marketing Minggu ke-${weekInfo.weekNum}/${weekInfo.year}`;
    
    const htmlBody = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Laporan Mingguan</title>
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; color: #1E293B; max-width: 600px; margin: 0 auto; padding: 20px; }
    .header { background: linear-gradient(135deg, #059669, #0891B2); color: white; padding: 30px; text-align: center; border-radius: 10px 10px 0 0; }
    .header h1 { margin: 0 0 10px 0; font-size: 24px; }
    .header p { margin: 0; opacity: 0.9; }
    .content { background: #F8FAFC; padding: 30px; border-radius: 0 0 10px 10px; }
    .score { background: white; padding: 20px; border-radius: 8px; text-align: center; margin-bottom: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    .score-number { font-size: 48px; font-weight: bold; color: #059669; }
    .score-label { color: #64748B; font-size: 14px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; margin: 20px 0; }
    .kpi-card { background: white; padding: 15px; border-radius: 8px; text-align: center; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    .kpi-value { font-size: 20px; font-weight: bold; color: #1E293B; }
    .kpi-label { font-size: 12px; color: #64748B; margin-top: 5px; }
    .kpi-change { font-size: 11px; margin-top: 3px; }
    .kpi-change.positive { color: #059669; }
    .kpi-change.negative { color: #EF4444; }
    .section { background: white; padding: 20px; border-radius: 8px; margin: 15px 0; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    .section h2 { color: #059669; margin: 0 0 15px 0; font-size: 16px; border-bottom: 2px solid #059669; padding-bottom: 10px; }
    .section p { margin: 0 0 10px 0; }
    .win-box { background: #D1FAE5; border-left: 4px solid #059669; padding: 15px; margin: 10px 0; border-radius: 0 8px 8px 0; }
    .attention-box { background: #FEF3C7; border-left: 4px solid #F59E0B; padding: 15px; margin: 10px 0; border-radius: 0 8px 8px 0; }
    .footer { text-align: center; padding: 20px; color: #64748B; font-size: 12px; }
    .footer a { color: #059669; text-decoration: none; }
    .btn { display: inline-block; background: #059669; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; margin: 10px 0; }
    .logo { max-width: 120px; margin-bottom: 10px; }
  </style>
</head>
<body>
  <div class="header">
    ${fs.existsSync(LOGO_PATH) ? `<img src="cid:beriklan-logo" class="logo" />` : ''}
    <h1>LAPORAN MINGGUAN</h1>
    <p>Digital Marketing Report — ${clientData.nama}</p>
    <p>Minggu ke-${weekInfo.weekNum} / ${weekInfo.year}</p>
    <p>${weekInfo.start} — ${weekInfo.end}</p>
  </div>
  
  <div class="content">
    <div class="score">
      <div class="score-number">${scores.overallScore}</div>
      <div class="score-label">SKOR PERFORMA KESELURUHAN</div>
      <div style="margin-top: 10px;">
        ${scores.overallScore >= 80 ? '✅ Sangat Baik' : scores.overallScore >= 60 ? '⚠️ Baik' : '🔴 Perlu Perhatian'}
      </div>
    </div>
    
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-value">${formatRp(totals.spend)}</div>
        <div class="kpi-label">Total Budget</div>
        <div class="kpi-change ${totals.spendChange >= 0 ? 'positive' : 'negative'}">
          ${totals.spendChange >= 0 ? '+' : ''}${totals.spendChange.toFixed(0)}% vs minggu lalu
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-value">${totals.conversions}</div>
        <div class="kpi-label">Konversi</div>
        <div class="kpi-change ${totals.conversionsChange >= 0 ? 'positive' : 'negative'}">
          ${totals.conversionsChange >= 0 ? '+' : ''}${totals.conversionsChange.toFixed(0)}% vs minggu lalu
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-value">${formatRp(totals.cpa)}</div>
        <div class="kpi-label">CPA</div>
        <div class="kpi-change ${totals.cpa < totals.cpaPrev ? 'positive' : 'negative'}">
          ${totals.cpa < totals.cpaPrev ? '↓ Lebih Baik' : totals.cpa > totals.cpaPrev ? '↑ Perlu Perhatian' : '—'}
        </div>
      </div>
    </div>
    
    <div class="section">
      <h2>📈 HIGHLIGHT MINGGU INI</h2>
      ${scores.adsScore >= 75 ? `
      <div class="win-box">
        <strong>✅ Performa Google Ads Meningkat</strong>
        <p>CTR ${totals.ctr.toFixed(1)}% dengan ${totals.conversions} konversi. Campaign berjalan efektif.</p>
      </div>
      ` : ''}
      ${scores.seoScore >= 75 ? `
      <div class="win-box">
        <strong>✅ SEO Performs Baik</strong>
        <p>${reportData.seoArticles || 0} artikel dipublish. Organic traffic naik ${totals.usersChange.toFixed(0)}%.</p>
      </div>
      ` : ''}
    </div>
    
    <div class="section">
      <h2>⚠️ YANG PERLU PERHATIAN</h2>
      ${totals.cpa > 150000 ? `
      <div class="attention-box">
        <strong>CPA cukup tinggi di ${formatRp(totals.cpa)}</strong>
        <p>Tim akan review keyword dengan CPA tertinggi dan optimasi untuk efisiensi budget.</p>
      </div>
      ` : ''}
      ${totals.conversions === 0 && totals.spend > 0 ? `
      <div class="attention-box">
        <strong>Tidak ada konversi minggu ini</strong>
        <p>Tim akan cek tracking dan targeting campaign.</p>
      </div>
      ` : ''}
    </div>
    
    <div style="text-align: center; margin: 20px 0;">
      ${driveLink ? `
      <a href="${driveLink}" class="btn">📄 Lihat Laporan Lengkap (PDF)</a>
      ` : `
      <p><em>Laporan PDF tersedia di: ${reportData.filePath}</em></p>
      `}
    </div>
    
    <div class="section">
      <h2>📋 RENCANA MINGGU DEPAN</h2>
      <ul style="margin: 0; padding-left: 20px;">
        <li>Review search terms dan tambah negative keywords</li>
        <li>Monitor CPA per campaign harian</li>
        <li>Optimasi landing page jika perlu</li>
        <li>Continue content publishing untuk SEO</li>
      </ul>
    </div>
    
    <div class="footer">
      <p>Dokumen ini dibuat otomatis oleh <strong>Agency OS</strong></p>
      <p>oleh Tim Beriklan Agency</p>
      <p>📧 info@beriklan.co.id | 🌐 beriklan.co.id</p>
      <p style="margin-top: 20px; font-size: 10px;">
        Dokumen ini bersifat rahasia dan hanya untuk penggunaan internal klien.<br>
        Tidak boleh didistribusikan tanpa persetujuan tertulis.
      </p>
    </div>
  </div>
</body>
</html>
    `;
    
    // Send email
    console.log(`   📧 Sending email to ${recipient}...`);
    
    const attachments = [];
    if (fs.existsSync(LOGO_PATH)) {
      attachments.push({
        filename: 'logo.png',
        path: LOGO_PATH,
        cid: 'beriklan-logo'
      });
    }
    
    await sendEmail(recipient, subject, htmlBody, {
      isHtml: true,
      attachments: attachments.length > 0 ? attachments : undefined
    });
    
    // Log to database
    await dbRun(db, `
      UPDATE weekly_reports 
      SET email_sent = 1, email_sent_at = datetime('now'), email_recipient = ?, email_status = 'sent'
      WHERE client_id = ? AND report_date = ?
    `, [recipient, clientData.client_id, weekInfo.startYmd]);
    
    console.log(`   ✅ Email sent to ${recipient}`);
    return { status: 'sent', recipient };
    
  } catch (err) {
    console.log(`   ⚠️ Email failed: ${err.message}`);
    
    // Log failure
    await dbRun(db, `
      UPDATE weekly_reports 
      SET email_sent = 0, email_status = ?, email_recipient = ?
      WHERE client_id = ? AND report_date = ?
    `, ['failed', clientData.email, clientData.client_id, reportData.weekInfo.startYmd]);
    
    return { status: 'failed', error: err.message };
  }
}

// ─── RAG Learning ─────────────────────────────────────────────────────────────
async function logLearning(db, clientId, reportData) {
  try {
    const { scores, totals } = reportData;
    
    // Log successful patterns
    const patterns = [];
    
    if (scores.adsScore >= 75) {
      patterns.push({
        pattern_type: 'winning_metrics',
        pattern_key: 'high_ads_score',
        pattern_value: `adsScore >= 75 with cpa ${formatRp(totals.cpa)}`,
        evidence_metrics: JSON.stringify({ adsScore: scores.adsScore, cpa: totals.cpa, conversions: totals.conversions }),
      });
    }
    
    if (totals.conversionsChange > 10) {
      patterns.push({
        pattern_type: 'trend',
        pattern_key: 'conversions_up',
        pattern_value: `${totals.conversionsChange.toFixed(0)}% increase in conversions`,
        evidence_metrics: JSON.stringify({ conversions: totals.conversions, change: totals.conversionsChange }),
      });
    }
    
    // Store patterns
    for (const pattern of patterns) {
      await dbRun(db, `
        INSERT INTO report_patterns (client_id, pattern_type, pattern_key, pattern_value, evidence_metrics, last_seen, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(client_id, pattern_type, pattern_key) DO UPDATE SET
          occurrence_count = occurrence_count + 1,
          last_seen = datetime('now'),
          updated_at = datetime('now'),
          evidence_metrics = excluded.evidence_metrics
      `, [
        clientId, pattern.pattern_type, pattern.pattern_key, pattern.pattern_value,
        pattern.evidence_metrics
      ]);
    }
    
    console.log(`   🧠 ${patterns.length} patterns logged for learning`);
    
  } catch (err) {
    console.log(`   ⚠️ Learning log failed: ${err.message}`);
  }
}

// ─── Main Orchestrator ────────────────────────────────────────────────────────
async function runOrchestrator(options = {}) {
  const db = openDb();
  const results = [];
  
  try {
    await jobStarted('ANALYTICS', 'System');
    console.log(`\n${'═'.repeat(60)}`);
    console.log(`📊 PDF WEEKLY ORCHESTRATOR`);
    console.log(`   Mode: ${options.dryRun ? 'DRY RUN (no email/drive)' : 'PRODUCTION'}`);
    console.log(`${'═'.repeat(60)}\n`);
    
    // Get active clients
    console.log(`📋 Fetching active clients...`);
    const clients = await getActiveClients(db);
    console.log(`   Found ${clients.length} active clients\n`);
    
    if (clients.length === 0) {
      console.log(`⚠️ No active clients found`);
      return results;
    }
    
    // Process each client
    for (const client of clients) {
      console.log(`\n${'─'.repeat(50)}`);
      console.log(`📊 Processing: ${client.nama}`);
      console.log(`   Client ID: ${client.client_id}`);
      console.log(`   Services: ${(client.layanan || []).join(', ')}`);
      
      try {
        // Generate PDF
        const reportData = await generateWeeklyReport(client.client_id, { preview: false });
        
        console.log(`   📄 PDF: ${reportData.filePath}`);
        console.log(`   Score: ${reportData.scores.overallScore}/100`);
        
        // Upload to Google Drive (unless dry run)
        let driveResult = null;
        if (!options.dryRun && client.drive_folder_id) {
          driveResult = await uploadToDrive(reportData.filePath, client, reportData.weekInfo);
          
          // Update database with drive info
          if (driveResult) {
            await dbRun(db, `
              UPDATE weekly_reports 
              SET drive_file_id = ?, drive_web_link = ?
              WHERE client_id = ? AND report_date = ?
            `, [driveResult.id, driveResult.webViewLink, client.client_id, reportData.weekInfo.startYmd]);
          }
        }
        
        // Send email (unless dry run)
        let emailResult = null;
        if (!options.dryRun && client.email) {
          emailResult = await sendReportEmail(db, client, reportData, driveResult?.webViewLink);
        } else if (!client.email) {
          console.log(`   ⚠️ No email configured for client`);
        }
        
        // Log for RAG learning
        if (!options.dryRun) {
          await logLearning(db, client.client_id, reportData);
        }
        
        results.push({
          client_id: client.client_id,
          client_name: client.nama,
          status: 'success',
          filePath: reportData.filePath,
          score: reportData.scores.overallScore,
          emailStatus: emailResult?.status || 'skipped',
          driveStatus: driveResult ? 'uploaded' : 'skipped',
        });
        
      } catch (err) {
        console.log(`   ❌ Error: ${err.message}`);
        results.push({
          client_id: client.client_id,
          client_name: client.nama,
          status: 'failed',
          error: err.message,
        });
      }
    }
    
    // Summary
    console.log(`\n${'═'.repeat(60)}`);
    console.log(`📊 ORCHESTRATION COMPLETE`);
    console.log(`${'═'.repeat(60)}`);
    
    const successCount = results.filter(r => r.status === 'success').length;
    const failCount = results.filter(r => r.status === 'failed').length;
    
    console.log(`\n   ✅ Success: ${successCount}/${clients.length}`);
    console.log(`   ❌ Failed: ${failCount}/${clients.length}`);
    
    console.log(`\n📋 Details:`);
    results.forEach(r => {
      const emoji = r.status === 'success' ? '✅' : '❌';
      console.log(`   ${emoji} ${r.client_name}${r.status === 'success' ? ` (Score: ${r.score}/100)` : ` - ${r.error}`}`);
    });
    
    await jobCompleted('ANALYTICS', 'System', `PDF reports: ${successCount}/${clients.length} success`);
    return results;
  } catch (err) {
    await jobCompleted('ANALYTICS', 'System', `Failed: ${err.message}`);
    throw err;
  } finally {
    db.close();
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────────
function formatRp(num) {
  if (!num || isNaN(num)) return 'Rp 0';
  if (num >= 1000000) return 'Rp ' + (num / 1000000).toFixed(1) + ' jt';
  if (num >= 1000) return 'Rp ' + (num / 1000).toFixed(0) + ' rb';
  return 'Rp ' + Math.round(num).toLocaleString('id-ID');
}

// ─── CLI ────────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`📊 PDF WEEKLY ORCHESTRATOR`);
  console.log(`   Mode: ${dryRun ? 'DRY RUN' : 'PRODUCTION'}`);
  console.log(`${'═'.repeat(60)}\n`);
  
  runOrchestrator({ dryRun })
    .then(results => {
      console.log(`\n✅ Orchestrator finished!\n`);
      process.exit(0);
    })
    .catch(err => {
      console.error(`\n❌ Error: ${err.message}`);
      console.error(err.stack);
      process.exit(1);
    });
}

module.exports = { runOrchestrator, getActiveClients, uploadToDrive, sendReportEmail };
