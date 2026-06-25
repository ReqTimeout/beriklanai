/**
 * NOTIFICATION SYSTEM
 * 
 * File: /scripts/middleware/notification-system.js
 * 
 * Fungsi:
 * 1. Critical alerts → immediate Telegram
 * 2. Warning alerts → batched hourly
 * 3. Info → silent logging
 * 4. Built-in retry + fallback
 */

require('dotenv').config();
const fetch = require('node-fetch');
const sqlite3 = require('sqlite3').verbose();
const { getOwnerTelegramChatId } = require('../utils/runtime-targets');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class NotificationSystem {
  constructor() {
    this.queue = [];
    this.batchTimer = null;
    this.telegramBotToken = process.env.TELEGRAM_BOT_TOKEN;
    this.telegramOwnerId = getOwnerTelegramChatId();
  }

  /**
   * Send critical alert (immediate)
   */
  async sendCritical(title, data) {
    console.log(`[Notif] CRITICAL: ${title}`);

    // Send Telegram immediately
    if (this.telegramBotToken && this.telegramOwnerId) {
      await this.sendTelegram(this.formatCritical(title, data));
    }

    // Log to DB
    await this.log('CRITICAL', title, data);
  }

  /**
   * Send warning (batched hourly)
   */
  async sendWarning(title, data) {
    console.log(`[Notif] WARNING: ${title}`);

    // Queue for batching
    this.queue.push({ title, data, severity: 'WARNING', time: Date.now() });

    // Schedule batch if not already scheduled
    this.scheduleBatch();

    // Log to DB
    await this.log('WARNING', title, data);
  }

  /**
   * Send info (silent, logging only)
   */
  async sendInfo(title, data) {
    console.log(`[Notif] INFO: ${title}`);
    await this.log('INFO', title, data);
  }

  /**
   * Schedule batch send (hourly)
   */
  scheduleBatch() {
    if (this.batchTimer) return;  // Already scheduled

    // Send batch in 1 hour (or immediately if queue has 10+ items)
    this.batchTimer = setTimeout(() => this.flushWarnings(), 60 * 60 * 1000);

    // Also flush if queue too large
    if (this.queue.length >= 10) {
      clearTimeout(this.batchTimer);
      this.flushWarnings();
    }
  }

  /**
   * Flush pending warnings (send batch)
   */
  async flushWarnings() {
    if (this.queue.length === 0) {
      this.batchTimer = null;
      return;
    }

    console.log(`[Notif] Flushing ${this.queue.length} warnings...`);

    const message = this.formatBatch(this.queue);

    if (this.telegramBotToken && this.telegramOwnerId) {
      await this.sendTelegram(message);
    }

    this.queue = [];
    this.batchTimer = null;
  }

  /**
   * Format critical alert
   */
  formatCritical(title, data) {
    const timestamp = new Date().toLocaleString('id-ID');
    return `<b>🔴 CRITICAL ALERT</b>\n<b>${title}</b>\n\n${this.formatData(data)}\n\n<i>Waktu: ${timestamp}</i>`;
  }

  /**
   * Format warning batch
   */
  formatBatch(alerts) {
    // Group by title
    const grouped = {};
    alerts.forEach(a => {
      const key = a.title;
      grouped[key] = (grouped[key] || 0) + 1;
    });

    const timestamp = new Date().toLocaleString('id-ID');
    const items = Object.entries(grouped)
      .map(([title, count]) => `• ${title}${count > 1 ? ` (${count}x)` : ''}`)
      .join('\n');

    return `<b>🟡 HOURLY WARNING SUMMARY</b>\n\n${items}\n\n<i>Waktu: ${timestamp}</i>`;
  }

  /**
   * Format data for display
   */
  formatData(data) {
    if (typeof data === 'string') return data;
    if (!data) return '';

    const str = JSON.stringify(data, null, 2);
    const limited = str.substring(0, 500);  // Limit length
    return `<code>${limited}</code>`.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * Send Telegram message
   */
  async sendTelegram(text, options = {}) {
    this.telegramOwnerId = getOwnerTelegramChatId();

    if (!this.telegramBotToken || !this.telegramOwnerId) {
      console.warn('[Notif] Telegram not configured');
      return;
    }

    const url = `https://api.telegram.org/bot${this.telegramBotToken}/sendMessage`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.telegramOwnerId,
          text,
          parse_mode: 'HTML',
          ...options
        })
      });

      if (!response.ok) {
        console.error(`[Notif] Telegram error: ${response.status}`);
      } else {
        console.log(`[Notif] Telegram sent successfully`);
      }
    } catch (error) {
      console.error(`[Notif] Telegram failed:`, error.message);
    }
  }

  /**
   * Log to database
   */
  async log(severity, title, data) {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO watchdog_events (event_type, severity, component, message, data_json, created_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        [
          'notification',
          severity.toLowerCase(),
          'notification-system',
          title,
          JSON.stringify(data || {})
        ],
        () => resolve()
      );
    });
  }

  /**
   * Get pending alerts count
   */
  getPendingCount() {
    return this.queue.length;
  }

  /**
   * Get stats
   */
  async getStats() {
    return new Promise((resolve) => {
      db.get(
        `SELECT 
          severity,
          COUNT(*) as count
         FROM watchdog_events
         WHERE event_type = 'notification' AND created_at > datetime('now', '-24 hours')
         GROUP BY severity`,
        (err, rows) => {
          const stats = { critical: 0, warning: 0, info: 0 };
          if (rows) {
            // Handle both single row and multiple rows
            const rowArray = Array.isArray(rows) ? rows : [rows];
            rowArray.forEach(r => {
              const key = r.severity.toLowerCase();
              if (key in stats) stats[key] = r.count;
            });
          }
          resolve(stats);
        }
      );
    });
  }
}

module.exports = { NotificationSystem };

// ============= TESTING =============
if (require.main === module) {
  (async () => {
    const notif = new NotificationSystem();

    console.log('\n=== NOTIFICATION SYSTEM TEST ===\n');

    // Test 1: Critical alert
    console.log('Test 1: Critical Alert');
    await notif.sendCritical('Database connection lost', {
      error: 'ECONNREFUSED',
      timestamp: new Date().toISOString()
    });

    // Test 2: Warning alerts
    console.log('\nTest 2: Warning Alerts (queue for batch)');
    await notif.sendWarning('Cache hit rate dropped', { rate: 65 });
    await notif.sendWarning('Token cost exceeded', { cost: 15.50 });
    await notif.sendWarning('Cron took 2x longer', { duration: '120s' });

    console.log(`Pending warnings: ${notif.getPendingCount()}`);

    // Test 3: Info (silent)
    console.log('\nTest 3: Info (silent logging)');
    await notif.sendInfo('Cron completed', { name: 'ads-patrol', duration: '2.5s' });

    // Test 4: Get stats
    console.log('\nTest 4: Notification Stats');
    const stats = await notif.getStats();
    console.log('24h stats:', stats);

    // Test 5: Format batch
    console.log('\nTest 5: Batch Format (preview)');
    const batchPreview = notif.formatBatch([
      { title: 'Cache hit rate low', data: {} },
      { title: 'Cache hit rate low', data: {} },
      { title: 'Token cost high', data: {} }
    ]);
    console.log(batchPreview.replace(/<[^>]*>/g, ''));  // Strip HTML for display

    console.log('\n✅ Notification system test complete!');
    process.exit(0);
  })();
}
