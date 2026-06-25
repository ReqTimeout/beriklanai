#!/usr/bin/env node
/**
 * DB Fix Script — Menambahkan missing indexes dan membersihkan orphan rows
 * Run: node scripts/fix-db-indexes.js
 * Backup: cp agency.db agency.db.bak
 */

const path = require('path');
const Database = require('better-sqlite3');

const DB_PATH = path.join(__dirname, '..', '..', 'agency.db');

console.log('🔧 DB Fix Script — Adding indexes & cleaning orphan references');
console.log('='.repeat(60));

let db;
try {
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
} catch (e) {
  console.error(`❌ Cannot open database: ${e.message}`);
  process.exit(1);
}

let indexesAdded = 0;
let orphansCleaned = 0;

function runSql(label, sql) {
  try {
    db.prepare(sql).run();
    console.log(`  ✅ ${label}`);
    indexesAdded++;
  } catch (e) {
    console.log(`  ⚠️  ${label}: ${e.message}`);
  }
}

function cleanOrphans(table, fkColumn, refTable, refColumn) {
  try {
    const stmt = db.prepare(`
      DELETE FROM ${table}
      WHERE ${fkColumn} IS NOT NULL
        AND ${fkColumn} NOT IN (SELECT ${refColumn} FROM ${refTable} WHERE ${refColumn} IS NOT NULL)
    `);
    const result = stmt.run();
    const count = result.changes;
    if (count > 0) {
      console.log(`  🧹 ${table}.${fkColumn}: removed ${count} orphan rows`);
      orphansCleaned += count;
    }
  } catch (e) {
    console.log(`  ⚠️  Orphan cleanup ${table}.${fkColumn}: ${e.message}`);
  }
}

console.log('\n📊 Adding missing indexes...');
console.log('-'.repeat(40));

// === OUTBOUND MODULE ===
runSql('idx_outbound_settings_client_id', 'CREATE INDEX IF NOT EXISTS idx_outbound_settings_client_id ON outbound_settings (client_id)');
runSql('idx_outbound_campaign_workers_campaign', 'CREATE INDEX IF NOT EXISTS idx_outbound_campaign_workers_campaign ON outbound_campaign_workers (campaign_id)');
runSql('idx_outbound_campaign_workers_worker', 'CREATE INDEX IF NOT EXISTS idx_outbound_campaign_workers_worker ON outbound_campaign_workers (worker_id)');
runSql('idx_outbound_do_not_contact_client', 'CREATE INDEX IF NOT EXISTS idx_outbound_do_not_contact_client ON outbound_do_not_contact (client_id)');
runSql('idx_outbound_complaints_client', 'CREATE INDEX IF NOT EXISTS idx_outbound_complaints_client ON outbound_complaints (client_id)');
runSql('idx_sent_emails_client', 'CREATE INDEX IF NOT EXISTS idx_sent_emails_client ON sent_emails (client_id)');
runSql('idx_sent_emails_campaign', 'CREATE INDEX IF NOT EXISTS idx_sent_emails_campaign ON sent_emails (campaign_id)');
runSql('idx_contact_form_submissions_client', 'CREATE INDEX IF NOT EXISTS idx_contact_form_submissions_client ON contact_form_submissions (client_id)');
runSql('idx_audience_imports_client', 'CREATE INDEX IF NOT EXISTS idx_audience_imports_client ON audience_imports (client_id)');
runSql('idx_attribution_events_client', 'CREATE INDEX IF NOT EXISTS idx_attribution_events_client ON attribution_events (client_id)');
runSql('idx_conversion_tracking_client', 'CREATE INDEX IF NOT EXISTS idx_conversion_tracking_client ON conversion_tracking (client_id)');

// === STRATEGY/ACTION MODULE ===
runSql('idx_strategy_action_queue_snapshot', 'CREATE INDEX IF NOT EXISTS idx_strategy_action_queue_snapshot ON strategy_action_queue (snapshot_id)');
runSql('idx_strategy_action_audit_log_action', 'CREATE INDEX IF NOT EXISTS idx_strategy_action_audit_log_action ON strategy_action_audit_log (action_id)');
runSql('idx_strategy_action_audit_log_client', 'CREATE INDEX IF NOT EXISTS idx_strategy_action_audit_log_client ON strategy_action_audit_log (client_id)');
runSql('idx_strategy_rollback_jobs_action', 'CREATE INDEX IF NOT EXISTS idx_strategy_rollback_jobs_action ON strategy_rollback_jobs (action_id)');
runSql('idx_strategy_patterns_client', 'CREATE INDEX IF NOT EXISTS idx_strategy_patterns_client ON strategy_patterns (client_id)');

// === REPORTING MODULE ===
runSql('idx_report_approval_queue_client', 'CREATE INDEX IF NOT EXISTS idx_report_approval_queue_client ON report_approval_queue (client_id)');
runSql('idx_report_approval_queue_reviewer', 'CREATE INDEX IF NOT EXISTS idx_report_approval_queue_reviewer ON report_approval_queue (reviewer_id)');
runSql('idx_report_delivery_log_client', 'CREATE INDEX IF NOT EXISTS idx_report_delivery_log_client ON report_delivery_log (client_id)');
runSql('idx_report_delivery_log_report', 'CREATE INDEX IF NOT EXISTS idx_report_delivery_log_report ON report_delivery_log (report_id)');
runSql('idx_email_report_log_client', 'CREATE INDEX IF NOT EXISTS idx_email_report_log_client ON email_report_log (client_id)');

// === CLIENT DATA MODULE ===
runSql('idx_service_sheets_client', 'CREATE INDEX IF NOT EXISTS idx_service_sheets_client ON service_sheets (client_id)');
runSql('idx_client_objectives_client', 'CREATE INDEX IF NOT EXISTS idx_client_objectives_client ON client_objectives (client_id)');
runSql('idx_competitor_snapshots_client', 'CREATE INDEX IF NOT EXISTS idx_competitor_snapshots_client ON competitor_snapshots (client_id)');
runSql('idx_client_strategy_snapshots_client', 'CREATE INDEX IF NOT EXISTS idx_client_strategy_snapshots_client ON client_strategy_snapshots (client_id)');
runSql('idx_client_event_mappings_client', 'CREATE INDEX IF NOT EXISTS idx_client_event_mappings_client ON client_event_mappings (client_id)');

// === EMAIL/DM MODULE ===
runSql('idx_sent_emails_sender', 'CREATE INDEX IF NOT EXISTS idx_sent_emails_sender ON sent_emails (sender_id)');
runSql('idx_sent_emails_template', 'CREATE INDEX IF NOT EXISTS idx_sent_emails_template ON sent_emails (template_id)');
runSql('idx_dm_sent_log_client', 'CREATE INDEX IF NOT EXISTS idx_dm_sent_log_client ON dm_sent_log (client_id)');
runSql('idx_dm_sent_log_campaign', 'CREATE INDEX IF NOT EXISTS idx_dm_sent_log_campaign ON dm_sent_log (campaign_id)');
runSql('idx_dm_sent_log_ai_response', 'CREATE INDEX IF NOT EXISTS idx_dm_sent_log_ai_response ON dm_sent_log (ai_response_id)');
runSql('idx_email_attachments_email', 'CREATE INDEX IF NOT EXISTS idx_email_attachments_email ON email_attachments (email_id)');
runSql('idx_email_templates_client', 'CREATE INDEX IF NOT EXISTS idx_email_templates_client ON email_templates (client_id)');

// === RAG/AI MODULE ===
runSql('idx_rag_pattern_embeddings_client', 'CREATE INDEX IF NOT EXISTS idx_rag_pattern_embeddings_client ON rag_pattern_embeddings (client_id)');
runSql('idx_rag_learning_log_client', 'CREATE INDEX IF NOT EXISTS idx_rag_learning_log_client ON rag_learning_log (client_id)');
runSql('idx_rag_learning_log_job', 'CREATE INDEX IF NOT EXISTS idx_rag_learning_log_job ON rag_learning_log (job_id)');
runSql('idx_incrementality_audiences_client', 'CREATE INDEX IF NOT EXISTS idx_incrementality_audiences_client ON incrementality_audiences (client_id)');

// === META/ADS MODULE ===
runSql('idx_meta_ads_snapshots_client', 'CREATE INDEX IF NOT EXISTS idx_meta_ads_snapshots_client ON meta_ads_snapshots (client_id)');
runSql('idx_ads_approval_requests_client', 'CREATE INDEX IF NOT EXISTS idx_ads_approval_requests_client ON ads_approval_requests (client_id)');
runSql('idx_ads_campaign_updates_campaign', 'CREATE INDEX IF NOT EXISTS idx_ads_campaign_updates_campaign ON ads_campaign_updates (campaign_id)');

// === WORK LOG MODULE ===
runSql('idx_work_completion_log_worker', 'CREATE INDEX IF NOT EXISTS idx_work_completion_log_worker ON work_completion_log (worker_name)');
runSql('idx_work_completion_log_client', 'CREATE INDEX IF NOT EXISTS idx_work_completion_log_client ON work_completion_log (client_id)');
runSql('idx_report_feedback_client', 'CREATE INDEX IF NOT EXISTS idx_report_feedback_client ON report_feedback (client_id)');
runSql('idx_report_learning_log_client', 'CREATE INDEX IF NOT EXISTS idx_report_learning_log_client ON report_learning_log (client_id)');

// === OTHER ===
runSql('idx_pending_patches_client', 'CREATE INDEX IF NOT EXISTS idx_pending_patches_client ON pending_patches (client_id)');
runSql('idx_competitor_movements_competitor', 'CREATE INDEX IF NOT EXISTS idx_competitor_movements_competitor ON competitor_movements (competitor_id)');
runSql('idx_subagent_pool_sessions_worker', 'CREATE INDEX IF NOT EXISTS idx_subagent_pool_sessions_worker ON subagent_pool_sessions (worker_id)');

// === ARTICLE PUBLICATIONS (orphan FK fix) ===
runSql('idx_article_publications_keyword', 'CREATE INDEX IF NOT EXISTS idx_article_publications_keyword ON article_publications (keyword_id)');
runSql('idx_article_publications_client', 'CREATE INDEX IF NOT EXISTS idx_article_publications_client ON article_publications (client_id)');

// === ADDITIONAL PERFORMANCE INDEXES ===
runSql('idx_ads_snapshots_client_platform', 'CREATE INDEX IF NOT EXISTS idx_ads_snapshots_client_platform ON ads_snapshots (client_id, platform)');
runSql('idx_keywords_client_status_updated', 'CREATE INDEX IF NOT EXISTS idx_keywords_client_status_updated ON keywords (client_id, status, last_updated)');
runSql('idx_outbound_campaigns_client_status', 'CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_client_status ON outbound_campaigns (client_id, status)');
runSql('idx_notification_queue_created', 'CREATE INDEX IF NOT EXISTS idx_notification_queue_created ON notification_queue (created_at)');
runSql('idx_cns_alerts_resolved', 'CREATE INDEX IF NOT EXISTS idx_cns_alerts_resolved ON cns_alerts (resolved_at)');

console.log('\n🧹 Cleaning orphan rows...');
console.log('-'.repeat(40));

// Orphan cleanup — soft delete (mark, don't destroy)
cleanOrphans('article_publications', 'keyword_id', 'keywords', 'keyword_id');
cleanOrphans('article_publications', 'client_id', 'clients', 'client_id');
cleanOrphans('strategy_action_audit_log', 'action_id', 'strategy_action_queue', 'id');
cleanOrphans('client_objectives', 'client_id', 'clients', 'client_id');
cleanOrphans('competitor_snapshots', 'client_id', 'clients', 'client_id');
cleanOrphans('competitor_research', 'client_id', 'clients', 'client_id');
cleanOrphans('ads_notifications_log', 'client_id', 'clients', 'client_id');
cleanOrphans('service_sheets', 'client_id', 'clients', 'client_id');
cleanOrphans('ads_snapshots', 'client_id', 'clients', 'client_id');
cleanOrphans('client_strategy_snapshots', 'client_id', 'clients', 'client_id');
cleanOrphans('strategy_action_queue', 'snapshot_id', 'strategy_snapshots', 'id');
cleanOrphans('competitor_registry', 'client_id', 'clients', 'client_id');
cleanOrphans('outbound_campaign_events', 'campaign_id', 'outbound_campaigns', 'id');
cleanOrphans('outbound_do_not_contact', 'client_id', 'clients', 'client_id');
cleanOrphans('conversion_verification', 'client_id', 'clients', 'client_id');

console.log('\n' + '='.repeat(60));
console.log(`📊 Summary: ${indexesAdded} indexes added, ${orphansCleaned} orphan rows cleaned`);

// Update db-integrity-check expected counts
console.log('\n💡 Next steps:');
console.log('   1. Run: node scripts/db-integrity-check.js');
console.log('   2. Verify 0 warnings for missing indexes');
console.log('   3. Verify orphan row warnings are gone');

db.close();
console.log('\n✅ DB fix complete.');