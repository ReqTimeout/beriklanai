'use client';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Brain, TrendingUp, CheckCircle2, Clock, Sparkles } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function AiLearningDivisionPage() {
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
  const aiDivision: any = allDivisions.find((d: any) => d.slug === 'ai-learning') ?? {};
  const timestamp = formatTimestamp(data?.generatedAt);

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-fuchsia-500 to-pink-500 flex items-center justify-center">
                <Brain className="w-5 h-5 text-white" />
              </div>
              AI Learning Division
            </h1>
            <p className="text-zinc-400 mt-1">Pattern learning → Strategy extraction → Memory indexing</p>
          </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
            <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Patterns Learned', value: aiDivision?.patternsLearned ?? 0, sub: 'total' },
            { label: 'Strategies Won', value: aiDivision?.strategiesWon ?? 0, sub: 'extracted' },
            { label: 'Memories Indexed', value: aiDivision?.memoriesIndexed ?? 0, sub: 'total' },
            { label: 'Success Rate', value: aiDivision?.successRate ?? '—', sub: '%' },
          ].map((kpi) => (
            <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
              <CardContent className="p-5">
                <p className="text-sm text-zinc-400">{kpi.label}</p>
                <p className="text-2xl font-bold text-white mt-1">{kpi.value}{kpi.sub && <span className="text-sm text-zinc-400"> {kpi.sub}</span>}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Pattern Learning Feed */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardHeader>
            <CardTitle className="text-white text-sm">Recent Pattern Learning</CardTitle>
          </CardHeader>
          <CardContent>
            {aiDivision?.recentPatterns?.length > 0 ? (
              <div className="space-y-3">
                {aiDivision.recentPatterns.slice(0, 5).map((p: any, i: number) => (
                  <div key={i} className="flex gap-3 py-2 border-b border-zinc-700/50 last:border-0">
                    <Sparkles className="w-3 h-3 text-fuchsia-400 mt-0.5 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="text-sm text-white">{p.pattern}</p>
                      <p className="text-xs text-zinc-500">
                        {p.timestamp ? new Date(p.timestamp).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-zinc-500 text-sm text-center py-4">No patterns learned yet</p>
            )}
          </CardContent>
        </Card>

        {/* Evidence: Clients */}
        <Card className="bg-zinc-800/50 border-zinc-700/50">
          <CardHeader>
            <CardTitle className="text-white text-sm">Active AI Learning Clients</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {aiDivision?.clientsList?.map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                  <div>
                    <p className="text-white font-medium text-sm">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500">{c.service || 'AI Learning'}</p>
                  </div>
                  <Badge className="bg-fuchsia-500/10 text-fuchsia-400 border-0 text-xs">AI Learning</Badge>
                </div>
              ))}
              {(aiDivision?.clientsList?.length ?? 0) === 0 && (
                <p className="text-zinc-500 text-center py-6">No dedicated AI Learning clients</p>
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
              <div className="flex items-center justify-between p-3 rounded-lg border border-fuchsia-500/20 bg-fuchsia-500/5">
                <div className="flex items-center gap-3">
                  <TrendingUp className="w-5 h-5 text-fuchsia-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Winning Pattern Extractor</p>
                    <p className="text-xs text-zinc-400">Extract winning patterns from high-performing campaigns</p>
                  </div>
                </div>
                <Button size="sm" className="bg-fuchsia-600 hover:bg-fuchsia-500 text-white">
                  Queue Action
                </Button>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg border border-violet-500/20 bg-violet-500/5">
                <div className="flex items-center gap-3">
                  <Brain className="w-5 h-5 text-violet-400" />
                  <div>
                    <p className="text-white text-sm font-medium">Memory Re-index</p>
                    <p className="text-xs text-zinc-400">Rebuild memory index from latest strategy data</p>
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
          Source: /api/admin/dashboard · Last updated: {timestamp} · Learning from: campaigns, strategies, client outcomes
        </p>
      </div>
    </ErrorBoundary>
  );
}