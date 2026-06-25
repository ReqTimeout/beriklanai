// scripts/outbound/email-campaign-builder.js
// Phase 4a: Builds personalized email from template stored in email_templates table
// Replaces placeholders: {{contact_name}}, {{business_name}}, {{greeting}}, etc.
//
// Usage:
//   node scripts/outbound/email-campaign-builder.js <prospectId> [--dry-run]
//   const { buildEmail } = require('./email-campaign-builder');

'use strict';

const Database = require('better-sqlite3');
const { v4: uuidv4 } = require('uuid');
const { getDB, dbGet, dbAll } = require('./_base');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const DRY_RUN = process.argv.includes('--dry-run');
const WORKER  = 'outbound-email-builder';

// ─── Placeholder replacement ───────────────────────────────────────────────────

const DEFAULT_GREETINGS = ['Halo', 'Selamat pagi', 'Selamat siang', 'Selamat sore'];

function getGreeting(hour = new Date().getHours()) {
    if (hour < 12) return 'Selamat pagi';
    if (hour < 15) return 'Selamat siang';
    if (hour < 18) return 'Selamat sore';
    return 'Halo';
}

function normalizeContactName(raw) {
    if (!raw) return 'Bapak/Ibu';
    const name = String(raw).trim();
    if (['null', 'undefined', ''].includes(name)) return 'Bapak/Ibu';
    return name;
}

function formatCurrency(amount) {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        maximumFractionDigits: 0,
    }).format(amount || 0);
}

/**
 * Replace placeholders in template string.
 * Supported: {{contact_name}}, {{business_name}}, {{greeting}}, {{sender_name}},
 *            {{ad_budget_estimate}}, {{industry}}, {{location}}, {{offer_value}}
 */
function fillTemplate(template, vars = {}) {
    if (!template) return '';

    const hour = new Date().getHours();
    const now = new Date();

    const defaults = {
        greeting: getGreeting(hour),
        contact_name: 'Bapak/Ibu',
        business_name: '',
        sender_name: 'Tim Beriklan',
        ad_budget_estimate: formatCurrency(5000000),
        industry: '',
        location: 'Indonesia',
        offer_value: formatCurrency(10000000),
        campaign_name: '',
        cta_text: 'Hubungi Kami',
        cta_url: 'https://beriklan.co.id',
        date: now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
        year: now.getFullYear(),
    };

    const values = { ...defaults, ...vars };

    return String(template).replace(/\{\{(\w+)\}\}/g, (match, key) => {
        return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match;
    });
}

// ─── DB helpers ────────────────────────────────────────────────────────────────

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

async function getTemplateForClient(clientId, templateName = null) {
    const db = getDb();
    try {
        if (templateName) {
            return dbGet(db, `
                SELECT * FROM email_templates
                WHERE client_id=? AND template_name=? AND is_active=1
                LIMIT 1
            `, [clientId, templateName]);
        }
        return dbGet(db, `
            SELECT * FROM email_templates
            WHERE client_id=? AND is_active=1
            ORDER BY updated_at DESC
            LIMIT 1
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function getProspect(prospectId) {
    const db = getDb();
    try {
        return dbGet(db, `SELECT * FROM prospect_database WHERE id=?`, [prospectId]);
    } finally {
        db.close();
    }
}

async function getCampaignForClient(clientId) {
    const db = getDb();
    try {
        return dbGet(db, `
            SELECT * FROM outbound_campaigns
            WHERE client_id=? AND status='active' AND approval_status='approved'
            ORDER BY updated_at DESC LIMIT 1
        `, [clientId]);
    } finally {
        db.close();
    }
}

async function getClientSettings(clientId) {
    const db = getDb();
    try {
        return dbGet(db, `SELECT * FROM outbound_settings WHERE client_id=?`, [clientId]);
    } finally {
        db.close();
    }
}

// ─── Email builder ─────────────────────────────────────────────────────────────

/**
 * Build a personalized email for a prospect.
 * Returns { subject, body, templateId, prospectId }
 */
async function buildEmail(prospectId, overrides = {}) {
    const prospect = await getProspect(prospectId);
    if (!prospect) throw new Error(`Prospect not found: ${prospectId}`);

    const clientId = prospect.client_id;
    const template = await getTemplateForClient(clientId);
    const campaign = await getCampaignForClient(clientId);
    const settings = await getClientSettings(clientId);

    if (!template) {
        console.warn(`[${WORKER}] No active template for client ${clientId}, using fallback`);
        return buildFallbackEmail(prospect, settings);
    }

    const vars = {
        contact_name: normalizeContactName(prospect.contact_name),
        business_name: prospect.business_name || '',
        sender_name: settings?.sender_name || 'Tim Beriklan',
        ad_budget_estimate: formatCurrency(settings?.daily_email_limit ? settings.daily_email_limit * 100000 : 5000000),
        industry: prospect.industry || '',
        location: prospect.location || 'Indonesia',
        offer_value: formatCurrency(10000000),
        campaign_name: campaign?.campaign_name || '',
        cta_text: template.cta_text || 'Jadwalkan Konsultasi Gratis',
        cta_url: template.cta_url || 'https://beriklan.co.id',
    };

    const subject = fillTemplate(template.subject_template, vars);
    const body    = fillTemplate(template.body_template, vars);

    return {
        subject,
        body,
        templateId: template.id,
        prospectId: prospect.id,
        clientId,
        rawScore: prospect.score_hot ? 'hot' : prospect.score_warm ? 'warm' : 'cold',
    };
}

/**
 * Fallback email when no template exists
 */
function buildFallbackEmail(prospect, settings) {
    const vars = {
        contact_name: normalizeContactName(prospect.contact_name),
        business_name: prospect.business_name || '',
        sender_name: settings?.sender_name || 'Tim Beriklan',
        greeting: getGreeting(),
    };

    const subject = `Halo ${vars.business_name || vars.contact_name}, Solusi Promosi Digital untuk Bisnis Anda`;

    const body = [
        `${vars.greeting} ${vars.contact_name},`,
        ``,
        `Kami dari ${vars.sender_name} melihat bahwa ${vars.business_name || 'bisnis Anda'} memiliki potensi besar untuk`,
        `meningkatkan jumlah bookings melalui strategi iklan digital yang tepat sasaran.`,
        ``,
        `Apakah ada waktu luang untuk diskusi singkat minggu ini?`,
        ``,
        `Hormat kami,`,
        vars.sender_name,
    ].join('\n');

    return { subject, body, templateId: null, prospectId: prospect.id, clientId: prospect.client_id };
}

// ─── Preview mode ─────────────────────────────────────────────────────────────

async function previewForClient(clientId) {
    const db = getDb();
    try {
        const template = await getTemplateForClient(clientId);
        if (!template) {
            console.log(`[${WORKER}] No active template for ${clientId}`);
            return null;
        }

        const sampleVars = {
            contact_name: 'Bapak/Ibu',
            business_name: 'Contoh Perusahaan',
            sender_name: 'Tim Beriklan',
            greeting: getGreeting(),
            ad_budget_estimate: formatCurrency(5000000),
            industry: 'Jasa Layanan',
            location: 'Bandung',
        };

        return {
            templateId: template.id,
            templateName: template.template_name,
            subject: fillTemplate(template.subject_template, sampleVars),
            body: fillTemplate(template.body_template, sampleVars),
        };
    } finally {
        db.close();
    }
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

if (require.main === module) {
    const prospectId = process.argv[2];
    const clientId = process.argv.includes('--client-id')
        ? (process.argv.find(a => a.startsWith('--client-id=')) || '').split('=')[1]
        : null;

    if (process.argv.includes('--preview') && clientId) {
        previewForClient(clientId).then(result => {
            if (!result) { console.log('No template found'); return; }
            console.log(`\n[${WORKER}] Preview for template: ${result.templateName}`);
            console.log(`\nSubject: ${result.subject}\n`);
            console.log(`Body:\n${result.body}\n`);
        });
        return;
    }

    if (!prospectId) {
        console.error(`Usage: node ${__filename} <prospectId> [--dry-run]`);
        console.error(`       node ${__filename} --preview --client-id=<clientId>`);
        process.exit(1);
    }

    buildEmail(prospectId).then(email => {
        console.log(`\n[${WORKER}] Built email for prospect: ${email.prospectId}`);
        console.log(`[${WORKER}] Template: ${email.templateId || 'fallback'}`);
        console.log(`[${WORKER}] Score tier: ${email.rawScore}`);
        console.log(`\nSubject: ${email.subject}\n`);
        console.log(`Body:\n${email.body}\n`);
        if (DRY_RUN) console.log('[DRY-RUN] No changes made\n');
    }).catch(e => {
        console.error(`[${WORKER}] ERROR: ${e.message}`);
        process.exit(1);
    });
}

module.exports = {
    buildEmail,
    buildFallbackEmail,
    fillTemplate,
    getTemplateForClient,
    previewForClient,
    getGreeting,
    normalizeContactName,
};
