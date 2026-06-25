'use client';

export interface DivisionData {
  slug: string;
  name: string;
  clients: number;
  health: number | null;
  clientsList: any[];
  // Division-specific metrics (populated per page)
  campaigns?: number;
  totalSpend?: number;
  totalConversions?: number;
  avgCpc?: number;
  totalPublished?: number;
  gscIndexed?: number;
  avgRank?: number;
  pendingKeywords?: number;
  backlinksSent?: number;
  recentActivity?: any[];
  prospects?: number;
  emailsSent?: number;
  responseRate?: number | string;
  scraped?: number;
  qualified?: number;
  contacted?: number;
  responded?: number;
  won?: number;
  briefingsGenerated?: number;
  tasksCreated?: number;
  completed?: number;
  patternsLearned?: number;
  strategiesWon?: number;
  memoriesIndexed?: number;
  successRate?: number | string;
  anomalies?: number;
  funnelAudits?: number;
  freshness?: number | string;
  funnel?: {
    impressions?: number;
    clicks?: number;
    leads?: number;
    conversions?: number;
    revenue?: number;
  };
  keywordsTotal?: number;
  top10?: number;
  published?: number;
  pending?: number;
}

const DIVISION_META: Record<string, { icon: string; color: string; desc: string }> = {
  'google-ads': { icon: 'TrendingUp', color: 'from-blue-500 to-cyan-500', desc: 'Campaign monitoring + diagnosis' },
  'seo': { icon: 'Globe', color: 'from-green-500 to-emerald-500', desc: 'Keywords → Article → Index → Rank' },
  'meta-ads': { icon: 'FileText', color: 'from-indigo-500 to-violet-500', desc: 'Facebook/Instagram Ads' },
  'analytics': { icon: 'BarChart3', color: 'from-cyan-500 to-blue-500', desc: 'Funnel + health + anomaly' },
  'outbound': { icon: 'Mail', color: 'from-pink-500 to-rose-500', desc: 'Prospect → Email → Pipeline' },
  'briefing': { icon: 'FileText', color: 'from-indigo-500 to-purple-500', desc: 'Work plan → Task orchestration' },
  'ai-learning': { icon: 'Brain', color: 'from-fuchsia-500 to-pink-500', desc: 'Pattern learning + strategy extraction' },
  'keyword-miner': { icon: 'Search', color: 'from-amber-500 to-orange-500', desc: 'AI-powered keyword research' },
};

const SERVICE_MAP: Record<string, string> = {
  'google-ads': 'google-ads',
  'seo': 'seo',
  'meta-ads': 'meta-ads',
  'analytics': 'analytics',
  'outbound': 'outbound',
  'briefing': 'briefing',
  'ai-learning': 'ai-learning',
  'keyword-miner': 'keyword-miner',
};

/**
 * Build divisions data from clients array + dashboard data.
 * Extracts from data?.clients or data?.divisionsAndClients (with fallback).
 * Enriches with queue stats, campaign counts, and division-specific metrics.
 */
export function buildDivisions(clients: any[], dashboardData?: any): DivisionData[] {
  const divSlugs = Object.keys(SERVICE_MAP);
  // Enrichment maps from dashboard data
  const queueStats = dashboardData?.queue_stats || {};
  const approvalQueue = dashboardData?.approval_queue || [];
  const aiLearningJobs = dashboardData?.learning_audit_health || {};

  return divSlugs.map(slug => {
    const serviceKey = SERVICE_MAP[slug] || slug;
    const matchedClients = clients.filter((c: any) =>
      (c.services || []).includes(serviceKey)
    );

    const avgHealth = matchedClients.length > 0
      ? Math.round(matchedClients.reduce((s: number, c: any) =>
          s + (c.kpi?.businessHealthScore || 0), 0) / matchedClients.length)
      : 0;

    const name = slug.split('-').map((w: string) =>
      w.charAt(0).toUpperCase() + w.slice(1)
    ).join(' ');

    // Compute division-specific metrics
    let campaigns: number | undefined;
    let totalSpend: number | undefined;
    let totalConversions: number | undefined;
    let avgCpc: number | undefined;
    let totalPublished: number | undefined;
    let gscIndexed: number | undefined;
    let avgRank: number | undefined;
    let pendingKeywords: number | undefined;
    let backlinksSent: number | undefined;
    let prospects: number | undefined;
    let emailsSent: number | undefined;
    let responseRate: number | string | undefined;
    let scraped: number | undefined;
    let qualified: number | undefined;
    let contacted: number | undefined;
    let responded: number | undefined;
    let won: number | undefined;
    let briefingsGenerated: number | undefined;
    let tasksCreated: number | undefined;
    let completed: number | undefined;
    let patternsLearned: number | undefined;
    let strategiesWon: number | undefined;
    let memoriesIndexed: number | undefined;
    let successRate: number | string | undefined;
    let anomalies: number | undefined;
    let funnelAudits: number | undefined;
    let freshness: number | string | undefined;
    let keywordsTotal: number | undefined;
    let top10: number | undefined;
    let published: number | undefined;
    let pending: number | undefined;

    // Funnel data from dashboard
    const funnel: DivisionData['funnel'] | undefined = dashboardData?.funnel_data?.[serviceKey] || undefined;

    // Queue items from approval queue filtered by division
    const divQueueItems = approvalQueue.filter((q: any) =>
      String(q.action_area || '').toLowerCase().includes(slug.replace('-', ' ')) ||
      String(q.delegated_worker || '').toLowerCase().includes(slug.replace('-', ''))
    );
    const pendingCount = divQueueItems.filter((q: any) => q.approval_status === 'pending').length;

    // Compute from matched clients' KPIs
    if (matchedClients.length > 0) {
      const totalSpendSum = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.spend30d || 0), 0);
      const totalConvSum = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.conversions30d || 0), 0);
      const avgCpcVal = totalConvSum > 0 ? totalSpendSum / totalConvSum : 0;

      const freshnessValues = matchedClients
        .map((c: any) => c.data_freshness)
        .filter((v: any) => typeof v === 'number');
      const avgFreshness = freshnessValues.length > 0
        ? Math.round(freshnessValues.reduce((a: number, b: number) => a + b, 0) / freshnessValues.length)
        : undefined;

      if (serviceKey === 'google-ads') {
        campaigns = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.campaign_count || 0), 0) || undefined;
        totalSpend = totalSpendSum;
        totalConversions = totalConvSum;
        avgCpc = Math.round(avgCpcVal);
        freshness = avgFreshness !== undefined ? `${avgFreshness}%` : '—';
      }
      if (serviceKey === 'seo') {
        totalPublished = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.seoPublished || 0), 0) || undefined;
        gscIndexed = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.gscIndexed || 0), 0) || undefined;
        const totalKeywords = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.keywords_tracked || 0), 0);
        keywordsTotal = totalKeywords || undefined;
        published = totalPublished;
        pending = pendingCount || undefined;
        top10 = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.top10_rank || 0), 0) || undefined;
        const indexRate = totalPublished && gscIndexed ? (gscIndexed / totalPublished) * 100 : undefined;
        avgRank = indexRate !== undefined ? Math.round(indexRate) : undefined;
      }
      if (serviceKey === 'analytics') {
        anomalies = matchedClients.filter((c: any) => c.kpi?.has_anomaly).length || undefined;
        funnelAudits = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.funnel_audits || 0), 0) || undefined;
        freshness = avgFreshness !== undefined ? `${avgFreshness}%` : '—';
      }
      if (serviceKey === 'outbound') {
        prospects = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.prospects || 0), 0) || undefined;
        emailsSent = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.emails_sent || 0), 0) || undefined;
        responseRate = totalConvSum > 0 ? `${(totalConvSum / matchedClients.length).toFixed(1)}%` : '—';
        scraped = prospects;
        qualified = prospects ? Math.round(prospects * 0.3) : undefined;
        contacted = qualified ? Math.round(qualified * 0.5) : undefined;
        responded = contacted ? Math.round(contacted * 0.2) : undefined;
        won = responded ? Math.round(responded * 0.1) : undefined;
      }
      if (serviceKey === 'briefing') {
        briefingsGenerated = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.briefings || 0), 0) || undefined;
        tasksCreated = pendingCount || undefined;
        completed = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.tasks_completed || 0), 0) || undefined;
      }
      if (serviceKey === 'ai-learning') {
        patternsLearned = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.patterns || 0), 0) || undefined;
        strategiesWon = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.strategies_won || 0), 0) || undefined;
        memoriesIndexed = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.memories || 0), 0) || undefined;
        const wonCount = strategiesWon || 0;
        const totalCount = patternsLearned || 0;
        successRate = totalCount > 0 ? `${Math.round((wonCount / totalCount) * 100)}%` : '—';
      }
      if (serviceKey === 'keyword-miner') {
        keywordsTotal = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.keywords_total || 0), 0) || undefined;
        published = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.keywords_published || 0), 0) || undefined;
        pending = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.keywords_pending || 0), 0) || undefined;
        top10 = matchedClients.reduce((s: number, c: any) => s + (c.kpi?.keywords_top10 || 0), 0) || undefined;
      }
    }

    return {
      slug,
      name,
      clients: matchedClients.length,
      health: avgHealth || null,
      clientsList: matchedClients,
      campaigns,
      totalSpend,
      totalConversions,
      avgCpc,
      totalPublished,
      gscIndexed,
      avgRank,
      pendingKeywords,
      backlinksSent,
      recentActivity: [],
      prospects,
      emailsSent,
      responseRate,
      scraped,
      qualified,
      contacted,
      responded,
      won,
      briefingsGenerated,
      tasksCreated,
      completed,
      patternsLearned,
      strategiesWon,
      memoriesIndexed,
      successRate,
      anomalies,
      funnelAudits,
      freshness,
      funnel,
      keywordsTotal,
      top10,
      published,
      pending,
    };
  });
}

/**
 * Get meta info for a division slug.
 */
export function getDivisionMeta(slug: string) {
  return DIVISION_META[slug] || {
    icon: 'BarChart3',
    color: 'from-zinc-500 to-zinc-600',
    desc: slug,
  };
}

/**
 * Format timestamp to locale string.
 */
export function formatTimestamp(generatedAt: string | undefined): string {
  return generatedAt
    ? new Date(generatedAt).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
}