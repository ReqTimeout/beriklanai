const { chronus } = require('openclaw');

const scripts = [
  {
    id: 'google-ads-quality-score-audit',
    name: 'Google Ads Quality Score Audit',
    command: 'node scripts/google-ads-quality-score-audit.js',
    schedule: '0 6 * * *',
    description: 'Audit QS per keyword, auto-pause QS<=3 with high CPA'
  },
  {
    id: 'google-ads-anomaly-detector',
    name: 'Google Ads Anomaly Detector',
    command: 'node scripts/google-ads-anomaly-detector.js',
    schedule: '*/30 * * * *',
    description: 'Detect budget/spend/CPA anomalies, auto-act or alert'
  },
  {
    id: 'google-ads-phase-aware-bidding',
    name: 'Google Ads Phase-Aware Bidding',
    command: 'node scripts/google-ads-phase-aware-bidding.js',
    schedule: '0 8 * * *',
    description: 'Track LEARNING→OPTIMIZE→SCALE per campaign'
  }
];

async function register() {
  for (const s of scripts) {
    try {
      await chronus.create(s);
      console.log('Registered: ' + s.id);
    } catch(e) {
      console.log('Error ' + s.id + ': ' + e.message);
    }
  }
  process.exit(0);
}

register().catch(e => { console.error(e); process.exit(1); });