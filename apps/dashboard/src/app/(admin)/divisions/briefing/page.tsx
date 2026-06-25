'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, FileText, CheckCircle2, Clock, Brain, TrendingUp } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function BriefingDivisionPage() {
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
  const briefingDivision: any = allDivisions.find((d: any) => d.slug === 'briefing') ?? {};
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center">
                <FileText className="w-5 h-5 text-white" />
              </div>
              Briefing Division
            </h1>
            <p className="text-zinc-400 mt-1">Work plan generation → Task orchestration → Client briefing</p>
          </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800">
             <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
           </Button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Active Clients', value: briefingDivision?.clients ?? 0, sub: 'running' },
            { label: 'Briefings Generated', value: briefingDivision?.briefingsGenerated ?? 0, sub: 'this week' },
            { label: 'Tasks Created', value: briefingDivision?.tasksCreated ?? 0, sub: 'pending' },
            { label: 'Completed', value: briefingDivision?.completed ?? 0, sub: 'this week' },
          ].map((kpi) => (
            <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
              <CardContent className="p-5">
                <p className="text-sm text-zinc-400">{kpi.label}</p>
                <p className="text-2xl font-bold text-white mt-1">{kpi.value}{kpi.sub && <span className="text-sm text-zinc-400"> {kpi.sub}</span>}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Evidence: Clients */}
        <Card className="bg-zinc-800/50 border-zinc-700/50">
          <CardHeader>
            <CardTitle className="text-white text-sm">Active Briefing Clients</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {briefingDivision?.clientsList?.map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                  <div>
                    <p className="text-white font-medium text-sm">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500">{c.service || 'Briefing'}</p>
                  </div>
                  <Badge className="bg-indigo-500/10 text-indigo-400 border-0 text-xs">Briefing</Badge>
                </div>
              ))}
              {(briefingDivision?.clientsList?.length ?? 0) === 0 && (
                <p className="text-zinc-500 text-center py-6">No briefing clients found</p>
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
              <div className="flex items-center justify-between p-3 rounded-lg border border-indigo-500/20 bg-indigo-500/5">
                <div className="flex items-center gap-3">
                  <Brain className="w-5 h-5 text-indigo-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Generate Work Plan</p>
                    <p className="text-xs text-zinc-400">AI-generated work plan based on client context + goals</p>
                  </div>
                </div>
                <Button size="sm" className="bg-indigo-600 hover:bg-indigo-500 text-white">
                  Queue Action
                </Button>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-violet-500/20 bg-violet-500/5">
                <div className="flex items-center gap-3">
                  <FileText className="w-5 h-5 text-violet-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Briefing Document</p>
                    <p className="text-xs text-zinc-400">Generate formatted briefing for client review</p>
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
          Source: /api/admin/dashboard · Last updated: {timestamp} · Briefing → Work Plan → Task execution
        </p>
      </div>
    </ErrorBoundary>
  );
}