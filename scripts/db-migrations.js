/**
 * DATABASE MIGRATIONS
 * 
 * File: /scripts/db-migrations.js
 * 
 * Create all Phase A tables:
 * - llm_calls (token optimizer tracking)
 * - api_cache (data caching)
 * - queue_stats (queue watchdog)
 * - division_scores (scorer results)
 * - scoring_runs (scorer history)
 * - watchdog_events (system events)
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(dbPath);
db.configure('busyTimeout', 5000);

async function runMigrations() {
  const migrations = [
    // LLM Call Tracking (for token optimizer)
    `CREATE TABLE IF NOT EXISTS llm_calls (
      id TEXT PRIMARY KEY,
      prompt_tokens INTEGER,
      response_tokens INTEGER,
      model TEXT,
      cost_usd REAL,
      source TEXT,
      error TEXT,
      requested_at DATETIME,
      completed_at DATETIME,
      duration_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_llm_calls_date ON llm_calls(requested_at DESC);
    CREATE INDEX IF NOT EXISTS idx_llm_calls_model ON llm_calls(model);`,

    // API Cache (for rate limit prevention)
    `CREATE TABLE IF NOT EXISTS api_cache (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      source TEXT,
      fetched_at DATETIME,
      expires_at DATETIME,
      status TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_api_cache_expires ON api_cache(expires_at);
    CREATE INDEX IF NOT EXISTS idx_api_cache_key ON api_cache(key);`,

    // Queue Statistics (for watchdog)
    `CREATE TABLE IF NOT EXISTS queue_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      processed INTEGER,
      cached INTEGER,
      fallback INTEGER,
      predicted INTEGER,
      errors INTEGER,
      avg_wait_ms INTEGER,
      logged_at DATETIME
    );
    CREATE INDEX IF NOT EXISTS idx_queue_stats_date ON queue_stats(logged_at DESC);`,

    // Division Scores (scorer results)
    `CREATE TABLE IF NOT EXISTS division_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      seo_score REAL,
      google_ads_score REAL,
      meta_ads_score REAL,
      analytics_score REAL,
      bi_score REAL,
      overall_score REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_division_scores_client_date ON division_scores(client_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_division_scores_overall ON division_scores(overall_score DESC);`,

    // Scoring Runs (detailed history)
    `CREATE TABLE IF NOT EXISTS scoring_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT,
      run_id TEXT UNIQUE,
      scores_json TEXT,
      duration_ms INTEGER,
      run_at DATETIME
    );
    CREATE INDEX IF NOT EXISTS idx_scoring_runs_client ON scoring_runs(client_id, run_at DESC);`,

    // Watchdog Events (all system events)
    `CREATE TABLE IF NOT EXISTS watchdog_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT,
      severity TEXT,
      component TEXT,
      message TEXT,
      data_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_watchdog_severity ON watchdog_events(severity, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_watchdog_component ON watchdog_events(component, created_at DESC);`
  ];

  for (let i = 0; i < migrations.length; i++) {
    await new Promise((resolve, reject) => {
      const tableNames = ['llm_calls', 'api_cache', 'queue_stats', 'division_scores', 'scoring_runs', 'watchdog_events'];
      console.log(`📝 Running migration: ${tableNames[i]}`);
      
      db.exec(migrations[i], (err) => {
        if (err) {
          console.error(`❌ Migration failed: ${tableNames[i]}`);
          console.error(err);
          reject(err);
        } else {
          console.log(`✅ Migration complete: ${tableNames[i]}`);
          resolve();
        }
      });
    });
  }
}

async function verifyDatabase() {
  console.log('\n\n📊 Verifying database...\n');

  return new Promise((resolve) => {
    db.all(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
      (err, tables) => {
        if (err) {
          console.error('Error reading tables:', err);
          resolve(false);
          return;
        }

        const expectedTables = [
          'llm_calls',
          'api_cache',
          'queue_stats',
          'division_scores',
          'scoring_runs',
          'watchdog_events'
        ];

        console.log('Existing tables:');
        const tableNames = tables.map(t => t.name);
        tableNames.forEach(t => console.log(`  ✅ ${t}`));

        console.log('\nExpected Phase A tables:');
        expectedTables.forEach(t => {
          const exists = tableNames.includes(t);
          console.log(`  ${exists ? '✅' : '❌'} ${t}`);
        });

        resolve(true);
      }
    );
  });
}

async function main() {
  console.log('🚀 Database Migrations - Phase A');
  console.log(`Database: ${dbPath}\n`);

  try {
    await runMigrations();
    await verifyDatabase();

    console.log('\n✅ All migrations complete!');
    console.log('\n📈 Phase A tables ready for production\n');

    process.exit(0);
  } catch (error) {
    console.error('\n❌ Migration failed:', error);
    process.exit(1);
  }
}

main().catch(console.error);
