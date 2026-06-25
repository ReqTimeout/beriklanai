// scripts/db-init.js
// Inisialisasi database SQLite untuk Agency OS v2
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

db.serialize(() => {
    // Aktifkan WAL mode untuk performa baca/tulis simultan
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 5000");

    // Tabel Klien - Sesuai Master SOP
    db.run(`CREATE TABLE IF NOT EXISTS clients (
        client_id TEXT PRIMARY KEY,
        nama TEXT NOT NULL,
        domain TEXT NOT NULL,
        layanan TEXT,
        wp_url TEXT,
        wp_user TEXT,
        wp_pass TEXT,
        ga4_property_id TEXT,
        gsc_site_url TEXT,
        google_ads_customer_id TEXT,
        meta_ad_account_id TEXT,
        drive_folder_id TEXT,
        sheet_id TEXT,
        email_reporting TEXT,
        telegram_chat_id TEXT,
        conversion_goals TEXT,
        kpi_targets TEXT,
        memory_path TEXT,
        rag_path TEXT,
        wp_api_credentials TEXT,
        platform_type TEXT DEFAULT 'wordpress',
        platform_credentials TEXT,
        featured_image_folder_link TEXT,
        status TEXT DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Safety net untuk database lama: pastikan kolom onboarding terbaru tersedia
    db.run(`ALTER TABLE clients ADD COLUMN sheet_id TEXT`, (err) => {
        if (err && !String(err.message || '').includes('duplicate column')) {
            console.warn('[db-init] add sheet_id warning:', err.message);
        }
    });

    db.run(`ALTER TABLE clients ADD COLUMN ads_paused INTEGER DEFAULT 0`, (err) => {
        if (err && !String(err.message || '').includes('duplicate column')) {
            console.warn('[db-init] add ads_paused warning:', err.message);
        }
    });

    // Tabel Service Sheets - Mapping Sheet & Folder per Layanan
    db.run(`CREATE TABLE IF NOT EXISTS service_sheets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        service TEXT, -- seo, google_ads, meta_ads, analytics
        folder_id TEXT,
        sheet_id TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Tabel Tujuan Klien - Untuk Step 1B discovery onboarding
    db.run(`CREATE TABLE IF NOT EXISTS client_objectives (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        objective_type TEXT,
        objective_value TEXT,
        kpi_name TEXT,
        kpi_target REAL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Tabel Keywords - Sesuai Master SOP Task 2A & 2C
    db.run(`CREATE TABLE IF NOT EXISTS keywords (
        id TEXT PRIMARY KEY,
        client_id TEXT,
        domain TEXT,
        keyword TEXT,
        related_keywords TEXT,
        status TEXT DEFAULT 'pending', -- pending, published
        url_publikasi TEXT,
        published_at DATETIME,
        gsc_submitted BOOLEAN DEFAULT 0,
        gsc_verdict TEXT,
        gsc_position REAL,
        gsc_clicks_30d INTEGER,
        gsc_impressions_30d INTEGER,
        last_gsc_check DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Tabel Snapshot Iklan (untuk Diff-Engine)
    db.run(`CREATE TABLE IF NOT EXISTS ads_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        platform TEXT, -- google_ads, meta_ads
        campaign_id TEXT,
        campaign_name TEXT,
        clicks INTEGER,
        impressions INTEGER,
        spend REAL,
        conversions REAL,
        cpa REAL,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Tabel Daily Activity - Untuk Task 6 Health Check
    db.run(`CREATE TABLE IF NOT EXISTS daily_activity (
        date DATE PRIMARY KEY,
        articles_published INTEGER DEFAULT 0,
        urls_indexed INTEGER DEFAULT 0,
        campaigns_monitored INTEGER DEFAULT 0,
        backlinks_submitted INTEGER DEFAULT 0,
        openrouter_calls INTEGER DEFAULT 0,
        gemini_calls INTEGER DEFAULT 0,
        est_cost REAL DEFAULT 0
    )`);

    // Tabel Funnel Snapshot - Untuk TASK 3D Conversion Funnel
    db.run(`CREATE TABLE IF NOT EXISTS conversion_funnel_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        audit_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        source_medium TEXT,
        landing_page TEXT,
        top_keyword TEXT,
        sessions INTEGER,
        conversions REAL,
        bounce_rate REAL,
        diagnosis TEXT,
        raw_data TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Tabel Competitor Snapshot - Untuk TASK 2E SEO Competitor Analysis
    db.run(`CREATE TABLE IF NOT EXISTS competitor_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        audit_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        keyword TEXT,
        our_position REAL,
        our_clicks INTEGER,
        our_impressions INTEGER,
        competitor_domain TEXT,
        competitor_position REAL,
        gap_score REAL,
        source TEXT,
        raw_data TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Strategist snapshots lintas divisi (untuk bahan acuan report)
    db.run(`CREATE TABLE IF NOT EXISTS client_strategy_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        report_type TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        recommendations_json TEXT NOT NULL,
        executive_summary TEXT,
        confidence_score REAL DEFAULT 0,
        status TEXT DEFAULT 'ready',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    // Queue approval sebelum email report dikirim ke client
    db.run(`CREATE TABLE IF NOT EXISTS report_approval_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        report_type TEXT NOT NULL,
        email_target TEXT NOT NULL,
        snapshot_id INTEGER,
        status TEXT DEFAULT 'pending',
        requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        approved_at DATETIME,
        approved_by_chat_id TEXT,
        sent_at DATETIME,
        notes TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id),
        FOREIGN KEY(snapshot_id) REFERENCES client_strategy_snapshots(id)
    )`);

    // Credential vault per-client (DD2)
    db.run(`CREATE TABLE IF NOT EXISTS client_credentials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        account_id TEXT,
        google_email TEXT,
        refresh_token TEXT,
        client_oauth_id TEXT,
        client_oauth_secret TEXT,
        secret_encrypted TEXT,
        secret_updated_at DATETIME,
        is_active INTEGER DEFAULT 1,
        is_valid INTEGER DEFAULT 0,
        last_error TEXT,
        last_checked_at DATETIME,
        last_data_at DATETIME,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id),
        UNIQUE(client_id, platform, account_id)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_cc_client ON client_credentials(client_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_cc_platform ON client_credentials(platform)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_cc_active ON client_credentials(is_active)`);

    // Outbound settings (DD1/DD2): tanpa secret plaintext, hanya referensi credential
    db.run(`CREATE TABLE IF NOT EXISTS outbound_settings (
        client_id TEXT PRIMARY KEY,
        outbound_enabled INTEGER DEFAULT 0,
        worker_mode TEXT CHECK(worker_mode IN ('manual','auto')) DEFAULT 'auto',
        daily_email_limit INTEGER DEFAULT 50,
        daily_form_limit INTEGER DEFAULT 30,
        daily_dm_limit INTEGER DEFAULT 20,
        daily_like_limit INTEGER DEFAULT 50,
        daily_follow_limit INTEGER DEFAULT 20,
        email_cooldown_hours INTEGER DEFAULT 72,
        dm_cooldown_hours INTEGER DEFAULT 48,
        complaint_auto_pause INTEGER DEFAULT 1,
        sender_name TEXT,
        sender_email TEXT,
        smtp_host TEXT,
        smtp_port INTEGER DEFAULT 587,
        smtp_security TEXT CHECK(smtp_security IN ('none','ssl','tls','starttls')) DEFAULT 'starttls',
        smtp_credential_id INTEGER,
        instagram_handle TEXT,
        instagram_credential_id INTEGER,
        tiktok_handle TEXT,
        tiktok_credential_id INTEGER,
        captcha_2_credential_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id),
        FOREIGN KEY(smtp_credential_id) REFERENCES client_credentials(id),
        FOREIGN KEY(instagram_credential_id) REFERENCES client_credentials(id),
        FOREIGN KEY(tiktok_credential_id) REFERENCES client_credentials(id),
        FOREIGN KEY(captcha_2_credential_id) REFERENCES client_credentials(id)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_settings_enabled ON outbound_settings(outbound_enabled)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_settings_worker_mode ON outbound_settings(worker_mode)`);

    // Campaign controller tables (DD3)
    db.run(`CREATE TABLE IF NOT EXISTS outbound_campaigns (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        campaign_name TEXT NOT NULL,
        offer TEXT,
        target_segment TEXT,
        message_angle TEXT,
        channels_json TEXT,
        worker_mode TEXT CHECK(worker_mode IN ('manual','auto')) DEFAULT 'auto',
        approval_status TEXT CHECK(approval_status IN ('pending','approved','rejected')) DEFAULT 'pending',
        status TEXT CHECK(status IN ('draft','active','paused','completed','archived')) DEFAULT 'draft',
        start_date TEXT,
        end_date TEXT,
        created_by TEXT,
        approved_by TEXT,
        approved_at DATETIME,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_client_status ON outbound_campaigns(client_id, status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_approval ON outbound_campaigns(approval_status)`);

    db.run(`CREATE TABLE IF NOT EXISTS outbound_campaign_workers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id TEXT NOT NULL,
        worker_name TEXT NOT NULL,
        enabled INTEGER DEFAULT 1,
        daily_cap INTEGER,
        schedule_override TEXT,
        status TEXT CHECK(status IN ('ready','running','paused','failed')) DEFAULT 'ready',
        last_error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(campaign_id) REFERENCES outbound_campaigns(id),
        UNIQUE(campaign_id, worker_name)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS outbound_campaign_targets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id TEXT NOT NULL,
        target_type TEXT CHECK(target_type IN ('prospect','social_user','manual')) NOT NULL,
        target_ref_id TEXT NOT NULL,
        platform TEXT CHECK(platform IN ('email','whatsapp','instagram','tiktok','contact_form')) NOT NULL,
        priority INTEGER DEFAULT 50,
        state TEXT CHECK(state IN ('not_contacted','queued','sent','replied','converted','blocked')) DEFAULT 'not_contacted',
        last_contact_at DATETIME,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(campaign_id) REFERENCES outbound_campaigns(id),
        UNIQUE(campaign_id, target_type, target_ref_id, platform)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_targets_campaign_state ON outbound_campaign_targets(campaign_id, state)`);

    db.run(`CREATE TABLE IF NOT EXISTS outbound_campaign_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        worker_name TEXT,
        status TEXT CHECK(status IN ('queued','running','success','failed','skipped')) DEFAULT 'queued',
        payload_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_events_campaign_date ON outbound_campaign_events(campaign_id, created_at DESC)`);

    // Competitor exclusion guardrails (DD4)
    db.run(`CREATE TABLE IF NOT EXISTS outbound_exclusion_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        excluded_client_id TEXT,
        rule_type TEXT CHECK(rule_type IN ('domain','keyword','email','phone','social_handle','company_name')) NOT NULL,
        rule_value TEXT NOT NULL COLLATE NOCASE,
        reason TEXT,
        is_active INTEGER DEFAULT 1,
        created_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(client_id),
        FOREIGN KEY(excluded_client_id) REFERENCES clients(client_id),
        UNIQUE(client_id, rule_type, rule_value)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_exclusion_client_active ON outbound_exclusion_rules(client_id, is_active)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_exclusion_pair_active ON outbound_exclusion_rules(client_id, excluded_client_id, is_active)`);

    db.run(`CREATE TABLE IF NOT EXISTS outbound_shared_blocklist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        block_type TEXT CHECK(block_type IN ('domain','email','phone','social_handle','company_name','website','profile_url')) NOT NULL,
        block_value TEXT NOT NULL COLLATE NOCASE,
        source_client_id TEXT,
        reason TEXT,
        expires_at DATETIME,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(source_client_id) REFERENCES clients(client_id),
        UNIQUE(block_type, block_value)
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_blocklist_active_expiry ON outbound_shared_blocklist(is_active, expires_at)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_blocklist_source ON outbound_shared_blocklist(source_client_id)`);

        // DD7 manual override rules: approval gate + pause/resume transition guards.
        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_active_requires_approval
                BEFORE UPDATE OF status ON outbound_campaigns
                FOR EACH ROW
                WHEN NEW.status = 'active'
                         AND NEW.status <> OLD.status
                         AND NEW.approval_status <> 'approved'
                BEGIN
                    SELECT RAISE(ABORT, 'outbound campaign must be approved before status=active');
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_active_transition_gate
                BEFORE UPDATE OF status ON outbound_campaigns
                FOR EACH ROW
                WHEN NEW.status = 'active'
                         AND NEW.status <> OLD.status
                         AND OLD.status NOT IN ('draft', 'paused')
                BEGIN
                    SELECT RAISE(ABORT, 'outbound campaign active transition allowed only from draft or paused');
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_manual_requires_worker_on_activate
                BEFORE UPDATE OF status ON outbound_campaigns
                FOR EACH ROW
                WHEN NEW.status = 'active'
                         AND NEW.status <> OLD.status
                         AND NEW.worker_mode = 'manual'
                         AND (SELECT COUNT(1)
                                    FROM outbound_campaign_workers w
                                    WHERE w.campaign_id = NEW.id AND COALESCE(w.enabled, 1) = 1) = 0
                BEGIN
                    SELECT RAISE(ABORT, 'manual worker_mode requires at least one enabled outbound_campaign_worker before activate/resume');
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_manual_switch_requires_worker
                BEFORE UPDATE OF worker_mode ON outbound_campaigns
                FOR EACH ROW
                WHEN OLD.status = 'active'
                         AND NEW.worker_mode = 'manual'
                         AND (SELECT COUNT(1)
                                    FROM outbound_campaign_workers w
                                    WHERE w.campaign_id = NEW.id AND COALESCE(w.enabled, 1) = 1) = 0
                BEGIN
                    SELECT RAISE(ABORT, 'cannot switch active campaign to manual mode without enabled worker');
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_pause_requires_active
                BEFORE UPDATE OF status ON outbound_campaigns
                FOR EACH ROW
                WHEN NEW.status = 'paused'
                         AND NEW.status <> OLD.status
                         AND OLD.status <> 'active'
                BEGIN
                    SELECT RAISE(ABORT, 'pause transition allowed only from active campaign');
                END`);

        // DD8 compliance policy: channel cooldown + do_not_contact propagation + complaint handling.
        db.run(`CREATE TABLE IF NOT EXISTS outbound_do_not_contact (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT NOT NULL,
                channel TEXT CHECK(channel IN ('all','email','whatsapp','instagram','tiktok','contact_form')) DEFAULT 'all',
                contact_key TEXT NOT NULL COLLATE NOCASE,
                source TEXT CHECK(source IN ('manual','reply_stop','complaint','bounce','system')) DEFAULT 'manual',
                reason TEXT,
                is_active INTEGER DEFAULT 1,
                propagated_from_client_id TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(client_id) REFERENCES clients(client_id),
                FOREIGN KEY(propagated_from_client_id) REFERENCES clients(client_id),
                UNIQUE(client_id, channel, contact_key)
        )`);

        db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_dnc_client_channel_active ON outbound_do_not_contact(client_id, channel, is_active)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_dnc_contact_key ON outbound_do_not_contact(contact_key)`);

        db.run(`CREATE TABLE IF NOT EXISTS outbound_complaints (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT NOT NULL,
                campaign_id TEXT,
                target_ref_id TEXT NOT NULL,
                platform TEXT CHECK(platform IN ('email','whatsapp','instagram','tiktok','contact_form')) NOT NULL,
                severity TEXT CHECK(severity IN ('low','medium','high','critical')) DEFAULT 'high',
                complaint_type TEXT CHECK(complaint_type IN ('spam','opt_out','abuse','legal','other')) DEFAULT 'other',
                message TEXT,
                status TEXT CHECK(status IN ('open','resolved','dismissed')) DEFAULT 'open',
                reported_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                resolved_at DATETIME,
                created_by TEXT,
                FOREIGN KEY(client_id) REFERENCES clients(client_id),
                FOREIGN KEY(campaign_id) REFERENCES outbound_campaigns(id)
        )`);

        db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_complaints_client_status ON outbound_complaints(client_id, status, severity)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_complaints_target ON outbound_complaints(target_ref_id)`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_target_cooldown_guard
                BEFORE UPDATE OF state ON outbound_campaign_targets
                FOR EACH ROW
                WHEN NEW.state IN ('queued','sent')
                         AND NEW.state <> OLD.state
                         AND OLD.last_contact_at IS NOT NULL
                         AND (
                             (
                                 NEW.platform = 'email'
                                 AND ((julianday(CURRENT_TIMESTAMP) - julianday(OLD.last_contact_at)) * 24.0) <
                                         COALESCE(
                                             (
                                                 SELECT os.email_cooldown_hours
                                                 FROM outbound_settings os
                                                 JOIN outbound_campaigns c ON c.client_id = os.client_id
                                                 WHERE c.id = NEW.campaign_id
                                             ),
                                             72
                                         )
                             )
                             OR
                             (
                                 NEW.platform IN ('whatsapp','instagram','tiktok')
                                 AND ((julianday(CURRENT_TIMESTAMP) - julianday(OLD.last_contact_at)) * 24.0) <
                                         COALESCE(
                                             (
                                                 SELECT os.dm_cooldown_hours
                                                 FROM outbound_settings os
                                                 JOIN outbound_campaigns c ON c.client_id = os.client_id
                                                 WHERE c.id = NEW.campaign_id
                                             ),
                                             48
                                         )
                             )
                         )
                BEGIN
                    SELECT RAISE(ABORT, 'cooldown active for outbound target channel');
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_target_dnc_guard
                BEFORE UPDATE OF state ON outbound_campaign_targets
                FOR EACH ROW
                WHEN NEW.state IN ('queued','sent')
                         AND NEW.state <> OLD.state
                         AND EXISTS (
                             SELECT 1
                             FROM outbound_campaigns c
                             JOIN outbound_do_not_contact d ON d.client_id = c.client_id
                             WHERE c.id = NEW.campaign_id
                                 AND d.is_active = 1
                                 AND d.contact_key = NEW.target_ref_id
                                 AND (d.channel = 'all' OR d.channel = NEW.platform)
                         )
                BEGIN
                    SELECT RAISE(ABORT, 'do_not_contact active for outbound target');
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_target_block_propagates_dnc
                AFTER UPDATE OF state ON outbound_campaign_targets
                FOR EACH ROW
                WHEN NEW.state = 'blocked'
                         AND NEW.state <> OLD.state
                BEGIN
                    INSERT INTO outbound_do_not_contact (
                        client_id, channel, contact_key, source, reason, is_active,
                        propagated_from_client_id, created_at, updated_at
                    )
                    SELECT c.client_id, NEW.platform, NEW.target_ref_id, 'system',
                                 COALESCE(NEW.notes, 'blocked_target'), 1,
                                 c.client_id, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    FROM outbound_campaigns c
                    WHERE c.id = NEW.campaign_id
                    ON CONFLICT(client_id, channel, contact_key) DO UPDATE SET
                        is_active = 1,
                        source = 'system',
                        reason = COALESCE(excluded.reason, outbound_do_not_contact.reason),
                        updated_at = CURRENT_TIMESTAMP;
                END`);

        db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_complaint_apply_policy
                AFTER INSERT ON outbound_complaints
                FOR EACH ROW
                BEGIN
                    INSERT INTO outbound_do_not_contact (
                        client_id, channel, contact_key, source, reason, is_active,
                        propagated_from_client_id, created_at, updated_at
                    )
                    VALUES (
                        NEW.client_id, 'all', NEW.target_ref_id, 'complaint',
                        COALESCE(NEW.complaint_type, 'complaint'), 1,
                        NEW.client_id, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    )
                    ON CONFLICT(client_id, channel, contact_key) DO UPDATE SET
                        is_active = 1,
                        source = 'complaint',
                        reason = COALESCE(excluded.reason, outbound_do_not_contact.reason),
                        updated_at = CURRENT_TIMESTAMP;

                    UPDATE outbound_campaign_targets
                    SET state = 'blocked',
                            notes = TRIM(COALESCE(notes, '') || ' [complaint #' || NEW.id || ']'),
                            updated_at = CURRENT_TIMESTAMP
                    WHERE target_ref_id = NEW.target_ref_id
                        AND campaign_id IN (SELECT id FROM outbound_campaigns WHERE client_id = NEW.client_id)
                        AND state <> 'blocked';

                    UPDATE outbound_campaigns
                    SET status = 'paused',
                            notes = TRIM(COALESCE(notes, '') || ' [auto-paused complaint #' || NEW.id || ']'),
                            updated_at = CURRENT_TIMESTAMP
                    WHERE NEW.campaign_id IS NOT NULL
                        AND id = NEW.campaign_id
                        AND status = 'active'
                        AND NEW.severity IN ('high', 'critical')
                        AND COALESCE(
                            (SELECT os.complaint_auto_pause FROM outbound_settings os WHERE os.client_id = NEW.client_id),
                            1
                        ) = 1;

                    UPDATE outbound_campaigns
                    SET status = 'paused',
                            notes = TRIM(COALESCE(notes, '') || ' [auto-paused complaint #' || NEW.id || ']'),
                            updated_at = CURRENT_TIMESTAMP
                    WHERE NEW.campaign_id IS NULL
                        AND client_id = NEW.client_id
                        AND status = 'active'
                        AND NEW.severity = 'critical'
                        AND COALESCE(
                            (SELECT os.complaint_auto_pause FROM outbound_settings os WHERE os.client_id = NEW.client_id),
                            1
                        ) = 1;

                    INSERT INTO outbound_campaign_events (
                        campaign_id, event_type, worker_name, status, payload_json, created_at
                    )
                    SELECT NEW.campaign_id,
                                 'complaint_auto_pause',
                                 'compliance',
                                 'success',
                                 '{"complaint_id":' || NEW.id || ',"severity":"' || NEW.severity || '"}',
                                 CURRENT_TIMESTAMP
                    WHERE NEW.campaign_id IS NOT NULL
                        AND NEW.severity IN ('high', 'critical');
                END`);

                // DD9 data contract: outbound daily report per client.
                db.run(`CREATE TABLE IF NOT EXISTS outbound_daily_reports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    client_id TEXT NOT NULL,
                    report_date TEXT NOT NULL,
                    report_timezone TEXT DEFAULT 'Asia/Jakarta',
                    report_version TEXT DEFAULT 'v1',
                    prospects_found INTEGER DEFAULT 0,
                    emails_sent INTEGER DEFAULT 0,
                    dm_sent INTEGER DEFAULT 0,
                    forms_submitted INTEGER DEFAULT 0,
                    replies_count INTEGER DEFAULT 0,
                    conversions_count INTEGER DEFAULT 0,
                    blockers_count INTEGER DEFAULT 0,
                    blockers_json TEXT,
                    notes TEXT,
                    generated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY(client_id) REFERENCES clients(client_id),
                    UNIQUE(client_id, report_date)
                )`);

                db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_daily_reports_date ON outbound_daily_reports(report_date)`);
                db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_daily_reports_conversions ON outbound_daily_reports(client_id, report_date, conversions_count)`);

                db.run(`CREATE TABLE IF NOT EXISTS outbound_daily_report_channels (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    client_id TEXT NOT NULL,
                    report_date TEXT NOT NULL,
                    channel TEXT CHECK(channel IN ('email','whatsapp','instagram','tiktok','contact_form','other')) NOT NULL,
                    sent_count INTEGER DEFAULT 0,
                    reply_count INTEGER DEFAULT 0,
                    conversion_count INTEGER DEFAULT 0,
                    blocker_count INTEGER DEFAULT 0,
                    notes TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY(client_id) REFERENCES clients(client_id),
                    UNIQUE(client_id, report_date, channel)
                )`);

                db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_daily_channels_client_date ON outbound_daily_report_channels(client_id, report_date)`);
                db.run(`CREATE INDEX IF NOT EXISTS idx_outbound_daily_channels_channel ON outbound_daily_report_channels(channel)`);

                db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_reports_nonnegative_insert
                    BEFORE INSERT ON outbound_daily_reports
                    FOR EACH ROW
                    WHEN NEW.prospects_found < 0
                         OR NEW.emails_sent < 0
                         OR NEW.dm_sent < 0
                         OR NEW.forms_submitted < 0
                         OR NEW.replies_count < 0
                         OR NEW.conversions_count < 0
                         OR NEW.blockers_count < 0
                    BEGIN
                        SELECT RAISE(ABORT, 'outbound_daily_reports metrics must be >= 0');
                    END`);

                db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_reports_nonnegative_update
                    BEFORE UPDATE ON outbound_daily_reports
                    FOR EACH ROW
                    WHEN NEW.prospects_found < 0
                         OR NEW.emails_sent < 0
                         OR NEW.dm_sent < 0
                         OR NEW.forms_submitted < 0
                         OR NEW.replies_count < 0
                         OR NEW.conversions_count < 0
                         OR NEW.blockers_count < 0
                    BEGIN
                        SELECT RAISE(ABORT, 'outbound_daily_reports metrics must be >= 0');
                    END`);

                db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_channels_nonnegative_insert
                    BEFORE INSERT ON outbound_daily_report_channels
                    FOR EACH ROW
                    WHEN NEW.sent_count < 0
                         OR NEW.reply_count < 0
                         OR NEW.conversion_count < 0
                         OR NEW.blocker_count < 0
                    BEGIN
                        SELECT RAISE(ABORT, 'outbound_daily_report_channels metrics must be >= 0');
                    END`);

                db.run(`CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_channels_nonnegative_update
                    BEFORE UPDATE ON outbound_daily_report_channels
                    FOR EACH ROW
                    WHEN NEW.sent_count < 0
                         OR NEW.reply_count < 0
                         OR NEW.conversion_count < 0
                         OR NEW.blocker_count < 0
                    BEGIN
                        SELECT RAISE(ABORT, 'outbound_daily_report_channels metrics must be >= 0');
                    END`);

    // DD5 unique keys are added opportunistically to avoid breaking bootstrap when Phase 1 tables are absent.
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_prospect_unique_client_email ON prospect_database(client_id, email)
        WHERE email IS NOT NULL AND TRIM(email) <> ''`, (err) => {
        if (err && !String(err.message || '').includes('no such table')) {
            console.warn('[db-init] add prospect email unique index warning:', err.message);
        }
    });

    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_prospect_unique_client_phone ON prospect_database(client_id, phone)
        WHERE phone IS NOT NULL AND TRIM(phone) <> ''`, (err) => {
        if (err && !String(err.message || '').includes('no such table')) {
            console.warn('[db-init] add prospect phone unique index warning:', err.message);
        }
    });

    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_target_users_unique_client_platform_username ON target_users(client_id, platform, username)
        WHERE username IS NOT NULL AND TRIM(username) <> ''`, (err) => {
        if (err && !String(err.message || '').includes('no such table')) {
            console.warn('[db-init] add target users unique index warning:', err.message);
        }
    });

    // ─── Phase 1: Core outbound tables ───────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS prospect_database (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        business_name TEXT,
        contact_name TEXT,
        email TEXT,
        phone TEXT,
        website TEXT,
        google_business_id TEXT,
        source TEXT CHECK(source IN ('google_business','web_scraping','linkedin','manual','social')),
        location TEXT,
        industry TEXT,
        score_hot INTEGER DEFAULT 0,
        score_warm INTEGER DEFAULT 0,
        score_cold INTEGER DEFAULT 0,
        contacted BOOLEAN DEFAULT 0,
        contacted_at TEXT,
        responded BOOLEAN DEFAULT 0,
        notes TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(client_id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS target_users (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        platform TEXT CHECK(platform IN ('instagram','tiktok')),
        username TEXT NOT NULL,
        display_name TEXT,
        profile_url TEXT,
        bio_text TEXT,
        location_hint TEXT,
        niche_tags TEXT,
        follower_count INTEGER DEFAULT 0,
        following_count INTEGER DEFAULT 0,
        is_private BOOLEAN DEFAULT 0,
        is_business BOOLEAN DEFAULT 0,
        engagement_hint TEXT CHECK(engagement_hint IN ('low','medium','high')) DEFAULT 'low',
        buying_signal TEXT CHECK(buying_signal IN ('none','weak','strong')) DEFAULT 'none',
        competitor_flag BOOLEAN DEFAULT 0,
        fit_score INTEGER DEFAULT 0,
        segment TEXT CHECK(segment IN ('decision_maker','influencer','community')),
        relevance_score INTEGER DEFAULT 5,
        engagement_status TEXT CHECK(engagement_status IN ('not_contacted','warming','dm_sent','replied','converted','do_not_contact')) DEFAULT 'not_contacted',
        found_via TEXT CHECK(found_via IN ('hashtag','keyword','location','follower_of')),
        found_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(client_id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS sent_emails (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        prospect_id TEXT,
        campaign_id TEXT,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
        opened BOOLEAN DEFAULT 0,
        clicked BOOLEAN DEFAULT 0,
        replied BOOLEAN DEFAULT 0,
        bounced BOOLEAN DEFAULT 0,
        bounce_type TEXT CHECK(bounce_type IN ('hard','soft')),
        error_message TEXT,
        FOREIGN KEY (client_id) REFERENCES clients(client_id),
        FOREIGN KEY (prospect_id) REFERENCES prospect_database(id),
        FOREIGN KEY (campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS dm_sent_log (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        target_user_id TEXT,
        campaign_id TEXT,
        platform TEXT CHECK(platform IN ('instagram','tiktok','whatsapp')),
        message_content TEXT NOT NULL,
        sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
        status TEXT CHECK(status IN ('sent','failed','blocked')) DEFAULT 'sent',
        error_message TEXT,
        replied BOOLEAN DEFAULT 0,
        replied_at TEXT,
        FOREIGN KEY (client_id) REFERENCES clients(client_id),
        FOREIGN KEY (target_user_id) REFERENCES target_users(id),
        FOREIGN KEY (campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS contact_form_submissions (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        prospect_id TEXT,
        campaign_id TEXT,
        website_url TEXT NOT NULL,
        form_url TEXT NOT NULL,
        message_submitted TEXT,
        submitted_at TEXT DEFAULT CURRENT_TIMESTAMP,
        captcha_solved BOOLEAN DEFAULT 0,
        status TEXT CHECK(status IN ('submitted','failed','bounced')) DEFAULT 'submitted',
        error_message TEXT,
        FOREIGN KEY (client_id) REFERENCES clients(client_id),
        FOREIGN KEY (prospect_id) REFERENCES prospect_database(id),
        FOREIGN KEY (campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS audience_imports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        campaign_id TEXT,
        import_source TEXT CHECK(import_source IN ('csv','sheets','manual','api')) NOT NULL,
        filename TEXT,
        total_rows INTEGER DEFAULT 0,
        imported_rows INTEGER DEFAULT 0,
        skipped_rows INTEGER DEFAULT 0,
        duplicate_rows INTEGER DEFAULT 0,
        import_status TEXT CHECK(import_status IN ('pending','processing','completed','failed')) DEFAULT 'pending',
        error_log TEXT,
        imported_by TEXT,
        imported_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(client_id),
        FOREIGN KEY (campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS attribution_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        campaign_id TEXT,
        prospect_id TEXT,
        target_user_id TEXT,
        event_type TEXT CHECK(event_type IN ('first_touch','last_touch','conversion','reply','click','open')) NOT NULL,
        channel TEXT CHECK(channel IN ('email','instagram','tiktok','whatsapp','contact_form')) NOT NULL,
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        occurred_at TEXT DEFAULT CURRENT_TIMESTAMP,
        metadata_json TEXT,
        FOREIGN KEY (client_id) REFERENCES clients(client_id),
        FOREIGN KEY (campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS conversion_tracking (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        campaign_id TEXT,
        prospect_id TEXT,
        target_user_id TEXT,
        channel TEXT CHECK(channel IN ('email','instagram','tiktok','whatsapp','contact_form')) NOT NULL,
        conversion_type TEXT CHECK(conversion_type IN ('lead','reply','meeting','deal','other')) NOT NULL,
        revenue_proxy REAL DEFAULT 0,
        first_touch_at TEXT,
        last_touch_at TEXT,
        converted_at TEXT DEFAULT CURRENT_TIMESTAMP,
        notes TEXT,
        FOREIGN KEY (client_id) REFERENCES clients(client_id),
        FOREIGN KEY (campaign_id) REFERENCES outbound_campaigns(id)
    )`);

    // Phase 1 minimum indexes
    db.run(`CREATE INDEX IF NOT EXISTS idx_prospect_client_contacted ON prospect_database(client_id, contacted)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_prospect_client_score ON prospect_database(client_id, score_hot, score_warm)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_sent_emails_client_sent_at ON sent_emails(client_id, sent_at)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_target_users_client_platform_status ON target_users(client_id, platform, engagement_status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_attribution_client_channel ON attribution_events(client_id, channel, event_type)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_conversion_client_channel ON conversion_tracking(client_id, channel)`);

    console.log("Database SQLite Agency OS v2 berhasil diinisialisasi.");
});

db.close();
