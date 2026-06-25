'use client';
import { useState } from 'react';
import { useAdminDashboard, useMarketResearch } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Globe, TrendingUp, Users, Search, AlertCircle } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { formatTimestamp } from '@/lib/divisions';
import { ErrorBoundary } from '@/components/admin/error-boundary';
import { useToast } from '@/components/admin/toast-provider';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function MarketResearchPage() {
  const [selectedClient, setSelectedClient] = useState<string>('');
  const { data: dashData, isLoading: dashLoading, refetch } = useAdminDashboard();
  const { data: market, isLoading: mktLoading, error: mktError } = useMarketResearch(selectedClient);
  const { addToast } = useToast();
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  if (dashLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  const clients: any[] = dashData?.clients ?? [];
  const timestamp = formatTimestamp(dashData?.generatedAt);

  const handleClientSelect = (clientId: string) => {
    setSelectedClient(clientId);
  };

  const renderMarketContent = () => {
    if (mktError) {
      return (
        <Card className="bg-red-500/5 border-red-500/20 rounded-xl">
          <CardContent className="p-5 text-center text-red-400">
            <AlertCircle className="w-8 h-8 mx-auto mb-3" />
            <p className="font-medium">Failed to load market research</p>
            <p className="text-sm mt-1">{(mktError as Error).message || 'Unknown error occurred'}</p>
            <Button variant="outline" className="mt-4" onClick={() => refetch()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      );
    }

    if (market?.error) {
      const errorMsg = typeof market.error === 'string' ? market.error : market.error?.message || 'Unknown error';
      return (
        <Card className="bg-red-500/5 border-red-500/20 rounded-xl">
          <CardContent className="p-5 text-center text-red-400">
            <AlertCircle className="w-8 h-8 mx-auto mb-3" />
            <p className="font-medium">{errorMsg}</p>
            <p className="text-sm mt-1">No market research data available for this client.</p>
          </CardContent>
        </Card>
      );
    }

    if (!market?.competitors && !market?.trends) {
      return (
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardContent className="p-5">
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
              <Search className="w-10 h-10 mb-3 text-zinc-700" />
              <p className="text-sm">No market research data for this client yet</p>
              <p className="text-xs text-zinc-600 mt-1">Run market research from the server or wait for scheduled analysis</p>
            </div>
          </CardContent>
        </Card>
      );
    }

    return (
      <div className="space-y-4">
        {market?.competitors && (
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-400" /> Competitors
              </h3>
              <div className="space-y-2">
                {(market.competitors || []).map((c: any, i: number) => (
                  <div key={i} className="flex items-center justify-between py-2 px-3 bg-zinc-800/40 rounded-lg">
                    <span className="text-sm text-white">{c.name}</span>
                    <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/30 border text-[10px]">{c.similarity || '—'}% overlap</Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
        {market?.trends && (
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-green-400" /> Market Trends
              </h3>
              <div className="space-y-2">
                {(market.trends || []).map((t: any, i: number) => (
                  <div key={i} className="flex items-center justify-between py-2 px-3 bg-zinc-800/40 rounded-lg">
                    <span className="text-sm text-white">{t.keyword}</span>
                    <span className={`text-xs ${t.direction === 'up' ? 'text-green-400' : 'text-red-400'}`}>{t.direction === 'up' ? '↑' : '↓'} {t.change}%</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    );
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold text-white flex items-center gap-3">
              <div className="p-2 rounded-xl bg-gradient-to-br from-blue-500/20 to-cyan-500/20">
                <Globe className="w-6 h-6 text-blue-400" />
              </div>
              Market Research
            </h1>
            <p className="text-sm text-zinc-500 ml-1">Competitor analysis + market intelligence per client</p>
          </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
             <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
           </Button>
        </div>

        {/* Client Filter */}
        <div className="flex items-center gap-2 flex-wrap">
          {clients.map((c: any) => (
            <Button key={c.client_id || c.id} size="sm" variant={selectedClient === (c.client_id || c.id) ? 'default' : 'outline'}
              className={selectedClient === (c.client_id || c.id) ? 'bg-blue-600 hover:bg-blue-500' : 'border-zinc-700 text-zinc-400'}
              onClick={() => handleClientSelect(c.client_id || c.id)}>
              {c.nama || c.client_name}
            </Button>
          ))}
        </div>

        {!selectedClient ? (
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-5">
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                <Globe className="w-10 h-10 mb-3 text-zinc-700" />
                <p className="text-sm">Select a client to view market research</p>
              </div>
            </CardContent>
          </Card>
        ) : mktLoading ? (
          <div className="flex items-center justify-center h-48"><div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div></div>
        ) : (
          renderMarketContent()
        )}

        <p className="text-xs text-zinc-600 text-center">
          Source: /api/admin/market-research/{selectedClient || '{clientId}'} · Last updated: {timestamp}
        </p>
      </div>
    </ErrorBoundary>
  );
}