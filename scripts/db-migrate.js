// scripts/db-migrate.js
// Migrate database schema to add Phase 1 & 2 required columns
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

console.log('🔧 Running database migration...\n');

const migrations = [
    {
        name: 'Add email_reporting to clients',
        sql: `ALTER TABLE clients ADD COLUMN email_reporting TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add telegram_chat_id to clients', 
        sql: `ALTER TABLE clients ADD COLUMN telegram_chat_id TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add conversion_goals to clients',
        sql: `ALTER TABLE clients ADD COLUMN conversion_goals TEXT DEFAULT '["lead_form"]'`,
        check: true
    },
    {
        name: 'Add kpi_targets to clients',
        sql: `ALTER TABLE clients ADD COLUMN kpi_targets TEXT DEFAULT '{}'`,
        check: true
    },
    {
        name: 'Add memory_path to clients',
        sql: `ALTER TABLE clients ADD COLUMN memory_path TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add rag_path to clients',
        sql: `ALTER TABLE clients ADD COLUMN rag_path TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add wp_api_credentials to clients',
        sql: `ALTER TABLE clients ADD COLUMN wp_api_credentials TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Create table client_objectives if not exists',
        sql: `CREATE TABLE IF NOT EXISTS client_objectives (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            objective_type TEXT,
            objective_value TEXT,
            kpi_name TEXT,
            kpi_target REAL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`,
        check: false
    },
    {
        name: 'Create table email_report_log if not exists',
        sql: `CREATE TABLE IF NOT EXISTS email_report_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            report_type TEXT,
            sent_to TEXT,
            sent_at DATETIME,
            status TEXT,
            error_msg TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`,
        check: false
    },
    {
        name: 'Fix daily_activity table - add client_id and other columns',
        sql: `CREATE TABLE IF NOT EXISTS daily_activity_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            activity_date DATETIME DEFAULT CURRENT_TIMESTAMP,
            activity_type TEXT,
            platform TEXT,
            data TEXT,
            status TEXT,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`,
        check: false
    },
    {
        name: 'Add platform_type to clients',
        sql: `ALTER TABLE clients ADD COLUMN platform_type TEXT DEFAULT 'wordpress'`,
        check: true
    },
    {
        name: 'Add platform_credentials to clients',
        sql: `ALTER TABLE clients ADD COLUMN platform_credentials TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add featured_image_folder_link to clients',
        sql: `ALTER TABLE clients ADD COLUMN featured_image_folder_link TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add sheet_id to clients',
        sql: `ALTER TABLE clients ADD COLUMN sheet_id TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Create article_publications table for tracking',
        sql: `CREATE TABLE IF NOT EXISTS article_publications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            keyword_id INTEGER,
            title TEXT,
            slug TEXT,
            article_url TEXT,
            platform TEXT,
            published_at DATETIME,
            status TEXT,
            rank_math_score INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id),
            FOREIGN KEY(keyword_id) REFERENCES keywords(id)
        )`,
        check: false
    },
    {
        name: 'Create conversion_funnel_snapshots table',
        sql: `CREATE TABLE IF NOT EXISTS conversion_funnel_snapshots (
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
        )`,
        check: false
    },
    {
        name: 'Create competitor_snapshots table',
        sql: `CREATE TABLE IF NOT EXISTS competitor_snapshots (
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
        )`,
        check: false
    },
    {
        name: 'Create client_strategy_snapshots table',
        sql: `CREATE TABLE IF NOT EXISTS client_strategy_snapshots (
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
        )`,
        check: false
    },
    {
        name: 'Create report_approval_queue table',
        sql: `CREATE TABLE IF NOT EXISTS report_approval_queue (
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
        )`,
        check: false
    },
    {
        name: 'Create client_credentials table if not exists',
        sql: `CREATE TABLE IF NOT EXISTS client_credentials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            platform TEXT NOT NULL,
            account_id TEXT,
            google_email TEXT,
            refresh_token TEXT,
            client_oauth_id TEXT,
            client_oauth_secret TEXT,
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
        )`,
        check: false
    },
    {
        name: 'Add secret_encrypted to client_credentials',
        sql: `ALTER TABLE client_credentials ADD COLUMN secret_encrypted TEXT DEFAULT NULL`,
        check: true
    },
    {
        name: 'Add secret_updated_at to client_credentials',
        sql: `ALTER TABLE client_credentials ADD COLUMN secret_updated_at DATETIME`,
        check: true
    },
    {
        name: 'Create indexes for client_credentials',
        sql: `CREATE INDEX IF NOT EXISTS idx_cc_client ON client_credentials(client_id);
              CREATE INDEX IF NOT EXISTS idx_cc_platform ON client_credentials(platform);
              CREATE INDEX IF NOT EXISTS idx_cc_active ON client_credentials(is_active);`,
        check: false
    },
    {
        name: 'Create outbound_settings table (safe, no plaintext secrets)',
        sql: `CREATE TABLE IF NOT EXISTS outbound_settings (
            client_id TEXT PRIMARY KEY,
            outbound_enabled INTEGER DEFAULT 0,
            worker_mode TEXT CHECK(worker_mode IN ('manual','auto')) DEFAULT 'auto',
            daily_email_limit INTEGER DEFAULT 50,
            daily_form_limit INTEGER DEFAULT 30,
            daily_dm_limit INTEGER DEFAULT 20,
            daily_like_limit INTEGER DEFAULT 50,
            daily_follow_limit INTEGER DEFAULT 20,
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
        )`,
        check: false
    },
    {
        name: 'Create indexes for outbound_settings',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_settings_enabled ON outbound_settings(outbound_enabled);
              CREATE INDEX IF NOT EXISTS idx_outbound_settings_worker_mode ON outbound_settings(worker_mode);`,
        check: false
    },
    {
        name: 'Add email_cooldown_hours to outbound_settings',
        sql: `ALTER TABLE outbound_settings ADD COLUMN email_cooldown_hours INTEGER DEFAULT 72`,
        check: true
    },
    {
        name: 'Add dm_cooldown_hours to outbound_settings',
        sql: `ALTER TABLE outbound_settings ADD COLUMN dm_cooldown_hours INTEGER DEFAULT 48`,
        check: true
    },
    {
        name: 'Add complaint_auto_pause to outbound_settings',
        sql: `ALTER TABLE outbound_settings ADD COLUMN complaint_auto_pause INTEGER DEFAULT 1`,
        check: true
    },
    {
        name: 'Create outbound_campaigns table',
        sql: `CREATE TABLE IF NOT EXISTS outbound_campaigns (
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
        )`,
        check: false
    },
    {
        name: 'Create indexes for outbound_campaigns',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_client_status ON outbound_campaigns(client_id, status);
              CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_approval ON outbound_campaigns(approval_status);
              CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_window ON outbound_campaigns(start_date, end_date);`,
        check: false
    },
    {
        name: 'Create outbound_campaign_workers table',
        sql: `CREATE TABLE IF NOT EXISTS outbound_campaign_workers (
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
        )`,
        check: false
    },
    {
        name: 'Create outbound_campaign_targets table',
        sql: `CREATE TABLE IF NOT EXISTS outbound_campaign_targets (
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
        )`,
        check: false
    },
    {
        name: 'Create indexes for outbound_campaign_targets',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_targets_campaign_state ON outbound_campaign_targets(campaign_id, state);
              CREATE INDEX IF NOT EXISTS idx_outbound_targets_platform ON outbound_campaign_targets(platform);`,
        check: false
    },
    {
        name: 'Create outbound_campaign_events table',
        sql: `CREATE TABLE IF NOT EXISTS outbound_campaign_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            campaign_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            worker_name TEXT,
            status TEXT CHECK(status IN ('queued','running','success','failed','skipped')) DEFAULT 'queued',
            payload_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(campaign_id) REFERENCES outbound_campaigns(id)
        )`,
        check: false
    },
    {
        name: 'Create indexes for outbound_campaign_events',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_events_campaign_date ON outbound_campaign_events(campaign_id, created_at DESC);
              CREATE INDEX IF NOT EXISTS idx_outbound_events_status ON outbound_campaign_events(status);`,
        check: false
    },
    {
        name: 'Create outbound_exclusion_rules table',
        sql: `CREATE TABLE IF NOT EXISTS outbound_exclusion_rules (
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
        )`,
        check: false
    },
    {
        name: 'Create indexes for outbound_exclusion_rules',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_exclusion_client_active ON outbound_exclusion_rules(client_id, is_active)`,
        check: false
    },
    {
        name: 'Create index idx_outbound_exclusion_pair_active',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_exclusion_pair_active ON outbound_exclusion_rules(client_id, excluded_client_id, is_active)`,
        check: false
    },
    {
        name: 'Create outbound_shared_blocklist table',
        sql: `CREATE TABLE IF NOT EXISTS outbound_shared_blocklist (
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
        )`,
        check: false
    },
    {
        name: 'Create indexes for outbound_shared_blocklist',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_blocklist_active_expiry ON outbound_shared_blocklist(is_active, expires_at)`,
        check: false
    },
    {
        name: 'Create index idx_outbound_blocklist_source',
        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_blocklist_source ON outbound_shared_blocklist(source_client_id)`,
        check: false
    },
        {
                name: 'DD7 trigger active requires approved campaign',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_active_requires_approval
                            BEFORE UPDATE OF status ON outbound_campaigns
                            FOR EACH ROW
                            WHEN NEW.status = 'active'
                                     AND NEW.status <> OLD.status
                                     AND NEW.approval_status <> 'approved'
                            BEGIN
                                SELECT RAISE(ABORT, 'outbound campaign must be approved before status=active');
                            END`,
                check: false
        },
        {
                name: 'DD7 trigger active transition gate',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_active_transition_gate
                            BEFORE UPDATE OF status ON outbound_campaigns
                            FOR EACH ROW
                            WHEN NEW.status = 'active'
                                     AND NEW.status <> OLD.status
                                     AND OLD.status NOT IN ('draft', 'paused')
                            BEGIN
                                SELECT RAISE(ABORT, 'outbound campaign active transition allowed only from draft or paused');
                            END`,
                check: false
        },
        {
                name: 'DD7 trigger manual mode requires worker on activate',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_manual_requires_worker_on_activate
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
                            END`,
                check: false
        },
        {
                name: 'DD7 trigger manual mode switch guard when active',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_manual_switch_requires_worker
                            BEFORE UPDATE OF worker_mode ON outbound_campaigns
                            FOR EACH ROW
                            WHEN OLD.status = 'active'
                                     AND NEW.worker_mode = 'manual'
                                     AND (SELECT COUNT(1)
                                                FROM outbound_campaign_workers w
                                                WHERE w.campaign_id = NEW.id AND COALESCE(w.enabled, 1) = 1) = 0
                            BEGIN
                                SELECT RAISE(ABORT, 'cannot switch active campaign to manual mode without enabled worker');
                            END`,
                check: false
        },
        {
                name: 'DD7 trigger pause allowed only from active',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_campaign_pause_requires_active
                            BEFORE UPDATE OF status ON outbound_campaigns
                            FOR EACH ROW
                            WHEN NEW.status = 'paused'
                                     AND NEW.status <> OLD.status
                                     AND OLD.status <> 'active'
                            BEGIN
                                SELECT RAISE(ABORT, 'pause transition allowed only from active campaign');
                            END`,
                check: false
        },
        {
                name: 'Create outbound_do_not_contact table',
                sql: `CREATE TABLE IF NOT EXISTS outbound_do_not_contact (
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
                )`,
                check: false
        },
        {
                name: 'Create indexes for outbound_do_not_contact',
                sql: `CREATE INDEX IF NOT EXISTS idx_outbound_dnc_client_channel_active ON outbound_do_not_contact(client_id, channel, is_active)`,
                check: false
        },
        {
                name: 'Create index idx_outbound_dnc_contact_key',
                sql: `CREATE INDEX IF NOT EXISTS idx_outbound_dnc_contact_key ON outbound_do_not_contact(contact_key)`,
                check: false
        },
        {
                name: 'Create outbound_complaints table',
                sql: `CREATE TABLE IF NOT EXISTS outbound_complaints (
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
                )`,
                check: false
        },
        {
                name: 'Create indexes for outbound_complaints',
                sql: `CREATE INDEX IF NOT EXISTS idx_outbound_complaints_client_status ON outbound_complaints(client_id, status, severity)`,
                check: false
        },
        {
                name: 'Create index idx_outbound_complaints_target',
                sql: `CREATE INDEX IF NOT EXISTS idx_outbound_complaints_target ON outbound_complaints(target_ref_id)`,
                check: false
        },
        {
                name: 'DD8 trigger channel cooldown guard',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_target_cooldown_guard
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
                            END`,
                check: false
        },
        {
                name: 'DD8 trigger do_not_contact guard',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_target_dnc_guard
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
                            END`,
                check: false
        },
        {
                name: 'DD8 trigger blocked target propagates do_not_contact',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_target_block_propagates_dnc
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
                            END`,
                check: false
        },
        {
                name: 'DD8 trigger complaint handling and propagation',
                sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_complaint_apply_policy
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
                            END`,
                check: false
        },
                    {
                        name: 'Create outbound_daily_reports table',
                        sql: `CREATE TABLE IF NOT EXISTS outbound_daily_reports (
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
                        )`,
                        check: false
                    },
                    {
                        name: 'Create indexes for outbound_daily_reports',
                        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_daily_reports_date ON outbound_daily_reports(report_date)`,
                        check: false
                    },
                    {
                        name: 'Create index idx_outbound_daily_reports_conversions',
                        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_daily_reports_conversions ON outbound_daily_reports(client_id, report_date, conversions_count)`,
                        check: false
                    },
                    {
                        name: 'Create outbound_daily_report_channels table',
                        sql: `CREATE TABLE IF NOT EXISTS outbound_daily_report_channels (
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
                        )`,
                        check: false
                    },
                    {
                        name: 'Create indexes for outbound_daily_report_channels',
                        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_daily_channels_client_date ON outbound_daily_report_channels(client_id, report_date)`,
                        check: false
                    },
                    {
                        name: 'Create index idx_outbound_daily_channels_channel',
                        sql: `CREATE INDEX IF NOT EXISTS idx_outbound_daily_channels_channel ON outbound_daily_report_channels(channel)`,
                        check: false
                    },
                    {
                        name: 'DD9 trigger nonnegative metrics insert',
                        sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_reports_nonnegative_insert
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
                                END`,
                        check: false
                    },
                    {
                        name: 'DD9 trigger nonnegative metrics update',
                        sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_reports_nonnegative_update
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
                                END`,
                        check: false
                    },
                    {
                        name: 'DD9 trigger nonnegative channel metrics insert',
                        sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_channels_nonnegative_insert
                                BEFORE INSERT ON outbound_daily_report_channels
                                FOR EACH ROW
                                WHEN NEW.sent_count < 0
                                     OR NEW.reply_count < 0
                                     OR NEW.conversion_count < 0
                                     OR NEW.blocker_count < 0
                                BEGIN
                                SELECT RAISE(ABORT, 'outbound_daily_report_channels metrics must be >= 0');
                                END`,
                        check: false
                    },
                    {
                        name: 'DD9 trigger nonnegative channel metrics update',
                        sql: `CREATE TRIGGER IF NOT EXISTS trg_outbound_daily_channels_nonnegative_update
                                BEFORE UPDATE ON outbound_daily_report_channels
                                FOR EACH ROW
                                WHEN NEW.sent_count < 0
                                     OR NEW.reply_count < 0
                                     OR NEW.conversion_count < 0
                                     OR NEW.blocker_count < 0
                                BEGIN
                                SELECT RAISE(ABORT, 'outbound_daily_report_channels metrics must be >= 0');
                                END`,
                        check: false
                    },
        {
                name: 'Add unique index prospect_database(client_id, email)',
                sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_prospect_unique_client_email ON prospect_database(client_id, email)
                            WHERE email IS NOT NULL AND TRIM(email) <> ''`,
                check: true
        },
    {
        name: 'Add unique index prospect_database(client_id, phone)',
        sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_prospect_unique_client_phone ON prospect_database(client_id, phone)
              WHERE phone IS NOT NULL AND TRIM(phone) <> ''`,
        check: true
    },
    {
        name: 'Add unique index target_users(client_id, platform, username)',
        sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_target_users_unique_client_platform_username ON target_users(client_id, platform, username)
              WHERE username IS NOT NULL AND TRIM(username) <> ''`,
        check: true
    },

    // ─── Phase 1: Core outbound tables ───────────────────────────────────────
    {
        name: 'Phase1 Create prospect_database',
        sql: `CREATE TABLE IF NOT EXISTS prospect_database (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create target_users',
        sql: `CREATE TABLE IF NOT EXISTS target_users (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create sent_emails',
        sql: `CREATE TABLE IF NOT EXISTS sent_emails (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create dm_sent_log',
        sql: `CREATE TABLE IF NOT EXISTS dm_sent_log (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create contact_form_submissions',
        sql: `CREATE TABLE IF NOT EXISTS contact_form_submissions (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create audience_imports',
        sql: `CREATE TABLE IF NOT EXISTS audience_imports (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create attribution_events',
        sql: `CREATE TABLE IF NOT EXISTS attribution_events (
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
        )`,
        check: false
    },
    {
        name: 'Phase1 Create conversion_tracking',
        sql: `CREATE TABLE IF NOT EXISTS conversion_tracking (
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
        )`,
        check: false
    },
    // Phase 1 minimum indexes
    {
        name: 'Phase1 Index prospect_database(client_id, contacted)',
        sql: `CREATE INDEX IF NOT EXISTS idx_prospect_client_contacted ON prospect_database(client_id, contacted)`,
        check: false
    },
    {
        name: 'Phase1 Index prospect_database(client_id, score_hot, score_warm)',
        sql: `CREATE INDEX IF NOT EXISTS idx_prospect_client_score ON prospect_database(client_id, score_hot, score_warm)`,
        check: false
    },
    {
        name: 'Phase1 Index sent_emails(client_id, sent_at)',
        sql: `CREATE INDEX IF NOT EXISTS idx_sent_emails_client_sent_at ON sent_emails(client_id, sent_at)`,
        check: false
    },
    {
        name: 'Phase1 Index target_users(client_id, platform, engagement_status)',
        sql: `CREATE INDEX IF NOT EXISTS idx_target_users_client_platform_status ON target_users(client_id, platform, engagement_status)`,
        check: false
    },
    {
        name: 'Phase1 Index attribution_events(client_id, channel, event_type)',
        sql: `CREATE INDEX IF NOT EXISTS idx_attribution_client_channel ON attribution_events(client_id, channel, event_type)`,
        check: false
    },
    {
        name: 'Phase1 Index conversion_tracking(client_id, channel)',
        sql: `CREATE INDEX IF NOT EXISTS idx_conversion_client_channel ON conversion_tracking(client_id, channel)`,
        check: false
    },
    {
        name: 'Phase1 Index conversion_tracking(client_id, channel)',
        sql: `CREATE INDEX IF NOT EXISTS idx_conversion_client_channel ON conversion_tracking(client_id, channel)`,
        check: false
    },
    // ─────────────────────────────────────────────────────────────────────────────
    // CLIENT DIAGNOSIS SYSTEM - Phase 1
    // ─────────────────────────────────────────────────────────────────────────────
    {
        name: 'Create client_business_context table',
        sql: `CREATE TABLE IF NOT EXISTS client_business_context (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL UNIQUE,
            diagnosis_version TEXT DEFAULT 'v1',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            -- Website Analysis
            website_url TEXT,
            website_business_name TEXT,
            website_tagline TEXT,
            website_services TEXT,
            website_meta_title TEXT,
            website_meta_description TEXT,
            website_speed_score INTEGER,
            website_tech_signals TEXT,

            -- Competitor Research
            competitors TEXT,
            market_position TEXT,

            -- Phase 3: Division Baselines (current state)
            division_baselines TEXT,

            -- Phase 4: AI-Generated Strategy Plans per Division
            strategy_plans TEXT,

            -- Phase 5: KPI Targets
            kpi_targets TEXT,

            -- Executive Summary
            executive_summary TEXT,
            priority_focus TEXT,

            -- Raw data for AI
            raw_diagnosis_data TEXT,
            ai_playbook_id TEXT,

            -- Status tracking
            diagnosis_status TEXT DEFAULT 'pending',
            sync_to_agency_os INTEGER DEFAULT 0,
            sync_to_openclaw INTEGER DEFAULT 0,
            sync_to_client_portal INTEGER DEFAULT 0
        )`,
        check: false
    },
    {
        name: 'Create client_diagnosis_history table',
        sql: `CREATE TABLE IF NOT EXISTS client_diagnosis_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            version TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            context_id INTEGER REFERENCES client_business_context(id)
        )`,
        check: false
    },
    {
        name: 'Create index client_business_context(client_id)',
        sql: `CREATE INDEX IF NOT EXISTS idx_business_context_client_id ON client_business_context(client_id)`,
        check: false
    },
    {
        name: 'Create index client_diagnosis_history(client_id)',
        sql: `CREATE INDEX IF NOT EXISTS idx_diagnosis_history_client_id ON client_diagnosis_history(client_id)`,
        check: false
    }
];

let completed = 0;
let skipped = 0;
let errors = 0;

function runMigration(index) {
    if (index >= migrations.length) {
        console.log('\n✅ Migration complete!');
        console.log(`   Completed: ${completed}, Skipped: ${skipped}, Errors: ${errors}`);
        process.exit(errors > 0 ? 1 : 0);
    }

    const migration = migrations[index];
    
    db.run(migration.sql, (err) => {
        if (err) {
            if (migration.check && err.message.includes('duplicate column')) {
                console.log(`⊘ ${migration.name} (already exists)`);
                skipped++;
            } else if (migration.check && err.message.includes('no such table')) {
                console.log(`✓ ${migration.name} (table doesn't exist yet)`);
                skipped++;
            } else {
                console.log(`✗ ${migration.name}: ${err.message}`);
                errors++;
            }
        } else {
            console.log(`✓ ${migration.name}`);
            completed++;
        }
        
        // Continue to next migration
        setTimeout(() => runMigration(index + 1), 100);
    });
}

runMigration(0);
