'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, TrendingUp, Users, Clock, BarChart3, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function AnalyticsDivisionPage() {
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
        <div className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin" />
      </div>
    </div>
  );

const clients: any[] = (data?.clients ?? data?.divisionsAndClients ?? []).filter((c: any) => c);
  const allDivisions = buildDivisions(clients, data);
  const analyticsDivision: any = allDivisions.find((d: any) => d.slug === 'analytics') ?? {};
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-500 flex items-center justify-center">
                <BarChart3 className="w-5 h-5 text-white" />
              </div>
              Analytics Division
            </h1>
            <p className="text-zinc-400 mt-1">Funnel intelligence + metric monitoring + health audits</p>
          </div>
          <Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800">
            <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Active Clients', value: analyticsDivision?.clients ?? 0, sub: 'tracking' },
            { label: 'Anomalies Detected', value: analyticsDivision?.anomalies ?? 0, sub: 'this week' },
            { label: 'Funnel Audits', value: analyticsDivision?.funnelAudits ?? 0, sub: 'completed' },
            { label: 'Data Freshness', value: analyticsDivision?.freshness ?? '—', sub: '%' },
          ].map((kpi) => (
            <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
              <CardContent className="p-5">
                <p className="text-sm text-zinc-400">{kpi.label}</p>
                <p className="text-2xl font-bold text-white mt-1">{kpi.value}{kpi.sub && <span className="text-sm text-zinc-400"> {kpi.sub}</span>}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Funnel Summary */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader>
            <CardTitle className="text-white text-sm">Conversion Funnel (Aggregate)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                { label: 'Impressions', value: analyticsDivision?.funnel?.impressions ?? 0, color: 'text-zinc-400' },
                { label: 'Clicks', value: analyticsDivision?.funnel?.clicks ?? 0, color: 'text-blue-400' },
                { label: 'Leads', value: analyticsDivision?.funnel?.leads ?? 0, color: 'text-amber-400' },
                { label: 'Conversions', value: analyticsDivision?.funnel?.conversions ?? 0, color: 'text-green-400' },
                { label: 'Revenue', value: analyticsDivision?.funnel?.revenue ? `Rp ${Number(analyticsDivision.funnel.revenue).toLocaleString('id-ID')}` : '—', color: 'text-violet-400' },
              ].map((s) => (
                <div key={s.label} className="text-center p-3 bg-zinc-900/50 rounded-xl">
                  <p className={`text-xl font-bold ${s.color}`}>{s.value}</p>
                  <p className="text-xs text-zinc-400 mt-1">{s.label}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Health Overview */}
        <Card className="bg-zinc-800/50 border-zinc-700/50">
          <CardHeader>
            <CardTitle className="text-white text-sm">Client Health Overview</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {clients.map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                  <div>
                    <p className="text-white font-medium text-sm">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500">{c.domain || c.service || 'Analytics'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={`${
                      (c.healthScore ?? 0) >= 80 ? 'bg-green-500/10 text-green-400' :
                      (c.healthScore ?? 0) >= 50 ? 'bg-amber-500/10 text-amber-400' :
                      'bg-red-500/10 text-red-400'
                    } border-0 text-xs`}>
                      {c.healthScore ?? '—'} health
                    </Badge>
                    <Badge className="bg-cyan-500/10 text-cyan-400 border-0 text-xs">Analytics</Badge>
                  </div>
                </div>
              ))}
              {clients.length === 0 && (
                <p className="text-zinc-500 text-center py-6">No analytics clients found</p>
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
              <div className="flex items-center justify-between p-3 rounded-lg border border-cyan-500/20 bg-cyan-500/5">
                <div className="flex items-center gap-3">
                  <TrendingUp className="w-5 h-5 text-cyan-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Funnel Audit</p>
                    <p className="text-xs text-zinc-400">Analyze conversion funnels per client — detect drop-offs</p>
                  </div>
                </div>
                <Button size="sm" className="bg-cyan-600 hover:bg-cyan-500 text-white">
                  Queue Action
                </Button>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-amber-500/20 bg-amber-500/5">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Anomaly Detection</p>
                    <p className="text-xs text-zinc-400">Detect metric anomalies — sudden drops/spikes</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" className="border-amber-500/30 text-amber-400 hover:bg-amber-500/10">
                  Queue Action
                </Button>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-green-500/20 bg-green-500/5">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="w-5 h-5 text-green-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Health Audit</p>
                    <p className="text-xs text-zinc-400">Run full health check on all client accounts</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" className="border-green-500/30 text-green-400 hover:bg-green-500/10">
                  Queue Action
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-xs text-zinc-600 text-center">
          Source: /api/admin/dashboard · Last updated: {timestamp} · Analytics: funnel → anomaly → health
        </p>
      </div>
    </ErrorBoundary>
  );
}