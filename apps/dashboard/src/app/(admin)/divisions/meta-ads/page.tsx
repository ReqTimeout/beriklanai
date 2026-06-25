'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, TrendingUp, Search, FileText, CheckCircle2, AlertCircle } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function MetaAdsDivisionPage() {
  const { data, isLoading, refetch } = useAdminDashboard();
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
      </div>
    </div>
  );

  const clients: any[] = (data?.clients ?? data?.divisionsAndClients ?? []).filter((c: any) => c);
  const allDivisions = buildDivisions(clients, data);
  const metaDivision: any = allDivisions.find((d: any) => d.slug === 'meta-ads') ?? {};
  const metaClients = metaDivision?.clientsList ?? [];
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center">
                <FileText className="w-5 h-5 text-white" />
              </div>
              Meta Ads Division
            </h1>
            <p className="text-zinc-400 mt-1">Campaign monitoring + diagnosis + operational queue</p>
          </div>
          <Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800">
            <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>

        {/* Meta Ads requires Instagram/Facebook OAuth — show blocked state */}
        <Card className="bg-amber-500/5 border-amber-500/20">
          <CardContent className="p-5">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-400 mt-0.5" />
              <div>
                <p className="text-white font-medium">Meta API Access Required</p>
                <p className="text-sm text-zinc-400 mt-1">
                  Meta Ads data collection requires Facebook Graph API OAuth credentials.
                  Currently not connected — needs OAuth token setup.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Active Clients', value: metaClients.length || 0, sub: 'configured' },
            { label: 'Campaigns', value: metaDivision?.campaigns ?? '—', sub: '' },
            { label: 'Avg Health', value: metaDivision?.health ?? '—', sub: '%' },
            { label: 'Queue Items', value: metaDivision?.queueItems ?? metaDivision?.tasksCreated ?? '—', sub: 'pending approval' },
          ].map((kpi) => (
            <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
              <CardContent className="p-5">
                <p className="text-sm text-zinc-400">{kpi.label}</p>
                <p className="text-2xl font-bold text-white mt-1">{kpi.value}{kpi.sub && <span className="text-sm text-zinc-400">{kpi.sub}</span>}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Evidence: Clients */}
        <Card className="bg-zinc-800/50 border-zinc-700/50">
          <CardHeader>
            <CardTitle className="text-white text-sm">Active Clients</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {metaClients.map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                  <div>
                    <p className="text-white font-medium text-sm">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500">{c.domain || c.service || 'Meta Ads'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className="bg-indigo-500/10 text-indigo-400 border-0 text-xs">Meta Ads</Badge>
                  </div>
                </div>
              ))}
              {metaClients.length === 0 && (
                <p className="text-zinc-500 text-center py-6">No Meta Ads clients found</p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Action Block */}
        <Card className="bg-zinc-800/50 border-zinc-700/50">
          <CardHeader>
            <CardTitle className="text-white text-sm">Operational Actions</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-lg border border-violet-500/20 bg-violet-500/5">
                <div className="flex items-center gap-3">
                  <FileText className="w-5 h-5 text-violet-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Meta Campaign Diagnosis</p>
                    <p className="text-xs text-zinc-400">Run AI diagnosis per client — queued, not direct destructive</p>
                  </div>
                </div>
                <Button size="sm" className="bg-violet-600 hover:bg-violet-500 text-white" disabled>
                  Pending Setup
                </Button>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-amber-500/20 bg-amber-500/5">
                <div className="flex items-center gap-3">
                  <Search className="w-5 h-5 text-amber-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Audience Intelligence</p>
                    <p className="text-xs text-zinc-400">Pattern detection + recommendations — requires OAuth</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" className="border-amber-500/30 text-amber-400 hover:bg-amber-500/10" disabled>
                  OAuth Needed
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-xs text-zinc-600 text-center">
          Source: /api/admin/dashboard · Last updated: {timestamp} · Meta OAuth not connected
        </p>
      </div>
    </ErrorBoundary>
  );
}