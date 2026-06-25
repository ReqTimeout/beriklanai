'use client';
import { useWorkers } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CheckCircle2, AlertCircle, XCircle, RefreshCw, Clock, Play, Server, Zap, Activity } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

function StatusBadge({ status }: { status: string }) {
  if (status === 'running') return (
    <Badge className="bg-green-500/15 text-green-400 border-green-500/30 gap-1.5 text-[10px]">
      <span className="relative flex h-1.5 w-1.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-green-500"></span></span>
      running
    </Badge>
  );
  if (status === 'stale') return (
    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 gap-1.5 text-[10px]">
      <AlertCircle className="w-3 h-3" /> stale
    </Badge>
  );
  if (status === 'failed') return (
    <Badge className="bg-red-500/15 text-red-400 border-red-500/30 gap-1.5 text-[10px]">
      <XCircle className="w-3 h-3" /> failed
    </Badge>
  );
  return (
    <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-[10px]">{status}</Badge>
  );
}

export default function WorkersPage() {
   const { data, isLoading, error, refetch } = useWorkers();
   const { forceRefresh, isRefreshing } = useAutoRefresh({
     interval: 60000,
     onRefresh: refetch,
     immediate: false,
   });

   if (isLoading) return (
     <div className="space-y-6 animate-fade-in">
       <Breadcrumb />
       <div className="flex items-center justify-center h-64">
         <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
       </div>
     </div>
   );

   if (error) return (
     <div className="flex flex-col items-center justify-center h-64 gap-6">
       <div className="p-4 rounded-2xl bg-red-500/10">
         <XCircle className="w-12 h-12 text-red-400" />
       </div>
       <div className="text-center">
         <h2 className="text-xl font-semibold text-white mb-1">Connection Failed</h2>
         <p className="text-zinc-400 text-sm mb-4">{error.message}</p>
         <Button onClick={() => forceRefresh()} className="bg-violet-600 hover:bg-violet-500 text-white">
           <RefreshCw className="w-4 h-4 mr-2" /> Retry
         </Button>
       </div>
     </div>
   );

  const workers: any[] = Array.isArray(data) ? data : data?.workers ?? [];
  const cronJobs: any[] = data?.cronJobs ?? [];

  const openClawWorkers = workers.filter((w: any) => w.source === 'openclaw' || !w.isCron);
  const linuxCronWorkers = workers.filter((w: any) => w.isCron || w.source === 'linux-cron');

  function isStale(lastRun: string | null, thresholdHours = 2): boolean {
    if (!lastRun) return true;
    const diff = Date.now() - new Date(lastRun).getTime();
    return diff > thresholdHours * 60 * 60 * 1000;
  }

  const staleCount = workers.filter((w: any) => isStale(w.last_run)).length;
  const runningCount = workers.filter((w: any) => w.status === 'running').length;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-violet-500/20 to-purple-500/20">
              <Server className="w-6 h-6 text-violet-400" />
            </div>
            Workers
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Dual scheduler monitor: OpenClaw registry + Linux cron</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
           <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
         </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 rounded-lg bg-green-500/10">
              <Zap className="w-4 h-4 text-green-400" />
            </div>
            <span className="text-xs text-zinc-500 uppercase tracking-wider">Active Workers</span>
          </div>
          <div className="text-2xl font-bold text-white">{runningCount}<span className="text-zinc-600 text-base">/{workers.length}</span></div>
        </div>

        <div className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 rounded-lg bg-amber-500/10">
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <span className="text-xs text-zinc-500 uppercase tracking-wider">Stale Workers</span>
          </div>
          <div className="text-2xl font-bold text-amber-400">{staleCount}</div>
        </div>

        <div className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 rounded-lg bg-cyan-500/10">
              <Activity className="w-4 h-4 text-cyan-400" />
            </div>
            <span className="text-xs text-zinc-500 uppercase tracking-wider">Cron Jobs</span>
          </div>
          <div className="text-2xl font-bold text-white">{cronJobs.length}</div>
        </div>
      </div>

      {/* Stale Warning */}
      {staleCount > 0 && (
        <div className="flex items-center gap-3 px-5 py-4 bg-amber-500/10 border border-amber-500/20 rounded-xl">
          <AlertCircle className="w-5 h-5 text-amber-400" />
          <span className="text-amber-300 text-sm font-medium">{staleCount} worker(s) have not run in &gt;2 hours — investigate</span>
        </div>
      )}

      {/* Scheduler Tabs */}
      <Tabs defaultValue="openclaw" className="Tabs">
        <TabsList className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-1">
          <TabsTrigger value="openclaw" className="data-[state=active]:bg-violet-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            OpenClaw ({openClawWorkers.length})
          </TabsTrigger>
          <TabsTrigger value="linux-cron" className="data-[state=active]:bg-cyan-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Linux Cron ({linuxCronWorkers.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="openclaw" className="mt-4">
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-0">
              <div className="divide-y divide-zinc-800/60">
                {openClawWorkers.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-zinc-500">
                    <Server className="w-10 h-10 mb-3 text-zinc-700" />
                    <p className="text-sm">No OpenClaw workers found</p>
                  </div>
                ) : openClawWorkers.map((w: any) => {
                  const stale = isStale(w.last_run);
                  return (
                    <div key={w.name} className="flex items-center justify-between px-5 py-4 hover:bg-zinc-800/30 transition-colors">
                      <div className="flex items-center gap-4">
                        <div className={`w-1.5 h-8 rounded-full ${stale ? 'bg-amber-400' : 'bg-green-400'}`}></div>
                        <div>
                          <p className="text-sm font-medium text-white">{w.name}</p>
                          <p className="text-xs text-zinc-500 mt-0.5">Health: {w.health || 'ok'} · Source: openclaw</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-zinc-500">
                          {w.last_run ? new Date(w.last_run).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : <span className="text-red-400">never</span>}
                        </span>
                        <StatusBadge status={stale ? 'stale' : w.status || 'unknown'} />
                        <Button size="sm" variant="ghost" className="text-xs h-7 px-3 text-zinc-400 hover:text-white hover:bg-zinc-800/50 transition-colors">
                          <Play className="w-3 h-3 mr-1" /> Investigate
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="linux-cron" className="mt-4">
          <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-0">
              <div className="divide-y divide-zinc-800/60">
                {cronJobs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-zinc-500">
                    <Server className="w-10 h-10 mb-3 text-zinc-700" />
                    <p className="text-sm">No cron jobs in database</p>
                  </div>
                ) : cronJobs.map((c: any, i: number) => (
                  <div key={i} className="flex items-center justify-between px-5 py-4 hover:bg-zinc-800/30 transition-colors">
                    <div className="flex items-center gap-4">
                      <div className={`w-1.5 h-8 rounded-full ${c.last_status === 'success' ? 'bg-green-400' : 'bg-amber-400'}`}></div>
                      <div>
                        <p className="text-sm font-medium text-white">{c.name || `cron_${i}`}</p>
                        <p className="text-xs text-zinc-500 mt-0.5 font-mono">{c.schedule || '* * * * *'}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-zinc-500">{c.next_run || '—'}</span>
                      <Badge className={`${c.last_status === 'success' ? 'bg-green-500/15 text-green-400 border-green-500/30' : 'bg-amber-500/15 text-amber-400 border-amber-500/30'} border text-[10px]`}>
                        {c.last_status || 'unknown'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Footer */}
      <div className="flex items-center justify-center gap-2 pt-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
        <p className="text-[10px] text-zinc-600 px-4">Source: /api/admin/supervision · Stale threshold: 2h · Auto-refresh: 1 min</p>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
      </div>
    </div>
  );
}
