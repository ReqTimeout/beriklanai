'use client';
import { useState } from 'react';
import { useAdminDashboard } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, AlertCircle, CheckCircle2, Clock, Activity, Server, Zap } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function SupervisionPage() {
  const { data, isLoading, refetch } = useAdminDashboard();
  const [resettingWorker, setResettingWorker] = useState<string | null>(null);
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

  const workers = data?.workers || [];
  const timestamp = data?.generatedAt ? new Date(data.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  async function handleResetWorker(workerId: string) {
    setResettingWorker(workerId);
    // In production: call POST /api/admin/supervision/reset/{workerId}
    await new Promise(r => setTimeout(r, 1000));
    setResettingWorker(null);
    refetch();
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center">
              <Activity className="w-5 h-5 text-white" />
            </div>
            Supervision
          </h1>
          <p className="text-zinc-400 mt-1">Worker health monitoring + reset actions</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700 text-zinc-300 hover:bg-zinc-800">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Total Workers', value: workers.length || 0, icon: Server },
          { label: 'Healthy', value: workers.filter((w: any) => w.status === 'healthy').length, icon: CheckCircle2 },
          { label: 'Degraded', value: workers.filter((w: any) => w.status === 'degraded').length, icon: AlertCircle },
          { label: 'Offline', value: workers.filter((w: any) => w.status === 'offline').length, icon: Clock },
        ].map((kpi) => (
          <Card key={kpi.label} className="bg-zinc-800/50 border-zinc-700/50">
            <CardContent className="p-5">
              <p className="text-sm text-zinc-400">{kpi.label}</p>
              <p className="text-2xl font-bold text-white mt-1">{kpi.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Worker Table */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardHeader>
          <CardTitle className="text-white text-sm">OpenClaw Workers</CardTitle>
        </CardHeader>
        <CardContent>
          {workers.length === 0 ? (
            <p className="text-zinc-500 text-center py-6">No workers found</p>
          ) : (
            <div className="space-y-2">
              {workers.map((w: any) => (
                <div key={w.id || w.name} className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-xl border border-zinc-700/50">
                  <div className="flex items-center gap-3">
                    <div className={`w-2 h-2 rounded-full ${
                      w.status === 'healthy' ? 'bg-green-400' :
                      w.status === 'degraded' ? 'bg-amber-400' : 'bg-red-400'
                    }`} />
                    <div>
                      <p className="text-white font-medium text-sm">{w.name || w.id}</p>
                      <p className="text-xs text-zinc-500">
                        Last run: {w.lastRun ? new Date(w.lastRun).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={`${
                      w.status === 'healthy' ? 'bg-green-500/10 text-green-400' :
                      w.status === 'degraded' ? 'bg-amber-500/10 text-amber-400' : 'bg-red-500/10 text-red-400'
                    } border-0 text-xs`}>
                      {w.status || 'unknown'}
                    </Badge>
                    {w.status !== 'healthy' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-amber-500/30 text-amber-400 hover:bg-amber-500/10"
                        onClick={() => handleResetWorker(w.id)}
                        disabled={resettingWorker === w.id}
                      >
                        {resettingWorker === w.id ? <RefreshCw className="w-3 h-3 animate-spin" /> : 'Reset'}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Supervision Notes */}
      <Card className="bg-zinc-800/50 border-zinc-700/50">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-3">Supervision Notes</h3>
          <div className="space-y-2 text-sm text-zinc-400">
            <p><span className="text-amber-400 font-medium">Degraded</span> — Worker ran but produced warnings. Check logs for details.</p>
            <p><span className="text-red-400 font-medium">Offline</span> — Worker missed last scheduled run. Try reset or check cron.</p>
            <p><span className="text-green-400 font-medium">Healthy</span> — Worker running on schedule with no issues.</p>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/dashboard · Last updated: {timestamp} · Workers managed by OpenClaw scheduler
      </p>
    </div>
  );
}