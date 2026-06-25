// scripts/outbound/phase0-db-setup.js
// PHASE 0: Database setup for OUTBOUND DAILY ORCHESTRATOR pipeline
// Creates: email_templates, prospect_enrichment_log, outbound_daily_analytics, email_attachments
// Alters: prospect_database (add social handles + scoring columns)
// Optional: seed one default email template with --seed-default-template --client-id=<client_id>
//
// Usage:
//   node scripts/outbound/phase0-db-setup.js [--dry-run]
//   node scripts/outbound/phase0-db-setup.js --seed-default-template --client-id=<client_id>

'use strict';

const path = require('path');
const Database = require('better-sqlite3');
const { resolveOutboundClientId } = require('./_base');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const DRY_RUN = process.argv.includes('--dry-run');
const SHOULD_SEED_TEMPLATE = process.argv.includes('--seed-default-template');
const TEMPLATE_CLIENT_ID = resolveOutboundClientId({
    argv: process.argv.slice(2),
    workerName: 'phase0-db-setup',
    allowMissing: true,
});

function log(msg) {
    console.log(`[phase0-db-setup] ${msg}`);
}

function getDb() {
    return new Database(DB_PATH);
}

async function main() {
    const db = getDb();
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');

    if (DRY_RUN) log('DRY RUN — no changes will be committed');

    try {
        // ── 1. Create email_templates ─────────────────────────────────────────
        log('Creating email_templates...');
        db.exec(`
            CREATE TABLE IF NOT EXISTS email_templates (
                id                  TEXT    PRIMARY KEY,
                client_id           TEXT    NOT NULL,
                template_name       TEXT    NOT NULL,
                subject_template    TEXT    NOT NULL,
                body_template       TEXT    NOT NULL,
                cta_text            TEXT,
                cta_url             TEXT,
                style_variant       TEXT    DEFAULT 'promotional',
                is_active           INTEGER DEFAULT 1,
                created_at          TEXT    DEFAULT (datetime('now')),
                updated_at          TEXT    DEFAULT (datetime('now')),
                FOREIGN KEY (client_id) REFERENCES clients(client_id)
            )
        `);
        log('  ✓ email_templates');

        // ── 2. Create prospect_enrichment_log ────────────────────────────────
        log('Creating prospect_enrichment_log...');
        db.exec(`
            CREATE TABLE IF NOT EXISTS prospect_enrichment_log (
                id                  TEXT    PRIMARY KEY,
                prospect_id         TEXT    NOT NULL,
                client_id           TEXT    NOT NULL,
                enrichment_type     TEXT    NOT NULL,
                enriched_field      TEXT,
                enriched_value      TEXT,
                source_url          TEXT,
                confidence          REAL,
                created_at          TEXT    DEFAULT (datetime('now')),
                FOREIGN KEY (prospect_id) REFERENCES prospect_database(id),
                FOREIGN KEY (client_id) REFERENCES clients(client_id)
            )
        `);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_enrichment_prospect ON prospect_enrichment_log(prospect_id, enrichment_type)`);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_enrichment_client ON prospect_enrichment_log(client_id, created_at)`);
        log('  ✓ prospect_enrichment_log');

        // ── 3. Create outbound_daily_analytics ────────────────────────────────
        log('Creating outbound_daily_analytics...');
        db.exec(`
            CREATE TABLE IF NOT EXISTS outbound_daily_analytics (
                id                      TEXT    PRIMARY KEY,
                client_id               TEXT    NOT NULL,
                report_date             TEXT    NOT NULL,
                prospects_scraped       INTEGER DEFAULT 0,
                prospects_enriched      INTEGER DEFAULT 0,
                prospects_scored        INTEGER DEFAULT 0,
                prospects_hot           INTEGER DEFAULT 0,
                prospects_warm          INTEGER DEFAULT 0,
                prospects_cold          INTEGER DEFAULT 0,
                emails_sent             INTEGER DEFAULT 0,
                emails_bounced          INTEGER DEFAULT 0,
                emails_opened           INTEGER DEFAULT 0,
                emails_clicked          INTEGER DEFAULT 0,
                whatsapp_sent           INTEGER DEFAULT 0,
                forms_submitted         INTEGER DEFAULT 0,
                dnc_blocks              INTEGER DEFAULT 0,
                competitors_blocked     INTEGER DEFAULT 0,
                total_cost              REAL    DEFAULT 0,
                pipeline_value          REAL    DEFAULT 0,
                run_duration_ms        INTEGER,
                status                  TEXT    DEFAULT 'success',
                error_message           TEXT,
                created_at              TEXT    DEFAULT (datetime('now')),
                FOREIGN KEY (client_id) REFERENCES clients(client_id),
                UNIQUE(client_id, report_date)
            )
        `);
        log('  ✓ outbound_daily_analytics');

        // ── 4. Create email_attachments ───────────────────────────────────────
        log('Creating email_attachments...');
        db.exec(`
            CREATE TABLE IF NOT EXISTS email_attachments (
                id                  TEXT    PRIMARY KEY,
                client_id           TEXT    NOT NULL,
                template_id         TEXT,
                attachment_name     TEXT    NOT NULL,
                file_path           TEXT    NOT NULL,
                mime_type           TEXT    DEFAULT 'application/pdf',
                file_size_bytes     INTEGER,
                is_active           INTEGER DEFAULT 1,
                created_at          TEXT    DEFAULT (datetime('now')),
                FOREIGN KEY (client_id) REFERENCES clients(client_id),
                FOREIGN KEY (template_id) REFERENCES email_templates(id)
            )
        `);
        log('  ✓ email_attachments');

        // ── 5. Alter prospect_database ──────────────────────────────────────
        log('Altering prospect_database (add social handles + scoring columns)...');

        const alterQueries = [
            { sql: "ALTER TABLE prospect_database ADD COLUMN last_scored_at TEXT", col: 'last_scored_at' },
            { sql: "ALTER TABLE prospect_database ADD COLUMN instagram_handle TEXT", col: 'instagram_handle' },
            { sql: "ALTER TABLE prospect_database ADD COLUMN tiktok_handle TEXT", col: 'tiktok_handle' },
            { sql: "ALTER TABLE prospect_database ADD COLUMN linkedin_url TEXT", col: 'linkedin_url' },
        ];

        for (const { sql, col } of alterQueries) {
            try {
                if (!DRY_RUN) db.exec(sql);
                log(`  ✓ Added column: ${col}`);
            } catch (err) {
                if (err.message.includes('duplicate column name')) {
                    log(`  - Already exists: ${col}`);
                } else {
                    log(`  ⚠ ${col}: ${err.message}`);
                }
            }
        }

        // ── 6. Optional default email template seed ───────────────────────────
        if (!SHOULD_SEED_TEMPLATE) {
            log('Skipping optional default email template seed (use --seed-default-template --client-id=<client_id> to insert one).');
        } else if (!TEMPLATE_CLIENT_ID) {
            log('Skipping default email template seed: client id missing (use --client-id=<client_id> or set OUTBOUND_CLIENT_ID).');
        } else {
            log(`Inserting default email template for ${TEMPLATE_CLIENT_ID}...`);

            const templateId = `tmpl_${String(TEMPLATE_CLIENT_ID).replace(/[^a-zA-Z0-9_-]+/g, '_')}_default_001`;
            const clientId = TEMPLATE_CLIENT_ID;
            const existing = db.prepare('SELECT id FROM email_templates WHERE id=?').get(templateId);

            if (existing) {
                log('  - Default template already exists, skipping insert');
            } else {
                const subjectTemplate = 'Halo {{contact_name}}, Solusi Promosi Pariwisata yang Akan Tingkatkan Bookings Anda';
                const bodyTemplate = `{{greeting}},

Kami dari Tim Beriklan melihat bahwa {{business_name}} memiliki potensi besar untuk meningkatkan jumlah bookings melalui strategi iklan digital yang tepat sasaran.

Dengan pengalaman mengelola anggaran iklan hingga {{ad_budget_estimate}} per bulan untuk klien sejenis, kami yakin dapat membantu Anda:

📈 *Hasil yang Bisa Anda Dapatkan:*
• Peningkatan reach hingga 3x lipat di pasar Indonesia
• Cost per booking yang lebih efisien
• Targeting sempurna untuk wisatawan lokal & mancanegara

🎯 *Kenapa Memilih Kami?*
✓ Erfahrung: Sudah mengelola puluhan kampanye pariwisata
✓ Data-Driven: Setiap keputusan berdasarkan data real-time
✓ Transparent: Laporan performa mingguan yang jelas

Kami menawarkan konsultasi gratis selama 30 menit untuk menganalisis potensi bisnis Anda.

Apakah minggu ini ada waktu untuk diskusi singkat?

Hormat kami,
Tim Beriklan | Beriklan.co.id
📱 WhatsApp: +62 812-xxxx-xxxx
🌐 beriklan.co.id`;

                if (!DRY_RUN) {
                    db.prepare(`
                        INSERT INTO email_templates
                        (id, client_id, template_name, subject_template, body_template, style_variant)
                        VALUES (?, ?, ?, ?, ?, ?)
                    `).run(templateId, clientId, 'Default Promotion', subjectTemplate, bodyTemplate, 'promotional');
                }
                log(`  ✓ Inserted template: ${templateId}`);
            }
        }

        // ── Summary ──────────────────────────────────────────────────────────
        log('\n✅ PHASE 0 COMPLETE');
        if (!DRY_RUN) {
            const tables = ['email_templates', 'prospect_enrichment_log', 'outbound_daily_analytics', 'email_attachments'];
            for (const t of tables) {
                const cnt = db.prepare(`SELECT COUNT(*) as c FROM ${t}`).get();
                log(`  ${t}: ${cnt.c} rows`);
            }
        }

    } finally {
        db.close();
    }
}

if (require.main === module) {
    main().catch(e => { console.error('[phase0-db-setup] FATAL:', e); process.exit(1); });
}

module.exports = { main };
