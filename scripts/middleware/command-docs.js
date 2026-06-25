/* ═══════════════════════════════════════════════════════
   BERIKLAN AI — SAFE COMMANDS DOCUMENTATION
   ═══════════════════════════════════════════════════════ */

const SAFE_COMMANDS_DOCS = {
  // Monitoring & Reporting
  'ads': {
    name: 'Google Ads Monitor',
    description: 'Monitor Google Ads campaigns, spending, conversions untuk semua klien',
    output: 'Performance snapshot per campaign',
    runtime: '~30s',
    frequency: 'Every 30 min (auto)'
  },
  'meta-ads': {
    name: 'Meta Ads Monitor',
    description: 'Monitor Meta (Facebook/Instagram) campaigns, ROAS, spend',
    output: 'Meta campaign metrics',
    runtime: '~20s',
    frequency: 'Every 15 & 35 min (auto)'
  },
  'gsc': {
    name: 'Google Search Console Indexer',
    description: 'Submit URLs to GSC, check indexing status, manage sitemap',
    output: 'Indexing status report',
    runtime: '~60s',
    frequency: 'Every 2 hours (auto)'
  },
  'seo': {
    name: 'SEO Writer & Keyword Research',
    description: 'Generate SEO articles, research keywords, optimize content',
    output: 'Article draft dengan optimasi',
    runtime: '~90s',
    frequency: 'Every 2 hours (auto)'
  },
  'backlink': {
    name: 'Backlink Processor',
    description: 'Monitor backlink quality, identify opportunities, submit directories',
    output: 'Backlink status & recommendations',
    runtime: '~45s',
    frequency: 'Every 6 hours (auto)'
  },
  'analytics': {
    name: 'GA4 Analytics Analyzer',
    description: 'Analyze GA4 data, track conversion funnels, identify drop-offs',
    output: 'Funnel analysis + recommendations',
    runtime: '~60s',
    frequency: 'Daily (auto)'
  },
  'analytics-daily': {
    name: 'Daily Analytics Digest',
    description: 'Generate daily analytics summary dengan key metrics',
    output: 'Daily briefing report',
    runtime: '~45s',
    frequency: 'Daily 6 AM (auto)'
  },
  'conversion-funnel': {
    name: 'Conversion Funnel Optimization',
    description: 'Audit landing pages, identify conversion bottlenecks, suggest fixes',
    output: 'Funnel optimization report',
    runtime: '~90s',
    frequency: 'On-demand'
  },
  'landing-page-audit': {
    name: 'Landing Page Audit',
    description: 'Audit landing page UX, form friction, CTA clarity',
    output: 'Audit findings + fixes',
    runtime: '~60s',
    frequency: 'Weekly (auto)'
  },
  'budget-pacing': {
    name: 'Budget Pacing Optimizer',
    description: 'Monitor ad budget spend rate, adjust pacing untuk optimal ROI',
    output: 'Budget adjustment recommendations',
    runtime: '~30s',
    frequency: 'Daily (auto)'
  },
  'seo-competitor': {
    name: 'SEO Competitor Analysis',
    description: 'Analyze competitor keywords, backlinks, rankings',
    output: 'Competitive intelligence report',
    runtime: '~120s',
    frequency: 'Weekly (auto)'
  },
  'cns-watcher': {
    name: 'CNS Watchdog',
    description: 'Monitor system health, cron jobs, worker status',
    output: 'System health snapshot',
    runtime: '~10s',
    frequency: 'Every 10 min (auto)'
  },
  'health-digest': {
    name: 'Health Digest Report',
    description: 'Generate comprehensive health report: workers, crons, alerts, connectivity',
    output: 'Full system health summary',
    runtime: '~45s',
    frequency: 'On-demand'
  },
  'watchdog': {
    name: 'System Watchdog',
    description: 'Alert jika ada error, rate-limit, atau system issues',
    output: 'Alert + auto-remediation log',
    runtime: '~20s',
    frequency: 'Every 5 min (auto)'
  },
  'strategist-daily': {
    name: 'Daily Strategist Report',
    description: 'Generate daily strategy recommendations berdasarkan data real-time',
    output: 'Strategy proposal + approvals',
    runtime: '~120s',
    frequency: 'Daily 7 AM (auto)'
  },
  'owner-brief-am': {
    name: 'Owner Brief — Morning',
    description: 'Executive summary untuk pemilik agency — pagi',
    output: 'Morning executive briefing',
    runtime: '~60s',
    frequency: 'Daily 8 AM (auto)'
  },
  'owner-brief-pm': {
    name: 'Owner Brief — Evening',
    description: 'Executive summary untuk pemilik agency — sore',
    output: 'Evening executive briefing',
    runtime: '~60s',
    frequency: 'Daily 5 PM (auto)'
  },
  'report-daily': {
    name: 'Daily Client Reports',
    description: 'Generate daily reports untuk semua klien (auto-sent)',
    output: 'Client report PDFs/sheets',
    runtime: '~180s',
    frequency: 'Daily 6 AM (auto)'
  },
  'memory-indexer': {
    name: 'Memory Indexer',
    description: 'Index dan organize memory files untuk faster lookup',
    output: 'Memory index + stats',
    runtime: '~30s',
    frequency: 'Hourly (auto)'
  },
  'master-analysis': {
    name: 'Master Analysis',
    description: 'Deep dive analysis: ROI trends, client health, opportunities',
    output: 'Comprehensive business analysis',
    runtime: '~300s',
    frequency: 'Weekly (auto)'
  },
  'dashboard': {
    name: 'Dashboard Generator',
    description: 'Generate/refresh admin dashboard data cache',
    output: 'Updated dashboard metrics',
    runtime: '~30s',
    frequency: 'Every 10 min (auto)'
  }
};

module.exports = { SAFE_COMMANDS_DOCS };
