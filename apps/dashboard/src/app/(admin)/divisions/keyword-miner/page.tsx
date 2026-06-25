'use client';
import { useState } from 'react';
import { useAdminDashboard, useKeywordMinerSummary, useRunKeywordMiner } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Search, TrendingUp, FileText, ExternalLink, Zap, Play, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { buildDivisions, formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useToast } from '@/components/admin/toast-provider';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function KeywordMinerDivisionPage() {
  const [mining, setMining] = useState(false);
  const { data, isLoading, refetch } = useAdminDashboard();
  const { data: kmSummary } = useKeywordMinerSummary();
  const { mutateAsync: runKeywordMiner } = useRunKeywordMiner();
  const { addToast } = useToast();
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
      </div>
    </div>
  );

const clients: any[] = (data?.clients ?? data?.divisionsAndClients ?? []).filter((c: any) => c);
  const allDivisions = buildDivisions(clients, data);
  const kwDivision: any = allDivisions.find((d: any) => d.slug === 'keyword-miner') ?? {};
  const kwClients = kwDivision?.clientsList ?? [];
  const timestamp = formatTimestamp(data?.generatedAt);

  const kmStats = kmSummary?.stats ?? {};
  const kmKeywords = kmSummary?.keywords ?? [];

  async function handleMineAll() {
    setMining(true);
    try {
      const result = await runKeywordMiner('');
      addToast(
        result?.message || 'Keyword mining completed successfully',
        'success'
      );
    } catch (e: any) {
      addToast(
        e?.message || 'Keyword mining failed. Please try again.',
        'error'
      );
    } finally {
      setMining(false);
      refetch();
    }
  }

  async function handleMineClient(clientId: string) {
    try {
      const result = await runKeywordMiner(clientId);
      addToast(
        result?.message || `Mining completed for client`,
        'success'
      );
    } catch (e: any) {
      addToast(
        e?.message || 'Mining failed for this client.',
        'error'
      );
    }
  }

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold text-white flex items-center gap-3">
              <div className="p-2 rounded-xl bg-gradient-to-br from-amber-500/20 to-orange-500/20">
                <Search className="w-6 h-6 text-amber-400" />
              </div>
              Keyword Miner
            </h1>
            <p className="text-sm text-zinc-500 ml-1">Zero-CPC keyword discovery + GSC intelligence</p>
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
              <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
            </Button>
            <Button onClick={handleMineAll} disabled={mining} size="sm" className="bg-amber-600 hover:bg-amber-500 text-white">
              {mining ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Mining...</> : <><Zap className="w-4 h-4 mr-2" /> Mine All</>}
            </Button>
          </div>
        </div>

        {/* Info Banner */}
        <Card className="bg-amber-500/5 border-amber-500/20 rounded-xl overflow-hidden">
          <CardContent className="p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
            <div>
              <p className="text-white text-sm font-medium">Keyword Mining Active</p>
              <p className="text-zinc-400 text-xs mt-0.5">
                Uses Google Search Console data + competitor analysis to find zero-CPC keywords.
                Results are queued and processed within 24 hours.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="bg-gradient-to-br from-amber-500/10 to-amber-500/5 border-amber-500/20 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <div className="flex items-center gap-2 mb-3">
                <div className="p-2 rounded-lg bg-amber-500/20"><Search className="w-4 h-4 text-amber-400" /></div>
                <span className="text-xs text-amber-400 uppercase tracking-wider font-medium">Total Keywords</span>
              </div>
              <p className="text-3xl font-bold text-white">{kmStats.total?.toLocaleString() ?? '—'}</p>
            </CardContent>
          </Card>

          <Card className="bg-gradient-to-br from-green-500/10 to-green-500/5 border-green-500/20 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <div className="flex items-center gap-2 mb-3">
                <div className="p-2 rounded-lg bg-green-500/20"><FileText className="w-4 h-4 text-green-400" /></div>
                <span className="text-xs text-green-400 uppercase tracking-wider font-medium">Published</span>
              </div>
              <p className="text-3xl font-bold text-white">{kmStats.published?.toLocaleString() ?? '—'}</p>
            </CardContent>
          </Card>

          <Card className="bg-gradient-to-br from-violet-500/10 to-violet-500/5 border-violet-500/20 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <div className="flex items-center gap-2 mb-3">
                <div className="p-2 rounded-lg bg-violet-500/20"><TrendingUp className="w-4 h-4 text-violet-400" /></div>
                <span className="text-xs text-violet-400 uppercase tracking-wider font-medium">Top 10 Rankings</span>
              </div>
              <p className="text-3xl font-bold text-white">{kmStats.top10 ?? '—'}</p>
            </CardContent>
          </Card>

          <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5 border-orange-500/20 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <div className="flex items-center gap-2 mb-3">
                <div className="p-2 rounded-lg bg-orange-500/20"><Search className="w-4 h-4 text-orange-400" /></div>
                <span className="text-xs text-orange-400 uppercase tracking-wider font-medium">Pending</span>
              </div>
              <p className="text-3xl font-bold text-white">{kmStats.pending?.toLocaleString() ?? '—'}</p>
            </CardContent>
          </Card>
        </div>

        {/* Clients */}
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardContent className="p-5">
            <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-amber-500/10"><Search className="w-4 h-4 text-amber-400" /></div>
              Clients with Keyword Mining
            </h3>
            <div className="space-y-2">
              {kwClients.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                  <Search className="w-10 h-10 mb-3 text-zinc-700" />
                  <p className="text-sm">No keyword mining clients found</p>
                </div>
              ) : kwClients.map((c: any) => (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-800/40 border border-zinc-800/60 rounded-xl">
                  <div>
                    <p className="text-sm font-medium text-white">{c.nama || c.client_name}</p>
                    <p className="text-xs text-zinc-500 mt-0.5">{c.domain || c.service || 'Keyword Mining'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {c.keywords_total && (
                      <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 border text-[10px]">
                        {c.keywords_total.toLocaleString()} keywords
                      </Badge>
                    )}
                    <Button size="sm" variant="outline" className="border-amber-500/30 text-amber-400 hover:bg-amber-500/10 text-xs h-7"
                      onClick={() => handleMineClient(c.client_id || c.id)}>
                      <Zap className="w-3 h-3 mr-1" /> Mine
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Keyword Table */}
        {kmKeywords.length > 0 && (
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-400" />
                Keyword Rankings
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-zinc-400 border-b border-zinc-700/50">
                      <th className="text-left py-2 px-3">Keyword</th>
                      <th className="text-right py-2 px-3">Volume</th>
                      <th className="text-right py-2 px-3">CPC</th>
                      <th className="text-right py-2 px-3">Difficulty</th>
                      <th className="text-center py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {kmKeywords.slice(0, 10).map((kw: any, i: number) => (
                      <tr key={i} className="border-b border-zinc-800/40">
                        <td className="py-2 px-3 text-white">{kw.keyword}</td>
                        <td className="py-2 px-3 text-right text-zinc-300">{kw.volume?.toLocaleString() ?? '—'}</td>
                        <td className="py-2 px-3 text-right text-zinc-300">{kw.cpc ? `Rp ${kw.cpc.toLocaleString()}` : '—'}</td>
                        <td className="py-2 px-3 text-right text-zinc-300">{kw.difficulty ?? '—'}</td>
                        <td className="py-2 px-3 text-center">
                          <Badge className={kw.status === 'Top10' ? 'bg-green-500/15 text-green-400 border-green-500/30' :
                            kw.status === 'New' ? 'bg-blue-500/15 text-blue-400 border-blue-500/30' :
                            'bg-zinc-600/50 text-zinc-400 border-zinc-500/30'}>
                            {kw.status ?? '—'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        <p className="text-xs text-zinc-600 text-center">
          Source: /api/admin/dashboard + /api/admin/keyword-miner · Last updated: {timestamp}
        </p>
      </div>
    </ErrorBoundary>
  );
}