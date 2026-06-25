'use client';
import { useState } from 'react';
import { useAdminDashboard } from '@/lib/api';
import { useStrategyHistory, useStrategyTimeline, useStrategyCompare } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Brain, TrendingUp, Clock, BarChart3, ArrowUpRight } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function StrategyPage() {
   const { data: dashData, isLoading: dashLoading, refetch } = useAdminDashboard();
const [activeTab, setActiveTab] = useState<'history' | 'timeline'>('history');
   const clients: any[] = dashData?.clients ?? [];
   const [selectedClient, setSelectedClient] = useState<string>('');
   const { forceRefresh, isRefreshing } = useAutoRefresh({
      interval: 60000,
      onRefresh: refetch,
      immediate: false,
    });

   const { data: history, isLoading: histLoading } = useStrategyHistory(selectedClient || undefined);
   const { data: timeline, isLoading: tlLoading } = useStrategyTimeline(selectedClient || undefined);
   const compare = null;

   if (dashLoading) return (
     <div className="space-y-6 animate-fade-in">
       <Breadcrumb />
       <div className="flex items-center justify-center h-64">
         <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
       </div>
     </div>
   );

  const timestamp = dashData?.generatedAt ? new Date(dashData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const activeData = activeTab === 'history' ? history : timeline;
  const isLoading = activeTab === 'history' ? histLoading : tlLoading;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-violet-500/20 to-purple-500/20">
              <Brain className="w-6 h-6 text-violet-400" />
            </div>
            Strategy
          </h1>
          <p className="text-sm text-zinc-500 ml-1">AI strategy snapshots + timeline + performance comparison</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
           <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
         </Button>
      </div>

      {/* Client Filter */}
      <div className="flex items-center gap-2 flex-wrap">
        <Button size="sm" variant={selectedClient === '' ? 'default' : 'outline'}
          className={selectedClient === '' ? 'bg-violet-600 hover:bg-violet-500' : 'border-zinc-700 text-zinc-400'}
          onClick={() => setSelectedClient('')}>All Clients</Button>
        {clients.map((c: any) => (
          <Button key={c.client_id || c.id} size="sm" variant={selectedClient === (c.client_id || c.id) ? 'default' : 'outline'}
            className={selectedClient === (c.client_id || c.id) ? 'bg-violet-600 hover:bg-violet-500' : 'border-zinc-700 text-zinc-400'}
            onClick={() => setSelectedClient(c.client_id || c.id)}>
            {c.nama || c.client_name}
          </Button>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-zinc-800 pb-1">
        {(['history', 'timeline'] as const).map((tab) => (
          <Button key={tab} size="sm" variant="ghost"
            className={`rounded-b-none border-b-2 ${activeTab === tab ? 'text-violet-400 border-violet-400 bg-violet-500/5' : 'text-zinc-500 border-transparent hover:text-zinc-300'}`}
            onClick={() => setActiveTab(tab)}>
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </Button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center h-48"><div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div></div>
      ) : (
        <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
          <CardContent className="p-5">
            <div className="space-y-3">
              {activeTab === 'history' && (history?.items || []).map((item: any, i: number) => (
                <div key={i} className="flex items-start gap-4 py-3 border-b border-zinc-800/60 last:border-0">
                  <div className="p-2 rounded-lg bg-violet-500/10"><Brain className="w-4 h-4 text-violet-400" /></div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-sm font-medium text-white">{item.report_type || 'Strategy Snapshot'}</p>
                      <Badge className={`${item.status === 'completed' ? 'bg-green-500/15 text-green-400 border-green-500/30' : 'bg-amber-500/15 text-amber-400 border-amber-500/30'} border text-[10px]`}>{item.status}</Badge>
                    </div>
                    {item.executive_summary && <p className="text-xs text-zinc-400 line-clamp-2">{item.executive_summary}</p>}
                    <p className="text-[10px] text-zinc-600 mt-1">{new Date(item.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })}</p>
                  </div>
</div>
              ))}

              {activeTab === 'timeline' && (timeline?.items || []).map((item: any, i: number) => (
                <div key={i} className="flex items-start gap-4 py-3 border-b border-zinc-800/60 last:border-0">
                  <div className="p-2 rounded-lg bg-blue-500/10"><Clock className="w-4 h-4 text-blue-400" /></div>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-white">{item.label || item.action || 'Strategy Event'}</p>
                    {item.metrics && <p className="text-xs text-zinc-400">{JSON.stringify(item.metrics).slice(0, 80)}</p>}
                  </div>
                </div>
              ))}

              {(!activeData || (activeData?.items?.length ?? 0) === 0) && (
                <div className="flex flex-col items-center justify-center py-12 text-zinc-500">
                  <Brain className="w-10 h-10 mb-3 text-zinc-700" />
                  <p className="text-sm">No strategy data for this filter</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/strategy/history · Last updated: {timestamp}
      </p>
    </div>
  );
}