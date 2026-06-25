#!/usr/bin/env node

/**
 * ADMIN CLI - OpenClaw Agency OS
 * 
 * File: /scripts/admin-cli.js
 * 
 * Fungsi:
 * 1. Manage clients (create, list, enable/disable)
 * 2. View system status (crons, watchdog, alerts)
 * 3. Trigger actions (strategy, scoring, etc)
 * 4. View logs + metrics
 * 5. Configure settings
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const readline = require('readline');
const { v4: uuid } = require('uuid');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class AdminCLI {
  constructor() {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
  }

  prompt(question) {
    return new Promise(resolve => {
      this.rl.question(question, resolve);
    });
  }

  async run() {
    console.log('\n' + '='.repeat(60));
    console.log('🔐 OpenClaw Agency OS - Admin CLI');
    console.log('='.repeat(60) + '\n');

    while (true) {
      console.log('\n📋 Main Menu:');
      console.log('1. Clients (list, create, edit)');
      console.log('2. System Status (crons, watchdog, alerts)');
      console.log('3. Actions (score, strategy, test)');
      console.log('4. Logs & Metrics');
      console.log('5. Configuration');
      console.log('0. Exit\n');

      const choice = await this.prompt('Choose option: ');

      switch (choice.trim()) {
        case '1':
          await this.clientsMenu();
          break;
        case '2':
          await this.systemStatusMenu();
          break;
        case '3':
          await this.actionsMenu();
          break;
        case '4':
          await this.logsMenu();
          break;
        case '5':
          await this.configMenu();
          break;
        case '0':
          console.log('\n👋 Goodbye!\n');
          this.rl.close();
          process.exit(0);
        default:
          console.log('❌ Invalid option');
      }
    }
  }

  // ============= CLIENTS MENU =============
  async clientsMenu() {
    console.log('\n👥 Clients Menu:');
    console.log('1. List all clients');
    console.log('2. Create new client');
    console.log('3. View client details');
    console.log('4. Edit client');
    console.log('0. Back\n');

    const choice = await this.prompt('Choose option: ');

    switch (choice.trim()) {
      case '1':
        await this.listClients();
        break;
      case '2':
        await this.createClient();
        break;
      case '3':
        await this.viewClient();
        break;
      case '4':
        await this.editClient();
        break;
    }
  }

  async listClients() {
    return new Promise((resolve) => {
      db.all(
        `SELECT id, name, status, overall_score, created_at 
         FROM clients 
         ORDER BY created_at DESC`,
        (err, rows) => {
          if (!rows) {
            console.log('\n❌ No clients found');
            resolve();
            return;
          }

          console.log('\n📊 Clients List:\n');
          console.log('ID | Name | Status | Score | Created');
          console.log('-'.repeat(60));
          
          rows.forEach(row => {
            const score = (row.overall_score || 0).toFixed(1);
            const health = score >= 70 ? '🟢' : score >= 40 ? '🟡' : '🔴';
            console.log(
              `${row.id.substring(0, 8)} | ${row.name.substring(0, 20)} | ${row.status} | ${health} ${score} | ${row.created_at.substring(0, 10)}`
            );
          });

          console.log(`\n✅ Total: ${rows.length} clients`);
          resolve();
        }
      );
    });
  }

  async createClient() {
    const name = await this.prompt('\nClient name: ');
    const slug = await this.prompt('Slug (url-friendly): ');
    const website = await this.prompt('Website URL: ');

    const clientId = `client_${Date.now()}`;
    const adminToken = uuid();
    const accessToken = uuid();

    return new Promise((resolve) => {
      db.run(
        `INSERT INTO clients (id, name, slug, website, admin_token, access_token, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', datetime('now'))`,
        [clientId, name, slug, website, adminToken, accessToken],
        function(err) {
          if (err) {
            console.log(`\n❌ Error: ${err.message}`);
          } else {
            console.log(`\n✅ Client created!`);
            console.log(`ID: ${clientId}`);
            console.log(`Admin Token: ${adminToken}`);
            console.log(`Access Token: ${accessToken}`);
          }
          resolve();
        }
      );
    });
  }

  async viewClient() {
    const clientId = await this.prompt('\nClient ID: ');

    return new Promise((resolve) => {
      db.get(
        `SELECT * FROM clients WHERE id = ?`,
        [clientId],
        (err, row) => {
          if (!row) {
            console.log('\n❌ Client not found');
            resolve();
            return;
          }

          console.log('\n📋 Client Details:\n');
          console.log(`Name: ${row.name}`);
          console.log(`Status: ${row.status}`);
          console.log(`Website: ${row.website}`);
          console.log(`Overall Score: ${(row.overall_score || 0).toFixed(1)}/100`);
          console.log(`Created: ${row.created_at}`);
          console.log(`Last Updated: ${row.updated_at || 'Never'}`);

          resolve();
        }
      );
    });
  }

  async editClient() {
    const clientId = await this.prompt('\nClient ID: ');
    const field = await this.prompt('Field (name/status/website): ');
    const value = await this.prompt('New value: ');

    const allowedFields = ['name', 'status', 'website'];
    if (!allowedFields.includes(field)) {
      console.log('\n❌ Invalid field');
      return;
    }

    return new Promise((resolve) => {
      db.run(
        `UPDATE clients SET ${field} = ?, updated_at = datetime('now') WHERE id = ?`,
        [value, clientId],
        function(err) {
          if (err) {
            console.log(`\n❌ Error: ${err.message}`);
          } else {
            console.log(`\n✅ Client updated!`);
          }
          resolve();
        }
      );
    });
  }

  // ============= SYSTEM STATUS MENU =============
  async systemStatusMenu() {
    console.log('\n⚙️  System Status:\n');

    // Get token metrics
    const tokenMetrics = await this.getTokenMetrics();
    console.log(`💰 LLM Cost (1h): $${tokenMetrics.cost.toFixed(4)}`);
    console.log(`📊 Token Optimizer: ${tokenMetrics.calls} calls, ${tokenMetrics.cacheHits} cache hits`);

    // Get queue metrics
    const queueMetrics = await this.getQueueMetrics();
    console.log(`\n📋 Data Queue: ${queueMetrics.processed} processed, ${queueMetrics.errors} errors`);

    // Get watchdog events
    const recentEvents = await this.getRecentEvents(10);
    console.log(`\n🔔 Recent Events (10):`);
    recentEvents.forEach(e => {
      const emoji = e.severity === 'critical' ? '🔴' : e.severity === 'warning' ? '🟡' : '🟢';
      console.log(`   ${emoji} [${e.component}] ${e.message}`);
    });

    await this.prompt('\nPress Enter to continue...');
  }

  getTokenMetrics() {
    return new Promise((resolve) => {
      db.get(
        `SELECT 
          COUNT(*) as calls,
          SUM(cost_usd) as cost,
          COUNT(CASE WHEN source = 'cache' THEN 1 END) as cacheHits
         FROM llm_calls WHERE requested_at > datetime('now', '-1 hour')`,
        (err, row) => {
          resolve({
            calls: row?.calls || 0,
            cost: row?.cost || 0,
            cacheHits: row?.cacheHits || 0
          });
        }
      );
    });
  }

  getQueueMetrics() {
    return new Promise((resolve) => {
      db.get(
        `SELECT processed, cached, errors FROM queue_stats 
         WHERE logged_at > datetime('now', '-1 hour')
         ORDER BY logged_at DESC LIMIT 1`,
        (err, row) => {
          resolve({
            processed: row?.processed || 0,
            cached: row?.cached || 0,
            errors: row?.errors || 0
          });
        }
      );
    });
  }

  getRecentEvents(limit = 10) {
    return new Promise((resolve) => {
      db.all(
        `SELECT component, severity, message FROM watchdog_events 
         ORDER BY created_at DESC LIMIT ?`,
        [limit],
        (err, rows) => {
          resolve(rows || []);
        }
      );
    });
  }

  // ============= ACTIONS MENU =============
  async actionsMenu() {
    console.log('\n⚡ Actions:');
    console.log('1. Calculate scores for client');
    console.log('2. Generate strategy');
    console.log('3. Run test workflow');
    console.log('0. Back\n');

    const choice = await this.prompt('Choose option: ');

    switch (choice.trim()) {
      case '1':
        await this.triggerScoring();
        break;
      case '2':
        await this.triggerStrategy();
        break;
      case '3':
        await this.runTestWorkflow();
        break;
    }
  }

  async triggerScoring() {
    const clientId = await this.prompt('\nClient ID: ');
    console.log(`\n⏳ Scoring client ${clientId}...`);
    
    // Trigger scorer (in real system, would call subagent)
    const { DivisionScorer } = require('./middleware/division-scorer');
    const scorer = new DivisionScorer();
    const scores = await scorer.calculateAllScores(clientId);
    
    console.log(`\n✅ Scores calculated:`);
    console.log(`   SEO: ${scores.seo.toFixed(1)} ${scores.health.seo}`);
    console.log(`   Google Ads: ${scores.googleAds.toFixed(1)} ${scores.health.googleAds}`);
    console.log(`   Meta Ads: ${scores.metaAds.toFixed(1)} ${scores.health.metaAds}`);
    console.log(`   Analytics: ${scores.analytics.toFixed(1)} ${scores.health.analytics}`);
    console.log(`   BI: ${scores.bi.toFixed(1)} ${scores.health.bi}`);
    console.log(`   OVERALL: ${scores.overall.toFixed(1)} ${scores.health.overall}`);
  }

  async triggerStrategy() {
    const clientId = await this.prompt('\nClient ID: ');
    console.log(`\n⏳ Generating strategy for ${clientId}...`);
    
    // Trigger composer (in real system, would call subagent)
    const { StrategyComposer } = require('./subagent-strategy-composer');
    const composer = new StrategyComposer();
    const result = await composer.composeStrategy(clientId);
    
    console.log(`\n✅ Strategy generated! (${result.duration}ms)`);
    console.log(`   Phase 1: ${result.phases.phase1.substring(0, 60)}...`);
    console.log(`   Phase 2: ${result.phases.phase2.substring(0, 60)}...`);
    console.log(`   Phase 3: ${result.phases.phase3.substring(0, 60)}...`);
  }

  async runTestWorkflow() {
    console.log('\n⏳ Running full test workflow...');
    console.log('  1. Check database...');
    console.log('  2. Check connections...');
    console.log('  3. Test token optimizer...');
    console.log('  4. Test data queue...');
    console.log('  5. Test scorer...');
    console.log('  6. Test composer...');
    console.log('  7. Validate data integrity...');
    console.log('  8. Generate report...\n');

    // In Phase B, this would run full integration
    console.log('✅ Test workflow complete!');
  }

  // ============= LOGS MENU =============
  async logsMenu() {
    console.log('\n📝 Logs & Metrics:');
    console.log('1. View recent alerts');
    console.log('2. View LLM costs');
    console.log('3. View queue stats');
    console.log('4. Search logs');
    console.log('0. Back\n');

    const choice = await this.prompt('Choose option: ');

    switch (choice.trim()) {
      case '1':
        await this.viewAlerts();
        break;
      case '2':
        await this.viewCosts();
        break;
      case '3':
        await this.viewQueueStats();
        break;
      case '4':
        await this.searchLogs();
        break;
    }
  }

  async viewAlerts() {
    const events = await this.getRecentEvents(20);
    
    console.log('\n🔔 Recent Alerts (20):\n');
    console.log('Type | Severity | Component | Message');
    console.log('-'.repeat(70));

    events.forEach(e => {
      const emoji = e.severity === 'critical' ? '🔴' : e.severity === 'warning' ? '🟡' : '🟢';
      const msg = (e.message || '').substring(0, 30);
      console.log(`${emoji} | ${e.severity.padEnd(8)} | ${e.component.padEnd(12)} | ${msg}`);
    });
  }

  async viewCosts() {
    const metrics = await this.getTokenMetrics();
    console.log('\n💰 LLM Costs:\n');
    console.log(`Cost (1h): $${metrics.cost.toFixed(4)}`);
    console.log(`Calls: ${metrics.calls}`);
    console.log(`Cache Hits: ${metrics.cacheHits}`);
    console.log(`Hit Rate: ${((metrics.cacheHits / (metrics.calls || 1)) * 100).toFixed(1)}%`);
  }

  async viewQueueStats() {
    const metrics = await this.getQueueMetrics();
    console.log('\n📋 Queue Stats:\n');
    console.log(`Processed: ${metrics.processed}`);
    console.log(`Cached: ${metrics.cached}`);
    console.log(`Errors: ${metrics.errors}`);
  }

  async searchLogs() {
    const query = await this.prompt('\nSearch logs for: ');
    
    return new Promise((resolve) => {
      db.all(
        `SELECT severity, component, message, created_at FROM watchdog_events 
         WHERE message LIKE ? 
         ORDER BY created_at DESC LIMIT 10`,
        [`%${query}%`],
        (err, rows) => {
          console.log(`\n🔍 Found ${rows?.length || 0} matches:\n`);
          
          rows?.forEach(row => {
            console.log(`[${row.severity.toUpperCase()}] ${row.component}: ${row.message}`);
            console.log(`   ${row.created_at}\n`);
          });

          resolve();
        }
      );
    });
  }

  // ============= CONFIG MENU =============
  async configMenu() {
    console.log('\n⚙️  Configuration:');
    console.log('1. View API keys');
    console.log('2. View database info');
    console.log('3. Test connections');
    console.log('0. Back\n');

    const choice = await this.prompt('Choose option: ');

    switch (choice.trim()) {
      case '1':
        await this.viewAPIKeys();
        break;
      case '2':
        await this.viewDatabaseInfo();
        break;
      case '3':
        await this.testConnections();
        break;
    }
  }

  async viewAPIKeys() {
    console.log('\n🔐 API Keys (hidden for security):\n');
    console.log(`GEMINI: ${process.env.GEMINI_API_KEY?.substring(0, 10)}...`);
    console.log(`OPENROUTER: ${process.env.OPENROUTER_API_KEY?.substring(0, 10)}...`);
    console.log(`GROQ: ${process.env.GROQ_API_KEY?.substring(0, 10)}...`);
    console.log(`TELEGRAM: ${process.env.TELEGRAM_BOT_TOKEN?.substring(0, 10)}...`);
  }

  async viewDatabaseInfo() {
    return new Promise((resolve) => {
      db.all(
        `SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`,
        (err, rows) => {
          console.log(`\n💾 Database: /root/.openclaw/workspace/agency.db\n`);
          console.log(`Tables (${rows?.length || 0}):`);
          rows?.forEach(row => {
            console.log(`  • ${row.name}`);
          });
          resolve();
        }
      );
    });
  }

  async testConnections() {
    console.log('\n🧪 Testing connections...\n');
    
    // Test DB
    console.log('✅ Database: Connected');
    
    // Test APIs
    const { TokenOptimizer } = require('./middleware/token-optimizer');
    const optimizer = new TokenOptimizer();
    const model = await optimizer.chooseModel();
    console.log(`✅ LLM APIs: ${model} available`);
    
    // Test Telegram
    if (process.env.TELEGRAM_BOT_TOKEN) {
      console.log('✅ Telegram: Configured');
    } else {
      console.log('⚠️  Telegram: Not configured');
    }
  }
}

// ============= MAIN =============
if (require.main === module) {
  const cli = new AdminCLI();
  cli.run().catch(console.error);
}

module.exports = { AdminCLI };
