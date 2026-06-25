'use client';
import { useParams } from 'next/navigation';
import { useClient } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RefreshCw, ArrowLeft, TrendingUp, Search, BarChart3, CheckCircle2, AlertCircle, Clock, ExternalLink, Globe, Wallet, Target, Activity, FileText, LayoutGrid } from 'lucide-react';
import Link from 'next/link';

const TIER_COLORS: Record<string, { badge: string; gradient: string }> = {
  platinum: { badge: 'bg-violet-500/15 text-violet-400 border-violet-500/30', gradient: 'from-violet-500/20 to-purple-500/20' },
  gold: { badge: 'bg-amber-500/15 text-amber-400 border-amber-500/30', gradient: 'from-amber-500/20 to-orange-500/20' },
  silver: { badge: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30', gradient: 'from-zinc-500/20 to-zinc-600/20' },
};

const SERVICE_TABS = [
  { key: 'google-ads', label: 'Google Ads', icon: TrendingUp, color: 'blue' },
  { key: 'seo', label: 'SEO', icon: Search, color: 'green' },
  { key: 'meta-ads', label: 'Meta Ads', icon: LayoutGrid, color: 'violet' },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, color: 'cyan' },
  { key: 'health', label: 'Health', icon: Activity, color: 'amber' },
];

export default function ClientDetailPage() {
  const params = useParams();
  const clientId = String(params?.id || '');
  const { data, isLoading, error, refetch } = useClient(clientId);

  if (isLoading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
    </div>
  );

  if (error) return (
    <div className="flex flex-col items-center justify-center h-64 gap-6">
      <div className="p-4 rounded-2xl bg-red-500/10">
        <AlertCircle className="w-12 h-12 text-red-400" />
      </div>
      <div className="text-center">
        <h2 className="text-xl font-semibold text-white mb-1">Connection Failed</h2>
        <p className="text-zinc-400 text-sm mb-4">{error.message}</p>
        <Link href="/clients"><Button className="bg-violet-600 hover:bg-violet-500 text-white"><ArrowLeft className="w-4 h-4 mr-2" /> Back</Button></Link>
      </div>
    </div>
  );

  if (!data) return (
    <div className="flex flex-col items-center justify-center h-64 gap-6">
      <div className="p-4 rounded-2xl bg-zinc-800/50">
        <AlertCircle className="w-12 h-12 text-zinc-400" />
      </div>
      <div className="text-center">
        <h2 className="text-xl font-semibold text-white mb-1">Client Not Found</h2>
        <p className="text-zinc-400 text-sm mb-4">This client does not exist</p>
        <Link href="/clients"><Button className="bg-violet-600 hover:bg-violet-500 text-white"><ArrowLeft className="w-4 h-4 mr-2" /> Back</Button></Link>
      </div>
    </div>
  );

  const c: any = data;
  const timestamp = c?.sourceStatus?.timestamp ? new Date(c.sourceStatus.timestamp).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const tierKey = c.tier?.toLowerCase() || 'silver';
  const tierConfig = TIER_COLORS[tierKey] || TIER_COLORS.silver;

  return (
    <div className="space-y-8">
      {/* Back + Header */}
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-4">
          <Link href="/clients">
            <Button variant="ghost" size="sm" className="mt-1 text-zinc-400 hover:text-white hover:bg-zinc-800/50 transition-colors">
              <ArrowLeft className="w-4 h-4" />
            </Button>
          </Link>
          <div className="space-y-2">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-bold text-white">{c.nama}</h1>
              <Badge className={`${tierConfig.badge} border`}>{c.tier || 'standard'}</Badge>
              <Badge className={`${c.ads_paused ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-green-500/15 text-green-400 border-green-500/30'} border`}>
                {c.ads_paused ? '⏸ Ads Paused' : '✓ Ads Active'}
              </Badge>
            </div>
            <div className="flex items-center gap-2 text-sm text-zinc-500">
              <Globe className="w-3.5 h-3.5" />
              <span>{c.domain}</span>
            </div>
          </div>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-gradient-to-br from-blue-500/10 to-blue-500/5 border border-blue-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-blue-500/20">
              <Wallet className="w-4 h-4 text-blue-400" />
            </div>
            <span className="text-xs text-blue-400 uppercase tracking-wider font-medium">Google Spend</span>
          </div>
          <div className="text-2xl font-bold text-white">
            {c.google_spend_30d ? `Rp ${Number(c.google_spend_30d).toLocaleString('id-ID')}` : 'Rp 0'}
          </div>
          <p className="text-xs text-zinc-500 mt-1">Last 30 days</p>
        </div>

        <div className="bg-gradient-to-br from-green-500/10 to-green-500/5 border border-green-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-green-500/20">
              <Target className="w-4 h-4 text-green-400" />
            </div>
            <span className="text-xs text-green-400 uppercase tracking-wider font-medium">Google Conv.</span>
          </div>
          <div className="text-2xl font-bold text-white">{c.google_conversions_30d ?? 0}</div>
          <p className="text-xs text-zinc-500 mt-1">Last 30 days</p>
        </div>

        <div className="bg-gradient-to-br from-violet-500/10 to-violet-500/5 border border-violet-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-violet-500/20">
              <LayoutGrid className="w-4 h-4 text-violet-400" />
            </div>
            <span className="text-xs text-violet-400 uppercase tracking-wider font-medium">Meta Spend</span>
          </div>
          <div className="text-2xl font-bold text-white">
            {c.meta_spend_30d ? `Rp ${Number(c.meta_spend_30d).toLocaleString('id-ID')}` : 'Rp 0'}
          </div>
          <p className="text-xs text-zinc-500 mt-1">Last 30 days</p>
        </div>

        <div className="bg-gradient-to-br from-amber-500/10 to-amber-500/5 border border-amber-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20">
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <span className="text-xs text-amber-400 uppercase tracking-wider font-medium">Approvals</span>
          </div>
          <div className={`text-2xl font-bold ${(c.pendingApprovalCount ?? 0) > 0 ? 'text-amber-400' : 'text-green-400'}`}>
            {c.pendingApprovalCount ?? 0}
          </div>
          <p className="text-xs text-zinc-500 mt-1">Pending action</p>
        </div>
      </div>

      {/* Services Tabs */}
      <Tabs defaultValue="google-ads" className="Tabs">
        <TabsList className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-1">
          {SERVICE_TABS.map(tab => {
            const Icon = tab.icon;
            return (
              <TabsTrigger
                key={tab.key}
                value={tab.key}
                className={`data-[state=active]:bg-${tab.color}-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs flex items-center gap-1.5`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </TabsTrigger>
            );
          })}
        </TabsList>

        {/* Google Ads Tab */}
        <TabsContent value="google-ads" className="mt-4">
          <div className="space-y-4">
            <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
              <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
                <CardTitle className="text-white text-sm flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-blue-500/10">
                    <TrendingUp className="w-4 h-4 text-blue-400" />
                  </div>
                  Campaign Summary
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[
                    { label: 'Total Campaigns', value: c.adsCampaignSummary?.campaignCount ?? 0 },
                    { label: 'Active', value: c.adsCampaignSummary?.activeCampaigns ?? 0 },
                    { label: 'Paused', value: c.adsCampaignSummary?.pausedCampaigns ?? 0 },
                    { label: 'Last Seen', value: c.adsCampaignSummary?.lastSeenAt ? new Date(c.adsCampaignSummary.lastSeenAt).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }) : 'never' },
                  ].map((s, i) => (
                    <div key={s.label} className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4 text-center">
                      <p className="text-2xl font-bold text-white">{s.value}</p>
                      <p className="text-xs text-zinc-500 mt-1">{s.label}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* SEO Tab */}
        <TabsContent value="seo" className="mt-4">
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
              <CardTitle className="text-white text-sm flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-green-500/10">
                  <Search className="w-4 h-4 text-green-400" />
                </div>
                SEO Performance
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  { label: 'Articles Published', value: c.articles_published ?? 0, icon: FileText },
                  { label: 'Keywords Pending', value: c.keywords_pending ?? 0, icon: Search },
                  { label: 'Domain', value: c.domain || '—', icon: Globe, isText: true },
                ].map((s) => {
                  const Icon = s.icon;
                  return (
                    <div key={s.label} className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Icon className="w-4 h-4 text-zinc-500" />
                        <span className="text-xs text-zinc-500">{s.label}</span>
                      </div>
                      <p className="text-xl font-bold text-white truncate">{s.value}</p>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Meta Ads Tab */}
        <TabsContent value="meta-ads" className="mt-4">
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
              <CardTitle className="text-white text-sm flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-violet-500/10">
                  <LayoutGrid className="w-4 h-4 text-violet-400" />
                </div>
                Meta Ads Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              <div className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4">
                <p className="text-xs text-zinc-500 mb-1">Meta Ad Account ID</p>
                <p className="text-sm font-mono text-white">{c.meta_ad_account_id || 'not configured'}</p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Analytics Tab */}
        <TabsContent value="analytics" className="mt-4">
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
              <CardTitle className="text-white text-sm flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-cyan-500/10">
                  <BarChart3 className="w-4 h-4 text-cyan-400" />
                </div>
                Analytics Configuration
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4">
                  <p className="text-xs text-zinc-500 mb-1">GA4 Property</p>
                  <p className="text-sm text-white font-medium">{c.ga4_property_id || 'not configured'}</p>
                </div>
                <div className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4">
                  <p className="text-xs text-zinc-500 mb-1">GSC Site URL</p>
                  <p className="text-sm text-white font-medium">{c.gsc_site_url || 'not configured'}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Health Tab */}
        <TabsContent value="health" className="mt-4">
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
              <CardTitle className="text-white text-sm flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-amber-500/10">
                  <Activity className="w-4 h-4 text-amber-400" />
                </div>
                Health Checkpoints
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              {c.dailyHealthCheckpoint ? (
                <pre className="text-xs text-zinc-400 bg-zinc-800/40 border border-zinc-800/60 p-4 rounded-xl overflow-auto font-mono">{JSON.stringify(c.dailyHealthCheckpoint, null, 2)}</pre>
              ) : (
                <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                  <CheckCircle2 className="w-8 h-8 mb-3 text-zinc-700" />
                  <p className="text-sm">No health checkpoint data available</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Footer */}
      <div className="flex items-center justify-center gap-2 pt-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
        <p className="text-[10px] text-zinc-600 px-4">Source: /api/admin/client/{clientId} · Last updated: {timestamp}</p>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
      </div>
    </div>
  );
}
