'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, TrendingUp, Search, FileText, CheckCircle2, Clock, Globe, Zap, BarChart3, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, getDivisionMeta, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function SeoDivisionPage() {
   const { data, isLoading, refetch } = useAdminDashboard();
   const { forceRefresh, isRefreshing } = useAutoRefresh({
     interval: 60000,
     onRefresh: refetch,
     immediate: false,
   });

   if (isLoading) return (
     <div className="space-y-6 animate-fade-in">
       <Breadcrumb />
       <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
         {[1,2,3,4].map(i => <div key={i} className="h-28 rounded-xl animate-shimmer"></div>)}
       </div>
     </div>
   );

const clients: any[] = (data?.clients ?? data?.divisionsAndClients ?? []).filter((c: any) => c);
   const allDivisions = buildDivisions(clients, data);
   const seoDivision: any = allDivisions.find((d: any) => d.slug === 'seo') ?? {};
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <ErrorBoundary>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold text-white flex items-center gap-3">
              <div className="p-2 rounded-xl bg-gradient-to-br from-green-500/20 to-emerald-500/20">
                <Globe className="w-6 h-6 text-green-400" />
              </div>
              SEO Division
            </h1>
            <p className="text-sm text-zinc-500 ml-1">Keyword mining → Article generation → GSC indexing → Rank tracking</p>
          </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
             <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
           </Button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-gradient-to-br from-green-500/10 to-green-500/5 border border-green-500/20 rounded-xl p-5">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 rounded-lg bg-green-500/20">
                <Zap className="w-4 h-4 text-green-400" />
              </div>
              <span className="text-xs text-green-400 uppercase tracking-wider font-medium">Active Clients</span>
            </div>
            <div className="text-3xl font-bold text-white">{seoDivision?.clients ?? 0}</div>
          </div>

          <div className="bg-gradient-to-br from-emerald-500/10 to-emerald-500/5 border border-emerald-500/20 rounded-xl p-5">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 rounded-lg bg-emerald-500/20">
                <FileText className="w-4 h-4 text-emerald-400" />
              </div>
              <span className="text-xs text-emerald-400 uppercase tracking-wider font-medium">Published Articles</span>
            </div>
            <div className="text-3xl font-bold text-white">{seoDivision?.totalPublished ?? 0}</div>
          </div>

          <div className="bg-gradient-to-br from-cyan-500/10 to-cyan-500/5 border border-cyan-500/20 rounded-xl p-5">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 rounded-lg bg-cyan-500/20">
                <Search className="w-4 h-4 text-cyan-400" />
              </div>
              <span className="text-xs text-cyan-400 uppercase tracking-wider font-medium">Clients Served</span>
            </div>
            <div className="text-3xl font-bold text-white">{seoDivision?.clients ?? 0}</div>
          </div>

          <div className="bg-gradient-to-br from-violet-500/10 to-violet-500/5 border border-violet-500/20 rounded-xl p-5">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 rounded-lg bg-violet-500/20">
                <TrendingUp className="w-4 h-4 text-violet-400" />
              </div>
              <span className="text-xs text-violet-400 uppercase tracking-wider font-medium">Avg Rank</span>
            </div>
            <div className="text-3xl font-bold text-white">{seoDivision?.avgRank ?? '—'}</div>
          </div>
        </div>

        {/* Pipeline Status */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
            <CardTitle className="text-white text-sm flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-green-500/10">
                <BarChart3 className="w-4 h-4 text-green-400" />
              </div>
              SEO Pipeline Status
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Pending Keywords', value: seoDivision?.pendingKeywords ?? 0, color: 'text-amber-400' },
                { label: 'Published', value: seoDivision?.publishedArticles ?? 0, color: 'text-green-400' },
                { label: 'GSC Indexed', value: seoDivision?.gscIndexed ?? 0, color: 'text-blue-400' },
                { label: 'Backlinks Sent', value: seoDivision?.backlinksSent ?? 0, color: 'text-violet-400' },
              ].map((s) => (
                <div key={s.label} className="bg-zinc-800/40 border border-zinc-800/60 rounded-xl p-4 text-center">
                  <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                  <p className="text-xs text-zinc-500 mt-1">{s.label}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Clients */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
            <CardTitle className="text-white text-sm flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-green-500/10">
                <Zap className="w-4 h-4 text-green-400" />
              </div>
              Active SEO Clients
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-zinc-800/60">
              {clients.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-zinc-500">
                  <Globe className="w-10 h-10 mb-3 text-zinc-700" />
                  <p className="text-sm">No SEO clients found</p>
                </div>
              ) : (seoDivision?.clientsList ?? []).map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between px-5 py-4 hover:bg-zinc-800/30 transition-colors">
                  <div>
                    <p className="text-sm font-medium text-white">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500 mt-0.5">{c.domain}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className="bg-green-500/15 text-green-400 border-green-500/30 border text-[10px]">
                      {c.articles_published ?? 0} articles
                    </Badge>
                    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 border text-[10px]">
                      {c.keywords_pending ?? 0} pending
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Operational Actions */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
            <CardTitle className="text-white text-sm flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-violet-500/10">
                <FileText className="w-4 h-4 text-violet-400" />
              </div>
              Operational Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5 space-y-3">
            <div className="flex items-center justify-between p-4 rounded-xl border border-green-500/20 bg-green-500/5 hover:bg-green-500/10 transition-colors group">
              <div className="flex items-center gap-4">
                <div className="p-2.5 rounded-lg bg-green-500/15">
                  <Search className="w-5 h-5 text-green-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">Keyword Intelligence</p>
                  <p className="text-xs text-zinc-500 mt-0.5">Mining new keywords from GSC + competitor analysis</p>
                </div>
              </div>
              <Button size="sm" className="bg-green-600 hover:bg-green-500 text-white group-hover:scale-105 transition-transform">
                Queue Action
              </Button>
            </div>

            <div className="flex items-center justify-between p-4 rounded-xl border border-violet-500/20 bg-violet-500/5 hover:bg-violet-500/10 transition-colors group">
              <div className="flex items-center gap-4">
                <div className="p-2.5 rounded-lg bg-violet-500/15">
                  <TrendingUp className="w-5 h-5 text-violet-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">Rank Recovery</p>
                  <p className="text-xs text-zinc-500 mt-0.5">Detect dropped keywords → recommend content updates</p>
                </div>
              </div>
              <Button size="sm" variant="outline" className="border-violet-500/30 text-violet-400 hover:bg-violet-500/10 group-hover:scale-105 transition-transform">
                Queue Action
              </Button>
            </div>

            <div className="flex items-center justify-between p-4 rounded-xl border border-blue-500/20 bg-blue-500/5 hover:bg-blue-500/10 transition-colors group">
              <div className="flex items-center gap-4">
                <div className="p-2.5 rounded-lg bg-blue-500/15">
                  <Globe className="w-5 h-5 text-blue-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">GSC Index Request</p>
                  <p className="text-xs text-zinc-500 mt-0.5">Bulk request indexing for new/published articles</p>
                </div>
              </div>
              <Button size="sm" variant="outline" className="border-blue-500/30 text-blue-400 hover:bg-blue-500/10 group-hover:scale-105 transition-transform">
                Queue Action
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Recent Activity */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
            <CardTitle className="text-white text-sm flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-cyan-500/10">
                <Clock className="w-4 h-4 text-cyan-400" />
              </div>
              Recent SEO Activity
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5">
            {(seoDivision?.recentActivity?.length ?? 0) > 0 ? (
              <div className="space-y-3">
                {seoDivision.recentActivity.slice(0, 5).map((item: any, i: number) => (
                  <div key={i} className="flex items-start gap-3 py-3 border-b border-zinc-800/60 last:border-0">
                    <div className="p-1.5 rounded-lg bg-zinc-800/60 mt-0.5">
                      <Clock className="w-3.5 h-3.5 text-zinc-500" />
                    </div>
                    <div>
                      <p className="text-sm text-white">{item.action}</p>
                      <p className="text-xs text-zinc-500 mt-1">
                        {item.timestamp ? new Date(item.timestamp).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                <CheckCircle2 className="w-8 h-8 mb-3 text-zinc-700" />
                <p className="text-sm">No recent SEO activity</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Footer */}
        <div className="flex items-center justify-center gap-2 pt-2">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
          <p className="text-[10px] text-zinc-600 px-4">Source: /api/admin/dashboard · Last updated: {timestamp} · Pipeline: keywords → article → GSC → rank</p>
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
        </div>
      </div>
    </ErrorBoundary>
  );
}