-- DB Integrity Fix: Add Missing Indexes for Foreign Key Columns
-- Generated: 2026-05-15
-- Run: sqlite3 agency.db < scripts/fix-db-indexes.sql
-- Backup first: cp agency.db agency.db.bak

-- ============================================
-- OUTBOUND MODULE (8 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_outbound_settings_client_id ON outbound_settings (client_id);
CREATE INDEX IF NOT EXISTS idx_outbound_campaign_workers_campaign_id ON outbound_campaign_workers (campaign_id);
CREATE INDEX IF NOT EXISTS idx_outbound_campaign_workers_worker_id ON outbound_campaign_workers (worker_id);
CREATE INDEX IF NOT EXISTS idx_outbound_do_not_contact_client_id ON outbound_do_not_contact (client_id);
CREATE INDEX IF NOT EXISTS idx_outbound_complaints_client_id ON outbound_complaints (client_id);
CREATE INDEX IF NOT EXISTS idx_sent_emails_client_id ON sent_emails (client_id);
CREATE INDEX IF NOT EXISTS idx_sent_emails_campaign_id ON sent_emails (campaign_id);
CREATE INDEX IF NOT EXISTS idx_contact_form_submissions_client_id ON contact_form_submissions (client_id);
CREATE INDEX IF NOT EXISTS idx_audience_imports_client_id ON audience_imports (client_id);
CREATE INDEX IF NOT EXISTS idx_attribution_events_client_id ON attribution_events (client_id);
CREATE INDEX IF NOT EXISTS idx_conversion_tracking_client_id ON conversion_tracking (client_id);

-- ============================================
-- STRATEGY / ACTION MODULE (6 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_strategy_action_queue_snapshot_id ON strategy_action_queue (snapshot_id);
CREATE INDEX IF NOT EXISTS idx_strategy_action_audit_log_action_id ON strategy_action_audit_log (action_id);
CREATE INDEX IF NOT EXISTS idx_strategy_action_audit_log_client_id ON strategy_action_audit_log (client_id);
CREATE INDEX IF NOT EXISTS idx_strategy_rollback_jobs_action_id ON strategy_rollback_jobs (action_id);
CREATE INDEX IF NOT EXISTS idx_strategy_rollback_jobs_approved_by ON strategy_rollback_jobs (approved_by);
CREATE INDEX IF NOT EXISTS idx_strategy_rollback_jobs_executed_by ON strategy_rollback_jobs (executed_by);
CREATE INDEX IF NOT EXISTS idx_strategy_patterns_client_id ON strategy_patterns (client_id);

-- ============================================
-- REPORTING MODULE (5 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_report_approval_queue_client_id ON report_approval_queue (client_id);
CREATE INDEX IF NOT EXISTS idx_report_approval_queue_reviewer_id ON report_approval_queue (reviewer_id);
CREATE INDEX IF NOT EXISTS idx_report_delivery_log_client_id ON report_delivery_log (client_id);
CREATE INDEX IF NOT EXISTS idx_report_delivery_log_report_id ON report_delivery_log (report_id);
CREATE INDEX IF NOT EXISTS idx_email_report_log_client_id ON email_report_log (client_id);

-- ============================================
-- CLIENT DATA MODULE (5 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_service_sheets_client_id ON service_sheets (client_id);
CREATE INDEX IF NOT EXISTS idx_client_objectives_client_id ON client_objectives (client_id);
CREATE INDEX IF NOT EXISTS idx_competitor_snapshots_client_id ON competitor_snapshots (client_id);
CREATE INDEX IF NOT EXISTS idx_client_strategy_snapshots_client_id ON client_strategy_snapshots (client_id);
CREATE INDEX IF NOT EXISTS idx_client_event_mappings_client_id ON client_event_mappings (client_id);

-- ============================================
-- EMAIL / DM MODULE (6 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_sent_emails_sender_id ON sent_emails (sender_id);
CREATE INDEX IF NOT EXISTS idx_sent_emails_template_id ON sent_emails (template_id);
CREATE INDEX IF NOT EXISTS idx_dm_sent_log_client_id ON dm_sent_log (client_id);
CREATE INDEX IF NOT EXISTS idx_dm_sent_log_campaign_id ON dm_sent_log (campaign_id);
CREATE INDEX IF NOT EXISTS idx_dm_sent_log_ai_response_id ON dm_sent_log (ai_response_id);
CREATE INDEX IF NOT EXISTS idx_email_attachments_email_id ON email_attachments (email_id);
CREATE INDEX IF NOT EXISTS idx_email_attachments_campaign_id ON email_attachments (campaign_id);
CREATE INDEX IF NOT EXISTS idx_email_templates_client_id ON email_templates (client_id);

-- ============================================
-- RAG / AI MODULE (4 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_rag_pattern_embeddings_client_id ON rag_pattern_embeddings (client_id);
CREATE INDEX IF NOT EXISTS idx_rag_learning_log_client_id ON rag_learning_log (client_id);
CREATE INDEX IF NOT EXISTS idx_rag_learning_log_job_id ON rag_learning_log (job_id);
CREATE INDEX IF NOT EXISTS idx_incrementality_audiences_client_id ON incrementality_audiences (client_id);

-- ============================================
-- META / ADS MODULE (3 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_meta_ads_snapshots_client_id ON meta_ads_snapshots (client_id);
CREATE INDEX IF NOT EXISTS idx_ads_approval_requests_client_id ON ads_approval_requests (client_id);
CREATE INDEX IF NOT EXISTS idx_ads_campaign_updates_campaign_id ON ads_campaign_updates (campaign_id);

-- ============================================
-- WORK LOG MODULE (2 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_work_completion_log_worker_name ON work_completion_log (worker_name);
CREATE INDEX IF NOT EXISTS idx_work_completion_log_client_id ON work_completion_log (client_id);
CREATE INDEX IF NOT EXISTS idx_report_feedback_client_id ON report_feedback (client_id);
CREATE INDEX IF NOT EXISTS idx_report_learning_log_client_id ON report_learning_log (client_id);

-- ============================================
-- OTHER (3 missing indexes)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_pending_patches_client_id ON pending_patches (client_id);
CREATE INDEX IF NOT EXISTS idx_competitor_movements_competitor_id ON competitor_movements (competitor_id);
CREATE INDEX IF NOT EXISTS idx_subagent_pool_sessions_worker_id ON subagent_pool_sessions (worker_id);

-- ============================================
-- ARTICLE PUBLICATIONS (orphan fix)
-- ============================================
CREATE INDEX IF NOT EXISTS idx_article_publications_keyword_id ON article_publications (keyword_id);
CREATE INDEX IF NOT EXISTS idx_article_publications_client_id ON article_publications (client_id);

-- ============================================
-- ADDITIONAL PERFORMANCE INDEXES
-- ============================================
CREATE INDEX IF NOT EXISTS idx_ads_snapshots_client_platform ON ads_snapshots (client_id, platform);
CREATE INDEX IF NOT EXISTS idx_keywords_client_status_updated ON keywords (client_id, status, last_updated);
CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_client_status ON outbound_campaigns (client_id, status);
CREATE INDEX IF NOT EXISTS idx_notification_queue_created ON notification_queue (created_at);
CREATE INDEX IF NOT EXISTS idx_cns_alerts_resolved ON cns_alerts (resolved_at);

-- Verify: Run after applying:
-- SELECT name, sql FROM sqlite_master WHERE type='index' ORDER BY tbl_name, name;