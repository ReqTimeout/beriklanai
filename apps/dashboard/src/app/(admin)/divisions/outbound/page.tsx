'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Mail, Users, CheckCircle2, Clock, Send, AlertCircle } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function OutboundDivisionPage() {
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

const clients: any[] = data?.clients ?? data?.divisionsAndClients ?? [];
  const allDivisions = buildDivisions(clients, data);
  const outboundDivision: any = allDivisions.find((d: any) => d.slug === 'outbound') ?? {};
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-pink-500 to-rose-500 flex items-center justify-center">
                <Mail className="w-5 h-5 text-white" />
              </div>
              Outbound Division
            </h1>
            <p className="text-zinc-400 mt-1">Prospect outreach → Email sequences → Pipeline management</p>
          </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800">
             <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
           </Button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Active Clients', value: outboundDivision?.clients ?? 0, sub: 'running' },
            { label: 'Prospects', value: outboundDivision?.prospects ?? 0, sub: 'in pipeline' },
            { label: 'Emails Sent', value: outboundDivision?.emailsSent ?? 0, sub: 'this week' },
            { label: 'Response Rate', value: outboundDivision?.responseRate ?? '—', sub: '%' },
          ].map((kpi) => (
            <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
              <CardContent className="p-5">
                <p className="text-sm text-zinc-400">{kpi.label}</p>
                <p className="text-2xl font-bold text-white mt-1">{kpi.value}{kpi.sub && <span className="text-sm text-zinc-400"> {kpi.sub}</span>}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Pipeline Funnel */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader>
            <CardTitle className="text-white text-sm">Pipeline Funnel</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                { label: 'Scraped', value: outboundDivision?.scraped ?? 0, color: 'text-zinc-400' },
                { label: 'Qualified', value: outboundDivision?.qualified ?? 0, color: 'text-blue-400' },
                { label: 'Contacted', value: outboundDivision?.contacted ?? 0, color: 'text-amber-400' },
                { label: 'Responded', value: outboundDivision?.responded ?? 0, color: 'text-green-400' },
                { label: 'Won', value: outboundDivision?.won ?? 0, color: 'text-violet-400' },
              ].map((s) => (
                <div key={s.label} className="text-center p-3 bg-zinc-900/50 rounded-xl">
                  <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                  <p className="text-xs text-zinc-400 mt-1">{s.label}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Evidence: Clients */}
        <Card className="bg-zinc-800/50 border-zinc-700/50">
          <CardHeader>
            <CardTitle className="text-white text-sm">Active Outbound Clients</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {outboundDivision?.clientsList?.map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                  <div>
                    <p className="text-white font-medium text-sm">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500">{c.service || 'Outbound'}</p>
                  </div>
                  <Badge className="bg-pink-500/10 text-pink-400 border-0 text-xs">Outbound</Badge>
                </div>
              ))}
              {(outboundDivision?.clientsList?.length ?? 0) === 0 && (
                <p className="text-zinc-500 text-center py-6">No outbound clients configured</p>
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
              <div className="flex items-center justify-between p-3 rounded-lg border border-pink-500/20 bg-pink-500/5">
                <div className="flex items-center gap-3">
                  <Users className="w-5 h-5 text-pink-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Prospect Discovery</p>
                    <p className="text-xs text-zinc-400">Scrape new prospects from target keywords/industries</p>
                  </div>
                </div>
                <Button size="sm" className="bg-pink-600 hover:bg-pink-500 text-white">
                  Queue Action
                </Button>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-violet-500/20 bg-violet-500/5">
                <div className="flex items-center gap-3">
                  <Send className="w-5 h-5 text-violet-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Email Sequence</p>
                    <p className="text-xs text-zinc-400">Trigger next sequence for hot prospects</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" className="border-violet-500/30 text-violet-400 hover:bg-violet-500/10">
                  Queue Action
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className="text-xs text-zinc-600 text-center">
          Source: /api/admin/dashboard · Last updated: {timestamp} · Pipeline: scrape → qualify → contact → respond → win
        </p>
      </div>
    </ErrorBoundary>
  );
}