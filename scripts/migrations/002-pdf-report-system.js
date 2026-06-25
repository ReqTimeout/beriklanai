/**
 * MIGRATION: 002-pdf-report-system.js
 * Creates tables for PDF Weekly Report System with RAG Learning
 * 
 * Run: node scripts/migrations/002-pdf-report-system.js
 */

'use strict';
require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const DB_PATH = path.join(__dirname, '../../agency.db');

const migrations = [
  {
    name: 'weekly_reports',
    sql: `
      CREATE TABLE IF NOT EXISTS weekly_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        report_date DATE NOT NULL,
        week_number INTEGER NOT NULL,
        year INTEGER NOT NULL,
        
        -- Metrics Snapshot
        spend_total REAL,
        spend_prev REAL,
        clicks_total INTEGER,
        clicks_prev INTEGER,
        impressions_total INTEGER,
        impressions_prev INTEGER,
        conversions_total INTEGER,
        conversions_prev INTEGER,
        cpa_avg REAL,
        cpa_prev REAL,
        ctr_avg REAL,
        ctr_prev REAL,
        roas_avg REAL,
        
        -- GA4 Metrics
        users_total INTEGER,
        sessions_total INTEGER,
        bounce_rate_avg REAL,
        ga4_conversions INTEGER,
        
        -- SEO Metrics
        articles_published INTEGER,
        organic_users INTEGER,
        
        -- Scores
        overall_score INTEGER,
        strategy_score INTEGER,
        ads_score INTEGER,
        seo_score INTEGER,
        ga4_score INTEGER,
        
        -- File Info
        file_path TEXT,
        file_size INTEGER,
        drive_file_id TEXT,
        drive_web_link TEXT,
        
        -- Status
        email_sent INTEGER DEFAULT 0,
        email_sent_at DATETIME,
        email_recipient TEXT,
        email_status TEXT,
        
        -- AI Analysis
        top_wins TEXT,
        attention_items TEXT,
        winning_patterns TEXT,
        
        -- Timestamps
        generated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(client_id, report_date)
      )
    `
  },
  {
    name: 'report_patterns',
    sql: `
      CREATE TABLE IF NOT EXISTS report_patterns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        pattern_type TEXT NOT NULL,
        pattern_key TEXT NOT NULL,
        pattern_value TEXT,
        evidence_metrics TEXT,
        success_indicators TEXT,
        client_feedback TEXT,
        occurrence_count INTEGER DEFAULT 1,
        success_rate REAL DEFAULT 0.5,
        confidence_score REAL DEFAULT 0.5,
        industry TEXT,
        client_tier TEXT,
        service_type TEXT,
        first_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `
  },
  {
    name: 'report_feedback',
    sql: `
      CREATE TABLE IF NOT EXISTS report_feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER REFERENCES weekly_reports(id),
        client_id TEXT NOT NULL,
        feedback_type TEXT NOT NULL,
        rating INTEGER,
        comment TEXT,
        specific_correction TEXT,
        channel TEXT DEFAULT 'email',
        responded_at DATETIME,
        sentiment TEXT,
        key_topics TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `
  },
  {
    name: 'report_learning_log',
    sql: `
      CREATE TABLE IF NOT EXISTS report_learning_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER REFERENCES weekly_reports(id),
        client_id TEXT NOT NULL,
        learning_type TEXT NOT NULL,
        learning_content TEXT NOT NULL,
        source TEXT NOT NULL,
        evidence TEXT,
        learned_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `
  },
  {
    name: 'indexes',
    sqls: [
      `CREATE INDEX IF NOT EXISTS idx_weekly_reports_client ON weekly_reports(client_id, report_date)`,
      `CREATE INDEX IF NOT EXISTS idx_report_patterns_type ON report_patterns(pattern_type, pattern_key)`,
      `CREATE INDEX IF NOT EXISTS idx_report_patterns_client ON report_patterns(client_id)`,
      `CREATE INDEX IF NOT EXISTS idx_report_feedback_client ON report_feedback(client_id)`,
      `CREATE INDEX IF NOT EXISTS idx_report_learning_client ON report_learning_log(client_id)`
    ]
  }
];

async function runMigration() {
  const db = new sqlite3.Database(DB_PATH);
  db.configure('busyTimeout', 15000);
  
  console.log('🔄 Starting PDF Report System Migration...\n');
  
  for (const migration of migrations) {
    try {
      if (migration.sql) {
        console.log(`Creating table: ${migration.name}`);
        await new Promise((resolve, reject) => {
          db.run(migration.sql, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
        console.log(`  ✅ Table ${migration.name} created/verified`);
      } else if (migration.sqls) {
        console.log(`Creating indexes...`);
        for (const sql of migration.sqls) {
          await new Promise((resolve, reject) => {
            db.run(sql, (err) => {
              if (err) reject(err);
              else resolve();
            });
          });
        }
        console.log(`  ✅ Indexes created`);
      }
    } catch (err) {
      console.error(`  ❌ Error creating ${migration.name}: ${err.message}`);
    }
    console.log('');
  }
  
  // Verify tables
  console.log('📋 Verifying tables...');
  const tables = await new Promise((resolve, reject) => {
    db.all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'weekly%' OR name LIKE 'report%'", [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
  
  console.log('\n📊 Tables created:');
  tables.forEach(t => console.log(`  • ${t.name}`));
  
  db.close();
  console.log('\n✅ Migration complete!');
}

// Run if called directly
if (require.main === module) {
  runMigration()
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}

module.exports = { runMigration };
