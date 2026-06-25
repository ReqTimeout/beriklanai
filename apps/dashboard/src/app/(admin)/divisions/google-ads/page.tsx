'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, TrendingUp, Search, FileText, CheckCircle2, Zap, BarChart3, ArrowRight, Clock } from 'lucide-react';
import Link from 'next/link';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, getDivisionMeta, formatTimestamp } from '@/lib/divisions';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function GoogleAdsDivisionPage() {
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
  const adsDivision: any = allDivisions.find((d: any) => d.slug === 'google-ads') ?? {};
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-blue-500/20 to-cyan-500/20">
              <TrendingUp className="w-6 h-6 text-blue-400" />
            </div>
            Google Ads Division
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Campaign monitoring + diagnosis + operational queue</p>
        </div>
        <Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-gradient-to-br from-blue-500/10 to-blue-500/5 border border-blue-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-blue-500/20">
              <Zap className="w-4 h-4 text-blue-400" />
            </div>
            <span className="text-xs text-blue-400 uppercase tracking-wider font-medium">Active Clients</span>
          </div>
          <div className="text-3xl font-bold text-white">{adsDivision?.clients ?? 0}</div>
        </div>

        <div className="bg-gradient-to-br from-cyan-500/10 to-cyan-500/5 border border-cyan-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-cyan-500/20">
              <BarChart3 className="w-4 h-4 text-cyan-400" />
            </div>
            <span className="text-xs text-cyan-400 uppercase tracking-wider font-medium">Campaigns</span>
          </div>
          <div className="text-3xl font-bold text-white">{adsDivision?.campaigns ?? '—'}</div>
        </div>

        <div className="bg-gradient-to-br from-green-500/10 to-green-500/5 border border-green-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-green-500/20">
              <CheckCircle2 className="w-4 h-4 text-green-400" />
            </div>
            <span className="text-xs text-green-400 uppercase tracking-wider font-medium">Avg Health</span>
          </div>
          <div className="text-3xl font-bold text-white">{adsDivision?.health ?? '—'}<span className="text-zinc-500 text-xl">%</span></div>
        </div>

        <div className="bg-gradient-to-br from-amber-500/10 to-amber-500/5 border border-amber-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20">
              <Clock className="w-4 h-4text-amber-400" />
            </div>
            <span className="text-xs text-amber-400 uppercase tracking-wider font-medium">Queue Items</span>
          </div>
          <div className="text-3xl font-bold text-amber-400">{adsDivision?.queueItems ?? adsDivision?.campaigns ?? '—'}</div>
        </div>
      </div>

      {/* Clients */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardHeader className="pb-4 border-b border-zinc-800/80 bg-zinc-900/40">
          <CardTitle className="text-white text-sm flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-blue-500/10">
              <Zap className="w-4 h-4 text-blue-400" />
            </div>
            Active Clients
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-zinc-800/60">
            {clients.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-zinc-500">
                <TrendingUp className="w-10 h-10 mb-3 text-zinc-700" />
                <p className="text-sm">No Google Ads clients found</p>
              </div>
            ) : (adsDivision?.clientsList ?? []).map((c: any) => (
              <div key={c.client_id || c.id} className="flex items-center justify-between px-5 py-4 hover:bg-zinc-800/30 transition-colors">
                <div>
                  <p className="text-sm font-medium text-white">{c.nama || c.client_name}</p>
                  <p className="text-xs text-zinc-500 mt-0.5">{c.domain || c.service || 'Google Ads'}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className={`${c.ads_paused ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-green-500/15 text-green-400 border-green-500/30'} border text-[10px]`}>
                    {c.ads_paused ? '⏸ Paused' : '✓ Active'}
                  </Badge>
                  <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/30 border text-[10px]">Google Ads</Badge>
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
          <div className="flex items-center justify-between p-4 rounded-xl border border-violet-500/20 bg-violet-500/5 hover:bg-violet-500/10 transition-colors group">
            <div className="flex items-center gap-4">
              <div className="p-2.5 rounded-lg bg-violet-500/15">
                <FileText className="w-5 h-5 text-violet-400" />
              </div>
              <div>
                <p className="text-sm font-medium text-white">Campaign Diagnosis</p>
                <p className="text-xs text-zinc-500 mt-0.5">Run AI diagnosis per client — queued, not direct destructive</p>
              </div>
            </div>
            <Button size="sm" className="bg-violet-600 hover:bg-violet-500 text-white group-hover:scale-105 transition-transform">
              Queue Action
            </Button>
          </div>

          <div className="flex items-center justify-between p-4 rounded-xl border border-amber-500/20 bg-amber-500/5 hover:bg-amber-500/10 transition-colors group">
            <div className="flex items-center gap-4">
              <div className="p-2.5 rounded-lg bg-amber-500/15">
                <Search className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <p className="text-sm font-medium text-white">Keyword Intelligence</p>
                <p className="text-xs text-zinc-500 mt-0.5">Pattern detection + recommendations — requires approval</p>
              </div>
            </div>
            <Button size="sm" variant="outline" className="border-amber-500/30 text-amber-400 hover:bg-amber-500/10 group-hover:scale-105 transition-transform">
              Queue Action
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Footer */}
      <div className="flex items-center justify-center gap-2 pt-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
        <p className="text-[10px] text-zinc-600 px-4">Source: /api/admin/dashboard · Last updated: {timestamp} · Actions queued, not direct</p>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
      </div>
    </div>
  );
}