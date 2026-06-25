// scripts/outbound/email-sender-with-pdf.js
// Phase 4b: Sends personalized email with PDF attachment via nodemailer
// SMTP credentials loaded from skills/email-mail-master/scripts/config.json
// Also logs to sent_emails and prospect_enrichment_log
//
// Usage:
//   node scripts/outbound/email-sender-with-pdf.js <clientId> [--dry-run] [--limit=50]

'use strict';

const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
// Polyfill for better-sqlite3 to match sqlite3 API (db.all / db.get)
Database.prototype.all = function(sql, params) { return this.prepare(sql).all(...(params||[])); };
Database.prototype.get = function(sql, params) { return this.prepare(sql).get(...(params||[])); };
const DB_PATH = '/root/.openclaw/workspace/agency.db';

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun,
    isDNC, markCampaignTargetBlocked,
    getActiveApprovedCampaign, campaignAllowsChannel,
    resolveOutboundClientId,
} = require('./_base');
const { buildEmail } = require('./email-campaign-builder');

const LIMIT     = parseInt((process.argv.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 50;
const DRY_RUN   = process.argv.includes('--dry-run');
const CLIENT_ID = resolveOutboundClientId({
    argv: process.argv.slice(2),
    positionalIndex: 0,
    workerName: 'outbound-email-sender-pdf',
});
const WORKER    = 'outbound-email-sender-pdf';

// ─── SMTP config ───────────────────────────────────────────────────────────────

async function loadSmtpConfig(clientId) {
    const db = getDb();
    try {
        // 1) Primary source: active SMTP profile per client
        const activeProfile = db.prepare(`
            SELECT profile_name, sender_name, sender_email, smtp_host, smtp_port, smtp_security, smtp_user, smtp_pass
            FROM outbound_smtp_profiles
            WHERE client_id = ? AND is_active = 1
            ORDER BY updated_at DESC
            LIMIT 1
        `).get(clientId);

        if (activeProfile && activeProfile.smtp_host && activeProfile.smtp_user && activeProfile.smtp_pass) {
            return {
                source: `client_profile:${activeProfile.profile_name}`,
                host: activeProfile.smtp_host,
                port: Number(activeProfile.smtp_port || 587),
                secure: String(activeProfile.smtp_security || 'starttls').toLowerCase() === 'ssl' || Number(activeProfile.smtp_port || 587) === 465,
                user: activeProfile.smtp_user,
                pass: activeProfile.smtp_pass,
                from: activeProfile.sender_email || activeProfile.smtp_user,
                sender_name: activeProfile.sender_name || null,
            };
        }
    } catch (e) {
        console.warn(`[${WORKER}] SMTP profile lookup failed: ${e.message}`);
    } finally {
        db.close();
    }

    // 2) Fallback source: global config file
    const configPath = '/root/.openclaw/workspace/skills/email-mail-master/scripts/config.json';
    try {
        const raw = fs.readFileSync(configPath, 'utf8');
        const config = JSON.parse(raw);
        const box = config[config.default_mailbox || 'hostinger'];
        if (!box) throw new Error(`Mailbox '${config.default_mailbox}' not found in config`);
        return {
            source: `global_config:${config.default_mailbox || 'hostinger'}`,
            host: box.smtp || box.host,
            port: box.port || 465,
            secure: box.secure !== undefined ? box.secure : (box.port === 465),
            user: box.user,
            pass: box.password,
            from: box.from || box.user,
            sender_name: null,
        };
    } catch (e) {
        console.error(`[${WORKER}] ⚠  SMTP config load failed: ${e.message}, using defaults`);
        return {
            source: 'hardcoded_fallback',
            host: 'smtp.hostinger.com',
            port: 465,
            secure: true,
            user: 'agency@beriklan.co.id',
            pass: 'Bismilah192*',
            from: 'agency@beriklan.co.id',
            sender_name: null,
        };
    }
}

function createTransporter(cfg) {
    return nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: { user: cfg.user, pass: cfg.pass },
        from: cfg.from,
    });
}

// ─── PDF generation (minimal placeholder) ────────────────────────────────────

/**
 * Generate a simple offer letter PDF. In production would use puppeteer/pdfkit.
 * Here we generate an HTML file and point to it as "attachment".
 * Returns path to the generated file (or null if dry-run).
 */
function generateOfferPdf(clientId, prospectName, offerValue) {
    if (DRY_RUN) return null;

    const offersDir = path.join('/root/.openclaw/workspace/client_data', clientId, 'offers');
    if (!fs.existsSync(offersDir)) {
        fs.mkdirSync(offersDir, { recursive: true });
    }

    const filename = `offer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`;
    const filepath = path.join(offersDir, filename);

    const _p = (s) => s; // helper to prevent template-literal processing
    const offerAmt = String(offerValue || 'Rp 5.000.000 per bulan');
    const html = '<!DOCTYPE html>' +
'<html>' +
'<head>' +
'<meta charset="UTF-8">' +
'<title>Proposal Penawaran - ' + prospectName + '</title>' +
'<style>' +
'body{font-family:Arial,sans-serif;padding:40px;color:#333}' +
'h1{color:#1a73e8}' +
'.box{border:2px solid #1a73e8;padding:20px;border-radius:8px;margin:20px 0}' +
'.value{font-size:24px;font-weight:bold;color:#1a73e8}' +
'table{width:100%;border-collapse:collapse;margin:20px 0}' +
'td,th{padding:10px;border:1px solid #ddd}' +
'th{background:#1a73e8;color:#fff}' +
'</style>' +
'</head>' +
'<body>' +
'<h1>Proposal Kerjasama Promosi Digital</h1>' +
'<p>Kepada Yth.<br><strong>' + prospectName + '</strong></p>' +
'<div class="box">' +
'<p>Dengan hormat,</p>' +
'<p>Kami dari <strong>Beriklan.co.id</strong> menawarkan program promosi digital dengan perkiraan nilai investasi:</p>' +
'<p class="value">' + offerAmt + '</p>' +
'</div>' +
'<h2>Ringkasan Layanan</h2>' +
'<table>' +
'<tr><th>Layanan</th><th>Estimasi Hasil</th></tr>' +
'<tr><td>Google Ads Management</td><td>Peningkatkan reach and booking</td></tr>' +
'<tr><td>Facebook and Instagram Ads</td><td>Targeting audience tepat</td></tr>' +
'<tr><td>SEO Optimization</td><td>Organic traffic growth</td></tr>' +
'</table>' +
'<p>Hubungi kami untuk diskusi lanjutan.</p>' +
'<p>Hormat kami,<br><strong>Tim Beriklan | beriklan.co.id</strong></p>' +
'</body>' +
'</html>';

    fs.writeFileSync(filepath, html, 'utf8');
    console.log(`[${WORKER}]    📄 Generated offer: ${filepath}`);
    return filepath;
}

// ─── Send email ────────────────────────────────────────────────────────────────

async function sendEmail(to, subject, body, attachments = [], options = {}) {
    if (DRY_RUN) {
        console.log(`[${WORKER}]    [DRY-RUN] Would send email to: ${to}`);
        console.log(`[${WORKER}]       Subject: ${subject}`);
        console.log(`[${WORKER}]       Attachments: ${attachments.length}`);
        return { accepted: [to], messageId: 'dry-run-' + uuidv4() };
    }

    const smtpCfg = options.smtpCfg;
    if (!smtpCfg || !smtpCfg.host || !smtpCfg.user || !smtpCfg.pass) {
        throw new Error('SMTP config tidak lengkap');
    }

    const transporter = createTransporter(smtpCfg);

    const mailOptions = {
        from: options.from || smtpCfg.from,
        to,
        subject,
        html: body.replace(/\n/g, '<br>'),
        attachments: attachments.map(a => ({
            filename: a.filename,
            path: a.path,
        })),
    };

    return transporter.sendMail(mailOptions);
}

// ─── Get prospects to email ───────────────────────────────────────────────────

async function getEligibleProspects(clientId, limit) {
    const db = getDb();
    try {
        const cutoff = new Date(Date.now() - 72 * 3600_000).toISOString();
        return dbAll(db, `
            SELECT
                t.id AS target_id,
                t.campaign_id,
                p.id AS prospect_id,
                p.business_name,
                p.contact_name,
                p.email,
                p.industry,
                p.location,
                p.score_hot,
                p.score_warm,
                p.notes
            FROM outbound_campaign_targets t
            JOIN prospect_database p ON p.id = t.target_ref_id
            WHERE p.client_id = ?
              AND t.target_type = 'prospect'
              AND t.platform = 'email'
              AND t.state = 'not_contacted'
              AND p.email IS NOT NULL AND TRIM(p.email) <> ''
              AND p.contacted = 0
              AND (p.score_hot = 1 OR p.score_warm = 1)
              AND (t.last_contact_at IS NULL OR t.last_contact_at < ?)
            ORDER BY p.score_hot DESC, t.priority DESC
            LIMIT ?
        `, [clientId, cutoff, limit]);
    } finally {
        db.close();
    }
}

// ─── Log sent email ────────────────────────────────────────────────────────────

async function logSentEmail(clientId, prospectId, campaignId, subject, body, messageId, attachmentPath) {
    const db = getDb();
    try {
        db.prepare(`
            INSERT INTO sent_emails
            (id, client_id, prospect_id, campaign_id, subject, body, message_id, sent_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `).run(uuidv4(), clientId, prospectId, campaignId, subject, body, messageId || null);

        db.prepare(`
            UPDATE prospect_database
            SET contacted = 1, contacted_at = datetime('now')
            WHERE id = ?
        `).run(prospectId);

        db.prepare(`
            UPDATE outbound_campaign_targets
            SET state = 'sent', last_contact_at = datetime('now'), updated_at = datetime('now')
            WHERE prospect_id = ? AND campaign_id = ? AND platform = 'email'
        `).run(prospectId, campaignId);

        if (attachmentPath) {
            db.prepare(`
                INSERT INTO email_attachments
                (id, client_id, attachment_name, file_path, prospect_id)
                VALUES (?, ?, ?, ?, ?)
            `).run(uuidv4(), clientId, path.basename(attachmentPath), attachmentPath, prospectId);
        }
    } finally {
        db.close();
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    console.log(`\n[${WORKER}] 📧 Email Sender with PDF`);
    console.log(`[${WORKER}]    Client: ${CLIENT_ID} | Limit: ${LIMIT} | Dry-run: ${DRY_RUN}\n`);

    const db = getDB();
    try {
        await enforceGuardrails(db, CLIENT_ID, WORKER);
    } catch (e) {
        console.error(`[${WORKER}] Guardrail failed: ${e.message}`);
        throw e;
    }

    const settings = await getSettings(db, CLIENT_ID);
    const dailyCap = settings.daily_email_limit || 50;
    const rateCheck = await checkRateLimit(db, CLIENT_ID, 'email', dailyCap);

    if (!rateCheck.allowed) {
        console.log(`[${WORKER}] Daily email cap reached (${rateCheck.used}/${rateCheck.cap})`);
        return { status: 'skipped', reason: 'cap_reached' };
    }

    const activeCampaign = await getActiveApprovedCampaign(db, CLIENT_ID);
    if (!activeCampaign) {
        console.log(`[${WORKER}] No active approved campaign`);
        return { status: 'skipped', reason: 'no_campaign' };
    }

    if (!campaignAllowsChannel(activeCampaign, 'email')) {
        console.log(`[${WORKER}] Campaign does not allow email channel`);
        return { status: 'skipped', reason: 'channel_disabled' };
    }

    const prospects = await getEligibleProspects(CLIENT_ID, Math.min(LIMIT, rateCheck.cap - rateCheck.used));
    console.log(`[${WORKER}] Eligible prospects: ${prospects.length}`);

    let sent = 0;
    let skipped = 0;
    let errors = 0;
    const smtpCfg = await loadSmtpConfig(CLIENT_ID);
    console.log(`[${WORKER}] SMTP source: ${smtpCfg.source}`);

    for (const p of prospects) {
        // DNC check
        const db2 = getDb();
        try {
            const blocked = await isDNC(db2, CLIENT_ID, p.email, 'email');
            if (blocked) {
                console.log(`[${WORKER}]    ⛔ DNC: ${p.email}`);
                await markCampaignTargetBlocked(db2, p.target_id, 'dnc_email');
                skipped++;
                continue;
            }
        } finally {
            db2.close();
        }

        // Build email
        let emailData;
        try {
            emailData = await buildEmail(p.prospect_id);
        } catch (e) {
            console.error(`[${WORKER}]    ❌ Build failed for ${p.prospect_id}: ${e.message}`);
            errors++;
            continue;
        }

        // Generate PDF offer
        const offerValue = settings.offer_value || 'Rp 5.000.000 / bulan';
        const pdfPath = generateOfferPdf(CLIENT_ID, p.business_name || 'Customer', offerValue);

        const attachments = pdfPath ? [{ filename: 'Proposal-Penawaran.html', path: pdfPath }] : [];

        // Send
        try {
            const result = await sendEmail(p.email, emailData.subject, emailData.body, attachments, {
                from: smtpCfg.from,
                smtpCfg,
            });

            if (result.accepted && result.accepted.includes(p.email)) {
                await logSentEmail(CLIENT_ID, p.prospect_id, p.campaign_id, emailData.subject, emailData.body, result.messageId, pdfPath);
                const tier = p.score_hot ? '🔥' : '🌡️';
                console.log(`[${WORKER}]    ✅ ${tier} Sent to: ${p.email} | ${p.business_name}`);
                sent++;
                // Notify via Telegram
                try {
                    const { emailSent } = require('../middleware/notify');
                    const clientName = dbGet(getDb(), 'SELECT nama FROM clients WHERE client_id = ?', [CLIENT_ID])?.nama || CLIENT_ID;
                    await emailSent(clientName, p.email, emailData.subject);
                } catch (e) {
                    console.warn(`[${WORKER}] Could not send notification: ${e.message}`);
                }
            }
        } catch (e) {
            console.error(`[${WORKER}]    ❌ SMTP error for ${p.email}: ${e.message}`);
            errors++;
        }
    }

    await logRun(db, WORKER, CLIENT_ID, errors > 0 && sent === 0 ? 'failed' : 'success', null, {
        campaign_id: activeCampaign.id,
        sent,
        skipped,
        errors,
        dry_run: DRY_RUN,
    });

    console.log(`\n[${WORKER}] 📊 Done: sent=${sent} skipped=${skipped} errors=${errors}`);
    return { sent, skipped, errors };
}

if (require.main === module) {
    main().then(r => {
        console.log('Result:', JSON.stringify(r));
        process.exit(0);
    }).catch(e => {
        console.error(`[${WORKER}] FATAL:`, e);
        process.exit(1);
    });
}

module.exports = { sendEmail, buildEmail, generateOfferPdf };
