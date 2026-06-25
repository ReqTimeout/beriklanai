/**
 * register-pdf-weekly-cron.js
 * Register cron job for PDF Weekly Report
 * 
 * Usage: node scripts/register-pdf-weekly-cron.js
 */

'use strict';
require('dotenv').config();
const { execSync } = require('child_process');

const CRON_COMMAND = '0 17 * * 5 cd /root/.openclaw/workspace && node scripts/pdf-weekly-orchestrator.js >> /root/.openclaw/workspace/logs/pdf-weekly-cron.log 2>&1';
const CRON_COMMENT = '# PDF Weekly Report - Every Friday 17:00 Jakarta';

console.log('📅 PDF Weekly Report Cron Registration\n');
console.log('Command:', CRON_COMMAND);
console.log('');

// Check if cron exists
try {
  execSync('which cron || which crond || echo "cron not found"');
} catch (e) {
  console.log('⚠️ Cron not installed on this system');
  console.log('   Run this command manually or setup via your hosting provider');
  process.exit(0);
}

// Read current crontab
let currentCrontab = '';
try {
  currentCrontab = execSync('crontab -l 2>/dev/null || echo ""').toString();
} catch (e) {
  currentCrontab = '';
}

// Check if already registered
if (currentCrontab.includes('pdf-weekly-orchestrator')) {
  console.log('✅ Cron already registered for PDF Weekly Report');
  console.log('');
  console.log('Current crontab entries for PDF:');
  currentCrontab.split('\n').filter(line => line.includes('pdf-weekly')).forEach(line => {
    console.log(' ', line);
  });
  console.log('');
  console.log('To update: Remove old entry first with: crontab -e');
  process.exit(0);
}

// Add new cron entry
const newCrontab = currentCrontab.trim() + '\n' + CRON_COMMENT + '\n' + CRON_COMMAND + '\n';

try {
  execSync(`echo "${newCrontab}" | crontab -`);
  console.log('✅ Cron registered successfully!');
  console.log('');
  console.log('Current crontab:');
  console.log(execSync('crontab -l').toString());
} catch (e) {
  console.log('❌ Failed to register cron:', e.message);
  console.log('');
  console.log('Manual setup instructions:');
  console.log('1. Run: crontab -e');
  console.log('2. Add this line:');
  console.log('   ', CRON_COMMAND);
  console.log('3. Save and exit');
}

console.log('\n📋 Cron Schedule:');
console.log('   Every Friday at 17:00 WIB (Asia/Jakarta)');
console.log('   Generates PDF for all active clients');
console.log('   Saves to database');
console.log('   Uploads to Google Drive (if configured)');
console.log('   Sends email to clients');
