/**
 * ads-auto-detector.js - Auto-detect new Google Ads campaigns
 * 
 * Run via cron or manually to detect unmapped campaigns
 * 
 * Usage: node scripts/ads-auto-detector.js
 */

require('dotenv').config({ 
  override: true,
  path: '/root/.openclaw/workspace/.env'
});
const path = require('path');
const {
  getSharedAdsCustomerId,
  resolveCampaignMapping,
} = require('./utils/domain-resolver');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');

// Database
const dbPath = path.join(__dirname, '..', 'agency.db');
let db = null;

function getDb() {
  if (!db) {
    const Database = require('better-sqlite3');
    db = new Database(dbPath);
    // Create table if not exists
    db.exec(`
      CREATE TABLE IF NOT EXISTS detected_campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id TEXT UNIQUE,
        campaign_name TEXT,
        status TEXT DEFAULT 'new',
        detected_at DATETIME,
        notified_at DATETIME,
        mapped_to TEXT,
        confirmed_at DATETIME
      )
    `);
  }
  return db;
}

// Google Ads API
let adsApi = null;
try {
  const { GoogleAdsApi } = require('./middleware/skill-bridge');
  adsApi = new GoogleAdsApi();
} catch (e) {
  console.error('Error loading GoogleAdsApi:', e.message);
}

// Telegram for notifications
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = getOwnerTelegramChatId();

/**
 * Check if campaign matches any known prefix
 */
function findCampaignMapping(campaignName) {
  const resolved = resolveCampaignMapping(campaignName);
  if (resolved?.matched) {
    return {
      matched: true,
      domain: resolved.domain,
      clientId: resolved.clientId,
      prefix: resolved.prefix,
    };
  }
  return { matched: false, domain: null, clientId: null, prefix: null };
}

/**
 * Send Telegram notification
 */
async function sendTelegram(message) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log('[Telegram] Notification target not configured, skipping notification');
    return;
  }
  
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
        parse_mode: 'HTML'
      })
    });
    
    if (!response.ok) {
      console.error('[Telegram] Send failed:', response.status);
    }
  } catch (e) {
    console.error('[Telegram] Error:', e.message);
  }
}

/**
 * Get all campaigns from MCC
 */
async function getAllCampaigns(mccId = getSharedAdsCustomerId()) {
  const customerId = String(mccId || getSharedAdsCustomerId() || '').trim();
  if (!customerId) {
    throw new Error('Shared Ads customer_id not configured in config/domain-mapping.json');
  }

  const query = `
    SELECT 
      campaign.id,
      campaign.name,
      campaign.status,
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.conversions
    FROM campaign
    WHERE segments.date DURING LAST_30_DAYS
    ORDER BY metrics.cost_micros DESC
  `;
  
  const result = await adsApi.query(customerId, query);
  return result.results || [];
}

/**
 * Log detection to database
 */
function logDetection(campaignId, campaignName, status, detectedAt) {
  try {
    const database = getDb();
    database.prepare(`
      INSERT OR REPLACE INTO detected_campaigns 
      (campaign_id, campaign_name, status, detected_at)
      VALUES (?, ?, ?, ?)
    `).run(campaignId, campaignName, status, detectedAt);
  } catch (e) {
    console.error('[DB] Error:', e.message);
  }
}

/**
 * Main auto-detection function
 */
async function autoDetect() {
  console.log('[AdsAutoDetector] Starting campaign detection...');
  console.log('');
  
  // Get all campaigns
  const campaigns = await getAllCampaigns();
  console.log(`[AdsAutoDetector] Found ${campaigns.length} campaigns in MCC`);
  
  // Analyze each campaign
  const results = {
    mapped: [],
    unmapped: [],
    unknown: []
  };
  
  for (const c of campaigns) {
    const name = c.campaign.name;
    const id = c.campaign.id;
    const mapping = findCampaignMapping(name);
    
    const campaignData = {
      id,
      name,
      status: c.campaign.status,
      spend: ((c.metrics.costMicros || 0) / 1000000).toFixed(0),
      conv: parseInt(c.metrics.conversions) || 0,
      ...mapping
    };
    
    if (mapping.matched) {
      results.mapped.push(campaignData);
      console.log(`  ✅ ${name} → ${mapping.domain}`);
    } else {
      results.unmapped.push(campaignData);
      console.log(`  ⚠️  ${name} → UNMAPPED`);
    }
  }
  
  console.log('');
  console.log('=== DETECTION SUMMARY ===');
  console.log(`Mapped: ${results.mapped.length}`);
  console.log(`Unmapped: ${results.unmapped.length}`);
  
  // Handle unmapped campaigns
  if (results.unmapped.length > 0) {
    console.log('');
    console.log('[AdsAutoDetector] Processing unmapped campaigns...');
    
    const newUnmapped = results.unmapped.filter(c => {
      // Check if already notified (from DB)
      try {
        const database = getDb();
        const row = database.prepare(
          'SELECT * FROM detected_campaigns WHERE campaign_id = ? AND status = ?'
        ).get(c.id, 'new');
        return !row; // Not in DB = new
      } catch {
        return true; // Table doesn't exist = all new
      }
    });
    
    if (newUnmapped.length > 0) {
      // Build notification message
      const message = `🔔 <b>Campaign Baru Terdeteksi!</b>

${newUnmapped.length} campaign baru ditemukan di MCC:

${newUnmapped.map(c => `
📢 <b>${c.name}</b>
   ID: ${c.id}
   Spend: Rp ${c.spend}
   Conv: ${c.conv}
   Status: ${c.status}
`).join('\n')}

⚠️ Campaign ini belum ter-mapping ke client manapun.

Balas dengan:
• <code>map [ID] [client_id]</code> untuk assign ke client
• <code>ignore [ID]</code> untuk abaikan
• <code>pending [ID]</code> untuk tunggu keputusan`;

      console.log('[AdsAutoDetector] Sending Telegram notification...');
      await sendTelegram(message);
      
      // Log to database
      const now = new Date().toISOString();
      for (const c of newUnmapped) {
        logDetection(c.id, c.name, 'new', now);
        console.log(`  📝 Logged: ${c.name}`);
      }
      
      console.log('');
      console.log('[AdsAutoDetector] Notification sent to Bos!');
    } else {
      console.log('[AdsAutoDetector] No new unmapped campaigns (all already notified)');
    }
  }
  
  console.log('');
  console.log('[AdsAutoDetector] Detection complete.');
  
  return results;
}

// Handle Telegram commands
async function handleCommand(command, args) {
  const [campaignId, clientId] = args;
  
  if (!campaignId) {
    return 'Usage: map [campaign_id] [client_id]';
  }
  
  // Update database
  try {
    const database = getDb();
    database.prepare(`
      UPDATE detected_campaigns 
      SET status = 'mapped', mapped_to = ?, confirmed_at = ?
      WHERE campaign_id = ?
    `).run(clientId, new Date().toISOString(), campaignId);
    
    // Get campaign name for confirmation
    const row = database.prepare('SELECT campaign_name FROM detected_campaigns WHERE campaign_id = ?').get(campaignId);
    
    const message = `✅ <b>Campaign Dimapping!</b>

Campaign <code>${row?.campaign_name || campaignId}</code> (${campaignId})
telah di-assign ke client <code>${clientId}</code>

System akan自动 include campaign ini dalam report.`;
    
    await sendTelegram(message);
    
    return `✅ Campaign ${campaignId} mapped to ${clientId}`;
  } catch (e) {
    return `❌ Error: ${e.message}`;
  }
}

// CLI
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  
  if (command === 'map') {
    const result = await handleCommand('map', args.slice(1));
    console.log(result);
  } else if (command === 'status') {
    // Show current status
    const campaigns = await getAllCampaigns();
    console.log('Current campaigns:');
    campaigns.forEach(c => {
      const mapping = findCampaignMapping(c.campaign.name);
      const status = mapping.matched ? `→ ${mapping.domain}` : '→ UNMAPPED';
      console.log(`  ${c.campaign.name} ${status}`);
    });
  } else {
    // Run auto-detect
    await autoDetect();
  }
}

module.exports = { autoDetect, getAllCampaigns, findCampaignMapping };

// Run if called directly
if (require.main === module) {
  main().catch(e => {
    console.error('Fatal error:', e.message);
    process.exit(1);
  });
}
